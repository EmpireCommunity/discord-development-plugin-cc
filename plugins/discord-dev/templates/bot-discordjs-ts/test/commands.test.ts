// Command payload snapshot. The committed snapshot is `commands.global` in discord.app.json, the
// same list /discord-dev:sync and the plugin's commands_sync tool read, so code and config cannot drift.
// After an intended command change: UPDATE_SNAPSHOTS=1 npm test, then review and commit the diff.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { test } from 'node:test';
import type { RESTPostAPIApplicationCommandsJSONBody } from 'discord.js';
import { loadCommands } from '../src/structures.ts';

const APP_FILE = new URL('../discord.app.json', import.meta.url);

// Exactly what deploy-commands.ts registers.
const loaded = await loadCommands(new URL('../src/commands/', import.meta.url));
const payloads: RESTPostAPIApplicationCommandsJSONBody[] = [...loaded.values()].map((command) => command.data);

// Stable form: JSON round trip (drops undefined), sorted by type and name; option order is meaningful and kept.
function normalize(list: readonly RESTPostAPIApplicationCommandsJSONBody[]): RESTPostAPIApplicationCommandsJSONBody[] {
	return (JSON.parse(JSON.stringify(list)) as RESTPostAPIApplicationCommandsJSONBody[]).sort((a, b) =>
		`${a.type ?? 1}:${a.name}`.localeCompare(`${b.type ?? 1}:${b.name}`),
	);
}

test('command payloads match commands.global in discord.app.json', () => {
	const app = JSON.parse(readFileSync(APP_FILE, 'utf8')) as { commands?: { global?: RESTPostAPIApplicationCommandsJSONBody[] } };
	const actual = normalize(payloads);

	if (process.env.UPDATE_SNAPSHOTS === '1') {
		app.commands = { ...app.commands, global: actual };
		writeFileSync(APP_FILE, `${JSON.stringify(app, null, 2)}\n`);
		return;
	}
	assert.deepEqual(actual, normalize(app.commands?.global ?? []), 'Commands changed. Review, then run UPDATE_SNAPSHOTS=1 npm test.');
});

test('payload invariants Discord enforces at registration', () => {
	for (const command of payloads) {
		// CHAT_INPUT names: the naming regex from the application-commands page, lowercase.
		assert.match(command.name, /^[-_ʼ\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u, command.name);
		assert.equal(command.name, command.name.toLowerCase(), `${command.name} must be lowercase`);
		// Rule R18: every command declares where it can be installed and used.
		assert.ok(command.integration_types?.length, `${command.name}: integration_types`);
		assert.ok(command.contexts?.length, `${command.name}: contexts`);
	}
	const keys = payloads.map((command) => `${command.type ?? 1}:${command.name}`);
	assert.equal(new Set(keys).size, keys.length, 'duplicate command name within one type');
});
