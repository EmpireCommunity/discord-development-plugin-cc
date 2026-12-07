> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (@discordjs/rest@2.6.3), discord.py@2.8.0a.

# Rate limits

Source: https://docs.discord.com/developers/topics/rate-limits (and the "Endpoints" note in https://docs.discord.com/developers/interactions/receiving-and-responding). Numbers below are as of 2026-12; Discord says limits change and must not be hard-coded, so fetch the live page before quoting them.

## 1. The layers

| Layer | Scope | Signal |
|---|---|---|
| **Per-route** | One route (often per HTTP method), counted separately for each **top-level resource** in the path: `channel_id`, `guild_id`, or `webhook_id` (+ token). Several routes may share one bucket. | `X-RateLimit-*` headers on most responses |
| **Global** | All requests of one bot (or one IP when there is no `Authorization` header). 50 requests per second as of 2026-12. | 429 with `global: true` and `X-RateLimit-Global` |
| **Shared / per-resource** | A limit on the resource itself, shared with everyone touching it | 429 with `X-RateLimit-Scope: shared` |
| **Invalid request limit** | Per **IP**: 401, 403 and 429 responses. 10,000 per 10 minutes as of 2026-12 (about 16-17 per second sustained). | Temporary Cloudflare block for everything on that IP |
| **Special cases** | Emoji routes are limited per guild and their headers may be inaccurate; expect occasional 429s. Some actions have their own JSON error codes (20028 channel write limit, 20029 server write limit, 30046 edits to messages older than 1 hour, 40062 service resource rate limited). | JSON `code` |

Exemption: the interaction callback endpoint and the follow-up / original-response webhook endpoints (`/interactions/{id}/{token}/callback`, `/webhooks/{application_id}/{token}...`) are **not** bound to the global limit, but share normal webhook rate-limit behavior.

Bots that regularly ignore rate limits can have their tokens revoked. Bots that genuinely need more than the global limit can ask Discord support (the docs link `https://dis.gd/rate-limit`).

## 2. Response headers

| Header | Meaning |
|---|---|
| `X-RateLimit-Limit` | Requests allowed in the window |
| `X-RateLimit-Remaining` | Requests left in the window |
| `X-RateLimit-Reset` | Epoch seconds (with decimals) when the bucket resets |
| `X-RateLimit-Reset-After` | Seconds (with decimals) until reset; prefer it over `Reset` to avoid clock skew |
| `X-RateLimit-Bucket` | Opaque bucket ID; routes with the same value share a limit. It does **not** include the top-level resource, so key your state by bucket + resource ID |
| `X-RateLimit-Global` | Only on 429: the global limit was hit |
| `X-RateLimit-Scope` | Only on 429: `user` (this bot), `global` (this bot, global), or `shared` (per resource; not counted toward the invalid request limit) |
| `Retry-After` | On 429: seconds to wait (integer) |

429 body: `{ "message": string, "retry_after": float seconds, "global": boolean, "code"?: integer }`. Prefer the body's `retry_after` (more precise) and fall back to `Retry-After`.

A 429 can also arrive while `X-RateLimit-Remaining` is above 0. That is a sub-limit; the libraries simply wait `retry_after` (discord.py logs it as a "sub-ratelimit"; `@discordjs/rest` reports `sublimitTimeout`).

## 3. Avoiding invalid requests

- **401:** stop all requests once a token is rejected. `@discordjs/rest` clears its token after a 401 on an authenticated request.
- **403:** check permissions before acting (R11). New in 2026-10 (as of 2026-12): `GET /guilds/{guild.id}/permissions/member/{user.id}` and `GET /channels/{channel.id}/permissions/member/{user.id}` (plus `.../permissions/role/{role.id}`) return computed permissions as a string bitfield, so you do not have to compute them yourself. These routes are not in `discord-api-types` 0.38.62's `Routes`; call them by path.
- **429:** respect `Remaining` / `Reset-After` before sending; do not fire requests at an exhausted bucket.
- **404 on a webhook:** delete it from your config; repeated use leads to a temporary restriction.
- Large apps that can reach roughly 10,000 requests per 10 minutes should count their own invalid responses.

## 4. Library behavior

### @discordjs/rest (discord.js `client.rest`)

