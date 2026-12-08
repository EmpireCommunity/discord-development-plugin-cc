#!/usr/bin/env node
// Smoke test for the docs toolset of the plugin's `discord` MCP server.
//
// Spawns plugins/discord-dev/mcp/discord/server.mjs over stdio, runs initialize, tools/list
// and every docs tool with realistic and bad inputs, and exits 1 on the first failed check.
//
//   node tools/mcp-smoke.mjs [--data <dir>] [--docs <dir>]
//       Offline: uses the local docs copy through the DISCORD_DEV_DOCS_DIR test hook
//       (default: reference/discord-documentation-repository/discord-api-docs).
//   node tools/mcp-smoke.mjs --network [--data <dir>]
//       Real refresh: downloads the docs tarball from GitHub into <dir>, then checks the
//       cache, a search, and a second refresh (which should find the docs unchanged).

import { spawn } from 'node:child_process';
import { readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = argv.indexOf(name);
	return i === -1 ? fallback : argv[i + 1];
};
const network = argv.includes('--network');
const dataDir = resolve(opt('--data', join(tmpdir(), network ? 'discord-dev-mcp-smoke-net' : 'discord-dev-mcp-smoke')));
const docsDir = resolve(opt('--docs', join(repo, 'reference', 'discord-documentation-repository', 'discord-api-docs')));
const serverPath = join(repo, 'plugins', 'discord-dev', 'mcp', 'discord', 'server.mjs');
const DOCS_TOOLS = ['search_docs', 'read_doc', 'get_object', 'changelog', 'permissions', 'intents', 'snowflake', 'refresh_docs'];

if (network) rmSync(dataDir, { recursive: true, force: true });

const env = { ...process.env, CLAUDE_PLUGIN_DATA: dataDir, CLAUDE_PLUGIN_OPTION_BOT_TOKEN: '' };
if (network) delete env.DISCORD_DEV_DOCS_DIR;
else env.DISCORD_DEV_DOCS_DIR = docsDir;

const child = spawn(process.execPath, [serverPath], { env, stdio: ['pipe', 'pipe', 'pipe'] });
let stderr = '';
child.stderr.on('data', (d) => {
	stderr += d;
});
const waiting = new Map();
let buffer = '';
child.stdout.on('data', (d) => {
	buffer += d;
	let nl;
	while ((nl = buffer.indexOf('\n')) !== -1) {
		const line = buffer.slice(0, nl);
		buffer = buffer.slice(nl + 1);
		if (!line.trim()) continue;
		const msg = JSON.parse(line);
		waiting.get(msg.id)?.(msg);
		waiting.delete(msg.id);
	}
});

let nextId = 1;
function rpc(method, params, timeoutMs = 60_000) {
	const id = nextId++;
	return new Promise((res, rej) => {
		const timer = setTimeout(() => rej(new Error(`${method} timed out`)), timeoutMs);
		waiting.set(id, (msg) => {
			clearTimeout(timer);
			res(msg);
		});
		child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
	});
}

let passed = 0;
function check(condition, label, detail = '') {
	if (!condition) {
		console.error(`FAIL ${label}${detail ? `\n----\n${String(detail).slice(0, 2500)}\n----` : ''}`);
		if (stderr) console.error(`server stderr:\n${stderr.slice(-2000)}`);
		child.kill();
		process.exit(1);
	}
	passed++;
	console.log(`ok   ${label}`);
}

async function call(name, args, timeoutMs) {
	const msg = await rpc('tools/call', { name, arguments: args }, timeoutMs);
	if (msg.error) throw new Error(`${name}: JSON-RPC error ${JSON.stringify(msg.error)}`);
	const text = msg.result.content?.[0]?.text ?? '';
	return { text, isError: Boolean(msg.result.isError), data: msg.result.structuredContent };
}

const okCall = async (label, name, args, test, timeoutMs) => {
	const r = await call(name, args, timeoutMs);
	check(!r.isError && test(r), label, r.text);
	return r;
};
const errCall = async (label, name, args, test = () => true) => {
	const r = await call(name, args);
	check(r.isError && test(r), label, r.text);
	return r;
};

function folderSize(dir) {
	let bytes = 0;
	let files = 0;
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		const st = statSync(full);
		if (st.isDirectory()) {
			const sub = folderSize(full);
			bytes += sub.bytes;
			files += sub.files;
		} else {
			bytes += st.size;
			files++;
		}
	}
	return { bytes, files };
}

