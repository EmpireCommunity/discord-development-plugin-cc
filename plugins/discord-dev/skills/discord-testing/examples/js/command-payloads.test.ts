// Snapshot test for application command payloads (discord.js 14.28 builders, node:test).
// Fails when a command's JSON changes, so renames, new required options or changed
// contexts are reviewed before anyone re-registers commands.
// Run: node --test            Update after an intended change: UPDATE_SNAPSHOTS=1 node --test
// For a whole project, generate the JSON with the discord-stack-migration skill's dump script
// (dump-commands.ts) and snapshot its output the same way.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import type { RESTPostAPIApplicationCommandsJSONBody } from 'discord.js';
import { data as remind } from './remind-command.ts';

// Every command the deploy script registers, in one list (the same list the deploy script uses).
const commands: RESTPostAPIApplicationCommandsJSONBody[] = [remind.toJSON()];

const SNAPSHOT_DIR = new URL('./__snapshots__/', import.meta.url);
const SNAPSHOT = new URL('commands.json', SNAPSHOT_DIR);

// Stable output: sort commands by type and name, keep option order (it is meaningful).
function normalize(list: RESTPostAPIApplicationCommandsJSONBody[]) {
	return [...list].sort((a, b) => `${a.type ?? 1}:${a.name}`.localeCompare(`${b.type ?? 1}:${b.name}`));
}

test('command payloads match the committed snapshot', (t) => {
	const actual = `${JSON.stringify(normalize(commands), null, '\t')}\n`;

	// In CI a missing snapshot is a failure, otherwise the gate would never fire.
	if (!existsSync(SNAPSHOT) && process.env.CI) assert.fail('No committed snapshot: run locally and commit it.');
	if (process.env.UPDATE_SNAPSHOTS === '1' || !existsSync(SNAPSHOT)) {
		mkdirSync(SNAPSHOT_DIR, { recursive: true });
		writeFileSync(SNAPSHOT, actual);
		t.diagnostic('snapshot written: review and commit __snapshots__/commands.json');
		return;
	}

	const expected = readFileSync(SNAPSHOT, 'utf8').replace(/\r\n/g, '\n');
	assert.equal(actual, expected, 'Command payloads changed. Review the diff, then run with UPDATE_SNAPSHOTS=1.');
});

test('payload invariants that Discord enforces at registration', () => {
	for (const cmd of commands) {
		// CHAT_INPUT names: the naming regex from the application-commands docs, lowercase where a
		// lowercase variant exists (ʼ is the modifier letter apostrophe). User and message
		// commands may use spaces and mixed case.
		if ((cmd.type ?? 1) !== 1) continue;
		assert.match(cmd.name, /^[-_ʼ\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u, cmd.name);
		assert.equal(cmd.name, cmd.name.toLowerCase(), `${cmd.name} must be lowercase`);
	}
	const names = commands.map((c) => `${c.type ?? 1}:${c.name}`);
	assert.equal(new Set(names).size, names.length, 'duplicate command name within one type');
});
