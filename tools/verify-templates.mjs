#!/usr/bin/env node
// Verifies the plugin's project templates (plugins/discord-dev/templates/*/template.json).
//
//   node tools/verify-templates.mjs                     every template
//   node tools/verify-templates.mjs bot-discordpy ...   only the named templates
//   options: --keep          keep the temporary copies (their paths are printed)
//            --keep-going    after a failure, go on with the next template
//            --list          print the templates and their steps, run nothing
//
// For each template: static checks on the source folder (template.json shape, discord.app.json
// against the plugin's schema, no lockfiles or dependency folders, every file < 256 KiB), then a
// copy into os.tmpdir()/discord-dev-verify-<name>-<time>, where the template's "verify" steps run
// in order. With "venv": true a .venv is created in the copy first and python/pip steps use it.
// Installs happen only inside the copy. DISCORD_* variables are removed from the steps'
// environment, so no step can log in to Discord. Node built-ins only; exits 1 on any failure.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = join(ROOT, 'plugins', 'discord-dev');
const TEMPLATES = join(PLUGIN, 'templates');
const SCHEMA = join(PLUGIN, 'mcp', 'discord', 'schema', 'discord.app.schema.json');
const { validate } = await import(pathToFileURL(join(PLUGIN, 'mcp', 'discord', 'lib', 'json-schema.mjs')).href);

const IS_WINDOWS = process.platform === 'win32';
const MAX_FILE_BYTES = 256 * 1024;
const STEP_TIMEOUT_MS = 15 * 60 * 1000;
const NOT_COPIED = new Set(['node_modules', '.venv', 'venv', 'dist', 'build', '__pycache__', '.pytest_cache', '.wrangler', '.env']);
const LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'uv.lock', 'poetry.lock', 'Pipfile.lock']);
// Package-manager shims that are .cmd files on Windows: Node only spawns those through a shell.
const SHELL_ON_WINDOWS = new Set(['npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx', 'wrangler']);

// ---------- arguments ----------
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const names = args.filter((a) => !a.startsWith('--'));
for (const flag of flags) {
	if (!['--keep', '--keep-going', '--list'].includes(flag)) {
		console.error(`Unknown option ${flag}. Usage: node tools/verify-templates.mjs [name...] [--keep] [--keep-going] [--list]`);
		process.exit(2);
	}
}

// ---------- helpers ----------
const log = (message = '') => process.stdout.write(`${message}\n`);
const banner = (message) => log(`\n=== ${message} ${'='.repeat(Math.max(0, 70 - message.length))}`);

function walk(dir, base = dir, out = []) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push({ path: relative(base, full).replaceAll('\\', '/') + '/', dir: true, name: entry.name });
			walk(full, base, out);
		} else out.push({ path: relative(base, full).replaceAll('\\', '/'), dir: false, name: entry.name, size: statSync(full).size });
	}
	return out;
}

/** Minimal check of "x.y.z" against ">=a.b.c" ranges (what template.json "requires" uses). */
function satisfies(version, range) {
	const min = /^>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(range.trim());
	const have = /(\d+)\.(\d+)\.(\d+)/.exec(version);
	if (!min || !have) return null; // unknown range syntax: do not judge
	for (let i = 1; i <= 3; i++) {
		const a = Number(have[i]);
		const b = Number(min[i] ?? 0);
		if (a !== b) return a > b;
	}
	return true;
}

function capture(cmd, cmdArgs) {
	const shell = IS_WINDOWS && SHELL_ON_WINDOWS.has(cmd);
	const result = spawnSync(cmd, cmdArgs, { encoding: 'utf8', shell, timeout: 30_000 });
	return result.status === 0 ? `${result.stdout}${result.stderr}`.trim() : null;
}

/** Quotes one argument for cmd.exe when a shell is needed (Windows .cmd shims). */
function quoteForCmd(arg) {
	return /^[\w@%+=:,./\\[\]-]+$/.test(arg) ? arg : `"${arg.replaceAll('"', '""')}"`;
}

