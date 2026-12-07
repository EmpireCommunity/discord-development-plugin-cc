#!/usr/bin/env node
// Copies one of the plugin's project templates into a new folder. Used by /discord-dev:new.
//
//   node scaffold.mjs --list                          prints the templates as JSON
//   node scaffold.mjs <template> <destination> [--name <project-name>]
//
// The destination must not exist or must be empty. The script copies files only: it installs
// nothing, runs nothing from the template and makes no network requests. It renames the project
// in package.json ("name") or pyproject.toml ([project] name) when --name is given, and skips
// template.json (verification metadata) and build or dependency folders.

import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'templates');
const SKIPPED = new Set(['template.json', 'node_modules', '.venv', 'venv', 'dist', 'build', '__pycache__', '.wrangler', '.pytest_cache', '.env']);
const NAME = /^[a-z0-9][a-z0-9._-]{0,213}$/;

function fail(message, code = 1) {
	process.stderr.write(`scaffold: ${message}\n`);
	process.exit(code);
}

function listTemplates() {
	if (!existsSync(TEMPLATES)) return [];
	return readdirSync(TEMPLATES, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && existsSync(join(TEMPLATES, entry.name, 'template.json')))
		.map((entry) => {
			const meta = JSON.parse(readFileSync(join(TEMPLATES, entry.name, 'template.json'), 'utf8'));
			return { name: entry.name, description: meta.description ?? '', stack: meta.stack ?? '', requires: meta.requires ?? {} };
		});
}

function renameProject(dest, name) {
	const changed = [];
	const pkgPath = join(dest, 'package.json');
	if (existsSync(pkgPath)) {
		const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
		pkg.name = name;
		writeFileSync(pkgPath, `${JSON.stringify(pkg, null, '\t')}\n`);
		changed.push('package.json');
	}
	const pyPath = join(dest, 'pyproject.toml');
	if (existsSync(pyPath)) {
		const text = readFileSync(pyPath, 'utf8');
		// Only the `name` key inside the [project] table.
		const updated = text.replace(/(\[project\][^[]*?^name\s*=\s*)"[^"]*"/m, `$1"${name}"`);
		if (updated !== text) {
			writeFileSync(pyPath, updated);
			changed.push('pyproject.toml');
		}
	}
	return changed;
}

const args = process.argv.slice(2);
if (args[0] === '--list') {
	process.stdout.write(`${JSON.stringify(listTemplates(), null, 2)}\n`);
	process.exit(0);
}

const nameIndex = args.indexOf('--name');
const name = nameIndex >= 0 ? args[nameIndex + 1] : undefined;
const positional = nameIndex >= 0 ? args.filter((_, i) => i !== nameIndex && i !== nameIndex + 1) : args;
const [template, destination] = positional;
if (!template || !destination || positional.length !== 2 || (nameIndex >= 0 && !name)) {
	fail('usage: node scaffold.mjs --list | <template> <destination> [--name <project-name>]', 2);
}
if (name !== undefined && !NAME.test(name)) fail(`invalid project name "${name}": use lowercase letters, digits, ".", "_" or "-".`, 2);

const known = listTemplates().map((t) => t.name);
if (!known.includes(template)) fail(`unknown template "${template}". Available: ${known.join(', ') || 'none'}.`, 2);

const source = join(TEMPLATES, template);
const dest = resolve(destination);
if (existsSync(dest)) {
	if (!statSync(dest).isDirectory()) fail(`${dest} exists and is not a folder.`);
	if (readdirSync(dest).length > 0) fail(`${dest} is not empty. Choose a new or empty folder.`);
}

cpSync(source, dest, {
	recursive: true,
	errorOnExist: true,
	filter: (src) => !SKIPPED.has(basename(src)),
});
const renamed = name ? renameProject(dest, name) : [];

const files = [];
(function walk(dir, prefix = '') {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isDirectory()) walk(join(dir, entry.name), rel);
		else files.push(rel);
	}
})(dest);

process.stdout.write(`${JSON.stringify({ template, destination: dest, renamed, files }, null, 2)}\n`);
