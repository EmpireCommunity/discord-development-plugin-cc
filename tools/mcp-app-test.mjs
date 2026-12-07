#!/usr/bin/env node
// Tests for the discord MCP server's application toolset (plugins/discord-dev/mcp/discord/lib/app-tools.mjs).
// No real token or network: handlers get a context whose http() is an in-memory fake Discord API.
// The last tests spawn server.mjs without a token and talk MCP over stdio.
//
// Usage: node tools/mcp-app-test.mjs   (set MCP_APP_TEST_PRINT=1 to print every tool's text output)

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const serverDir = join(root, 'plugins/discord-dev/mcp/discord');
const work = mkdtempSync(join(tmpdir(), 'discord-dev-app-test-'));
after(() => rmSync(work, { recursive: true, force: true }));

// A token-shaped value generated at runtime (no credential-shaped literal in the repo).
const TOKEN = `${randomBytes(18).toString('base64url')}.${randomBytes(4).toString('base64url').slice(0, 6)}.${randomBytes(27).toString('base64url')}`;
process.env.CLAUDE_PLUGIN_OPTION_BOT_TOKEN = TOKEN;
process.env.DISCORD_DEV_DATA_DIR = join(work, 'data');

const load = (rel) => import(pathToFileURL(join(serverDir, rel)).href);
const { createContext, ToolError, USER_AGENT } = await load('lib/context.mjs');
const { tools } = await load('lib/app-tools.mjs');
const { createRest } = await load('lib/discord-rest.mjs');

// ---------- fixtures ----------
const APP_ID = '111111111111111111';
const GUILD_ID = '222222222222222222';
const USER_ID = '333333333333333333';
const SKU_ID = '444444444444444444';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]);
const assets = join(work, 'assets');
mkdirSync(join(assets, 'emojis'), { recursive: true });
writeFileSync(join(assets, 'icon.png'), PNG);
writeFileSync(join(assets, 'avatar.png'), PNG);
writeFileSync(join(assets, 'emojis/check.png'), PNG);
writeFileSync(join(assets, 'emojis/star.png'), Buffer.concat([PNG, Buffer.from('star')]));
writeFileSync(join(assets, 'big.png'), Buffer.concat([PNG, Buffer.alloc(300 * 1024)]));
writeFileSync(join(assets, 'notes.png'), 'this is text, not an image');