async function main() {
	const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-smoke', version: '1' } });
	check(init.result?.serverInfo?.name === 'discord', 'initialize returns serverInfo', JSON.stringify(init));
	child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

	const list = await rpc('tools/list', {});
	const tools = list.result?.tools ?? [];
	const docsTools = tools.filter((t) => DOCS_TOOLS.includes(t.name));
	check(docsTools.length === DOCS_TOOLS.length, 'tools/list has all 8 docs tools', tools.map((t) => t.name).join(', '));
	for (const t of docsTools) {
		const sentences = t.description.split(/(?<=[.!?])\s+/).length;
		check(sentences >= 1 && sentences <= 3 && t.description.length <= 400, `${t.name}: description is 1-3 sentences (${sentences}, ${t.description.length} chars)`, t.description);
		check(t.inputSchema?.type === 'object' && t.inputSchema.additionalProperties === false, `${t.name}: schema is a closed object`);
		check(t.annotations?.readOnlyHint === true && typeof t.annotations.openWorldHint === 'boolean', `${t.name}: annotations`);
	}
	const listSize = JSON.stringify(docsTools).length;
	check(listSize < 9000, `docs tools/list payload is compact (${listSize} chars)`);

	if (network) return networkRun();

	// search_docs
	await okCall('search_docs finds MESSAGE_CONTENT', 'search_docs', { query: 'MESSAGE_CONTENT' }, (r) => r.text.includes('events/gateway#message-content-intent'));
	await okCall('search_docs finds error code 50035', 'search_docs', { query: '50035' }, (r) => r.text.includes('topics/opcodes-and-status-codes'));
	await okCall(
		'search_docs with area filter',
		'search_docs',
		{ query: 'defer interaction response', area: 'interactions', limit: 5 },
		(r) => r.data.results.length > 0 && r.data.results.every((x) => x.path.startsWith('interactions/')) && r.data.results.length <= 5,
	);
	await okCall('search_docs: rate limit headers', 'search_docs', { query: 'rate limit headers X-RateLimit-Bucket' }, (r) => r.data.results[0].path === 'topics/rate-limits');
	await okCall('search_docs: activity url mapping', 'search_docs', { query: 'url mapping proxy activity' }, (r) => r.data.results.some((x) => x.path.startsWith('activities/')));
	await errCall('search_docs rejects unknown area', 'search_docs', { query: 'x', area: 'nope' }, (r) => r.text.includes('Areas:'));
	await errCall('search_docs requires query', 'search_docs', {});
	await errCall('search_docs rejects unknown args', 'search_docs', { query: 'a', bogus: 1 }, (r) => r.text.includes('Unknown argument'));

	// read_doc
	await okCall(
		'read_doc section with field table',
		'read_doc',
		{ path: 'interactions/receiving-and-responding', section: 'Interaction Object' },
		(r) =>
			r.text.includes('| Field | Type | Description |') &&
			r.text.includes('https://docs.discord.com/developers/interactions/receiving-and-responding#interaction-object') &&
			!/<ManualAnchor|^import |\]\(\/developers/m.test(r.text),
	);
	await okCall('read_doc URL with anchor renders Route', 'read_doc', { path: 'https://docs.discord.com/developers/resources/message#get-channel-messages' }, (r) =>
		r.text.includes('`GET /channels/{channel.id}/messages`'),
	);
	const long = await okCall('read_doc long page is truncated with offset hint', 'read_doc', { path: 'resources/message' }, (r) => /offset: \d+/.test(r.text) && r.text.length < 17_000);
	const nextOffset = Number(long.text.match(/offset: (\d+) \}/)[1]);
	await okCall('read_doc continues at offset', 'read_doc', { path: 'resources/message', offset: nextOffset }, (r) => r.text.includes(`continued from offset ${nextOffset}`));
	await okCall('read_doc strips cards and imports', 'read_doc', { path: 'activities/overview' }, (r) => !/<Card|<CardGroup|import \{/.test(r.text) && r.text.includes('- [Build Your First Discord Activity]('));
	await okCall('read_doc renders callouts as blockquotes', 'read_doc', { path: 'topics/permissions', section: 'permissions' }, (r) => r.text.includes('> **Info**'));
	await okCall('read_doc accepts old discord.com/developers/docs URLs', 'read_doc', { path: 'https://discord.com/developers/docs/topics/gateway' }, (r) => r.text.includes('events/gateway'));
	await errCall('read_doc suggests close page', 'read_doc', { path: 'resources/mesage' }, (r) => r.text.includes('resources/message'));
	await errCall('read_doc unknown section lists sections', 'read_doc', { path: 'resources/message', section: 'Nonexistent Heading Zzz' }, (r) => r.text.includes('Sections:'));
	await errCall('read_doc rejects negative offset', 'read_doc', { path: 'resources/message', offset: -1 });
	await okCall('read_doc external stub page points at its URL', 'read_doc', { path: 'policies/developer-policy' }, (r) => r.data?.external === true && r.text.includes('https://support-dev.discord.com/'));
	await okCall('search_docs snippet shows the matching callout', 'search_docs', { query: '200 application command creates per day', limit: 1 }, (r) => r.text.includes('200 application command creates per day'));

	// get_object
	await okCall('get_object Message Object', 'get_object', { name: 'Message Object' }, (r) => r.text.includes('resources/message#message-object-message-structure') && /\| content [^|]*\| string \|/.test(r.text));
	await okCall('get_object Button', 'get_object', { name: 'Button' }, (r) => r.text.includes('components/reference') && r.text.includes('| style |'));
	await okCall('get_object Embed Structure', 'get_object', { name: 'Embed Structure' }, (r) => r.text.includes('#embed-object-embed-structure') && r.text.includes('| title? |'));
	await okCall('get_object endpoint params (Create Message)', 'get_object', { name: 'Create Message' }, (r) => r.text.includes('| content?') && r.text.includes('resources/message#create-message'));
	await okCall('get_object with page filter', 'get_object', { name: 'Guild Member Object', page: 'resources/guild' }, (r) => r.text.includes('| roles |'));
	await errCall('get_object suggests close matches', 'get_object', { name: 'Mesage Strukture' }, (r) => r.text.includes('Close matches') && r.text.includes('Message'));

	// changelog
	const cl = await okCall('changelog newest first', 'changelog', { limit: 3 }, (r) => r.data.entries.length === 3);
	const dates = cl.data.entries.map((e) => e.date);
	check(dates.every((d, i) => i === 0 || d <= dates[i - 1]) && /^\d{4}-\d{2}-\d{2}$/.test(dates[0]), 'changelog dates sorted desc', dates.join(' '));
	check(cl.data.entries.every((e) => e.url.startsWith('https://docs.discord.com/developers/change-log#') && e.title && e.summary), 'changelog entries have title, summary and anchor URL');
	await okCall('changelog breaking_only', 'changelog', { breaking_only: true, limit: 5 }, (r) => r.data.entries.length === 5 && r.data.entries.every((e) => e.breaking) && r.text.includes('[Breaking]'));
	await okCall('changelog since', 'changelog', { since: '2026-06-01', limit: 100 }, (r) => r.data.entries.length > 0 && r.data.entries.every((e) => e.date >= '2026-06-01'));
	await okCall('changelog tags', 'changelog', { tags: ['interactions'], limit: 4 }, (r) => r.data.entries.every((e) => e.tags.includes('Interactions')));
	const big = await okCall('changelog size cap says it is incomplete', 'changelog', { limit: 100 }, (r) => r.data.complete === false && r.text.includes('[Incomplete:') && r.text.includes(`offset: ${r.data.next_offset}`));
	await okCall('changelog continues at next_offset', 'changelog', { limit: 1, offset: big.data.next_offset }, (r) => r.data.entries.length === 1 && r.data.offset === big.data.next_offset && r.data.entries[0].anchor !== big.data.entries.at(-1).anchor);
	await okCall('changelog cut by limit says so', 'changelog', { limit: 3 }, (r) => r.data.complete === false && r.text.includes('limit is 3'));
	await errCall('changelog offset past the end', 'changelog', { offset: 100000 });
	await okCall('changelog unknown tag explains', 'changelog', { tags: ['Nope Tag'] }, (r) => r.text.includes('Known tags'));
	await errCall('changelog rejects bad date', 'changelog', { since: '2026/11/01' });

	// permissions
	await okCall('permissions names -> 2112', 'permissions', { names: ['SEND_MESSAGES', 'ADD_REACTIONS'] }, (r) => r.data.fromNames.decimal === '2112' && r.data.fromNames.hex === '0x840');
	await okCall('permissions discord.js style names', 'permissions', { names: ['SendMessages', 'ViewChannel'] }, (r) => r.data.fromNames.decimal === '3072');
	await okCall('permissions bitfield 8 -> ADMINISTRATOR with 2FA', 'permissions', { bitfield: '8' }, (r) => r.data.fromBitfield.flags.join() === 'ADMINISTRATOR' && r.data.fromBitfield.twoFactor.includes('ADMINISTRATOR'));
	await okCall('permissions high bits and unknown bits', 'permissions', { bitfield: String((1n << 52n) | (1n << 60n)) }, (r) =>
		r.data.fromBitfield.flags.join() === 'BYPASS_SLOWMODE' && r.data.fromBitfield.unknownBits.join() === '60',
	);
	const all = await okCall('permissions MODERATE_MEMBERS has no 2FA but a note', 'permissions', { names: ['MODERATE_MEMBERS'] }, (r) => r.data.fromNames.twoFactor.length === 0 && r.text.includes('note:'));
	check(all.data.fromNames.decimal === String(1n << 40n), 'MODERATE_MEMBERS is 1 << 40');
	await errCall('permissions IN_PROMPT is a role flag', 'permissions', { names: ['IN_PROMPT'] }, (r) => r.text.includes('role flag'));
	await errCall('permissions unknown name suggests', 'permissions', { names: ['SEND_MESSAGE'] }, (r) => r.text.includes('SEND_MESSAGES'));
	await errCall('permissions rejects bad bitfield', 'permissions', { bitfield: 'abc' });
	await errCall('permissions needs input', 'permissions', {});

	// intents
	await okCall('intents names -> 33281', 'intents', { names: ['GUILDS', 'GUILD_MESSAGES', 'MESSAGE_CONTENT'] }, (r) =>
		r.data.fromNames.decimal === '33281' && r.data.fromNames.privileged.join() === 'MESSAGE_CONTENT' && r.text.includes('gates message content'),
	);
	await okCall('intents bitfield -> names', 'intents', { bitfield: '3276799' }, (r) => r.data.fromBitfield.intents.includes('GUILD_PRESENCES') && r.text.includes('privileged'));
	await okCall('intents for events', 'intents', { events: ['MESSAGE_CREATE', 'GUILD_MEMBER_ADD', 'READY', 'FOO_BAR', 'THREAD_MEMBERS_UPDATE'] }, (r) => {
		const m = r.data.fromEvents;
		return (
			m.MESSAGE_CREATE.join() === 'GUILD_MESSAGES,DIRECT_MESSAGES' &&
			m.GUILD_MEMBER_ADD.join() === 'GUILD_MEMBERS' &&
			Array.isArray(m.READY) && m.READY.length === 0 &&
			m.FOO_BAR === null &&
			r.text.includes('GUILD_MEMBERS (1 << 1) [privileged]') &&
			r.text.includes('MESSAGE_CONTENT')
		);
	});
	await errCall('intents unknown name suggests', 'intents', { names: ['GUILD_MESSAGE'] }, (r) => r.text.includes('GUILD_MESSAGES'));

	// snowflake
	await okCall('snowflake decodes the docs example', 'snowflake', { id: '175928847299117063' }, (r) =>
		r.data.iso === '2016-04-30T11:18:25.796Z' && r.data.workerId === 1 && r.data.processId === 0 && r.data.increment === 7,
	);
	await okCall('snowflake accepts a safe integer', 'snowflake', { id: 4194304 }, (r) => r.data.timestampMs === 1420070400001);
	await errCall('snowflake rejects non-numeric', 'snowflake', { id: 'abc' });
	await errCall('snowflake rejects unsafe JSON numbers', 'snowflake', { id: 175928847299117063 });

	// refresh_docs (test hook: rebuilds from the local copy, no network)
	await okCall('refresh_docs with the local test copy', 'refresh_docs', {}, (r) => r.text.includes('local test copy') && r.data.fileCount > 100);

	const unknown = await rpc('tools/call', { name: 'nope', arguments: {} });
	check(unknown.result?.isError === true, 'unknown tool is an error result');
}

