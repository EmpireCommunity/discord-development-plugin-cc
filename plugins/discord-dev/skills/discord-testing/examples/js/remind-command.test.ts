// Unit and handler tests for remind-command.ts with Node's built-in runner.
// Run: node --test   (Node 22.18+/23.6+ runs .ts files by stripping types; or use tsx/vitest)
// No token, no network, no Client: the handler only sees a typed fake of its narrow interface.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
	DiscordjsErrorCodes,
	MessageFlags,
	type InteractionDeferReplyOptions,
	type InteractionEditReplyOptions,
	type InteractionReplyOptions,
} from 'discord.js';
import { MAX_DELAY_MS, execute, parseDuration, type RemindInteraction, type ReminderStore } from './remind-command.ts';

// ---------- 1. pure logic ----------
describe('parseDuration', () => {
	test('accepts minutes, hours and days', () => {
		assert.equal(parseDuration('10m'), 600_000);
		assert.equal(parseDuration(' 2H '), 7_200_000);
		assert.equal(parseDuration('30d'), MAX_DELAY_MS);
	});
	test('rejects garbage, zero and out-of-range values', () => {
		for (const bad of ['', 'soon', '0m', '31d', '10', '-5m', '1w']) assert.equal(parseDuration(bad), null, bad);
	});
});

// ---------- 2. a typed fake that behaves like the library where it matters ----------
type Call =
	| { method: 'reply'; options: InteractionReplyOptions }
	| { method: 'deferReply'; options: InteractionDeferReplyOptions | undefined }
	| { method: 'editReply'; options: InteractionEditReplyOptions };

// Same `code` as the library's errors (DiscordjsError itself has a private constructor).
const libraryError = (code: DiscordjsErrorCodes) => Object.assign(new Error(code), { code });

class FakeInteraction implements RemindInteraction {
	readonly calls: Call[] = [];
	deferred = false;
	replied = false;
	readonly user: { readonly id: string };
	readonly options: RemindInteraction['options'];

	constructor(values: Record<string, string>, userId = '100000000000000001') {
		this.user = { id: userId };
		this.options = {
			getString(name: string): string {
				const value = values[name];
				// discord.js throws for a missing required option; so does the fake.
				if (value === undefined) throw new TypeError(`Missing required option "${name}"`);
				return value;
			},
		};
	}

	async reply(options: InteractionReplyOptions): Promise<void> {
		// Mirrors discord.js: a second initial response throws InteractionAlreadyReplied.
		if (this.deferred || this.replied) throw libraryError(DiscordjsErrorCodes.InteractionAlreadyReplied);
		this.replied = true;
		this.calls.push({ method: 'reply', options });
	}

	async deferReply(options?: InteractionDeferReplyOptions): Promise<void> {
		if (this.deferred || this.replied) throw libraryError(DiscordjsErrorCodes.InteractionAlreadyReplied);
		this.deferred = true;
		this.calls.push({ method: 'deferReply', options });
	}

	async editReply(options: InteractionEditReplyOptions): Promise<void> {
		// Mirrors discord.js: editing before any response throws InteractionNotReplied.
		if (!this.deferred && !this.replied) throw libraryError(DiscordjsErrorCodes.InteractionNotReplied);
		this.calls.push({ method: 'editReply', options });
	}
}

const fixedNow = () => new Date('2026-01-01T00:00:00Z');
const okStore: ReminderStore = { save: async () => ({ id: '42' }) };

describe('/remind handler', () => {
	test('invalid duration: one ephemeral reply, no defer, nothing stored', async () => {
		let saved = false;
		const i = new FakeInteraction({ when: 'soon', text: 'stretch' });
		await execute(i, { store: { save: async () => ((saved = true), { id: 'x' }) } });

		assert.deepEqual(i.calls.map((c) => c.method), ['reply']);
		const [first] = i.calls;
		assert.equal(first?.method, 'reply');
		assert.equal(first.options.flags, MessageFlags.Ephemeral);
		assert.equal(saved, false);
	});

	test('valid input: defers before touching the store, then edits the reply', async () => {
		const i = new FakeInteraction({ when: '10m', text: 'stretch' });
		const store: ReminderStore = {
			async save(reminder) {
				// The 3 s path: by the time slow I/O starts, the interaction must already be acknowledged.
				assert.equal(i.deferred, true, 'deferReply must run before the store call');
				assert.equal(reminder.dueAt.toISOString(), '2026-01-01T00:10:00.000Z');
				return { id: '42' };
			},
		};
		await execute(i, { store, now: fixedNow });

		assert.deepEqual(i.calls.map((c) => c.method), ['deferReply', 'editReply']);
		const [defer, edit] = i.calls;
		assert.equal(defer?.method, 'deferReply');
		assert.equal(defer.options?.flags, MessageFlags.Ephemeral);
		assert.equal(edit?.method, 'editReply');
		assert.match(String(edit.options.content), /^Reminder #42 set for <t:\d+:R>: stretch$/);
	});

	test('user text that contains mentions never pings', async () => {
		const i = new FakeInteraction({ when: '1h', text: '@everyone <@&200000000000000002> meeting' });
		await execute(i, { store: okStore, now: fixedNow });

		const edit = i.calls.at(-1);
		assert.equal(edit?.method, 'editReply');
		assert.deepEqual(edit.options.allowedMentions, { parse: [] });
	});

	test('store failure still answers the deferred interaction', async (t) => {
		t.mock.method(console, 'error', () => {}); // keep test output clean; restored after the test
		const i = new FakeInteraction({ when: '1d', text: 'renew domain' });
		await execute(i, { store: { save: async () => Promise.reject(new Error('db down')) } });

		assert.deepEqual(i.calls.map((c) => c.method), ['deferReply', 'editReply']);
		const edit = i.calls[1];
		assert.equal(edit?.method, 'editReply');
		assert.match(String(edit.options.content), /Could not save/);
	});
});