function findPython() {
	const candidates = process.env.PYTHON ? [process.env.PYTHON] : IS_WINDOWS ? ['python', 'py'] : ['python3', 'python'];
	for (const candidate of candidates) {
		const version = capture(candidate, ['--version']);
		if (version) return { cmd: candidate, version: version.replace(/^Python\s*/, '') };
	}
	return null;
}

function stepEnv(extraPath) {
	const env = { ...process.env, CI: '1', npm_config_audit: 'false', npm_config_fund: 'false', PIP_DISABLE_PIP_VERSION_CHECK: '1' };
	for (const key of Object.keys(env)) {
		// No credentials reach the steps, and snapshot tests compare instead of rewriting.
		if (/^DISCORD_/i.test(key) || key === 'UPDATE_SNAPSHOTS') delete env[key];
	}
	if (extraPath) {
		const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
		env[pathKey] = `${extraPath}${IS_WINDOWS ? ';' : ':'}${env[pathKey] ?? ''}`;
	}
	return env;
}

function run(cmd, cmdArgs, cwd, env) {
	const shell = IS_WINDOWS && SHELL_ON_WINDOWS.has(cmd);
	const started = Date.now();
	const result = shell
		? spawnSync([cmd, ...cmdArgs].map(quoteForCmd).join(' '), { cwd, env, stdio: 'inherit', shell: true, timeout: STEP_TIMEOUT_MS })
		: spawnSync(cmd, cmdArgs, { cwd, env, stdio: 'inherit', timeout: STEP_TIMEOUT_MS });
	const seconds = ((Date.now() - started) / 1000).toFixed(1);
	if (result.error) return { ok: false, seconds, detail: result.error.message };
	if (result.status !== 0) return { ok: false, seconds, detail: result.signal ? `signal ${result.signal}` : `exit ${result.status}` };
	return { ok: true, seconds, detail: '' };
}

// ---------- static checks (source folder, before anything runs) ----------
function staticChecks(name, dir, meta) {
	const problems = [];
	if (meta.name !== name) problems.push(`template.json "name" is "${meta.name}", expected "${name}"`);
	if (typeof meta.description !== 'string' || !meta.description) problems.push('template.json needs a "description"');
	if (!['node', 'python'].includes(meta.stack)) problems.push('template.json "stack" must be "node" or "python"');
	if (typeof meta.requires !== 'object' || meta.requires === null) problems.push('template.json needs a "requires" object');
	if (meta.venv !== undefined && typeof meta.venv !== 'boolean') problems.push('template.json "venv" must be a boolean');
	if (!Array.isArray(meta.verify) || meta.verify.length === 0) problems.push('template.json needs a non-empty "verify" array');
	for (const [i, step] of (Array.isArray(meta.verify) ? meta.verify : []).entries()) {
		const okCmd = Array.isArray(step?.cmd) && step.cmd.length > 0 && step.cmd.every((part) => typeof part === 'string' && part);
		if (typeof step?.name !== 'string' || !step.name || !okCmd) problems.push(`verify[${i}] needs "name" and a non-empty string array "cmd"`);
	}

	const files = walk(dir);
	for (const file of files) {
		if (file.dir && NOT_COPIED.has(file.name)) problems.push(`${file.path} must not be in the template (build or dependency folder)`);
		if (!file.dir && LOCKFILES.has(file.name)) problems.push(`${file.path}: no lockfiles in templates`);
		if (!file.dir && file.name === '.env') problems.push(`${file.path}: secrets file in the template`);
		if (!file.dir && file.size >= MAX_FILE_BYTES) problems.push(`${file.path} is ${file.size} bytes (limit ${MAX_FILE_BYTES})`);
	}

	const appFile = join(dir, 'discord.app.json');
	if (existsSync(appFile)) {
		try {
			const errors = validate(JSON.parse(readFileSync(SCHEMA, 'utf8')), JSON.parse(readFileSync(appFile, 'utf8')));
			for (const error of errors) problems.push(`discord.app.json ${error}`);
		} catch (error) {
			problems.push(`discord.app.json: ${error.message}`);
		}
	} else problems.push('discord.app.json is missing');

	return { problems, fileCount: files.filter((f) => !f.dir).length };
}