// ---------- fake Discord API ----------
function makeFakeApi() {
	const state = {
		app: {
			id: APP_ID,
			name: 'Study Buddy',
			description: 'old description',
			icon: null,
			cover_image: null,
			verify_key: 'ab'.repeat(32),
			bot_public: true,
			bot_require_code_grant: false,
			flags: (1 << 13) | (1 << 23),
			flags_new: String((1 << 13) | (1 << 23)),
			tags: ['utility'],
			redirect_uris: ['https://old.example.com/cb'],
			interactions_endpoint_url: null,
			role_connections_verification_url: null,
			event_webhooks_url: null,
			event_webhooks_status: 1,
			install_params: { scopes: ['applications.commands', 'bot'], permissions: '2048' },
			integration_types_config: {
				0: { oauth2_install_params: { scopes: ['applications.commands', 'bot'], permissions: '2048' } },
				1: { oauth2_install_params: { scopes: ['applications.commands'], permissions: '0' } },
			},
			owner: { id: USER_ID, username: 'owner' },
			approximate_guild_count: 3,
		},
		user: { id: APP_ID, username: 'Study Buddy', avatar: null, banner: null, bot: true, email: null },
		global: [
			{
				id: '500000000000000001',
				application_id: APP_ID,
				version: '600000000000000001',
				type: 1,
				name: 'poll',
				description: 'Create a quick poll',
				default_member_permissions: null,
				dm_permission: true,
				nsfw: false,
				integration_types: [1, 0],
				contexts: [2, 0, 1],
				name_localizations: null,
				description_localizations: null,
				options: [{ type: 3, name: 'question', description: 'What to ask', required: true, max_length: 300, name_localizations: null, description_localizations: null }],
			},
			{ id: '500000000000000002', application_id: APP_ID, version: '1', type: 1, name: 'old', description: 'Old command', dm_permission: true, nsfw: false, integration_types: [0], contexts: null },
		],
		guild: [],
		emojis: [{ id: '700000000000000001', name: 'legacy', animated: false }],
		metadata: [{ type: 7, key: 'verified', name: 'Verified', description: 'Has verified' }],
		skus: [{ id: SKU_ID, type: 5, name: 'Premium', slug: 'premium', flags: (1 << 2) | (1 << 8), application_id: APP_ID }],
		entitlements: new Map(),
	};
	const requests = [];
	const queue = []; // injected responses: { match(req) → bool, status, body, headers }
	let nextId = 800000000000000000n;

	const reply = (status, body, headers = {}) =>
		new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

	async function http(url, init = {}) {
		const u = new URL(url);
		const req = { method: init.method ?? 'GET', url, host: u.host, path: u.pathname.replace('/api/v10', ''), query: Object.fromEntries(u.searchParams), headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined };
		requests.push(req);
		const injected = queue.findIndex((q) => q.match(req));
		if (injected >= 0) {
			const [q] = queue.splice(injected, 1);
			return reply(q.status, q.body, q.headers);
		}
		assert.match(req.headers['User-Agent'], /^DiscordBot \(https:\/\/[^,]+, [\d.]+\)$/);
		if (req.headers.Authorization !== `Bot ${TOKEN}`) return reply(401, { message: '401: Unauthorized', code: 0 });
		const { method, path } = req;
		const appBase = `/applications/${APP_ID}`;
		if (method === 'GET' && path === '/applications/@me') return reply(200, state.app);
		if (method === 'PATCH' && path === '/applications/@me') {
			const body = { ...req.body };
			if (typeof body.icon === 'string') body.icon = `iconhash${requests.length}`;
			if (typeof body.cover_image === 'string') body.cover_image = `coverhash${requests.length}`;
			Object.assign(state.app, body);
			return reply(200, state.app);
		}
		if (method === 'GET' && path === '/users/@me') return reply(200, state.user);
		if (method === 'PATCH' && path === '/users/@me') {
			const body = { ...req.body };
			if (typeof body.avatar === 'string') body.avatar = `avatarhash${requests.length}`;
			Object.assign(state.user, body);
			return reply(200, state.user);
		}
		const listFor = (p) => (p === `${appBase}/commands` ? 'global' : p === `${appBase}/guilds/${GUILD_ID}/commands` ? 'guild' : undefined);
		if (listFor(path)) {
			const key = listFor(path);
			if (method === 'GET') return reply(200, state[key]);
			if (method === 'PUT') {
				state[key] = req.body.map((c, i) => ({ id: `90000000000000000${i}`, application_id: APP_ID, version: '1', ...c }));
				return reply(200, state[key]);
			}
		}
		if (path === `${appBase}/emojis`) {
			if (method === 'GET') return reply(200, { items: state.emojis });
			if (method === 'POST') {
				const emoji = { id: String(nextId++), name: req.body.name, animated: false };
				state.emojis.push(emoji);
				return reply(201, emoji);
			}
		}
		const emojiMatch = path.match(new RegExp(`^${appBase}/emojis/(\\d+)$`));
		if (emojiMatch && method === 'DELETE') {
			state.emojis = state.emojis.filter((e) => e.id !== emojiMatch[1]);
			return reply(204);
		}
		if (path === `${appBase}/role-connections/metadata`) {
			if (method === 'GET') return reply(200, state.metadata);
			if (method === 'PUT') {
				state.metadata = req.body;
				return reply(200, state.metadata);
			}
		}
		if (method === 'GET' && path === `${appBase}/skus`) return reply(200, state.skus);
		if (method === 'POST' && path === `${appBase}/entitlements`) {
			const ent = { id: String(nextId++), sku_id: req.body.sku_id, application_id: APP_ID, type: 4, deleted: false, ...(req.body.owner_type === 1 ? { guild_id: req.body.owner_id } : { user_id: req.body.owner_id }) };
			state.entitlements.set(ent.id, ent);
			return reply(200, ent);
		}
		const entMatch = path.match(new RegExp(`^${appBase}/entitlements/(\\d+)$`));
		if (entMatch) {
			const ent = state.entitlements.get(entMatch[1]);
			if (!ent) return reply(404, { message: 'Unknown Entitlement', code: 10075 });
			if (method === 'GET') return reply(200, ent);
			if (method === 'DELETE') {
				state.entitlements.delete(entMatch[1]);
				return reply(204);
			}
		}
		// Test server: GUILD_ID with @everyone (no perms) and a role granting SEND_MESSAGES | VIEW_CHANNEL.
		if (method === 'GET' && path === `/guilds/${GUILD_ID}`) return reply(200, state.testGuild);
		if (method === 'GET' && path === `/guilds/${GUILD_ID}/members/${APP_ID}`) return reply(200, { user: state.user, roles: ['910000000000000001'] });
		if (method === 'GET' && path === `/guilds/${GUILD_ID}/channels`) return reply(200, state.channels.filter((c) => c.guild_id === GUILD_ID));
		const chanMatch = path.match(/^\/channels\/(\d+)(\/messages)?(?:\/(\d+))?$/);
		if (chanMatch) {
			const channel = state.channels.find((c) => c.id === chanMatch[1]);
			if (!channel) return reply(404, { message: 'Unknown Channel', code: 10003 });
			if (!chanMatch[2] && method === 'GET') return reply(200, channel);
			const list = (state.messages[channel.id] ??= []);
			if (chanMatch[2] && !chanMatch[3] && method === 'POST') {
				const msg = { id: String(nextId++), channel_id: channel.id, author: state.user, content: req.body.content ?? '', embeds: req.body.embeds ?? [], components: req.body.components ?? [], flags: req.body.flags ?? 0, timestamp: '2026-12-07T00:00:00.000Z' };
				list.unshift(msg);
				return reply(200, msg);
			}
			if (chanMatch[2] && !chanMatch[3] && method === 'GET') return reply(200, list.slice(0, Number(req.query.limit ?? 50)));
			const msg = list.find((m) => m.id === chanMatch[3]);
			if (chanMatch[3] && !msg) return reply(404, { message: 'Unknown Message', code: 10008 });
			if (chanMatch[3] && method === 'GET') return reply(200, msg);
			if (chanMatch[3] && method === 'DELETE') {
				state.messages[channel.id] = list.filter((m) => m.id !== msg.id);
				return reply(204);
			}
		}
		return reply(404, { message: `fake: no route ${method} ${path}`, code: 0 });
	}
	state.testGuild = {
		id: GUILD_ID,
		name: 'Plugin Test Server',
		roles: [
			{ id: GUILD_ID, name: '@everyone', permissions: '0' },
			{ id: '910000000000000001', name: 'Bot role', permissions: String((1 << 10) | (1 << 11)) },
		],
	};
	state.channels = [
		{ id: '920000000000000001', guild_id: GUILD_ID, type: 0, name: 'bot-tests', position: 1, flags: 0 },
		{ id: '920000000000000002', guild_id: GUILD_ID, type: 0, name: '___hidden___', position: 2, flags: 1 << 17 },
		{ id: '920000000000000003', guild_id: '999999999999999999', type: 0, name: 'someone-else', position: 1, flags: 0 },
	];
	state.messages = { '920000000000000001': [{ id: '930000000000000001', channel_id: '920000000000000001', author: { id: USER_ID, username: 'human' }, content: '', embeds: [], components: [], flags: 0, timestamp: '2026-12-06T00:00:00.000Z' }] };
	return { state, requests, queue, http };
}