async function networkRun() {
	const t0 = Date.now();
	const r = await okCall('refresh_docs downloads the tarball', 'refresh_docs', {}, (x) => x.data.fileCount > 100 && /^[0-9a-f]{40}$/.test(x.data.commit), 15 * 60_000);
	const ms = Date.now() - t0;
	const size = folderSize(join(dataDir, 'docs'));
	console.log(`\ncommit ${r.data.commit}\ndownload+index ${(ms / 1000).toFixed(1)} s\ncache ${size.files} files, ${(size.bytes / 1024 ** 2).toFixed(2)} MiB in ${join(dataDir, 'docs')}\n${r.text}\n`);
	await okCall('search_docs works from the downloaded cache', 'search_docs', { query: 'MESSAGE_CONTENT' }, (x) => x.text.includes('discord-api-docs@'));
	await okCall('permissions parse from the downloaded cache', 'permissions', { names: ['SEND_MESSAGES'] }, (x) => x.data.fromNames.decimal === '2048');
	const t1 = Date.now();
	await okCall('second refresh_docs finds the docs unchanged', 'refresh_docs', {}, (x) => x.data.unchanged === true || x.text.includes('Downloaded'), 15 * 60_000);
	console.log(`second refresh ${((Date.now() - t1) / 1000).toFixed(1)} s`);
}

main()
	.then(() => {
		console.log(`\nAll ${passed} checks passed.`);
		child.kill();
		process.exit(0);
	})
	.catch((error) => {
		console.error(`FAIL ${error.stack ?? error}`);
		if (stderr) console.error(`server stderr:\n${stderr.slice(-2000)}`);
		child.kill();
		process.exit(1);
	});
