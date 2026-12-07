// Contract tests for interactions-endpoint.ts: real Ed25519 signatures from a key pair generated
// per test run with node:crypto, so the verification path is exercised exactly as in production.
// No Discord application, token or network is involved.
// Run: node --test

import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { describe, test } from 'node:test';
import {
	ApplicationCommandType,
	InteractionResponseType,
	InteractionType,
	MessageFlags,
	type APIInteractionResponseCallbackData,
} from 'discord-api-types/v10';
import { handleInteractionRequest, type EndpointDeps } from './interactions-endpoint.ts';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
// Raw 32-byte public key as hex, the same format the Developer Portal shows.
const publicKeyHex = Buffer.from(publicKey.export({ format: 'jwk' }).x ?? '', 'base64url').toString('hex');
const otherKey = generateKeyPairSync('ed25519').privateKey;

function signedRequest(body: unknown, opts: { key?: KeyObject; timestamp?: string; tamper?: boolean } = {}) {
	const raw = JSON.stringify(body);
	const timestamp = opts.timestamp ?? String(Math.floor(Date.now() / 1000));
	const signature = sign(null, Buffer.from(timestamp + raw), opts.key ?? privateKey).toString('hex');
	return new Request('http://localhost/interactions', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Signature-Ed25519': signature, 'X-Signature-Timestamp': timestamp },
		// Tampering after signing must break verification.
		body: opts.tamper ? raw.replace('"type":1', '"type":1 ') : raw,
	});
}

// Minimal slash command payload: only the fields this handler reads, plus required basics.
function slashCommand(name: string) {
	return {
		id: '300000000000000003',
		application_id: '300000000000000004',
		type: InteractionType.ApplicationCommand,
		token: 'interaction-token-placeholder',
		version: 1,
		data: { id: '300000000000000005', name, type: ApplicationCommandType.ChatInput },
	};
}

function makeDeps(overrides: Partial<EndpointDeps> = {}) {
	const background: Promise<unknown>[] = [];
	// The slow command waits on a gate the test opens, so no test depends on wall-clock timing.
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	const edits: APIInteractionResponseCallbackData[] = [];
	const deps: EndpointDeps = {
		publicKeyHex,
		commands: {
			fast: async () => ({ content: 'done' }),
			slow: async () => {
				await gate;
				return { content: 'slow done' };
			},
			broken: async () => {
				throw new Error('boom');
			},
		},
		waitUntil: (p) => void background.push(p),
		editOriginal: async (_interaction, data) => void edits.push(data),
		deferAfterMs: 20, // shrink the 2 s budget so the test stays fast
		...overrides,
	};
	return { deps, background, edits, release };
}

describe('signature verification', () => {
	test('valid PING gets PONG with a JSON content type', async () => {
		const res = await handleInteractionRequest(signedRequest({ type: InteractionType.Ping }), makeDeps().deps);
		assert.equal(res.status, 200);
		assert.match(res.headers.get('Content-Type') ?? '', /application\/json/);
		assert.deepEqual(await res.json(), { type: InteractionResponseType.Pong });
	});

	test('PING signed by another key is rejected with 401 (no PING shortcut)', async () => {
		const res = await handleInteractionRequest(signedRequest({ type: 1 }, { key: otherKey }), makeDeps().deps);
		assert.equal(res.status, 401);
	});

	test('body changed after signing is rejected with 401', async () => {
		const res = await handleInteractionRequest(signedRequest({ type: 1 }, { tamper: true }), makeDeps().deps);
		assert.equal(res.status, 401);
	});

	test('different timestamp than the one signed is rejected with 401', async () => {
		const req = signedRequest({ type: 1 }, { timestamp: '1700000000' });
		req.headers.set('X-Signature-Timestamp', '1700000001');
		assert.equal((await handleInteractionRequest(req, makeDeps().deps)).status, 401);
	});

	test('missing or malformed headers are 401, never 500', async () => {
		const noHeaders = new Request('http://localhost/interactions', { method: 'POST', body: '{"type":1}' });
		assert.equal((await handleInteractionRequest(noHeaders, makeDeps().deps)).status, 401);

		const badHex = signedRequest({ type: 1 });
		badHex.headers.set('X-Signature-Ed25519', 'not-hex');
		assert.equal((await handleInteractionRequest(badHex, makeDeps().deps)).status, 401);

		const wrongLength = signedRequest({ type: 1 });
		wrongLength.headers.set('X-Signature-Ed25519', 'ab'.repeat(32)); // 32 bytes instead of 64
		assert.equal((await handleInteractionRequest(wrongLength, makeDeps().deps)).status, 401);
	});
});

describe('responses and the 3 s deadline', () => {
	test('fast command answers inline with type 4', async () => {
		const res = await handleInteractionRequest(signedRequest(slashCommand('fast')), makeDeps().deps);
		assert.deepEqual(await res.json(), {
			type: InteractionResponseType.ChannelMessageWithSource,
			data: { content: 'done' },
		});
	});

	test('slow command is deferred (type 5) and @original is edited afterwards', async () => {
		const { deps, background, edits, release } = makeDeps();
		const res = await handleInteractionRequest(signedRequest(slashCommand('slow')), deps);
		// The gate is still closed: the response cannot have waited for the work.
		assert.deepEqual(await res.json(), { type: InteractionResponseType.DeferredChannelMessageWithSource });
		assert.deepEqual(edits, []);

		release();
		await Promise.all(background);
		assert.deepEqual(edits, [{ content: 'slow done' }]);
	});

	test('a throwing handler still produces a response, not a 500', async (t) => {
		t.mock.method(console, 'error', () => {});
		const res = await handleInteractionRequest(signedRequest(slashCommand('broken')), makeDeps().deps);
		assert.equal(res.status, 200);
		const body = (await res.json()) as { type: number; data: { flags?: number } };
		assert.equal(body.type, InteractionResponseType.ChannelMessageWithSource);
		assert.equal(body.data.flags, MessageFlags.Ephemeral);
	});

	test('unsupported interaction type gets a deliberate 400, not an exception', async () => {
		const component = { ...slashCommand('x'), type: InteractionType.MessageComponent };
		const res = await handleInteractionRequest(signedRequest(component), makeDeps().deps);
		assert.equal(res.status, 400);
	});

	test('unknown command gets an ephemeral message', async () => {
		const res = await handleInteractionRequest(signedRequest(slashCommand('nope')), makeDeps().deps);
		const body = (await res.json()) as { data: { flags?: number } };
		assert.equal(body.data.flags, MessageFlags.Ephemeral);
	});
});