// Every returned text, data and log line, to check the token never leaks.
const transcript = [];

function makeCtx(api, { withToken = true, testGuild } = {}) {
	const base = createContext();
	const logs = [];
	const ctx = {
		...base,
		testGuildId: testGuild,
		requireTestGuild: () => {
			if (testGuild) return testGuild;
			throw new ToolError('No test server is configured.');
		},
		hasToken: withToken,
		requireToken: withToken ? base.requireToken : () => { throw new ToolError('No bot token is configured for the discord-dev plugin.'); },
		http: async (url, init) => {
			assert.equal(new URL(url).origin, 'https://discord.com', 'requests only go to discord.com');
			// Same header merge as the real ctx.http in context.mjs.
			return api.http(url, { ...init, headers: { 'User-Agent': USER_AGENT, ...init.headers } });
		},
		log: (...parts) => {
			const line = base.redact(parts.join(' '));
			logs.push(line);
			transcript.push(line);
		},
		sleep: async () => {},
		logs,
	};
	return ctx;
}

const toolByName = Object.fromEntries(tools.map((t) => [t.name, t]));

async function call(name, args, ctx) {
	try {
		const result = await toolByName[name].handler(args, ctx);
		transcript.push(result.text, JSON.stringify(result.data ?? null));
		if (process.env.MCP_APP_TEST_PRINT) console.log(`\n===== ${name} ${JSON.stringify(args).slice(0, 120)}\n${result.text}`);
		return result;
	} catch (error) {
		const message = error instanceof ToolError ? error.message : `INTERNAL ${error.stack}`;
		transcript.push(message);
		return { error: message };
	}
}

const writes = (api) => api.requests.filter((r) => r.method !== 'GET');

const configPath = join(work, 'discord.app.json');
const baseConfig = {
	$schema: './discord.app.schema.json',
	profile: { description: 'Polls and reminders', tags: ['utility', 'education'], icon_path: 'assets/icon.png' },
	install: { integration_types_config: { 0: { oauth2_install_params: { scopes: ['bot', 'applications.commands'], permissions: ['VIEW_CHANNEL', 'SEND_MESSAGES'] } } } },
	event_webhooks: { url: 'https://hooks.example.com/discord', status: 'enabled', types: ['APPLICATION_AUTHORIZED'] },
	limited_intents: { presence: false, guild_members: true },
	bot: { username: 'Study Pal', avatar_path: 'assets/avatar.png' },
	commands: {
		global: [
			{ name: 'poll', description: 'Create a quick poll', options: [{ type: 3, name: 'question', description: 'What to ask', required: true, max_length: 300 }] },
			{ name: 'remind', description: 'Set a reminder' },
		],
		guilds: { [GUILD_ID]: [{ name: 'debug', description: 'Dev only' }] },
	},
	emojis: [{ name: 'study_check', path: 'assets/emojis/check.png' }],
	role_connection_metadata: [{ type: 2, key: 'sessions', name: 'Sessions', description: 'Sessions attended' }],
	portal: {
		redirect_uris: ['https://study.example.com/oauth2/callback'],
		activity_url_mappings: [
			{ prefix: '/', target: 'study.example.com' },
			{ prefix: '/api', target: 'api.example.com' },
		],
		privileged_intents: { guild_members: true },
		public_bot: false,
	},
};
writeFileSync(configPath, JSON.stringify(baseConfig, null, 2));

// ---------- tests ----------
describe('tool definitions', () => {
	test('names, annotations and strict input schemas', () => {
		const names = tools.map((t) => t.name);
		assert.deepEqual(names.sort(), [
			'app_apply', 'app_diff', 'app_get', 'bot_profile_update', 'commands_list', 'commands_sync', 'emojis_sync',
			'install_url', 'portal_checklist', 'role_metadata_sync', 'skus_list', 'test_entitlement_create', 'test_entitlement_delete',
			'test_message_delete', 'test_message_send', 'test_messages_read', 'test_server_status',
		]);
		// Test-server tools are confined to the configured test server instead of needing confirm.
		const testServerTools = new Set(['test_message_send', 'test_message_delete']);
		for (const tool of tools) {
			assert.equal(tool.inputSchema.type, 'object', tool.name);
			assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
			assert.equal(typeof tool.annotations.readOnlyHint, 'boolean', tool.name);
			if (!tool.annotations.readOnlyHint && !testServerTools.has(tool.name)) {
				assert.ok('confirm' in tool.inputSchema.properties, `${tool.name} has confirm`);
				assert.equal(typeof tool.annotations.destructiveHint, 'boolean');
				assert.equal(tool.annotations.openWorldHint, true);
			}
		}
		assert.equal(toolByName.install_url.annotations.openWorldHint, false);
	});

	test('unknown arguments are rejected', async () => {
		const r = await call('app_get', { verbose: true }, makeCtx(makeFakeApi()));
		assert.match(r.error, /arguments\.verbose: unknown property/);
	});
});

describe('app_get', () => {
	test('reads app and bot user with Bot auth, decodes flags', async () => {
		const api = makeFakeApi();
		const r = await call('app_get', {}, makeCtx(api));
		assert.ok(!r.error, r.error);
		assert.deepEqual(api.requests.map((q) => `${q.method} ${q.path}`).sort(), ['GET /applications/@me', 'GET /users/@me']);
		for (const q of api.requests) {
			assert.equal(q.host, 'discord.com');
			assert.equal(q.headers.Authorization, `Bot ${TOKEN}`);
		}
		assert.deepEqual(r.data.flags.names, ['GATEWAY_PRESENCE_LIMITED', 'APPLICATION_COMMAND_BADGE']);
		assert.equal(r.data.privileged_intents.presence, 'enabled (limited flag)');
		assert.equal(r.data.verify_key, 'ab'.repeat(32));
		assert.match(r.text, /not a secret/);
		assert.equal(r.data.bot_user.email, undefined);
	});
});

