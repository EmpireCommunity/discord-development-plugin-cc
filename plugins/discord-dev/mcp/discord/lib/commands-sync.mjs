// Application command normalisation, validation and diff for commands_sync.
//
// Normalisation follows the discord-stack-migration dump scripts (examples/js/dump-commands.ts):
// drop null/empty values, remove values equal to API defaults, sort unordered number arrays and object keys.
// Live commands also lose read-only fields (id, application_id, version, guild_id, *_localized).
//
// Facts (verified 2026-12-07 against discord-api-docs@0a2391b,
// https://docs.discord.com/developers/interactions/application-commands):
// - names are unique per type within a scope; CHAT_INPUT names match the naming regex and use lowercase;
// - limits: 100 CHAT_INPUT, 15 USER, 15 MESSAGE, 1 PRIMARY_ENTRY_POINT (global only) per scope;
// - bulk overwrite replaces every command type of the scope; new commands count toward
//   the limit of 200 command creates per day (JSON error 30034);
// - integration_types defaults to the app's configured contexts; contexts and integration_types
//   only apply to global commands; guild commands update immediately.

import { stableJson } from './json-schema.mjs';

const SORTED_NUMBER_ARRAYS = new Set(['contexts', 'integration_types', 'channel_types']);
const READ_ONLY_FIELDS = ['id', 'application_id', 'version', 'guild_id', 'name_localized', 'description_localized'];
// Fields the server fills in when a payload leaves them out: a missing local value accepts any live value.
const SERVER_DEFAULTED = ['integration_types', 'contexts', 'dm_permission', 'default_permission'];
const TYPE_NAMES = { 1: 'CHAT_INPUT', 2: 'USER', 3: 'MESSAGE', 4: 'PRIMARY_ENTRY_POINT' };
const LIMITS = { 1: 100, 2: 15, 3: 15, 4: 1 };
const CHAT_INPUT_NAME = /^[-_ʼ\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function clean(value) {
	if (value === null || value === undefined) return undefined;
	if (Array.isArray(value)) {
		const items = value.map(clean).filter((item) => item !== undefined);
		return items.length ? items : undefined;
	}
	if (isObject(value)) {
		const out = {};
		for (const [key, child] of Object.entries(value)) {
			const cleaned = clean(child);
			if (cleaned !== undefined) out[key] = cleaned;
		}
		return Object.keys(out).length ? out : undefined;
	}
	return value;
}

function stripDefaults(node, topLevel) {
	const out = { ...node };
	if (topLevel) {
		out.type ??= 1;
		if (out.nsfw === false) delete out.nsfw;
		if (out.default_permission === true) delete out.default_permission;
		if ('contexts' in out || out.dm_permission === true) delete out.dm_permission;
		if (typeof out.default_member_permissions === 'number') out.default_member_permissions = String(out.default_member_permissions);
		// USER and MESSAGE commands carry an empty description.
		if (out.type !== 1 && out.type !== 4 && out.description === '') delete out.description;
	} else {
		if (out.required === false) delete out.required;
		if (out.autocomplete === false) delete out.autocomplete;
	}
	for (const key of SORTED_NUMBER_ARRAYS) if (Array.isArray(out[key])) out[key] = [...out[key]].sort((a, b) => Number(a) - Number(b));
	if (Array.isArray(out.options)) out.options = out.options.map((option) => (isObject(option) ? stripDefaults(option, false) : option));
	return out;
}

function sortKeys(value) {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (isObject(value)) {
		const out = {};
		for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key]);
		return out;
	}
	return value;
}

/** Removes fields the API returns but a payload never sends. */
export function toPayload(command) {
	const out = { ...command };
	for (const key of READ_ONLY_FIELDS) delete out[key];
	return out;
}

/**
 * integration_types, contexts and dm_permission only apply to global commands
 * (interactions/application-commands.mdx). A global list synced to a dev guild carries them,
 * so they are removed for the guild scope instead of rejecting the list.
 */
export function forGuildScope(commands) {
	let stripped = 0;
	const list = commands.map((command) => {
		if (!isObject(command)) return command;
		const out = { ...command };
		for (const key of ['integration_types', 'contexts', 'dm_permission']) {
			if (key in out) {
				delete out[key];
				stripped++;
			}
		}
		return out;
	});
	return { list, stripped };
}

export function normalizeCommand(command) {
	return sortKeys(stripDefaults(clean(toPayload(command)) ?? {}, true));
}