function requirementChecks(meta, python) {
	const problems = [];
	const tools = { node: process.versions.node, npm: meta.stack === 'node' ? capture('npm', ['--version']) : null, python: python?.version ?? null };
	for (const [tool, range] of Object.entries(meta.requires ?? {})) {
		if (!(tool in tools)) continue;
		if (!tools[tool]) problems.push(`${tool} ${range} is required but was not found`);
		else if (satisfies(tools[tool], range) === false) problems.push(`${tool} ${range} is required, found ${tools[tool]}`);
	}
	return { problems, tools };
}

// ---------- resolved versions (for the report) ----------
function resolvedVersions(meta, copy, venvPython) {
	if (meta.stack === 'node') {
		if (!existsSync(join(copy, 'package.json'))) return [];
		const pkg = JSON.parse(readFileSync(join(copy, 'package.json'), 'utf8'));
		return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).map((dep) => {
			const file = join(copy, 'node_modules', ...dep.split('/'), 'package.json');
			return `${dep}@${existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).version : '?'}`;
		});
	}
	if (venvPython) {
		const out = capture(venvPython, ['-m', 'pip', 'list', '--format=json', '--disable-pip-version-check']);
		const pyproject = existsSync(join(copy, 'pyproject.toml')) ? readFileSync(join(copy, 'pyproject.toml'), 'utf8') : '';
		const declared = new Set([...pyproject.matchAll(/^\s*"([A-Za-z0-9._-]+)\s*(?:\[[^\]]*\])?\s*[<>=!~;"]/gm)].map((m) => m[1].toLowerCase().replaceAll('_', '-')));
		try {
			return JSON.parse(out ?? '[]')
				.filter((p) => declared.has(p.name.toLowerCase().replaceAll('_', '-')))
				.map((p) => `${p.name}==${p.version}`);
		} catch {
			return [];
		}
	}
	return [];
}

// ---------- main ----------
const available = existsSync(TEMPLATES)
	? readdirSync(TEMPLATES, { withFileTypes: true })
			.filter((e) => e.isDirectory() && existsSync(join(TEMPLATES, e.name, 'template.json')))
			.map((e) => e.name)
			.sort()
	: [];
const unknown = names.filter((n) => !available.includes(n));
if (unknown.length) {
	console.error(`Unknown template(s): ${unknown.join(', ')}. Available: ${available.join(', ') || 'none'}.`);
	process.exit(2);
}
const selected = names.length ? names : available;
if (selected.length === 0) {
	console.error(`No templates with a template.json in ${TEMPLATES}.`);
	process.exit(2);
}

if (flags.has('--list')) {
	for (const name of selected) {
		const meta = JSON.parse(readFileSync(join(TEMPLATES, name, 'template.json'), 'utf8'));
		log(`${name} (${meta.stack}${meta.venv ? ', venv' : ''}): ${meta.description}`);
		for (const step of meta.verify ?? []) log(`  - ${step.name}: ${step.cmd.join(' ')}`);
	}
	process.exit(0);
}

const python = selected.some((n) => JSON.parse(readFileSync(join(TEMPLATES, n, 'template.json'), 'utf8')).stack === 'python') ? findPython() : null;
const rows = []; // { template, step, status, seconds, detail }
const reports = [];
let failed = false;