describe('REST client', () => {
	test('429 then success is retried after retry_after', async () => {
		const api = makeFakeApi();
		api.queue.push({ match: (q) => q.path === '/applications/@me', status: 429, body: { message: 'You are being rate limited.', retry_after: 0.01, global: false } });
		const ctx = makeCtx(api);
		const r = await call('skus_list', {}, ctx);
		assert.ok(!r.error, r.error);
		assert.equal(api.requests.filter((q) => q.path === '/applications/@me').length, 2);
		assert.ok(ctx.logs.some((l) => l.includes('429')));
	});

	test('long 429 is reported, not waited', async () => {
		const api = makeFakeApi();
		api.queue.push({ match: () => true, status: 429, body: { message: 'slow down', retry_after: 120, global: true } });
		const r = await call('skus_list', {}, makeCtx(api));
		assert.match(r.error, /Rate limited by Discord \(global\).*retry after 120\.0 s/);
	});

	test('401 gives a clear message and stops further requests', async () => {
		const api = makeFakeApi();
		api.queue.push({ match: () => true, status: 401, body: { message: '401: Unauthorized', code: 0 } });
		const ctx = makeCtx(api);
		const r = await call('app_get', {}, ctx);
		assert.match(r.error, /the configured bot token is invalid or was reset/);
		const before = api.requests.length;
		const r2 = await call('commands_list', { scope: 'global' }, ctx);
		assert.match(r2.error, /invalid or was reset/);
		assert.equal(api.requests.length, before, 'no request after a 401');
	});

	test('50035 errors tree is flattened', async () => {
		const api = makeFakeApi();
		api.queue.push({
			match: (q) => q.method === 'PATCH',
			status: 400,
			body: { code: 50035, message: 'Invalid Form Body', errors: { description: { _errors: [{ code: 'BASE_TYPE_MAX_LENGTH', message: 'Must be 400 or fewer in length.' }] }, tags: { 0: { _errors: [{ code: 'BASE_TYPE_REQUIRED', message: 'This field is required' }] } } } },
		});
		const r = await call('app_apply', { config: { profile: { description: 'x' } }, confirm: true }, makeCtx(api));
		assert.match(r.error, /Discord API error 50035 Invalid Form Body \(HTTP 400 on PATCH \/applications\/@me\)/);
		assert.match(r.error, /description: BASE_TYPE_MAX_LENGTH Must be 400 or fewer in length\./);
		assert.match(r.error, /tags\.0: BASE_TYPE_REQUIRED/);
	});

	test('unexpected paths are refused and the host is fixed', async () => {
		const api = makeFakeApi();
		const rest = createRest(makeCtx(api));
		await assert.rejects(rest.get('/../evil'), /unexpected API path/);
		await assert.rejects(rest.get('//evil.example.com/x'), /unexpected API path/);
		await assert.rejects(rest.get('https://evil.example.com/x'), /unexpected API path/);
		assert.equal(api.requests.length, 0);
	});
});

describe('app_diff and app_apply', () => {
	test('app_diff lists changes per section and never writes', async () => {
		const api = makeFakeApi();
		const r = await call('app_diff', { config_path: configPath }, makeCtx(api));
		assert.ok(!r.error, r.error);
		assert.equal(writes(api).length, 0);
		const fields = r.data.application.changes.map((c) => c.field).sort();
		assert.deepEqual(fields, ['description', 'event_webhooks_status', 'event_webhooks_types', 'event_webhooks_url', 'flags', 'icon', 'integration_types_config', 'tags']);
		assert.deepEqual(r.data.bot.changes.map((c) => c.field), ['username', 'avatar']);
		const global = r.data.commands.find((c) => c.scope === 'global');
		assert.deepEqual(global.create, ['CHAT_INPUT "remind"']);
		assert.deepEqual(global.delete, ['CHAT_INPUT "old"']);
		assert.deepEqual(global.update, [], 'poll is unchanged after normalisation');
		assert.deepEqual(r.data.emojis.create, ['study_check']);
		assert.deepEqual(r.data.emojis.delete, ['legacy']);
		assert.deepEqual(r.data.role_connection_metadata.create, ['sessions']);
		assert.ok(r.data.portal.some((p) => p.id === 'oauth2_redirects' && p.status === 'todo'));
		assert.ok(r.data.portal.some((p) => p.id === 'public_bot' && p.status === 'todo'));
	});

	test('app_apply is a dry run without confirm', async () => {
		const api = makeFakeApi();
		const r = await call('app_apply', { config_path: configPath }, makeCtx(api));
		assert.ok(!r.error, r.error);
		assert.equal(writes(api).length, 0);
		assert.equal(r.data.dry_run, true);
		assert.match(r.text, /Dry run: nothing was changed/);
		assert.match(r.data.request.body.icon, /^<image\/png image/);
		assert.ok(!r.text.includes('base64'), 'data URI is not printed');
	});

	test('app_apply with confirm sends the exact PATCH and caches the icon', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api);
		const r = await call('app_apply', { config_path: configPath, confirm: true }, ctx);
		assert.ok(!r.error, r.error);
		const patches = writes(api);
		assert.equal(patches.length, 1);
		const { method, path, body } = patches[0];
		assert.equal(`${method} ${path}`, 'PATCH /applications/@me');
		assert.equal(body.description, 'Polls and reminders');
		assert.deepEqual(body.tags, ['utility', 'education']);
		assert.equal(body.flags, (1 << 15) | (1 << 23), 'presence limited off, members limited on, other bits kept');
		assert.match(body.icon, /^data:image\/png;base64,/);
		assert.deepEqual(body.integration_types_config['0'].oauth2_install_params, { scopes: ['applications.commands', 'bot'], permissions: String(1024 + 2048) });
		assert.deepEqual(body.integration_types_config['1'], { oauth2_install_params: { scopes: ['applications.commands'], permissions: '0' } }, 'unspecified key keeps its live value');
		assert.equal(body.event_webhooks_status, 2);
		assert.ok(!('interactions_endpoint_url' in body));
		// Second run: nothing left, icon not uploaded again.
		const again = await call('app_apply', { config_path: configPath }, ctx);
		assert.match(again.text, /Nothing to apply/);
	});

	test('invalid config gives schema errors', async () => {
		const bad = { profile: { tags: ['a', 'b', 'c', 'd', 'e', 'f'], color: 'red' }, interactions_endpoint_url: 'not a url', limited_intents: { presence: 'yes' } };
		const r = await call('app_diff', { config: bad }, makeCtx(makeFakeApi()));
		assert.match(r.error, /discord\.app\.json is invalid/);
		assert.match(r.error, /config\.profile\.tags: must have at most 5 items/);
		assert.match(r.error, /config\.profile\.color: unknown property/);
		assert.match(r.error, /config\.interactions_endpoint_url: must be an http\(s\) URL/);
		assert.match(r.error, /config\.limited_intents\.presence: must be boolean/);
		const both = await call('app_diff', { config: {}, config_path: configPath }, makeCtx(makeFakeApi()));
		assert.match(both.error, /exactly one of config_path/);
	});

	test('interactions endpoint note and non-image refusal', async () => {
		const api = makeFakeApi();
		const r = await call('app_apply', { config: { interactions_endpoint_url: 'https://bot.example.com/interactions' } }, makeCtx(api));
		assert.match(r.text, /answer the PING/);
		const img = await call('app_apply', { config: { profile: { icon_path: join(assets, 'notes.png') } } }, makeCtx(api));
		assert.match(img.error, /is not a PNG\/JPEG\/GIF image/);
		const rel = await call('app_apply', { config: { profile: { icon_path: 'assets/icon.png' } } }, makeCtx(api));
		assert.match(rel.error, /must be an absolute path/);
	});
});

