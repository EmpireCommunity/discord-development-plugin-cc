// Command payload snapshot (optional). The committed snapshot is `commands.global` in discord.app.json,
// the same list /discord-dev:sync and the plugin's commands_sync tool read, so code and config cannot drift.
// After an intended command change: UPDATE_SNAPSHOTS=1 npm test, then review and commit the diff.
// If your team does not use snapshot tests, delete this file: command-payloads.test.ts still checks the
// payloads, and `npm run deploy -- --dry-run` prints them for review.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { test } from 'node:test';
import type { RESTPostAPIApplicationCommandsJSONBody } from 'discord.js';
import { loadCommandPayloads } from '../src/structures.ts';

const APP_FILE = new URL('../discord.app.json', import.meta.url);
const payloads = await loadCommandPayloads(new URL('../src/', import.meta.url));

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
