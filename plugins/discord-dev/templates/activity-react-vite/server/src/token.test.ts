// Tests for the token exchange with a mocked fetch: no Discord app, secret or network involved.
// Run: npm test   (node --test, Node's built-in TypeScript type stripping)

import assert from 'node:assert/strict';
import { describe, test, type TestContext } from 'node:test';
import { exchangeToken, type TokenConfig } from './token.ts';

const CLIENT_ID = '100000000000000001'; // obviously fake IDs (R16)
const SECRET = 'test-client-secret';
const ACCESS_TOKEN = 'test-access-token';
const USER_ID = '100000000000000002';
const INSTANCE_ID = 'i-100000000000000003-gc-100000000000000004-100000000000000005';

interface Call {
	url: string;
	init: RequestInit;
}

type Route = (call: Call) => Response;

/** A fake fetch that records calls and answers from a list of routes, in order. */
function fakeFetch(routes: Route[]) {
	const calls: Call[] = [];
	const fn = (async (input: string | URL | Request, init: RequestInit = {}) => {
		const call = { url: String(input), init };
		calls.push(call);
		const route = routes[calls.length - 1];
		if (!route) throw new Error(`unexpected request to ${call.url}`);
		return route(call);
	}) as typeof fetch;
	return { fn, calls };
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const tokenOk: Route = () =>
	json({ access_token: ACCESS_TOKEN, token_type: 'Bearer', expires_in: 604800, refresh_token: 'r', scope: 'identify' });

function config(fetch: typeof globalThis.fetch, extra: Partial<TokenConfig> = {}): TokenConfig {
	return { clientId: CLIENT_ID, clientSecret: SECRET, fetch, ...extra };
}

/** Silences and captures console.error so tests can assert that nothing secret was logged. */
function captureErrors(t: TestContext) {
	return t.mock.method(console, 'error', () => {});
}

describe('input validation', () => {
	for (const [label, input] of [
		['null body', null],
		['missing code', {}],
		['empty code', { code: '' }],
		['non-string code', { code: 123 }],
		['oversized code', { code: 'x'.repeat(257) }],
		['bad instance_id', { code: 'abc', instance_id: 42 }],
	] as const) {
		test(`${label} is rejected with 400 before any request`, async () => {
			const { fn, calls } = fakeFetch([]);
			const result = await exchangeToken(input, config(fn));
			assert.equal(result.status, 400);
			assert.equal(calls.length, 0);
		});
	}
});

describe('code exchange', () => {
	test('posts a form-encoded authorization_code grant and returns only the access token', async () => {
		const { fn, calls } = fakeFetch([tokenOk]);
		const result = await exchangeToken({ code: 'the-code' }, config(fn));

		assert.deepEqual(result, { status: 200, body: { access_token: ACCESS_TOKEN } });
		assert.equal(calls.length, 1);
		assert.equal(calls[0].url, 'https://discord.com/api/oauth2/token');
		assert.equal(calls[0].init.method, 'POST');
		const headers = new Headers(calls[0].init.headers);
		assert.equal(headers.get('Content-Type'), 'application/x-www-form-urlencoded');
		assert.match(headers.get('User-Agent') ?? '', /^DiscordBot \(/);
		const form = new URLSearchParams(String(calls[0].init.body));
		assert.deepEqual(Object.fromEntries(form), {
			client_id: CLIENT_ID,
			client_secret: SECRET,
			grant_type: 'authorization_code',
			code: 'the-code',
		});
	});

	test('a code Discord rejects becomes 400 invalid_code, and nothing secret is logged', async (t) => {
		const errors = captureErrors(t);
		const { fn } = fakeFetch([() => json({ error: 'invalid_grant' }, 400)]);
		const result = await exchangeToken({ code: 'used-code' }, config(fn));

		assert.deepEqual(result, { status: 400, body: { error: 'invalid_code' } });
		const logged = JSON.stringify(errors.mock.calls.map((c) => c.arguments));
		assert.doesNotMatch(logged, /used-code|test-client-secret/);
	});

	test('a Discord outage or a network error becomes 502', async (t) => {
		captureErrors(t);
		const outage = fakeFetch([() => json({}, 503)]);
		assert.equal((await exchangeToken({ code: 'c' }, config(outage.fn))).status, 502);

		const network = fakeFetch([() => {
			throw new TypeError('fetch failed');
		}]);
		assert.equal((await exchangeToken({ code: 'c' }, config(network.fn))).status, 502);
	});
});

describe('instance check (bot token configured)', () => {
	const withBot = (fn: typeof fetch) => config(fn, { botToken: 'test-bot-token' });

	test('requires instance_id', async () => {
		const { fn, calls } = fakeFetch([]);
		assert.equal((await exchangeToken({ code: 'c' }, withBot(fn))).status, 400);
		assert.equal(calls.length, 0);
	});

	test('a connected user gets the token; identity comes from /users/@me', async () => {
		const { fn, calls } = fakeFetch([tokenOk, () => json({ id: USER_ID }), () => json({ users: [USER_ID] })]);
		const result = await exchangeToken({ code: 'c', instance_id: INSTANCE_ID }, withBot(fn));

		assert.deepEqual(result, { status: 200, body: { access_token: ACCESS_TOKEN } });
		assert.equal(calls[1].url, 'https://discord.com/api/v10/users/@me');
		assert.equal(new Headers(calls[1].init.headers).get('Authorization'), `Bearer ${ACCESS_TOKEN}`);
		assert.equal(calls[2].url, `https://discord.com/api/v10/applications/${CLIENT_ID}/activity-instances/${INSTANCE_ID}`);
		assert.equal(new Headers(calls[2].init.headers).get('Authorization'), 'Bot test-bot-token');
	});

	test('a user who is not in the instance gets 403', async () => {
		const { fn } = fakeFetch([tokenOk, () => json({ id: USER_ID }), () => json({ users: ['100000000000000009'] })]);
		const result = await exchangeToken({ code: 'c', instance_id: INSTANCE_ID }, withBot(fn));
		assert.deepEqual(result, { status: 403, body: { error: 'not_in_instance' } });
	});

	test('an inactive instance (404) gets 403', async () => {
		const { fn } = fakeFetch([tokenOk, () => json({ id: USER_ID }), () => json({ message: 'Unknown' }, 404)]);
		const result = await exchangeToken({ code: 'c', instance_id: INSTANCE_ID }, withBot(fn));
		assert.equal(result.status, 403);
	});
});