describe('bot_profile_update', () => {
	test('dry run, confirm and username rules', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api);
		const dry = await call('bot_profile_update', { username: 'Study Pal', avatar_path: join(assets, 'avatar.png') }, ctx);
		assert.ok(!dry.error, dry.error);
		assert.equal(writes(api).length, 0);
		const done = await call('bot_profile_update', { username: 'Study Pal', avatar_path: join(assets, 'avatar.png'), confirm: true }, ctx);
		assert.ok(!done.error, done.error);
		const [patch] = writes(api);
		assert.equal(`${patch.method} ${patch.path}`, 'PATCH /users/@me');
		assert.equal(patch.body.username, 'Study Pal');
		assert.match(patch.body.avatar, /^data:image\/png;base64,/);
		const bad = await call('bot_profile_update', { username: 'my discord bot' }, ctx);
		assert.match(bad.error, /cannot contain "discord"/);
		const remove = await call('bot_profile_update', { remove_avatar: true }, ctx);
		assert.deepEqual(remove.data.request.body, { avatar: null });
	});
});

describe('commands', () => {
	test('commands_list global and guild', async () => {
		const api = makeFakeApi();
		const r = await call('commands_list', { scope: 'global', full: true }, makeCtx(api));
		assert.equal(r.data.count, 2);
		assert.equal(r.data.commands[0].id, undefined, 'full payloads drop read-only fields');
		const g = await call('commands_list', { scope: 'guild' }, makeCtx(api));
		assert.match(g.error, /No test server is configured/);
		const t = await call('commands_list', { scope: 'guild' }, makeCtx(api, { testGuild: GUILD_ID }));
		assert.ok(!t.error, t.error);
		assert.equal(t.data.guild_id, GUILD_ID, 'scope guild defaults to the test server');
		assert.equal(api.requests.at(-1).path, `/applications/${APP_ID}/guilds/${GUILD_ID}/commands`);
	});

	test('commands_sync: dry run, deletion guard, PUT with allow_delete', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api);
		const desired = baseConfig.commands.global;
		const dry = await call('commands_sync', { scope: 'global', commands: desired }, ctx);
		assert.ok(!dry.error, dry.error);
		assert.deepEqual(dry.data.create, ['CHAT_INPUT "remind"']);
		assert.deepEqual(dry.data.delete.map((d) => d.command), ['CHAT_INPUT "old"']);
		assert.deepEqual(dry.data.unchanged, ['CHAT_INPUT "poll"']);
		assert.match(dry.text, /200 application command creates per day, per guild/);
		assert.match(dry.text, /no propagation time/);
		assert.equal(writes(api).length, 0);

		const refused = await call('commands_sync', { scope: 'global', commands: desired, confirm: true }, ctx);
		assert.equal(refused.isError, true);
		assert.match(refused.text, /Refused/);
		assert.equal(writes(api).length, 0);

		const applied = await call('commands_sync', { scope: 'global', commands: desired, confirm: true, allow_delete: true }, ctx);
		assert.ok(!applied.error, applied.error);
		const [put] = writes(api);
		assert.equal(`${put.method} ${put.path}`, `PUT /applications/${APP_ID}/commands`);
		assert.deepEqual(put.body, desired);

		const again = await call('commands_sync', { scope: 'global', commands: desired, confirm: true }, ctx);
		assert.match(again.text, /Nothing to sync/);
		assert.equal(writes(api).length, 1);
	});

	test('commands_sync: update detection, guild scope from discord.app.json, validation', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api);
		const changed = [{ name: 'poll', description: 'Create a poll', options: baseConfig.commands.global[0].options }, { name: 'old', description: 'Old command' }];
		const r = await call('commands_sync', { scope: 'global', commands: changed }, ctx);
		assert.deepEqual(r.data.update, [{ command: 'CHAT_INPUT "poll"', fields: ['description'] }]);
		assert.deepEqual(r.data.delete, []);

		const g = await call('commands_sync', { scope: 'guild', guild_id: GUILD_ID, commands_path: configPath, confirm: true }, ctx);
		assert.ok(!g.error, g.error);
		const put = writes(api).at(-1);
		assert.equal(put.path, `/applications/${APP_ID}/guilds/${GUILD_ID}/commands`);
		assert.deepEqual(put.body, [{ name: 'debug', description: 'Dev only' }]);
		assert.match(g.text, /update immediately/);

		const dump = join(work, 'commands.json');
		writeFileSync(dump, JSON.stringify([{ name: 'Bad Name', description: 'x' }, { type: 4, name: 'launch', description: 'Launch', handler: 2 }]));
		const bad = await call('commands_sync', { scope: 'guild', guild_id: GUILD_ID, commands_path: dump }, ctx);
		assert.match(bad.error, /must use lowercase/);
		assert.match(bad.error, /PRIMARY_ENTRY_POINT commands can only be global/);
	});

	test('commands_sync warns before deleting the Entry Point command', async () => {
		const api = makeFakeApi();
		api.state.global.push({ id: '500000000000000003', application_id: APP_ID, version: '1', type: 4, name: 'launch', description: 'Launch', handler: 2 });
		const r = await call('commands_sync', { scope: 'global', commands: baseConfig.commands.global }, makeCtx(api));
		assert.match(r.text, /deletes the PRIMARY_ENTRY_POINT command/);
	});
});