- Queues requests per bucket hash + major parameter and enforces the global limit locally (`globalRequestsPerSecond`, default 50). Waits on 429 and retries without counting it as a retry.
- Retries 5xx responses, timeouts and connection resets up to `retries` times (default 3) **for every method, including `POST`**, then throws `HTTPError`. Request timeout: `timeout` (default 15,000 ms). Extra wait added to each reset: `offset` (default 50 ms).
- `RESTEvents.RateLimited` (`'rateLimited'`) emits `RateLimitData`: `global`, `hash`, `limit`, `majorParameter`, `method`, `retryAfter` (ms), `route`, `scope`, `sublimitTimeout`, `timeToReset` (ms), `url`. It is emitted when the queue waits on a known exhausted bucket or on the global limit (which covers most requests after a 429); a 429 itself, notably on a sub-limit, only shows up in `RESTEvents.Debug`.
- `RESTEvents.InvalidRequestWarning` emits `{ count, remainingTime }` every `invalidRequestWarningInterval` invalid responses (default 0 = off).
- `rejectOnRateLimit` (instance option in the published 2.6.3 typings): a `RateLimitQueueFilter` `(data) => boolean | Promise<boolean>` or an array of route prefixes. When it matches, the request throws `RateLimitError` (same fields as `RateLimitData`) instead of waiting. The v14 source tree adds `true`/`false` and a per-request `rejectOnRateLimit` in `RequestData`; check your installed version's typings before relying on that.
- Other events: `RESTEvents.Response`, `RESTEvents.Debug` (`'restDebug'`), `HandlerSweep`, `HashSweep`.

### discord.py `HTTPClient`

- Keeps a `Ratelimit` per bucket hash + major parameters (`channel_id`, `guild_id`, `webhook_id`, `webhook_token`), reads `X-Ratelimit-Remaining` / `Reset-After`, and pre-emptively waits when a bucket is exhausted.
- On 429 it sleeps `retry_after` from the body; a global 429 blocks all requests until it passes. Up to 5 attempts per request.
- The `RateLimited` docstring says it is not raised for global limits, but the code compares `retry_after` with the cap before checking `global`, so a long global 429 raises too.
- `Client(max_ratelimit_timeout=seconds)` (minimum 30): if a non-global wait would be longer, raises `discord.RateLimited(retry_after)` instead. `RateLimited` does not subclass `HTTPException`.
- A 429 whose response lacks the `Via` header, or whose body is not JSON, is treated as a probable Cloudflare ban and raised immediately as `HTTPException` (status 429).
- Retries 500, 502, 504 and 524 with a growing sleep (for every method, including `POST`), and connection resets; other 5xx raise `DiscordServerError`.
- `Client(assume_unsync_clock=True)` (default) uses `Reset-After` instead of the local clock.

Do not wrap either library in your own aggressive retry loop; you would multiply requests against an already limited bucket. Because both retry `POST` on 5xx, a message can be created twice; send `nonce` + `enforce_nonce` where duplicates matter.

## 5. Raw `fetch()` with correct 429 handling

For code that cannot use a library (edge functions, minimal scripts). Node 18+ or any runtime with `fetch`. This version serializes requests per bucket only loosely; for heavy concurrent traffic use a library or add a per-bucket queue.

