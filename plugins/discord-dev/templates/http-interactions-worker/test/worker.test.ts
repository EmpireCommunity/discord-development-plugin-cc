// Contract tests: real Ed25519 signatures from a key pair generated per run, sent straight to the
// Worker's fetch handler. No Discord app, token, network or `wrangler dev` involved.
// Run: npm test   (node --test, Node's built-in TypeScript type stripping)

import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { commands } from '../src/commands.ts';
import worker from '../src/index.ts';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
// The raw 32-byte public key as hex, the format the Developer Portal shows.
const publicKeyHex = Buffer.from(publicKey.export({ format: 'jwk' }).x ?? '', 'base64url').toString('hex');
const otherPrivateKey = generateKeyPairSync('ed25519').privateKey;

// Fixture IDs are obviously fake strings (R16).
const APP_ID = '100000000000000001';
const env = { DISCORD_PUBLIC_KEY: publicKeyHex, DISCORD_APPLICATION_ID: APP_ID } as Env;
const TOKEN = 'interaction-token-placeholder';

function signedRequest(body: unknown, opts: { key?: KeyObject; timestamp?: string; tamper?: boolean } = {}) {
	const raw = JSON.stringify(body);
	const timestamp = opts.timestamp ?? String(Math.floor(Date.now() / 1000));
	const signature = sign(null, Buffer.from(timestamp + raw), opts.key ?? privateKey).toString('hex');
	return new Request('https://worker.example/', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Signature-Ed25519': signature, 'X-Signature-Timestamp': timestamp },
		// Changing even one byte after signing must break verification.
		body: opts.tamper ? `${raw} ` : raw,
	});
}

// Minimal CHAT_INPUT interaction with only the fields the Worker reads.
function slashCommand(name: string, options?: { type: number; name: string; value: string }[]) {
	return {
		id: '100000000000000002',
		application_id: APP_ID,
		type: 2,
		token: TOKEN,
		version: 1,
		data: { id: '100000000000000003', name, type: 1, ...(options ? { options } : {}) },
	};
}

function fakeContext() {
	const background: Promise<unknown>[] = [];
	const ctx = {
		waitUntil: (promise: Promise<unknown>) => void background.push(promise),
		passThroughOnException: () => {},
	} as unknown as ExecutionContext;
	return { ctx, background };
}

async function call(request: Request, e: Env = env) {
	const { ctx, background } = fakeContext();
	const res = await worker.fetch(request as Parameters<typeof worker.fetch>[0], e, ctx);
	return { res, background };
}

/** Replaces global fetch so the background edit is captured instead of reaching Discord. */
function mockDiscord(t: TestContext, status = 200) {
	const calls: { url: string; method: string; body: unknown }[] = [];
	t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(input), method: init?.method ?? 'GET', body: JSON.parse(String(init?.body ?? 'null')) });
		return new Response('{}', { status, headers: { 'Content-Type': 'application/json' } });
	});
	return calls;
}

describe('signature verification', () => {
	test('valid PING gets PONG with a JSON content type', async () => {
		const { res } = await call(signedRequest({ type: 1 }));
		assert.equal(res.status, 200);
		assert.match(res.headers.get('Content-Type') ?? '', /application\/json/);
		assert.deepEqual(await res.json(), { type: 1 });
	});

	test('PING signed by another key gets 401 (no PING shortcut)', async () => {
		const { res } = await call(signedRequest({ type: 1 }, { key: otherPrivateKey }));
		assert.equal(res.status, 401);
	});

	test('body changed after signing gets 401', async () => {
		const { res } = await call(signedRequest({ type: 1 }, { tamper: true }));
		assert.equal(res.status, 401);
	});

	test('timestamp other than the signed one gets 401', async () => {
		const req = signedRequest({ type: 1 }, { timestamp: '1700000000' });
		req.headers.set('X-Signature-Timestamp', '1700000001');
		assert.equal((await call(req)).res.status, 401);
	});

	test('missing or malformed signature headers get 401, never 500', async () => {
		const noHeaders = new Request('https://worker.example/', { method: 'POST', body: '{"type":1}' });
		assert.equal((await call(noHeaders)).res.status, 401);

		const notHex = signedRequest({ type: 1 });
		notHex.headers.set('X-Signature-Ed25519', 'not-hex');
		assert.equal((await call(notHex)).res.status, 401);

		const wrongLength = signedRequest({ type: 1 });
		wrongLength.headers.set('X-Signature-Ed25519', 'ab'.repeat(32)); // 32 bytes instead of 64
		assert.equal((await call(wrongLength)).res.status, 401);
	});

	test('a missing public key is reported as misconfiguration', async (t) => {
		t.mock.method(console, 'error', () => {});
		const { res } = await call(signedRequest({ type: 1 }), { ...env, DISCORD_PUBLIC_KEY: '' });
		assert.equal(res.status, 500);
	});

	test('GET is not an interaction', async () => {
		assert.equal((await call(new Request('https://worker.example/'))).res.status, 200);
		assert.equal((await call(new Request('https://worker.example/x', { method: 'PUT' }))).res.status, 405);
	});
});

describe('commands', () => {
	test('/ping answers inline with type 4', async () => {
		const { res, background } = await call(signedRequest(slashCommand('ping')));
		assert.deepEqual(await res.json(), { type: 4, data: { content: 'Pong!' } });
		assert.equal(background.length, 0);
	});

	test('/echo defers with type 5, then edits @original with mentions disabled', async (t) => {
		const calls = mockDiscord(t);
		const { res, background } = await call(
			signedRequest(slashCommand('echo', [{ type: 3, name: 'text', value: 'hi @everyone' }])),
		);
		assert.deepEqual(await res.json(), { type: 5 });
		assert.equal(background.length, 1);

		await Promise.all(background);
		assert.equal(calls.length, 1);
		assert.equal(calls[0].method, 'PATCH');
		assert.equal(calls[0].url, `https://discord.com/api/v10/webhooks/${APP_ID}/${TOKEN}/messages/@original`);
		assert.deepEqual(calls[0].body, { content: 'You said: hi @everyone', allowed_mentions: { parse: [] } });
	});

	test('/echo logs a failed edit without the token', async (t) => {
		mockDiscord(t, 404);
		const errors = t.mock.method(console, 'error', () => {});
		const { background } = await call(signedRequest(slashCommand('echo', [{ type: 3, name: 'text', value: 'x' }])));
		await Promise.all(background);
		assert.equal(errors.mock.callCount(), 1);
		assert.doesNotMatch(JSON.stringify(errors.mock.calls[0].arguments), new RegExp(TOKEN));
	});

	test('unknown command gets an ephemeral message', async () => {
		const { res } = await call(signedRequest(slashCommand('nope')));
		assert.deepEqual(await res.json(), { type: 4, data: { content: 'Unknown command.', flags: 64 } });
	});

	test('unsupported interaction type gets a deliberate 400', async () => {
		const { res } = await call(signedRequest({ ...slashCommand('x'), type: 3 }));
		assert.equal(res.status, 400);
	});
});

describe('command definitions', () => {
	test('discord.app.json lists the same global commands as src/commands.ts', () => {
		const app = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'discord.app.json'), 'utf8'));
		assert.deepEqual(app.commands.global, commands);
	});
});
