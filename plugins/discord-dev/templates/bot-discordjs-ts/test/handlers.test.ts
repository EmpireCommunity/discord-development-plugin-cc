// Handler tests with Node's built-in runner: no token, no network, no Client.
// Each handler depends on a narrow interface, so a small typed fake is enough (discord-testing skill).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
	DiscordjsErrorCodes,
	MessageFlags,
	type APIButtonComponentWithCustomId,
	type InteractionEditReplyOptions,
	type InteractionReplyOptions,
	type InteractionUpdateOptions,
} from 'discord.js';
import counterCommand from '../src/commands/counter.ts';
import ping, { formatPing } from '../src/commands/ping.ts';
import counterButton, { COUNTER_PREFIX, MAX_COUNT, counterCustomId, counterRow, parseCounterArgs } from '../src/components/counter.ts';
import { replyWithError } from '../src/events/interaction-create.ts';
import { splitCustomId } from '../src/structures.ts';

const OWNER = '100000000000000001';
const OTHER = '100000000000000002';

type Call =
	| { method: 'reply' | 'followUp'; options: InteractionReplyOptions }
	| { method: 'editReply'; options: InteractionEditReplyOptions }
	| { method: 'update'; options: InteractionUpdateOptions };

// Same `code` as the library's errors (DiscordjsError has no public constructor).
const libraryError = (code: DiscordjsErrorCodes) => Object.assign(new Error(code), { code });

/** Records calls and enforces discord.js's response rules (InteractionResponses.js). */
class FakeInteraction {
	readonly calls: Call[] = [];
	readonly user: { readonly id: string };
	readonly client = { ws: { ping: 42 } };
	deferred = false;
	replied = false;

	constructor(userId = OWNER) {
		this.user = { id: userId };
	}

	private initialResponse(): void {
		if (this.deferred || this.replied) throw libraryError(DiscordjsErrorCodes.InteractionAlreadyReplied);
		this.replied = true;
	}

	async reply(options: InteractionReplyOptions): Promise<void> {
		this.initialResponse();
		this.calls.push({ method: 'reply', options });
	}

	async update(options: InteractionUpdateOptions): Promise<void> {
		this.initialResponse();
		this.calls.push({ method: 'update', options });
	}

	async editReply(options: InteractionEditReplyOptions): Promise<void> {
		if (!this.deferred && !this.replied) throw libraryError(DiscordjsErrorCodes.InteractionNotReplied);
		this.calls.push({ method: 'editReply', options });
	}

	async followUp(options: InteractionReplyOptions): Promise<void> {
		if (!this.deferred && !this.replied) throw libraryError(DiscordjsErrorCodes.InteractionNotReplied);
		this.calls.push({ method: 'followUp', options });
	}
}

function onlyCall(fake: FakeInteraction): Call {
	assert.equal(fake.calls.length, 1, `expected one response, got ${fake.calls.map((c) => c.method).join(', ')}`);
	return fake.calls[0]!;
}

/** The single button of the first action row, as raw API JSON. */
function firstButton(options: InteractionReplyOptions | InteractionUpdateOptions): APIButtonComponentWithCustomId {
	const [row] = options.components ?? [];
	assert.ok(row && 'toJSON' in row, 'expected an ActionRowBuilder');
	const json = row.toJSON() as { components: APIButtonComponentWithCustomId[] };
	assert.equal(json.components.length, 1);
	return json.components[0]!;
}

describe('custom_id codec (pure logic)', () => {
	test('round trip', () => {
		const { prefix, args } = splitCustomId(counterCustomId(OWNER, 7));
		assert.equal(prefix, COUNTER_PREFIX);
		assert.deepEqual(parseCounterArgs(args), { ownerId: OWNER, count: 7 });
	});

	test('fits the 100-character limit at its largest', () => {
		assert.ok(counterCustomId('1'.repeat(20), MAX_COUNT).length <= 100);
	});

	test('rejects malformed or out-of-range ids', () => {
		for (const args of [[], [OWNER], [OWNER, '-1'], [OWNER, '1.5'], ['abc', '1'], ['123', '1'], [OWNER, '1', 'x'], [OWNER, '1234567']]) {
			assert.equal(parseCounterArgs(args), null, args.join(':'));
		}
	});
});