```ts
const API = 'https://discord.com/api/v10';
const USER_AGENT = 'DiscordBot (https://example.com/my-bot, 1.0.0)'; // your project URL and version

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
interface BucketState { remaining: number; resetAt: number }

const bucketForRoute = new Map<string, string>(); // "GET /channels/:id/messages" -> bucket hash
const buckets = new Map<string, BucketState>(); // bucket hash + top-level ID -> state
let globalResetAt = 0;
let tokenRejected = false; // set after a 401: stop sending authenticated requests

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class DiscordHttpError extends Error {
	constructor(
		readonly status: number,
		readonly code: number | undefined,
		readonly body: unknown,
		method: Method,
		route: string,
	) {
		super(`${method} ${route} -> ${status}${code === undefined ? '' : ` (code ${code})`}`);
	}
}

/** Route key safe to log (tokens redacted, IDs replaced) and the top-level resource of the bucket. */
function routeInfo(method: Method, path: string) {
	const withoutQuery = path.split('?')[0] ?? path;
	// Redact webhook and interaction tokens first, then replace IDs.
	const redacted = withoutQuery.replace(/^\/(webhooks|interactions)\/(\d+)\/[^/]+/, '/$1/$2/:token');
	const routeKey = `${method} ${redacted.replace(/\/\d{16,20}/g, '/:id')}`;
	const top = /^\/(channels|guilds|webhooks)\/(\d{16,20})(?:\/([^/?]+))?/.exec(path);
	// For webhooks the token is part of the top-level resource; only a placeholder is stored.
	const major = top ? `${top[1]}:${top[2]}${top[1] === 'webhooks' && top[3] ? ':token' : ''}` : 'global';
	return { routeKey, major };
}

export async function discordRequest<T>(
	method: Method,
	path: `/${string}`,
	options: { body?: unknown; reason?: string; auth?: boolean; maxAttempts?: number } = {},
): Promise<T> {
	const token = process.env.DISCORD_TOKEN;
	if (options.auth !== false && (!token || tokenRejected)) {
		throw new Error(tokenRejected ? 'Token was rejected (401); fix it before sending more requests' : 'DISCORD_TOKEN is not set');
	}
	const { routeKey, major } = routeInfo(method, path);
	const maxAttempts = options.maxAttempts ?? 5;
	const idempotent = method !== 'POST';

	for (let attempt = 1; ; attempt++) {
		// 1. Wait out a known global or bucket limit before sending.
		const now = Date.now();
		if (globalResetAt > now) await sleep(globalResetAt - now);
		const hash = bucketForRoute.get(routeKey);
		const state = hash ? buckets.get(`${hash}:${major}`) : undefined;
		if (state && state.remaining <= 0 && state.resetAt > Date.now()) await sleep(state.resetAt - Date.now());

		const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
		if (options.auth !== false) headers.Authorization = `Bot ${token}`;
		if (options.reason) headers['X-Audit-Log-Reason'] = encodeURIComponent(options.reason);
		if (options.body !== undefined) headers['Content-Type'] = 'application/json';

		const res = await fetch(API + path, {
			method,
			headers,
			body: options.body === undefined ? undefined : JSON.stringify(options.body),
		});

		// 2. Record bucket state from the headers.
		const bucket = res.headers.get('X-RateLimit-Bucket');
		if (bucket) {
			bucketForRoute.set(routeKey, bucket);
			const remaining = Number(res.headers.get('X-RateLimit-Remaining') ?? '1');
			const resetAfter = Number(res.headers.get('X-RateLimit-Reset-After') ?? '0');
			buckets.set(`${bucket}:${major}`, { remaining, resetAt: Date.now() + resetAfter * 1000 });
		}

		if (res.status === 204) return undefined as T;
		const text = await res.text();
		let data: unknown;
		try {
			data = text ? JSON.parse(text) : undefined;
		} catch {
			data = text; // non-JSON (for example a Cloudflare page)
		}

		if (res.ok) return data as T;
		// 401s count toward the invalid request limit: never send with this token again.
		if (res.status === 401 && options.auth !== false) tokenRejected = true;

		const json = (typeof data === 'object' && data !== null ? data : {}) as {
			code?: number;
			retry_after?: number;
			global?: boolean;
		};

		// 3. 429: wait retry_after (body, seconds) or Retry-After (header), then retry the same request.
		if (res.status === 429) {
			const retryAfterSeconds = json.retry_after ?? Number(res.headers.get('Retry-After') ?? 'NaN');
			if (typeof data === 'string' || !Number.isFinite(retryAfterSeconds)) {
				// Probably a Cloudflare block, not a Discord rate limit: stop instead of hammering.
				throw new DiscordHttpError(429, undefined, data, method, routeKey);
			}
			if (attempt >= maxAttempts) throw new DiscordHttpError(429, json.code, data, method, routeKey);
			const waitMs = retryAfterSeconds * 1000;
			if (json.global === true || res.headers.has('X-RateLimit-Global')) globalResetAt = Date.now() + waitMs;
			await sleep(waitMs);
			continue;
		}

		// 4. 5xx: back off and retry only idempotent requests; a POST may already have been applied.
		if (res.status >= 500 && idempotent && attempt < maxAttempts) {
			await sleep(1000 * 2 ** (attempt - 1));
			continue;
		}

		// 5. Everything else is a real error: surface the JSON code (and the errors tree) to the caller.
		throw new DiscordHttpError(res.status, json.code, data, method, routeKey);
	}
}

// Usage:
// const messages = await discordRequest<unknown[]>('GET', `/channels/${channelId}/messages?limit=100`);
// await discordRequest('PATCH', `/guilds/${guildId}/members/${userId}`, {
// 	body: { communication_disabled_until: new Date(Date.now() + 600_000).toISOString() },
// 	reason: 'Spam',
// });
```

Notes:
- The error message uses the route key (webhook and interaction tokens redacted, IDs replaced), never the raw path, so tokens do not reach logs.
- It fails fast when `DISCORD_TOKEN` is missing and refuses further authenticated requests after a 401, so a bad token does not burn the invalid request budget.
- For interaction callbacks and webhook-token routes pass `auth: false`.
- To retry a message-creating `POST` safely, send `nonce` (up to 25 characters) with `enforce_nonce: true`; a duplicate within a few minutes returns the original message instead of creating a new one (https://docs.discord.com/developers/resources/message#create-message).