for (const name of selected) {
	if (failed && !flags.has('--keep-going')) {
		rows.push({ template: name, step: '(all)', status: 'SKIP', seconds: '', detail: 'stopped after an earlier failure' });
		continue;
	}
	const source = join(TEMPLATES, name);
	banner(name);
	let meta;
	try {
		meta = JSON.parse(readFileSync(join(source, 'template.json'), 'utf8'));
	} catch (error) {
		rows.push({ template: name, step: 'template.json', status: 'FAIL', seconds: '', detail: error.message });
		failed = true;
		continue;
	}

	const fail = (step, detail, seconds = '') => {
		rows.push({ template: name, step, status: 'FAIL', seconds, detail });
		failed = true;
	};

	const statics = staticChecks(name, source, meta);
	for (const problem of statics.problems) log(`  static: ${problem}`);
	if (statics.problems.length) {
		fail('static checks', `${statics.problems.length} problem(s)`);
		continue;
	}
	rows.push({ template: name, step: 'static checks', status: 'ok', seconds: '', detail: `${statics.fileCount} files, discord.app.json valid` });

	const requirements = requirementChecks(meta, python);
	if (requirements.problems.length) {
		for (const problem of requirements.problems) log(`  requires: ${problem}`);
		fail('requirements', requirements.problems.join('; '));
		continue;
	}

	const copy = mkdtempSync(join(tmpdir(), `discord-dev-verify-${name}-${Date.now()}-`));
	cpSync(source, copy, { recursive: true, filter: (src) => !NOT_COPIED.has(basename(src)) });
	log(`  copy: ${copy}`);

	let venvPython = null;
	let venvBin = null;
	let ok = true;
	if (meta.venv) {
		log('\n--- venv: python -m venv .venv');
		const result = run(python.cmd, ['-m', 'venv', '.venv'], copy, stepEnv());
		venvBin = join(copy, '.venv', IS_WINDOWS ? 'Scripts' : 'bin');
		venvPython = join(venvBin, IS_WINDOWS ? 'python.exe' : 'python');
		if (!result.ok || !existsSync(venvPython)) {
			fail('venv', result.detail || 'no python in .venv', result.seconds);
			ok = false;
		} else rows.push({ template: name, step: 'venv', status: 'ok', seconds: result.seconds, detail: `python ${python.version}` });
	}

	for (const step of ok ? meta.verify : []) {
		let [cmd, ...cmdArgs] = step.cmd;
		if (venvPython && ['python', 'python3', 'py'].includes(cmd)) cmd = venvPython;
		else if (venvPython && ['pip', 'pip3'].includes(cmd)) [cmd, cmdArgs] = [venvPython, ['-m', 'pip', ...cmdArgs]];
		else if (venvBin && existsSync(join(venvBin, IS_WINDOWS ? `${cmd}.exe` : cmd))) cmd = join(venvBin, IS_WINDOWS ? `${cmd}.exe` : cmd);
		else if (!venvPython && ['python', 'python3'].includes(cmd) && python) cmd = python.cmd;

		log(`\n--- ${step.name}: ${step.cmd.join(' ')}`);
		const env = venvBin ? { ...stepEnv(venvBin), VIRTUAL_ENV: join(copy, '.venv') } : stepEnv();
		const result = run(cmd, cmdArgs, copy, env);
		if (!result.ok) {
			fail(step.name, result.detail, result.seconds);
			ok = false;
			break;
		}
		rows.push({ template: name, step: step.name, status: 'ok', seconds: result.seconds, detail: '' });
	}

	reports.push({ name, tools: requirements.tools, versions: resolvedVersions(meta, copy, venvPython) });

	if (flags.has('--keep')) log(`\n  kept: ${copy}`);
	else {
		try {
			rmSync(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
		} catch (error) {
			log(`\n  could not remove ${copy}: ${error.message}`);
		}
	}
}

// ---------- summary ----------
banner('summary');
const header = { template: 'template', step: 'step', status: 'status', seconds: 'time (s)', detail: 'detail' };
const cols = ['template', 'step', 'status', 'seconds', 'detail'];
const width = Object.fromEntries(cols.map((c) => [c, Math.max(...[header, ...rows].map((r) => String(r[c]).length))]));
const line = (r) => cols.map((c) => String(r[c]).padEnd(width[c])).join('  ').trimEnd();
log(line(header));
log(cols.map((c) => '-'.repeat(width[c])).join('  '));
for (const row of rows) log(line(row));
for (const report of reports) {
	const tools = Object.entries(report.tools).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(', ');
	log(`\n${report.name}: ${tools}`);
	if (report.versions.length) log(`  resolved: ${report.versions.join(', ')}`);
}
log(`\n${failed ? 'FAILED' : 'All templates passed.'}`);
process.exit(failed ? 1 : 0);
