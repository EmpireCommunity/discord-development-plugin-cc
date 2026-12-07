#!/usr/bin/env node
// Environment check for /discord-dev:doctor.
//
// Detects the OS, the project's Discord stack and the versions of the tools it
// needs, then prints a JSON report. It installs nothing, changes no files,
// makes no network calls and never reads .env values.
//
// Usage: node env-check.mjs [--cwd <dir>] [--mode dev|deploy] [--target vps|docker|workers|paas] [--expect node|python]

import { exec, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { arch, release } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { detectStack, isFile, readJson, readText, PY_MANIFESTS } from './lib/stack.mjs';

const IS_WIN = process.platform === 'win32';

// ---------- arguments ----------
function parseArgs(argv) {
  const args = { cwd: process.cwd(), mode: 'dev', target: null, expect: [] };
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = [argv[i], argv[i + 1]];
    if (k === '--cwd' && v) { args.cwd = v; i++; }
    else if (k === '--expect' && (v === 'node' || v === 'python')) { args.expect.push(v); i++; }
    else if (k === '--mode' && (v === 'dev' || v === 'deploy')) { args.mode = v; i++; }
    else if (k === '--target' && v) { args.target = v.toLowerCase(); i++; }
    else if (k === '--help' || k === '-h') { args.help = true; }
    else if (['--cwd', '--expect', '--mode', '--target'].includes(k)) { args.bad = v === undefined ? `${k} (missing value)` : `${k} ${v}`; i++; }
    else { args.bad = k; }
  }
  return args;
}

// ---------- process probing ----------
// Starts a fixed command (never user input). On Windows the command goes
// through cmd.exe as one string so .cmd shims such as npm.cmd resolve, and an
// absolute executable path is quoted. Elsewhere it runs without a shell.
function spawnFixed(cmd, args, opts, callback) {
  const options = { timeout: 8000, windowsHide: true, encoding: 'utf8', ...opts };
  if (!IS_WIN) return execFile(cmd, args, options, callback);
  const exe = isAbsolute(cmd) ? `"${cmd}"` : cmd;
  return exec([exe, ...args].join(' '), options, callback);
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    spawnFixed(cmd, args, opts, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0;
      resolve({ ok: !error, code, out: `${stdout ?? ''}\n${stderr ?? ''}`.trim() });
    });
  });
}

function firstVersion(text) {
  return text.match(/(\d+\.\d+(?:\.\d+)?)/)?.[1] ?? null;
}

async function probe(cmd, args = ['--version']) {
  const r = await run(cmd, args);
  const version = r.ok ? firstVersion(r.out) : null;
  return { found: Boolean(version), version };
}

