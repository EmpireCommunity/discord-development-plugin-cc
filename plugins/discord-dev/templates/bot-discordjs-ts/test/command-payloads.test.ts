// Checks on every command payload the deploy script registers: no token, no network.
// These are rules Discord enforces at registration, so a mistake fails here instead of at deploy time.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApplicationCommandType } from 'discord.js';
import { loadCommandPayloads } from '../src/structures.ts';

// Exactly what deploy-commands.ts registers: slash and context menu commands.
const payloads = await loadCommandPayloads(new URL('../src/', import.meta.url));

test('names follow Discord naming rules for their command type', () => {
	for (const command of payloads) {
		const type = command.type ?? ApplicationCommandType.ChatInput;
		if (type === ApplicationCommandType.ChatInput) {
			// CHAT_INPUT names: the naming regex from the application-commands page, lowercase.
			assert.match(command.name, /^[-_ʼ\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u, command.name);
			assert.equal(command.name, command.name.toLowerCase(), `${command.name} must be lowercase`);
		} else {
			// USER and MESSAGE commands may use mixed case and spaces; still 1-32 characters.
			assert.ok(command.name.length >= 1 && command.name.length <= 32, `${command.name}: 1-32 characters`);
		}
	}
});

test('every command declares where it can be installed and used (rule R18)', () => {
	for (const command of payloads) {
		assert.ok(command.integration_types?.length, `${command.name}: integration_types`);
		assert.ok(command.contexts?.length, `${command.name}: contexts`);
	}
});

test('no duplicate name within one command type', () => {
	const keys = payloads.map((command) => `${command.type ?? ApplicationCommandType.ChatInput}:${command.name}`);
	assert.equal(new Set(keys).size, keys.length);
});