describe('/ping', () => {
	test('one ephemeral reply with the heartbeat', async () => {
		const fake = new FakeInteraction();
		await ping.execute(fake);
		const call = onlyCall(fake);
		assert.equal(call.method, 'reply');
		assert.equal(call.options.flags, MessageFlags.Ephemeral);
		assert.equal(call.options.content, 'Pong! Gateway heartbeat: 42 ms.');
	});

	test('before the first heartbeat', () => {
		assert.equal(formatPing(-1), 'Pong! Heartbeat not measured yet.');
	});
});

describe('/counter', () => {
	test('posts a public message with a button owned by the caller', async () => {
		const fake = new FakeInteraction(OWNER);
		await counterCommand.execute(fake);
		const call = onlyCall(fake);
		assert.equal(call.method, 'reply');
		assert.equal(call.options.flags, undefined);
		assert.equal(firstButton(call.options).custom_id, counterCustomId(OWNER, 0));
	});
});

describe('counter button', () => {
	test('owner click updates the message with count + 1', async () => {
		const fake = new FakeInteraction(OWNER);
		await counterButton.execute(fake, [OWNER, '4']);
		const call = onlyCall(fake);
		assert.equal(call.method, 'update');
		const button = firstButton(call.options);
		assert.equal(button.custom_id, counterCustomId(OWNER, 5));
		assert.equal(button.label, 'Count: 5');
	});

	test('someone else gets an ephemeral refusal and the message is unchanged', async () => {
		const fake = new FakeInteraction(OTHER);
		await counterButton.execute(fake, [OWNER, '4']);
		const call = onlyCall(fake);
		assert.equal(call.method, 'reply');
		assert.equal(call.options.flags, MessageFlags.Ephemeral);
	});

	test('a malformed custom_id gets an ephemeral answer, not a failed interaction', async () => {
		const fake = new FakeInteraction(OWNER);
		await counterButton.execute(fake, ['not-a-snowflake', 'x']);
		const call = onlyCall(fake);
		assert.equal(call.method, 'reply');
		assert.equal(call.options.flags, MessageFlags.Ephemeral);
	});

	test('the button is disabled at the maximum', () => {
		const json = counterRow(OWNER, MAX_COUNT).toJSON();
		assert.equal(json.components[0]?.disabled, true);
	});
});

describe('replyWithError', () => {
	test('not answered yet: ephemeral reply without pings', async () => {
		const fake = new FakeInteraction();
		await replyWithError(fake, 'boom');
		const call = onlyCall(fake);
		assert.equal(call.method, 'reply');
		assert.equal(call.options.flags, MessageFlags.Ephemeral);
		assert.deepEqual(call.options.allowedMentions, { parse: [] });
	});

	test('deferred: edits the loading message', async () => {
		const fake = new FakeInteraction();
		fake.deferred = true;
		await replyWithError(fake, 'boom');
		assert.equal(onlyCall(fake).method, 'editReply');
	});

	test('already replied: ephemeral follow-up', async () => {
		const fake = new FakeInteraction();
		fake.replied = true;
		await replyWithError(fake, 'boom');
		const call = onlyCall(fake);
		assert.equal(call.method, 'followUp');
		assert.equal(call.options.flags, MessageFlags.Ephemeral);
	});

	test('never throws, even when Discord rejects the reply', async (t) => {
		t.mock.method(console, 'error', () => {}); // expected log; restored after the test
		const fake = new FakeInteraction();
		fake.reply = async () => Promise.reject(new Error('Unknown interaction'));
		await assert.doesNotReject(replyWithError(fake, 'boom'));
	});
});