describe('emojis_sync', () => {
	test('creates, guards deletion and checks files', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api);
		const list = [{ name: 'study_check', path: join(assets, 'emojis/check.png') }];
		const dry = await call('emojis_sync', { emojis: list }, ctx);
		assert.ok(!dry.error, dry.error);
		assert.match(dry.text, /skipped without allow_delete/);
		assert.equal(writes(api).length, 0);
		const done = await call('emojis_sync', { emojis: list, confirm: true }, ctx);
		assert.ok(!done.error, done.error);
		assert.deepEqual(writes(api).map((q) => `${q.method} ${q.path}`), [`POST /applications/${APP_ID}/emojis`]);
		assert.equal(writes(api)[0].body.name, 'study_check');
		assert.match(writes(api)[0].body.image, /^data:image\/png;base64,/);
		assert.ok(api.state.emojis.some((e) => e.name === 'legacy'), 'legacy kept without allow_delete');

		// Changed local file → replace, only with allow_delete; then delete the extra one.
		const changed = [{ name: 'study_check', path: join(assets, 'emojis/star.png') }];
		const plan = await call('emojis_sync', { emojis: changed }, ctx);
		assert.equal(plan.data.replace.length, 1);
		const del = await call('emojis_sync', { emojis: changed, allow_delete: true, confirm: true }, ctx);
		assert.ok(!del.error, del.error);
		assert.deepEqual(api.state.emojis.map((e) => e.name), ['study_check']);

		const big = await call('emojis_sync', { emojis: [{ name: 'big', path: join(assets, 'big.png') }] }, ctx);
		assert.match(big.error, /the limit is 262144 bytes/);
		const text = await call('emojis_sync', { emojis: [{ name: 'txt', path: join(assets, 'notes.png') }] }, ctx);
		assert.match(text.error, /is not a PNG\/JPEG\/GIF\/WEBP\/AVIF image/);
		const dupe = await call('emojis_sync', { emojis: [...list, ...list] }, ctx);
		assert.match(dupe.error, /duplicate emoji name/);
	});

	test('delete_names deletes only the named emojis', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api);
		// Two emojis live: the fake's "legacy" plus one created here.
		await call('emojis_sync', { emojis: [{ name: 'study_check', path: join(assets, 'emojis/check.png') }], confirm: true }, ctx);
		const before = api.state.emojis.map((e) => e.name).sort();
		assert.equal(before.length, 2);
		const start = writes(api).length;

		const dry = await call('emojis_sync', { delete_names: ['study_check', 'missing_one'] }, ctx);
		assert.ok(!dry.error, dry.error);
		assert.equal(writes(api).length, start, 'dry run writes nothing');
		assert.deepEqual(dry.data.delete_by_name.map((e) => e.name), ['study_check']);
		assert.deepEqual(dry.data.not_found, ['missing_one']);
		assert.deepEqual(dry.data.delete, [], 'no implicit deletions without a list');

		const done = await call('emojis_sync', { delete_names: ['study_check'], confirm: true }, ctx);
		assert.ok(!done.error, done.error);
		assert.deepEqual(writes(api).slice(start).map((q) => q.method), ['DELETE']);
		assert.deepEqual(api.state.emojis.map((e) => e.name), ['legacy'], 'the other emoji is untouched');

		const both = await call('emojis_sync', { emojis: [{ name: 'legacy', path: join(assets, 'emojis/check.png') }], delete_names: ['legacy'] }, ctx);
		assert.match(both.error, /both in the list and in delete_names/);
		const none = await call('emojis_sync', {}, ctx);
		assert.match(none.error, /Pass emojis, config_path or delete_names/);
	});
});

