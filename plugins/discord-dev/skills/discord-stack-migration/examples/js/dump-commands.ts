// Prints the application command payloads of a discord.js project as normalized JSON.
// It only imports command modules and calls toJSON(): Discord login is blocked and the token is blanked.
// Project code can still open other connections (databases) at import time: point those env vars elsewhere.
//
// Convention (the discord-js skill layout): each module in the given folders exports
// `{ data, execute }` as default (or a named `data`), where `data` is a builder or its toJSON().
// A default-exported array of such objects is also accepted.
//
// Run it in place, without copying it into the project (its only import from discord.js is a type):
//   node <skill>/examples/js/dump-commands.ts <old>/dist/commands --out <new>/commands.js.json
//   npx tsx <skill>/examples/js/dump-commands.ts <old>/src/commands --out <new>/commands.js.json
// Compare with the discord.py dump (examples/py/dump_commands.py), which normalizes the same way:
//   git diff --no-index --exit-code commands.js.json commands.py.json
import { readdir, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import type { RESTPostAPIApplicationCommandsJSONBody } from 'discord.js';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const MODULE_FILE = /\.(?:[cm]?js|[cm]?ts)$/;
const SKIPPED_FILE = /\.d\.[cm]?ts$|\.(?:test|spec)\.[cm]?[jt]s$/;
const SORTED_NUMBER_ARRAYS = new Set(['contexts', 'integration_types', 'channel_types']);

// ---------- arguments ----------
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outFile = outIndex >= 0 ? args[outIndex + 1] : undefined;
const paths = outIndex >= 0 ? args.filter((_, index) => index !== outIndex && index !== outIndex + 1) : args;
if (paths.length === 0 || (outIndex >= 0 && !outFile)) {
	console.error('Usage: node dump-commands.ts <commands-dir-or-file> [...more] [--out <file.json>]');
	process.exit(2);
}

// ---------- safety: no Discord login from project code ----------
// An empty value (not a deleted one) also stops dotenv from loading the real token back.
process.env.DISCORD_TOKEN = '';
try {
	// Resolve the project's own discord.js (both import and require load src/index.js in v14).
	const projectRequire = createRequire(join(resolve(paths[0]!), 'index.js'));
	const discord = projectRequire('discord.js') as { Client: { prototype: { login: unknown } } };
	discord.Client.prototype.login = async () => {
		throw new Error('dump-commands: Client#login is blocked while dumping');
	};
} catch {
	console.error('dump-commands: discord.js not found from the commands folder; login is not blocked (token is still blank).');
}

// ---------- loading ----------
async function listModules(path: string): Promise<string[]> {
	if (!(await stat(path)).isDirectory()) return [path];
	const files: string[] = [];
	for (const entry of await readdir(path, { withFileTypes: true })) {
		const full = join(path, entry.name);
		if (entry.isDirectory()) files.push(...(await listModules(full)));
		else if (MODULE_FILE.test(entry.name) && !SKIPPED_FILE.test(entry.name)) files.push(full);
	}
	return files.sort();
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/** Turns a module export into zero or more command payloads. */
function extractPayloads(value: unknown): RESTPostAPIApplicationCommandsJSONBody[] {
	if (Array.isArray(value)) return value.flatMap(extractPayloads);
	if (!isObject(value)) return [];
	if ('data' in value) return extractPayloads(value.data);
	if (typeof value.toJSON === 'function') return [(value.toJSON as () => RESTPostAPIApplicationCommandsJSONBody)()];
	if (typeof value.name === 'string' && ('description' in value || 'type' in value)) {
		return [value as unknown as RESTPostAPIApplicationCommandsJSONBody];
	}
	return [];
}

// ---------- normalization (keep identical to dump_commands.py) ----------
/** Drops null/undefined and empty arrays/objects, recursively. */
function clean(value: unknown): Json | undefined {
	if (value === null || value === undefined) return undefined;
	if (Array.isArray(value)) {
		const items = value.map(clean).filter((item): item is Json => item !== undefined);
		return items.length > 0 ? items : undefined;
	}
	if (isObject(value)) {
		const out: JsonObject = {};
		for (const [key, child] of Object.entries(value)) {
			const cleaned = clean(child);
			if (cleaned !== undefined) out[key] = cleaned;
		}
		return Object.keys(out).length > 0 ? out : undefined;
	}
	return value as Json;
}

/** Removes values equal to the API default and sorts unordered number arrays. */
function stripDefaults(node: JsonObject, topLevel: boolean): JsonObject {
	const out: JsonObject = { ...node };
	if (topLevel) {
		out.type ??= 1;
		if (out.nsfw === false) delete out.nsfw;
		if (out.default_permission === true) delete out.default_permission;
		// dm_permission is deprecated; contexts wins when present.
		if ('contexts' in out || out.dm_permission === true) delete out.dm_permission;
		if (typeof out.default_member_permissions === 'number') out.default_member_permissions = String(out.default_member_permissions);
	} else {
		if (out.required === false) delete out.required;
		if (out.autocomplete === false) delete out.autocomplete;
	}
	for (const key of SORTED_NUMBER_ARRAYS) {
		const list = out[key];
		if (Array.isArray(list)) out[key] = [...list].sort((a, b) => Number(a) - Number(b));
	}
	if (Array.isArray(out.options)) {
		out.options = out.options.map((option) => (isObject(option) ? stripDefaults(option as JsonObject, false) : option));
	}
	return out;
}

/** Recursively sorts object keys; array order is kept (option and choice order is visible to users). */
function sortKeys(value: Json): Json {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (isObject(value)) {
		const out: JsonObject = {};
		for (const key of Object.keys(value).sort()) out[key] = sortKeys((value as JsonObject)[key]!);
		return out;
	}
	return value;
}

function normalize(payload: RESTPostAPIApplicationCommandsJSONBody): JsonObject {
	const cleaned = clean(payload);
	if (!isObject(cleaned) || Array.isArray(cleaned)) throw new Error('Command payload is not an object');
	return sortKeys(stripDefaults(cleaned as JsonObject, true)) as JsonObject;
}

// ---------- main ----------
const byKey = new Map<string, JsonObject>();
for (const file of (await Promise.all(paths.map((path) => listModules(resolve(path))))).flat()) {
	const imported = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
	const found = extractPayloads(imported.default ?? imported.data ?? imported.commands);
	// Class-based commands, helpers and split subcommand files yield nothing: say so instead of hiding it.
	if (found.length === 0) console.error(`dump-commands: no command payload in ${file}`);
	for (const command of found.map(normalize)) {
		const key = `${String(command.type)}:${String(command.name)}`;
		if (byKey.has(key)) throw new Error(`Duplicate command ${key} (second one in ${file})`);
		byKey.set(key, command);
	}
}

// Registration order does not matter to Discord, so sort by type, then name (plain code order, like Python).
const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const commands = [...byKey.values()].sort(
	(a, b) => Number(a.type) - Number(b.type) || byName(String(a.name), String(b.name)),
);
// UTF-8 and LF on every OS; prefer --out over shell redirection (PowerShell may re-encode).
const text = `${JSON.stringify(commands, null, 2)}\n`;
console.error(`dump-commands: ${commands.length} command(s)`);
// Exit explicitly: open handles in project modules (DB pools, timers) must not keep the dump alive.
if (outFile) {
	await writeFile(outFile, text, 'utf8');
	process.exit(0);
} else {
	process.stdout.write(text, () => process.exit(0));
}
