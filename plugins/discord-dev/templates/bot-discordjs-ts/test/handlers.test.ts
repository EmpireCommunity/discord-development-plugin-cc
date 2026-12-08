// Handler tests with Node's built-in runner: no token, no network, no Client.
// Each handler depends on a narrow interface, so a small typed fake is enough (discord-testing skill).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
	ApplicationCommandType,
	ComponentType,
	DiscordjsErrorCodes,
	MessageFlags,
	type APIButtonComponentWithCustomId,
	type InteractionEditReplyOptions,
	type InteractionReplyOptions,
	type InteractionUpdateOptions,
	type ModalBuilder,
} from 'discord.js';
import accountAge, { formatAccountAge } from '../src/context-menus/account-age.ts';
import counterCommand from '../src/commands/counter.ts';
import feedbackCommand from '../src/commands/feedback.ts';
import feedbackModalHandler, { FEEDBACK_PREFIX, MESSAGE_INPUT } from '../src/modals/feedback.ts';
import ping, { formatPing } from '../src/commands/ping.ts';
import counterButton, { COUNTER_PREFIX, MAX_COUNT, counterCustomId, counterRow, parseCounterArgs } from '../src/components/counter.ts';
import interactionCreate, { replyWithError } from '../src/events/interaction-create.ts';
import { contextMenuKey, contextMenus, modals, splitCustomId } from '../src/structures.ts';

const OWNER = '100000000000000001';
const OTHER = '100000000000000002';

type Call =
	| { method: 'reply' | 'followUp'; options: InteractionReplyOptions }
	| { method: 'editReply'; options: InteractionEditReplyOptions }
	| { method: 'update'; options: InteractionUpdateOptions }
	| { method: 'showModal'; options: ModalBuilder };

// Same `code` as the library's errors (DiscordjsError has no public constructor).
const libraryError = (code: DiscordjsErrorCodes) => Object.assign(new Error(code), { code });

/** Records calls and enforces discord.js's response rules (InteractionResponses.js). */
class FakeInteraction {
	readonly calls: Call[] = [];
	readonly user: { readonly id: string };
	readonly client = { ws: { ping: 42 } };
	readonly id = '200000000000000001';
	deferred = false;
	replied = false;
	/** Context menu target and modal fields, set by the tests that need them. */
	targetId = OTHER;
	textInputs = new Map<string, string>();
	readonly fields = { getTextInputValue: (customId: string) => this.textInputs.get(customId) ?? '' };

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