describe('role_metadata_sync', () => {
	test('dry run, deletion guard and PUT', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api);
		const records = [{ type: 2, key: 'sessions', name: 'Sessions', description: 'Sessions attended' }];
		const dry = await call('role_metadata_sync', { records }, ctx);
		assert.deepEqual(dry.data.plan.create, ['sessions']);
		assert.deepEqual(dry.data.plan.delete, ['verified']);
		const refused = await call('role_metadata_sync', { records, confirm: true }, ctx);
		assert.equal(refused.isError, true);
		assert.equal(writes(api).length, 0);
		const ok = await call('role_metadata_sync', { config_path: configPath, allow_delete: true, confirm: true }, ctx);
		assert.ok(!ok.error, ok.error);
		const [put] = writes(api);
		assert.equal(`${put.method} ${put.path}`, `PUT /applications/${APP_ID}/role-connections/metadata`);
		assert.deepEqual(put.body, records);
		const bad = await call('role_metadata_sync', { records: [{ type: 9, key: 'Bad Key', name: '', description: 'x' }] }, ctx);
		assert.match(bad.error, /records\[0\]\.type: must be <= 8/);
		assert.match(bad.error, /records\[0\]\.key: must match/);
	});
});

describe('test server tools', () => {
	const TEXT = '920000000000000001';
	const OTHER_GUILD_CHANNEL = '920000000000000003';

	test('need a configured test server', async () => {
		const r = await call('test_server_status', {}, makeCtx(makeFakeApi()));
		assert.match(r.error, /No test server is configured/);
	});

	test('status: membership, permissions and hidden channels', async () => {
		const api = makeFakeApi();
		const r = await call('test_server_status', {}, makeCtx(api, { testGuild: GUILD_ID }));
		assert.ok(!r.error, r.error);
		assert.equal(r.data.bot_is_member, true);
		assert.equal(r.data.permissions, String((1 << 10) | (1 << 11)));
		assert.match(r.text, /VIEW_CHANNEL, SEND_MESSAGES/);
		assert.deepEqual(r.data.channels.map((c) => c.hidden), [false, true]);
		assert.doesNotMatch(r.text, /___hidden___/, 'obfuscated names are not shown');
		assert.equal(writes(api).length, 0);
	});

	test('status: bot not in the server returns the install link', async () => {
		const api = makeFakeApi();
		api.queue.push({ match: (q) => q.path === `/guilds/${GUILD_ID}`, status: 403, body: { message: 'Missing Access', code: 50001 } });
		const r = await call('test_server_status', {}, makeCtx(api, { testGuild: GUILD_ID }));
		assert.ok(!r.error, r.error);
		assert.equal(r.data.bot_is_member, false);
		assert.match(r.data.install_url, new RegExp(`guild_id=${GUILD_ID}`));
	});

	test('send, read and delete stay inside the test server', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api, { testGuild: GUILD_ID });
		const sent = await call('test_message_send', { channel_id: TEXT, message: { content: 'hello @everyone' } }, ctx);
		assert.ok(!sent.error, sent.error);
		const post = writes(api).at(-1);
		assert.equal(post.method, 'POST');
		assert.deepEqual(post.body.allowed_mentions, { parse: [] }, 'no mentions by default');
		assert.match(sent.data.url, new RegExp(`/channels/${GUILD_ID}/${TEXT}/`));

		const outside = await call('test_message_send', { channel_id: OTHER_GUILD_CHANNEL, message: { content: 'x' } }, ctx);
		assert.match(outside.error, /not in the test server/);
		assert.equal(writes(api).length, 1, 'nothing sent outside the test server');

		const read = await call('test_messages_read', { channel_id: TEXT, limit: 5 }, ctx);
		assert.ok(!read.error, read.error);
		assert.deepEqual(read.data.messages.map((m) => m.by_this_bot), [true, false]);

		const notMine = await call('test_message_delete', { channel_id: TEXT, message_id: '930000000000000001' }, ctx);
		assert.match(notMine.error, /not posted by this bot/);
		const del = await call('test_message_delete', { channel_id: TEXT, message_id: sent.data.message_id }, ctx);
		assert.ok(!del.error, del.error);
		assert.equal(writes(api).at(-1).method, 'DELETE');
		assert.equal(api.state.messages[TEXT].length, 1);
	});

	test('install_url test_server locks the test server', async () => {
		const r = await call('install_url', { client_id: APP_ID, test_server: true }, makeCtx(makeFakeApi(), { testGuild: GUILD_ID }));
		assert.ok(!r.error, r.error);
		assert.match(r.data.url, new RegExp(`guild_id=${GUILD_ID}`));
		assert.match(r.data.url, /disable_guild_select=true/);
	});
});

describe('monetization', () => {
	test('skus_list and test entitlements', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api);
		const skus = await call('skus_list', {}, ctx);
		assert.deepEqual(skus.data.skus[0].flag_names, ['AVAILABLE', 'USER_SUBSCRIPTION']);
		const args = { sku_id: SKU_ID, owner_id: USER_ID, owner_type: 2 };
		const dry = await call('test_entitlement_create', args, ctx);
		assert.equal(writes(api).length, 0);
		assert.deepEqual(dry.data.request.body, args);
		const created = await call('test_entitlement_create', { ...args, confirm: true }, ctx);
		const id = created.data.entitlement.id;
		assert.equal(writes(api)[0].path, `/applications/${APP_ID}/entitlements`);
		const delDry = await call('test_entitlement_delete', { entitlement_id: id }, ctx);
		assert.match(delDry.text, /TEST_MODE_PURCHASE/);
		assert.equal(writes(api).length, 1);
		await call('test_entitlement_delete', { entitlement_id: id, confirm: true }, ctx);
		assert.equal(writes(api)[1].method, 'DELETE');
		const unknown = await call('test_entitlement_create', { sku_id: '999999999999999999', owner_id: USER_ID, owner_type: 2 }, ctx);
		assert.match(unknown.error, /not one of this application's SKUs/);
		const badType = await call('test_entitlement_create', { ...args, owner_type: 3 }, ctx);
		assert.match(badType.error, /owner_type: must be one of 1, 2/);
	});
});