export const commandKey = (command) => `${command.type ?? 1}:${command.name}`;
export const commandLabel = (command) => `${TYPE_NAMES[command.type ?? 1] ?? `type ${command.type}`} "${command.name}"`;

/** Semantic checks beyond the JSON schema. Returns a list of problems. */
export function validateCommands(commands, scope) {
	const problems = [];
	const seen = new Set();
	const counts = {};
	commands.forEach((command, index) => {
		const where = `commands[${index}] (${command?.name ?? '?'})`;
		if (!isObject(command) || typeof command.name !== 'string') {
			problems.push(`${where}: must be an object with a name`);
			return;
		}
		const type = command.type ?? 1;
		if (!TYPE_NAMES[type]) problems.push(`${where}: unknown type ${type}`);
		counts[type] = (counts[type] ?? 0) + 1;
		const key = commandKey(command);
		if (seen.has(key)) problems.push(`${where}: duplicate ${commandLabel(command)} (names are unique per type within a scope)`);
		seen.add(key);
		if (type === 1) {
			if (!CHAT_INPUT_NAME.test(command.name)) problems.push(`${where}: CHAT_INPUT names must match ^[-_\\u02BC\\p{L}\\p{N}\\p{sc=Deva}\\p{sc=Thai}]{1,32}$`);
			if (command.name !== command.name.toLowerCase()) problems.push(`${where}: CHAT_INPUT names must use lowercase letters`);
			if (typeof command.description !== 'string' || command.description.length < 1 || command.description.length > 100) {
				problems.push(`${where}: CHAT_INPUT commands need a 1-100 character description`);
			}
		} else if (command.options !== undefined && type !== 1) {
			problems.push(`${where}: only CHAT_INPUT commands can have options`);
		}
		if (type === 4 && scope === 'guild') problems.push(`${where}: PRIMARY_ENTRY_POINT commands can only be global`);
		if (command.handler !== undefined && type !== 4) problems.push(`${where}: handler is only for PRIMARY_ENTRY_POINT commands`);
	});
	for (const [type, count] of Object.entries(counts)) {
		if (LIMITS[type] && count > LIMITS[type]) problems.push(`${count} ${TYPE_NAMES[type]} commands; the limit is ${LIMITS[type]} per scope`);
	}
	return problems;
}

function changedFields(desired, live) {
	const keys = new Set([...Object.keys(desired), ...Object.keys(live)]);
	return [...keys].filter((key) => stableJson(desired[key]) !== stableJson(live[key])).sort();
}

/**
 * Diffs desired payloads against live commands by (type, name).
 * Returns { create, update: [{ key, label, fields }], delete, unchanged }.
 */
export function diffCommands(desired, live) {
	const liveByKey = new Map(live.map((command) => [commandKey(command), command]));
	const plan = { create: [], update: [], delete: [], unchanged: [] };
	const desiredKeys = new Set();
	for (const command of desired) {
		const key = commandKey(command);
		desiredKeys.add(key);
		const current = liveByKey.get(key);
		if (!current) {
			plan.create.push({ key, label: commandLabel(command) });
			continue;
		}
		const want = normalizeCommand(command);
		const have = normalizeCommand(current);
		for (const field of SERVER_DEFAULTED) if (!(field in want)) delete have[field];
		const fields = changedFields(want, have);
		if (fields.length) plan.update.push({ key, label: commandLabel(command), id: current.id, fields, from: pick(have, fields), to: pick(want, fields) });
		else plan.unchanged.push({ key, label: commandLabel(command), id: current.id });
	}
	for (const command of live) {
		const key = commandKey(command);
		if (!desiredKeys.has(key)) plan.delete.push({ key, label: commandLabel(command), id: command.id, entry_point: (command.type ?? 1) === 4 });
	}
	return plan;
}

function pick(object, fields) {
	const out = {};
	for (const field of fields) out[field] = object[field];
	return out;
}

/** Accepts a dump array, an object with `commands` array, or a discord.app.json (by scope). */
export function extractCommands(file, scope, guildId) {
	if (Array.isArray(file)) return file;
	if (isObject(file) && Array.isArray(file.commands)) return file.commands;
	if (isObject(file) && isObject(file.commands)) {
		if (scope === 'global') return file.commands.global;
		// A discord.app.json without commands for this guild: test the global list there (development mirror).
		return file.commands.guilds?.[guildId] ?? file.commands.global;
	}
	return undefined;
}
