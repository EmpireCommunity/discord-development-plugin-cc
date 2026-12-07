// Minimal Discord REST client for the application toolset.
//
// - Host is fixed: every request goes to API_BASE (https://discord.com/api/v10) + a validated path.
//   No argument or environment variable can change it.
// - Auth: "Authorization: Bot <token>" with the token from the plugin's userConfig (ctx.requireToken()).
// - 429: waits retry_after (body, else Retry-After header) up to MAX_RETRIES times, each wait capped.
// - 401: stops using the token for the rest of this process and explains how to fix it.
// - Other errors: "DiscordAPIError"-style message with the JSON code and the flattened errors tree.
// Facts: https://docs.discord.com/developers/topics/rate-limits,
//        https://docs.discord.com/developers/topics/opcodes-and-status-codes,
//        https://docs.discord.com/developers/reference#error-messages

import { API_BASE, ToolError } from './context.mjs';

const MAX_RETRIES = 2; // 429 retries per request
const MAX_WAIT_SECONDS = 10; // longer waits are returned to the caller instead of blocking
const MAX_ERROR_LINES = 30;
const SAFE_PATH = /^\/(?:[A-Za-z0-9@_.-]+\/?)*$/;

const rejectedContexts = new WeakSet(); // contexts whose token got a 401
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Flattens Discord's nested `errors` object into "path: CODE message" lines. */
export function flattenErrors(node, path = '') {
	if (!node || typeof node !== 'object') return [];
	const out = [];
	for (const [key, value] of Object.entries(node)) {
		if (key === '_errors' && Array.isArray(value)) {
			for (const e of value) out.push(`${path || '(body)'}: ${e?.code ?? 'ERROR'}${e?.message ? ` ${e.message}` : ''}`);
		} else {
			out.push(...flattenErrors(value, path ? `${path}.${key}` : key));
		}
	}
	return out;
}

/** Replaces snowflakes in a path so messages stay short and generic. */
function routeLabel(method, path) {
	return `${method} ${path.replace(/\/\d{15,22}(?=\/|$)/g, '/:id')}`;
}

export function formatApiError(method, path, status, body) {
	const route = routeLabel(method, path);
	if (body && typeof body === 'object') {
		const head = `Discord API error ${body.code ?? '?'} ${body.message ?? ''}`.trim();
		const lines = flattenErrors(body.errors);
		const shown = lines.slice(0, MAX_ERROR_LINES).map((line) => `  - ${line}`);
		if (lines.length > shown.length) shown.push(`  - ... ${lines.length - shown.length} more`);
		return `${head} (HTTP ${status} on ${route})${shown.length ? `:\n${shown.join('\n')}` : ''}`;
	}
	const snippet = typeof body === 'string' ? body.replace(/\s+/g, ' ').slice(0, 200) : '';
	return `Discord API error (HTTP ${status} on ${route})${snippet ? `: ${snippet}` : ''}`;
}

const UNAUTHORIZED =
	'Discord answered 401 Unauthorized: the configured bot token is invalid or was reset. ' +
	'Open the Developer Portal > your app > Bot > Reset Token, then update the plugin option "bot_token" ' +
	'(/plugin in Claude Code, or `claude plugin configure discord-dev --values-stdin`) and restart Claude Code. No further requests will be sent with this token until then.';

/** Creates a client bound to the configured token. Throws ToolError when no token is configured. */
export function createRest(ctx) {
	const token = ctx.requireToken();
	const sleep = ctx.sleep ?? defaultSleep;

	async function request(method, path, { body, query } = {}) {
		if (!SAFE_PATH.test(path) || path.includes('..')) throw new ToolError(`Refusing to call an unexpected API path: ${path}`);
		if (rejectedContexts.has(ctx)) throw new ToolError(UNAUTHORIZED);
		let url = `${API_BASE}${path}`;
		if (query) {
			const params = new URLSearchParams();
			for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
			const qs = params.toString();
			if (qs) url += `?${qs}`;
		}
		const headers = { Authorization: `Bot ${token}` };
		if (body !== undefined) headers['Content-Type'] = 'application/json';
		const payload = body === undefined ? undefined : JSON.stringify(body);

		for (let attempt = 0; ; attempt++) {
			const res = await ctx.http(url, { method, headers, body: payload, timeoutMs: 30_000 });
			if (res.status === 204) return null;
			const text = await res.text();
			let data = text;
			try {
				data = text ? JSON.parse(text) : null;
			} catch {
				// Non-JSON body (for example a Cloudflare page); keep the text.
			}
			if (res.ok) return data;

			if (res.status === 401) {
				rejectedContexts.add(ctx);
				throw new ToolError(UNAUTHORIZED);
			}
			if (res.status === 429) {
				const seconds = Number(data?.retry_after ?? res.headers.get('retry-after'));
				if (typeof data !== 'object' || data === null || !Number.isFinite(seconds)) {
					throw new ToolError(
						`Discord returned 429 without a rate-limit body on ${routeLabel(method, path)}; this usually means a temporary Cloudflare block. Wait a few minutes before retrying.`,
					);
				}
				const scope = data.global ? 'global' : (res.headers.get('x-ratelimit-scope') ?? 'route');
				if (attempt >= MAX_RETRIES || seconds > MAX_WAIT_SECONDS) {
					throw new ToolError(
						`Rate limited by Discord (${scope}) on ${routeLabel(method, path)}: retry after ${seconds.toFixed(1)} s.` +
							(data.code ? ` JSON code ${data.code}.` : ''),
					);
				}
				ctx.log(`429 on ${routeLabel(method, path)}, waiting ${seconds}s (${scope})`);
				await sleep(Math.ceil(seconds * 1000) + 50);
				continue;
			}
			// One retry for an idempotent read on a server error.
			if (res.status >= 500 && method === 'GET' && attempt === 0) {
				await sleep(1000);
				continue;
			}
			let message = formatApiError(method, path, res.status, data);
			if (data?.code === 50001 && /\/guilds\/\d+\/commands/.test(path)) {
				message +=
					'\nThe app is not installed in that server with the applications.commands scope (the bot scope includes it). Install it with the link from install_url, then retry.';
			}
			throw new ToolError(ctx.redact(message));
		}
	}

	return {
		request,
		get: (path, query) => request('GET', path, { query }),
		patch: (path, body) => request('PATCH', path, { body }),
		put: (path, body) => request('PUT', path, { body }),
		post: (path, body) => request('POST', path, { body }),
		delete: (path) => request('DELETE', path),
	};
}