describe('tools without a token', () => {
	test('install_url builds links', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api, { withToken: false });
		const plain = await call('install_url', { client_id: APP_ID }, ctx);
		assert.equal(plain.data.url, `https://discord.com/oauth2/authorize?client_id=${APP_ID}`);
		const guild = await call('install_url', { client_id: APP_ID, permissions: ['VIEW_CHANNEL', 'send_messages', 'EMBED_LINKS'], guild_id: GUILD_ID, disable_guild_select: true }, ctx);
		assert.equal(guild.data.url, `https://discord.com/oauth2/authorize?client_id=${APP_ID}&scope=bot%20applications.commands&permissions=19456&integration_type=0&guild_id=${GUILD_ID}&disable_guild_select=true`);
		const user = await call('install_url', { client_id: APP_ID, integration_type: 1 }, ctx);
		assert.equal(user.data.url, `https://discord.com/oauth2/authorize?client_id=${APP_ID}&scope=applications.commands&integration_type=1`);
		const bad = await call('install_url', { client_id: APP_ID, integration_type: 1, scopes: ['bot'] }, ctx);
		assert.match(bad.error, /cannot use the "bot" scope/);
		const unknown = await call('install_url', { client_id: APP_ID, permissions: ['FLY'] }, ctx);
		assert.match(unknown.error, /unknown permission "FLY"/);
		const noId = await call('install_url', {}, ctx);
		assert.match(noId.error, /Pass client_id/);
		assert.equal(api.requests.length, 0);
	});

	test('portal_checklist prints exact values', async () => {
		const api = makeFakeApi();
		const ctx = makeCtx(api, { withToken: false });
		const r = await call('portal_checklist', { config_path: configPath }, ctx);
		assert.ok(!r.error, r.error);
		assert.match(r.text, /`https:\/\/study\.example\.com\/oauth2\/callback`/);
		assert.match(r.text, /PREFIX `\/api` → TARGET `api\.example\.com`/);
		assert.match(r.text, /`\/api` must come before `\/`/);
		assert.match(r.text, /Reset Token/);
		assert.match(r.text, /Bearer token/);
		assert.equal(api.requests.length, 0);
		const needs = await call('portal_checklist', { needs: ['monetization'] }, ctx);
		assert.match(needs.text, /Team Payouts/);
	});

	test('token tools fail clearly', async () => {
		const r = await call('app_get', {}, makeCtx(makeFakeApi(), { withToken: false }));
		assert.match(r.error, /No bot token is configured/);
	});
});

describe('secrecy', () => {
	test('the token never appears in any output or log', () => {
		assert.ok(transcript.length > 50);
		for (const chunk of transcript) assert.ok(!String(chunk).includes(TOKEN), 'token leaked');
	});

	test('redaction covers API error bodies that echo the token', async () => {
		const api = makeFakeApi();
		api.queue.push({ match: () => true, status: 400, body: { code: 0, message: `bad header Bot ${TOKEN}` } });
		const ctx = makeCtx(api);
		let message = '';
		try {
			await toolByName.skus_list.handler({}, ctx);
		} catch (error) {
			message = error.message; // redacted at the source (server.mjs redacts again)
		}
		assert.ok(message.includes('[redacted bot token]'));
		assert.ok(!message.includes(TOKEN));
	});
});

// ---------- server over stdio ----------
function runServer(env, messages) {
	return new Promise((resolvePromise, reject) => {
		const child = spawn(process.execPath, [join(serverDir, 'server.mjs')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
		let out = '';
		let err = '';
		const timer = setTimeout(() => {
			child.kill();
			reject(new Error(`server timed out; stderr: ${err}`));
		}, 15_000);
		child.stdout.on('data', (chunk) => {
			out += chunk;
			const lines = out.split('\n').filter(Boolean);
			if (lines.length >= messages.filter((m) => m.id !== undefined).length) {
				clearTimeout(timer);
				child.stdin.end();
				resolvePromise({ replies: lines.map((l) => JSON.parse(l)), stderr: err });
			}
		});
		child.stderr.on('data', (chunk) => {
			err += chunk;
		});
		child.on('error', reject);
		for (const m of messages) child.stdin.write(`${JSON.stringify(m)}\n`);
	});
}

describe('server.mjs without a token', () => {
	const baseEnv = { ...process.env, DISCORD_DEV_DATA_DIR: join(work, 'server-data') };
	delete baseEnv.CLAUDE_PLUGIN_OPTION_BOT_TOKEN;
	for (const [label, env] of [
		['unset', baseEnv],
		['unexpanded placeholder', { ...baseEnv, CLAUDE_PLUGIN_OPTION_BOT_TOKEN: '${user_config.bot_token}' }],
	]) {
		test(`token ${label}`, async () => {
			const messages = [
				{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } },
				{ jsonrpc: '2.0', method: 'notifications/initialized' },
				{ jsonrpc: '2.0', id: 2, method: 'tools/list' },
				{ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'install_url', arguments: { client_id: APP_ID } } },
				{ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'portal_checklist', arguments: { needs: ['privileged_intents'] } } },
				{ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'app_get', arguments: {} } },
				{ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'commands_sync', arguments: { scope: 'global', commands: [] } } },
			];
			const { replies } = await runServer(env, messages);
			const byId = Object.fromEntries(replies.map((r) => [r.id, r]));
			const listed = byId[2].result.tools.map((t) => t.name);
			for (const name of tools.map((t) => t.name)) assert.ok(listed.includes(name), `${name} listed`);
			assert.equal(byId[3].result.isError, undefined);
			assert.match(byId[3].result.content[0].text, /client_id=111111111111111111/);
			assert.equal(byId[3].result.structuredContent.kind, 'discord_provided');
			assert.match(byId[4].result.content[0].text, /Privileged Gateway Intents/);
			assert.match(byId[4].result.content[0].text, /Create the application and configure the bot token — todo/);
			for (const id of [5, 6]) {
				assert.equal(byId[id].result.isError, true);
				assert.match(byId[id].result.content[0].text, /No bot token is configured/);
			}
		});
	}
});