	/** A modal can only be the first response (InteractionResponses.js). */
	async showModal(options: ModalBuilder): Promise<void> {
		if (this.deferred || this.replied) throw libraryError(DiscordjsErrorCodes.InteractionAlreadyReplied);
		this.calls.push({ method: 'showModal', options });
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

/** The single response, which must be a reply or a follow-up. */
function onlyReply(fake: FakeInteraction): InteractionReplyOptions {
	const call = onlyCall(fake);
	assert.ok(call.method === 'reply' || call.method === 'followUp', `expected a reply, got ${call.method}`);
	return call.options;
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

describe('/feedback and its modal', () => {
	test('the command answers with the modal, as its first response', async () => {
		const fake = new FakeInteraction();
		await feedbackCommand.execute(fake);
		const call = onlyCall(fake);
		assert.equal(call.method, 'showModal');
		const modal = (call.options as ModalBuilder).toJSON();
		assert.equal(modal.custom_id, FEEDBACK_PREFIX);
		assert.ok(modal.title.length <= 45);
		// One Label wrapping a required paragraph text input.
		const [label] = modal.components;
		assert.equal(label?.type, ComponentType.Label);
		assert.ok(label && 'component' in label && label.component.type === ComponentType.TextInput && label.component.custom_id === MESSAGE_INPUT);
	});

	test('submit: ephemeral thanks, without echoing the text', async () => {
		const fake = new FakeInteraction();
		fake.textInputs.set(MESSAGE_INPUT, '  The bot is great  ');
		await feedbackModalHandler.execute(fake);
		const call = onlyCall(fake);
		assert.equal(call.method, 'reply');
		assert.equal(call.options.flags, MessageFlags.Ephemeral);
		assert.match(String(call.options.content), /16 characters/);
		assert.ok(!String(call.options.content).includes('great'));
	});

	test('submit with only spaces: ephemeral notice', async () => {
		const fake = new FakeInteraction();
		fake.textInputs.set(MESSAGE_INPUT, '   ');
		await feedbackModalHandler.execute(fake);
		assert.match(String(onlyReply(fake).content), /empty/);
	});
});

describe('Account age (user context menu)', () => {
	test('reads the creation time from the snowflake', () => {
		// 175928847299117063 is the example snowflake on Discord's reference page: 2016-04-30 11:18:25.796 UTC.
		assert.equal(
			formatAccountAge('175928847299117063'),
			'<@175928847299117063> created their account <t:1462015105:F> (<t:1462015105:R>).',
		);
	});

	test('answers ephemerally about the target, not the caller', async () => {
		const fake = new FakeInteraction(OWNER);
		fake.targetId = OTHER;
		await accountAge.execute(fake);
		const call = onlyCall(fake);
		assert.equal(call.method, 'reply');
		assert.equal(call.options.flags, MessageFlags.Ephemeral);
		assert.ok(String(call.options.content).startsWith(`<@${OTHER}>`));
	});
});

describe('interactionCreate routing', () => {
	/** A fake that only answers the type guards the dispatcher asks about. */
	function routed(kind: 'contextMenu' | 'modal', extra: Record<string, unknown>) {
		const fake = Object.assign(new FakeInteraction(), extra, {
			isAutocomplete: () => false,
			isChatInputCommand: () => false,
			isContextMenuCommand: () => kind === 'contextMenu',
			isMessageComponent: () => false,
			isModalSubmit: () => kind === 'modal',
		});
		return fake;
	}

	test('a user command reaches its context menu handler by type and name', async (t) => {
		const execute = t.mock.fn(async () => {});
		const key = contextMenuKey(ApplicationCommandType.User, 'Routing test');
		contextMenus.set(key, { data: { name: 'Routing test', type: ApplicationCommandType.User }, execute });
		t.after(() => contextMenus.delete(key));
		await interactionCreate.execute(routed('contextMenu', { commandType: ApplicationCommandType.User, commandName: 'Routing test' }) as never);
		assert.equal(execute.mock.callCount(), 1);
	});

	test('a message command with the same name does not reach the user handler', async (t) => {
		t.mock.method(console, 'warn', () => {});
		const key = contextMenuKey(ApplicationCommandType.User, 'Routing test');
		const execute = t.mock.fn(async () => {});
		contextMenus.set(key, { data: { name: 'Routing test', type: ApplicationCommandType.User }, execute });
		t.after(() => contextMenus.delete(key));
		const fake = routed('contextMenu', { commandType: ApplicationCommandType.Message, commandName: 'Routing test' });
		await interactionCreate.execute(fake as never);
		assert.equal(execute.mock.callCount(), 0);
		assert.equal(onlyReply(fake).flags, MessageFlags.Ephemeral);
	});

	test('a modal submit reaches its handler by custom_id prefix, with the args', async (t) => {
		const execute = t.mock.fn(async (_interaction: unknown, _args: string[]) => {});
		modals.set('routing:v1', { prefix: 'routing:v1', execute });
		t.after(() => modals.delete('routing:v1'));
		await interactionCreate.execute(routed('modal', { customId: 'routing:v1:abc' }) as never);
		assert.equal(execute.mock.callCount(), 1);
		assert.deepEqual(execute.mock.calls[0]?.arguments[1], ['abc']);
	});

	test('an unknown modal gets an ephemeral answer, not a failed interaction', async (t) => {
		t.mock.method(console, 'warn', () => {});
		const fake = routed('modal', { customId: 'gone:v9' });
		await interactionCreate.execute(fake as never);
		const call = onlyCall(fake);
		assert.equal(call.method, 'reply');
		assert.equal(call.options.flags, MessageFlags.Ephemeral);
	});

	test('a failing modal handler still answers the user', async (t) => {
		t.mock.method(console, 'error', () => {});
		modals.set('broken:v1', { prefix: 'broken:v1', execute: async () => Promise.reject(new Error('boom')) });
		t.after(() => modals.delete('broken:v1'));
		const fake = routed('modal', { customId: 'broken:v1' });
		await interactionCreate.execute(fake as never);
		assert.match(String(onlyReply(fake).content), /form/);
	});
});