// ---------- semver-ish range check ----------
function parseVer(v) {
  const m = String(v).match(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null;
}

function cmp(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// Supports the forms used in engines / requires-python: ">=18", ">=3.8",
// "^20.11.0", "~3.10", ">=18 <23", "^18 || ^20", "3.11.*". Returns null when
// the range cannot be parsed.
export function satisfies(version, range) {
  const v = parseVer(version);
  if (!v || !range) return null;
  const alternatives = String(range).split('||').map((s) => s.trim()).filter(Boolean);
  let parsedAny = false;
  for (const alt of alternatives) {
    const parts = alt.split(/[\s,]+/).filter(Boolean);
    let all = true;
    for (const part of parts) {
      const m = part.match(/^(>=|<=|>|<|==|=|\^|~=|~)?\s*v?(\d+(?:\.\d+)?(?:\.\d+)?)(\.\*)?$/);
      if (!m) return null;
      parsedAny = true;
      const op = m[1] ?? '=';
      const r = parseVer(m[2]);
      const c = cmp(v, r);
      const depth = m[2].split('.').length;
      let ok;
      switch (op) {
        case '>=': ok = c >= 0; break;
        case '>': ok = c > 0; break;
        case '<=': ok = c <= 0; break;
        case '<': ok = c < 0; break;
        case '^': ok = c >= 0 && v[0] === r[0]; break;
        case '~': ok = c >= 0 && v[0] === r[0] && (depth < 2 || v[1] === r[1]); break;
        case '~=': ok = c >= 0 && (depth <= 2 ? v[0] === r[0] : v[0] === r[0] && v[1] === r[1]); break;
        default: ok = v.slice(0, depth).every((n, i) => n === r[i]); // "=", "==" or "3.11.*"
      }
      if (!ok) { all = false; break; }
    }
    if (all) return true;
  }
  return parsedAny ? false : null;
}

// ---------- project facts ----------
const LOCKFILES = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
];

const DEPLOY_FILES = {
  workers: ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'],
  docker: ['Dockerfile', 'compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'],
  pm2: ['ecosystem.config.js', 'ecosystem.config.cjs', 'ecosystem.config.mjs'],
  paas: ['Procfile', 'fly.toml', 'railway.json', 'railway.toml', 'render.yaml', 'app.json'],
};

function projectFacts(cwd) {
  const { hits, pyDistsWithDiscordPkg, hasAppConfig } = detectStack(cwd);
  const pkg = readJson(join(cwd, 'package.json'));
  const pyManifests = PY_MANIFESTS.filter((f) => isFile(join(cwd, f)));
  const pyproject = readText(join(cwd, 'pyproject.toml'));

  const npmNames = new Set(hits.filter((h) => h.npmName).map((h) => h.npmName));
  const pyHits = hits.filter((h) => h.pyName);
  const languages = [];
  if (pkg || npmNames.size) languages.push('node');
  if (pyManifests.length || pyHits.length) languages.push('python');

  const lockfile = LOCKFILES.find(([f]) => isFile(join(cwd, f)));
  const allReqText = pyManifests.map((f) => readText(join(cwd, f))).join('\n');
  const voice = npmNames.has('@discordjs/voice')
    || pyHits.some((h) => h.extras?.includes('voice'))
    || /(^|["'\s,[])(PyNaCl|davey)\b/im.test(allReqText);

  const deployFiles = {};
  for (const [kind, files] of Object.entries(DEPLOY_FILES)) {
    const present = files.filter((f) => isFile(join(cwd, f)));
    if (present.length) deployFiles[kind] = present;
  }

  const venvDir = ['.venv', 'venv', 'env'].find((d) => existsSync(join(cwd, d, IS_WIN ? 'Scripts' : 'bin')));

  return {
    cwd,
    languages,
    libraries: hits.map(({ label, spec, where }) => ({ label, spec, where })),
    pythonDistsProvidingDiscord: [...pyDistsWithDiscordPkg],
    hasAppConfig,
    node: pkg ? {
      enginesNode: pkg.engines?.node ?? null,
      packageManagerField: pkg.packageManager ?? null,
      lockfile: lockfile?.[0] ?? null,
      packageManager: pkg.packageManager?.split('@')[0] || lockfile?.[1] || 'npm',
      nodeModulesPresent: existsSync(join(cwd, 'node_modules')),
      nvmrc: readText(join(cwd, '.nvmrc')).trim() || readText(join(cwd, '.node-version')).trim() || null,
      usesTypeScript: isFile(join(cwd, 'tsconfig.json')),
    } : null,
    python: languages.includes('python') ? {
      manifests: pyManifests,
      requiresPython: pyproject.match(/^\s*requires-python\s*=\s*["']([^"']+)["']/m)?.[1] ?? null,
      pythonVersionFile: readText(join(cwd, '.python-version')).trim() || null,
      venv: venvDir ?? null,
      uvLock: isFile(join(cwd, 'uv.lock')),
      poetryLock: isFile(join(cwd, 'poetry.lock')),
    } : null,
    features: {
      voice,
      httpInteractions: npmNames.has('discord-interactions') || (npmNames.has('@discordjs/core') && !npmNames.has('discord.js')),
      activity: npmNames.has('@discord/embedded-app-sdk'),
    },
    deployFiles,
    envFiles: {
      envExample: isFile(join(cwd, '.env.example')),
      envPresent: isFile(join(cwd, '.env')),
    },
  };
}

// discord.js and @discordjs/* declare engines.node; read the installed copies
// when present. Fallbacks come from discord.js 14.28.1's package.json files,
// except @discordjs/voice: the v14 tree holds 0.17.0 (pre-DAVE, >=18), while
// the npm release that can still join calls (0.19.1+) declares >=22.12.0.
const NODE_ENGINE_FALLBACK = { 'discord.js': '>=18', '@discordjs/rest': '>=18', '@discordjs/voice': '>=22.12.0', '@discordjs/core': '>=20', '@discordjs/ws': '>=20' };
const FALLBACK_SOURCE = { '@discordjs/voice': '@discordjs/voice 0.19.2 on npm' };

function nodeRequirements(cwd) {
  const reqs = [];
  for (const [name, fallback] of Object.entries(NODE_ENGINE_FALLBACK)) {
    const declared = readJson(join(cwd, 'package.json'));
    const deps = { ...declared?.devDependencies, ...declared?.dependencies };
    if (!deps[name]) continue;
    const installed = readJson(join(cwd, 'node_modules', ...name.split('/'), 'package.json'));
    reqs.push({ package: name, range: installed?.engines?.node ?? fallback, from: installed ? 'installed package.json' : FALLBACK_SOURCE[name] ?? 'discord.js 14.28.1 defaults' });
  }
  return reqs;
}

// ---------- OS ----------
function linuxDistro() {
  const text = readText('/etc/os-release');
  const get = (k) => text.match(new RegExp(`^${k}="?([^"\\n]*)"?`, 'm'))?.[1] ?? null;
  return text ? { id: get('ID'), idLike: get('ID_LIKE'), version: get('VERSION_ID'), name: get('PRETTY_NAME') } : null;
}

function osPackageManagerCandidates() {
  if (IS_WIN) return [['winget', ['--version']], ['choco', ['--version']], ['scoop', ['--version']]];
  if (process.platform === 'darwin') return [['brew', ['--version']], ['port', ['version']]];
  return [['apt-get', ['--version']], ['dnf', ['--version']], ['pacman', ['--version']], ['apk', ['--version']], ['zypper', ['--version']]];
}

// ---------- python ----------
async function findPython(cwd, venv) {
  const candidates = [];
  if (venv) candidates.push([join(cwd, venv, IS_WIN ? 'Scripts' : 'bin', IS_WIN ? 'python.exe' : 'python'), []]);
  if (IS_WIN) candidates.push(['py', ['-3']], ['python', []]);
  else candidates.push(['python3', []], ['python', []]);
  for (const [cmd, pre] of candidates) {
    const r = await run(cmd, [...pre, '--version']);
    const version = r.ok && /Python \d/.test(r.out) ? firstVersion(r.out) : null;
    if (version) return { cmd, pre, version, fromVenv: isAbsolute(cmd) };
  }
  return null;
}

const PY_INSPECT = [
  'import json, importlib.metadata as m',
  'out = {}',
  'for d in ["discord.py", "py-cord", "nextcord", "disnake", "PyNaCl", "davey", "aiohttp"]:',
  '    try:',
  '        md = m.metadata(d); out[d] = {"version": md["Version"], "requires_python": md.get("Requires-Python")}',
  '    except Exception:',
  '        pass',
  'print(json.dumps(out))',
].join('\n');

async function pythonPackages(py) {
  if (!py) return null;
  // The script goes through stdin so no shell quoting is involved.
  return new Promise((resolve) => {
    const child = spawnFixed(py.cmd, [...py.pre, '-'], { timeout: 10000 }, (error, stdout) => {
      if (error) return resolve(null);
      try { resolve(JSON.parse(stdout.trim().split('\n').pop())); } catch { resolve(null); }
    });
    child.stdin.end(PY_INSPECT);
  });
}

// ---------- checks ----------
function buildChecks({ mode, target }, facts, tools, py, pyPkgs, nodeReqs, gitIgnoresEnv) {
  const checks = [];
  const add = (id, status, detail, extra = {}) => checks.push({ id, status, detail, ...extra });

  if (facts.languages.length === 0) add('stack', 'info', 'No Node or Python project found in this folder; tool versions are still reported.');

  if (facts.languages.includes('node')) {
    const nodeVersion = process.versions.node;
    for (const r of nodeReqs) {
      const ok = satisfies(nodeVersion, r.range);
      add(`node-for-${r.package}`, ok === false ? 'outdated' : 'ok', `${r.package} needs Node ${r.range} (${r.from}); this machine runs ${nodeVersion}.`);
    }
    if (facts.node?.enginesNode) {
      const ok = satisfies(nodeVersion, facts.node.enginesNode);
      add('node-engines', ok === false ? 'mismatch' : ok === null ? 'info' : 'ok', `package.json engines.node is "${facts.node.enginesNode}"; this machine runs ${nodeVersion}.`);
    }
    const pm = facts.node?.packageManager;
    if (pm && pm !== 'npm') add('package-manager', tools[pm]?.found ? 'ok' : 'missing', `The project uses ${pm} (${facts.node.packageManagerField ?? facts.node.lockfile}).`);
    if (facts.node && !facts.node.nodeModulesPresent) add('node-install', 'warn', `node_modules is missing; run the install command for ${pm}.`);
    if (facts.node?.usesTypeScript) add('typescript', 'info', 'tsconfig.json found; TypeScript and @types/node come from the project dependencies.');
  }

  if (facts.languages.includes('python')) {
    if (!py) add('python', 'missing', 'No Python interpreter found on PATH.');
    else {
      const declared = facts.python.requiresPython;
      const libRange = pyPkgs?.['discord.py']?.requires_python ?? null;
      const range = declared ?? libRange ?? '>=3.8';
      const source = declared ? 'pyproject.toml requires-python' : libRange ? 'installed discord.py metadata' : 'discord.py pyproject (main branch)';
      const ok = satisfies(py.version, range);
      add('python-version', ok === false ? 'outdated' : 'ok', `Python ${range} required (${source}); found ${py.version}${py.fromVenv ? ' in the project venv' : ''}.`);
    }
    if (!facts.python.venv) add('python-venv', 'warn', 'No .venv/venv folder in the project; create a virtual environment so the bot does not use the system Python packages.');
    if (py && pyPkgs) {
      const discordDists = ['discord.py', 'py-cord', 'nextcord', 'disnake'].filter((d) => pyPkgs[d]);
      if (discordDists.length === 0) add('python-deps', 'warn', 'No Discord library is installed in this interpreter; install the project requirements.');
      const conflicting = ['discord.py', 'py-cord'].filter((d) => pyPkgs[d]);
      if (conflicting.length > 1) add('python-discord-conflict', 'warn', `Both ${conflicting.join(' and ')} are installed and share the \`discord\` package; keep one.`);
    }
  }

  if (facts.features.voice) {
    add('ffmpeg', tools.ffmpeg?.found ? 'ok' : 'missing', 'Voice playback needs FFmpeg on PATH.');
    if (facts.languages.includes('python') && pyPkgs) {
      add('python-voice-deps', pyPkgs.davey && pyPkgs.PyNaCl ? 'ok' : 'missing', 'discord.py voice needs the `voice` extra (PyNaCl and davey).');
    }
  }

  if (!tools.git?.found) add('git', 'warn', 'git is not installed; it is needed for version control and most deploy flows.');
  if (facts.envFiles.envPresent) {
    add('env-ignored', gitIgnoresEnv === false ? 'warn' : gitIgnoresEnv ? 'ok' : 'info',
      gitIgnoresEnv === false ? '.env exists but git does not ignore it; add it to .gitignore (rule R1).'
        : gitIgnoresEnv ? '.env is git-ignored.' : '.env exists but this folder is not a git repository (or git is missing); make sure .env is ignored before the first commit (rule R1).');
  }
  if (!facts.envFiles.envExample && facts.languages.length) add('env-example', 'info', 'No .env.example; add one with empty values so others know which variables to set.');

  if (mode === 'deploy') {
    const inferred = target ?? Object.keys(facts.deployFiles)[0] ?? null;
    add('deploy-target', inferred ? 'info' : 'warn', inferred ? `Deploy target: ${inferred}${target ? '' : ' (inferred from project files)'}.` : 'No deploy target given or detected; ask the user (vps, docker, workers, paas).', { target: inferred });
    if (inferred === 'workers') {
      const local = existsSync(join(facts.cwd, 'node_modules', '.bin', IS_WIN ? 'wrangler.cmd' : 'wrangler'));
      add('wrangler', local || tools.wrangler?.found ? 'ok' : 'missing', local ? 'wrangler is installed in the project.' : 'Cloudflare Workers deploys use wrangler (project dev dependency recommended).');
    }
    if (inferred === 'docker') add('docker', tools.docker?.found ? 'ok' : 'missing', 'Docker is needed to build and run the image locally.');
    if (inferred === 'pm2' || inferred === 'vps') add('process-manager', tools.pm2?.found ? 'ok' : 'info', 'On a VPS, run the bot under a process manager (systemd, pm2 or Docker) that restarts it after crashes.');
  }
  return checks;
}

// ---------- main ----------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const usage = 'Usage: node env-check.mjs [--cwd <dir>] [--mode dev|deploy] [--target vps|docker|workers|paas] [--expect node|python]';
  if (args.help) { process.stdout.write(`${usage}\n`); return; }
  if (args.bad) {
    // Same shape as other failures, so /discord-dev:doctor can read it.
    process.stdout.write(`${JSON.stringify({ schema: 1, error: `Unknown or invalid argument: ${args.bad}. ${usage}` })}\n`);
    process.exitCode = 2;
    return;
  }
  const facts = projectFacts(args.cwd);
  // --expect adds a stack the folder does not declare yet (a new migration target).
  for (const lang of args.expect) {
    if (facts.languages.includes(lang)) continue;
    facts.languages.push(lang);
    facts.expected = [...(facts.expected ?? []), lang];
    if (lang === 'python' && !facts.python) facts.python = { manifests: [], requiresPython: null, pythonVersionFile: null, venv: null, uvLock: false, poetryLock: false };
  }

  // Only the tools that matter for this project and mode are probed. pm2,
  // docker and wrangler are deploy tools, so dev mode leaves them alone.
  const toolCmds = { git: ['git'] };
  if (facts.languages.includes('node')) Object.assign(toolCmds, { npm: ['npm'], pnpm: ['pnpm'], yarn: ['yarn'], bun: ['bun'] });
  if (facts.languages.includes('python')) Object.assign(toolCmds, { uv: ['uv'], poetry: ['poetry'] });
  if (facts.features.voice) toolCmds.ffmpeg = ['ffmpeg', ['-version']];
  if (args.mode === 'deploy') Object.assign(toolCmds, { docker: ['docker'], wrangler: ['wrangler'], pm2: ['pm2'] });
  const osPms = osPackageManagerCandidates();

  const [toolResults, pmResults, py, gitCheck] = await Promise.all([
    Promise.all(Object.entries(toolCmds).map(async ([name, [cmd, a]]) => [name, await probe(cmd, a)])),
    Promise.all(osPms.map(async ([cmd, a]) => [cmd, await probe(cmd, a)])),
    facts.languages.includes('python') ? findPython(args.cwd, facts.python.venv) : Promise.resolve(null),
    facts.envFiles.envPresent ? run('git', ['check-ignore', '-q', '.env'], { cwd: args.cwd }) : Promise.resolve(null),
  ]);

  const tools = { node: { found: true, version: process.versions.node }, ...Object.fromEntries(toolResults) };
  if (py) tools.python = { found: true, version: py.version, command: [py.cmd, ...py.pre].join(' ') };
  else if (facts.languages.includes('python')) tools.python = { found: false, version: null };
  const pyPkgs = await pythonPackages(py);
  // git check-ignore exits 0 when ignored, 1 when not, and 128 outside a repo.
  // Without git, cmd.exe also exits 1, so only trust the code when git exists.
  const gitIgnoresEnv = gitCheck === null || !tools.git?.found ? null : gitCheck.code === 0 ? true : gitCheck.code === 1 ? false : null;

  const report = {
    schema: 1,
    mode: args.mode,
    os: {
      platform: process.platform,
      release: release(),
      arch: arch(),
      distro: process.platform === 'linux' ? linuxDistro() : null,
      packageManagers: pmResults.filter(([, r]) => r.found).map(([name, r]) => ({ name, version: r.version })),
    },
    project: facts,
    tools,
    pythonPackages: pyPkgs,
    checks: buildChecks(args, facts, tools, py, pyPkgs, facts.languages.includes('node') ? nodeRequirements(args.cwd) : [], gitIgnoresEnv),
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

// Run only when executed directly, so tests can import satisfies().
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    process.stdout.write(`${JSON.stringify({ schema: 1, error: String(err?.message ?? err) })}\n`);
    process.exit(0);
  });
}
