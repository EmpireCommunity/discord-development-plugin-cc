---
name: discord-rest-api
description: Use when the user calls the Discord HTTP API directly (fetch, requests, curl) or through @discordjs/rest, Routes, client.rest or discord.py's HTTPClient and needs the v10 base URL, Authorization headers (Bot vs Bearer), User-Agent, rate limits (X-RateLimit-* headers, buckets, global limit, 429 and retry_after, shared scope, invalid request limit, Cloudflare bans), JSON error codes and the errors tree (50035, 50013, 10008, 40333), DiscordAPIError, RateLimitError, HTTPException, X-Audit-Log-Reason, pagination (before/after/around, limit), snowflakes (creation time, Discord epoch, BigInt, IDs as strings), CDN image URLs (size, WebP, animated a_ hashes), multipart with payload_json, or safe retries. Symptoms include "You are being rate limited", "Invalid Form Body" and IDs losing precision in JavaScript. Not for Gateway and intents (discord-gateway), interaction responses (discord-interactions), message and embed payloads (discord-messages) or OAuth2 and permission math (discord-oauth2-permissions).
---

# Discord HTTP (REST) API

## Mental model

Every Discord action that is not a Gateway event is an HTTPS request to `https://discord.com/api/v10/...`. The request carries an `Authorization` header that identifies **who** is calling (a bot, or a user through an OAuth2 Bearer token), a `User-Agent` that identifies the library, and a JSON or `multipart/form-data` body. The response is JSON, or `204 No Content`.

Four mechanisms shape almost every bug in this area:

1. **Rate limits.** Each route belongs to a **bucket** (`X-RateLimit-Bucket`), counted separately per top-level resource (channel, guild, webhook). On top of that, a bot has a **global** limit (50 requests per second, as of 2026-12). Exceeding a limit returns **429** with `retry_after`.
2. **Invalid request limit.** An IP that produces too many 401, 403 and 429 responses (10,000 per 10 minutes, as of 2026-12) is temporarily blocked at Cloudflare, for **every** bot on that IP.
3. **Errors.** Failures return an HTTP status **and** a JSON body with a numeric `code`, a `message` and, for validation failures, an `errors` tree that points at the exact bad field.
4. **Snowflakes.** IDs are 64-bit integers serialized as **strings**. They encode their creation time, so they double as pagination cursors.

Libraries (`@discordjs/rest`, which discord.js uses as `client.rest`, and discord.py's `HTTPClient`) already implement versioning, headers, per-bucket queues, 429 retries and multipart. Prefer them; write raw HTTP only for serverless code, other languages or endpoints a library does not wrap yet.

## Decision guide

| Situation | Use |
|---|---|
| discord.js bot | Library methods; for unwrapped endpoints `client.rest.get/post(Routes.x(...))`. Never a second `REST` with the same token |
| Script, cron job, serverless or HTTP-only app in TS/JS | `new REST({ version: '10' }).setToken(...)` with `Routes` from `discord-api-types/v10` (or `@discordjs/core`'s typed `API`; see the `discord-js` skill) |
| discord.py bot | Model methods (`member.timeout`, `channel.history`, `guild.audit_logs`); they take `reason=` and paginate for you |
| Another language, or no dependencies allowed | Raw HTTP that follows `references/rate-limits.md` (it has a correct `fetch()` 429 handler) |
| Acting **as a user** (OAuth2) | `Authorization: Bearer <token>`; `@discordjs/rest` `authPrefix: 'Bearer'`. Flow details: `discord-oauth2-permissions` |
| Webhook token routes and interaction callbacks | No `Authorization` header (the token is in the path); `@discordjs/rest` `auth: false` |

## Workflow

### 1. Build the request

- **Base URL and version:** `https://discord.com/api/v10`. Always put the version in the path; omitting it routes to the deprecated default version (R15). Versions 9 and 10 are available as of 2026-12; discontinued versions fail with 400.
- **Headers:** `Authorization: Bot <token>` for bots, `Bearer <token>` for OAuth2 users; `User-Agent: DiscordBot ($url, $versionNumber)`; a valid `Content-Type` (`application/json`, `application/x-www-form-urlencoded` or `multipart/form-data`), or the API answers 50035.
- **Tokens** come from the environment only (R1). Never log full request URLs for webhook or interaction routes: the token is part of the path.
- **Files:** `multipart/form-data` with `files[n]` parts plus a `payload_json` part holding the JSON body; reference uploads as `attachment://<filename>` and list them in `attachments` with the matching `id`. Details: `references/requests-and-pagination.md`.
- **Audit-log reason:** for moderation and management actions, send `X-Audit-Log-Reason` (1-512 characters, URL-encoded UTF-8). `@discordjs/rest` takes `reason` and encodes it; discord.js and discord.py methods accept `reason`. Do not put a `reason` field in the JSON body for this purpose; the header is the supported mechanism.

### 2. Respect rate limits (R7)

- Never hard-code limits. Read `X-RateLimit-Remaining` and `X-RateLimit-Reset-After` and track buckets by `X-RateLimit-Bucket` plus the top-level ID in the path.
- On 429, wait `retry_after` from the body (seconds, float; fall back to the `Retry-After` header), then retry the same request. If `global` is true or `X-RateLimit-Global` is present, pause **all** requests.
- `X-RateLimit-Scope: shared` means a per-resource limit shared with others; it does not count toward the invalid request limit, but still wait.
- The interaction callback and follow-up endpoints are **not** bound to the global limit (they still have webhook-style per-route limits).
- Watch for invalid requests: stop using a token after a 401, check permissions before acting (R11) to avoid 403s, and discard a webhook after a 404.
- Configure the library instead of wrapping it in your own retry loop:
  - `@discordjs/rest`: listen to `RESTEvents.RateLimited` and `RESTEvents.InvalidRequestWarning` (with `invalidRequestWarningInterval`), and set `rejectOnRateLimit` to throw `RateLimitError` instead of waiting long.
  - discord.py: `Client(max_ratelimit_timeout=...)` (minimum 30 s) raises `discord.RateLimited` instead of sleeping longer than that (its docstring says global limits are always waited out, but in code a 429 whose `retry_after` exceeds the cap raises even when global).

Full detail, headers, library internals and the `fetch()` handler: `references/rate-limits.md`.

### 3. Handle errors by `code`, not by message text

Branch on the numeric JSON `code` (the `message` text can change) and use the HTTP status as the coarse class. For 50035, read the `errors` tree: it mirrors the request body (`embeds.0.fields.3.value._errors`). Common codes and what to do: `references/errors.md`.

- discord.js / `@discordjs/rest`: `DiscordAPIError` (`code`, `status`, `method`, `url`, `rawError`, `requestBody`; `message` already contains the flattened `errors` tree), `RateLimitError`, `HTTPError` (5xx after retries). Compare `code` with `RESTJSONErrorCodes` from `discord-api-types/v10`.
- discord.py: `discord.HTTPException` (`status`, `code`, `text` with the flattened errors), subclasses `Forbidden` (403), `NotFound` (404), `DiscordServerError` (5xx), plus `discord.RateLimited` (not an `HTTPException`).

### 4. Paginate with snowflakes

- List endpoints take `before`, `after` (and for channel messages `around`, mutually exclusive) plus `limit`. Defaults and maximums differ per endpoint (messages 1-100, default 50; guild members 1-1000; bans up to 1000; audit log 1-100). Check the endpoint page before hard-coding.
- To start from a point in time, build a snowflake from a timestamp: `(ms - 1420070400000) << 22`. In JS use BigInt, `((BigInt(ms) - 1420070400000n) << 22n).toString()`, because `<<` on a `number` truncates to 32 bits.
- Stop when a page is shorter than `limit` or empty; never loop without a stop condition.
- Libraries paginate for you: discord.py `channel.history()`, `guild.bans()`, `guild.audit_logs()`, `guild.fetch_members()`; discord.js returns one page per call (`channel.messages.fetch({ before, limit })`, `guild.bans.fetch(...)`, `guild.members.list(...)`), so loop yourself.

Details and per-endpoint notes: `references/requests-and-pagination.md`.

### 5. Treat IDs as strings and read time from them

- Keep snowflakes as `string` in JS/TS (discord-api-types' `Snowflake` is `string`). Convert to `BigInt` for math and comparison, never to `number` (R16).
- Creation time: `(BigInt(id) >> 22n) + 1420070400000n` ms. Use `SnowflakeUtil.timestampFrom(id)` in discord.js and `discord.utils.snowflake_time(id)` in discord.py; `discord.utils.time_snowflake(dt)` builds one.
- Other large integers also arrive as strings: permission bitfields, and `flags_new` on the application object (added 2026-05-07, as of 2026-12).

### 6. Build CDN URLs from hashes

Image URLs are `https://cdn.discordapp.com/<path>/<hash>.<ext>?size=<power of two 16-4096>`. Hashes starting with `a_` are animated: request `.webp?animated=true` (Discord's recommendation) or `.gif`. Endpoint table, formats and the default avatar formula: `references/snowflakes-and-cdn.md`.

## Rules

The R-numbered rules come from the `discord-app-architecture` skill (`references/rules.md` there).

- **R7, rate limits:** never hard-code limits, honor `retry_after`, never poll in tight loops, keep invalid requests low.
- **R11, permissions:** check before acting; handle 50013 and 50001 by telling the user what to grant, never by retrying.
- **R15, version and User-Agent:** `/api/v10` and `DiscordBot (url, version)`.
- **R16, snowflakes:** strings in JS, never `number`; never hard-code IDs.
- **R1, secrets:** tokens from env; redact webhook and interaction tokens from logged URLs.
- **Retry only what is safe.** Retry 429 always (after waiting) and 502/5xx with backoff for `GET`, `PUT`, `DELETE` and idempotent `PATCH`. A `POST` that creates something (messages) may already have been applied when it timed out or returned 5xx, and **both libraries retry 5xx and timeouts regardless of method** (`@discordjs/rest` up to `retries`, discord.py on 500/502/504/524). Where a duplicate matters, send `nonce` with `enforce_nonce: true` so a repeat within a few minutes returns the original message (discord.py sets `enforce_nonce` when you pass `nonce=`; discord.js has `enforceNonce`), or use a dedicated `REST` with `retries: 0` for non-idempotent scripts.
- **Operate idempotently.** The API is eventually consistent; actions may apply in any order and Gateway events may arrive zero, one or several times.
- **Verify volatile facts on the live page (R17)**: rate-limit numbers, upload limits and error codes change. Recent changes are listed in `references/recent-changes.md`.

## Pitfalls and troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Many 429s, bot slows down | Custom retry loop around the library, or parallel raw requests ignoring buckets | Remove the extra retries; let one limiter queue per bucket; watch `RESTEvents.RateLimited` |
| All requests fail with 403/429 HTML or error 40333, other bots on the same host too | Cloudflare ban after too many invalid requests, or missing `User-Agent` | Stop traffic, fix the 401/403/429 source, send a valid `User-Agent`; wait out the block |
| discord.py raises `HTTPException` with status 429 at once | The library judged it a Cloudflare block (429 without a `Via` header or with a non-JSON body) | Same as above; check `e.response.headers` |
| `401 Unauthorized` / 40001 | Wrong or reset token, missing `Bot ` prefix | Fix the token in env; `@discordjs/rest` clears its token after a 401 |
| `403` / 50013 Missing Permissions | Bot lacks the permission, or the target's top role is above the bot's | Check permissions and role hierarchy first (R11); permission math is in the `discord-oauth2-permissions` skill |
| `403` / 50001 Missing Access | Bot cannot see the channel or guild | Grant View Channel or re-invite; skip the resource |
| `400` / 50035 Invalid Form Body | Body fails validation | Read the `errors` path; fix that field |
| `400` / 50109 or 50035 on every request | Malformed JSON or wrong `Content-Type` | Send `Content-Type: application/json` with valid JSON |
| `404` / 10008, 10003, 10007 | Message, channel or member was deleted or never existed | Treat as gone; do not retry |
| 10062 Unknown interaction / 40060 already acknowledged | Interaction answered too late or twice | See the `discord-interactions` skill |
| IDs end in `00` or do not match | Parsed as JS `number` | Keep strings; use `BigInt` |
| Bulk delete fails with 400 / 50034 | A message older than 2 weeks, or duplicate IDs | Filter with the snowflake timestamp first; 2-100 IDs per call |
| `GET /guilds/{id}/channels` returns fewer channels | Channels without View Channel are omitted for all bots since 2026-11-16 (as of 2026-12) | Grant access; detect obfuscation over the Gateway with the `CHANNEL_OBFUSCATED` flag |
| `GET /users/@me/guilds` returns 400 | Large bot sharding requires the `shard` query parameter (since 2026-09-15, as of 2026-12) | Pass `shard` for each value in `0..max_concurrency-1` |
| Search Guild Messages returns 202 / 110000 | Guild not indexed yet | Wait `retry_after` from the body, then retry |
| Avatar URL 404 or static | Wrong extension for an `a_` hash, or size not a power of two | Use `.webp?animated=true` or `.gif`; size 16-4096 |

## References

- `references/rate-limits.md`: headers, buckets, scopes, global and invalid request limits, library behavior and a raw `fetch()` 429 handler. Read before writing any HTTP client code or debugging 429s.
- `references/errors.md`: error body shape, flattening the `errors` tree, HTTP statuses, the JSON codes that matter and how to react, library error classes. Read when handling or diagnosing failures.
- `references/requests-and-pagination.md`: auth variants, headers, query strings, JSON vs multipart, `payload_json`, attachments, audit-log reasons, pagination per endpoint, idempotent retries. Read when building requests by hand.
- `references/snowflakes-and-cdn.md`: snowflake layout and conversions, ID serialization, CDN endpoints, formats, sizes, animated hashes and signed attachment URLs. Read for IDs, timestamps and image URLs.
- `references/recent-changes.md`: a REST-relevant selection of HTTP API changelog items from the last 12 months. Read when behavior differs from older knowledge.

## Examples

- `examples/js/rest-client.ts`: standalone `@discordjs/rest` script with `Routes`, rate-limit events and a reject filter, message pagination with `before`, BigInt snowflake helpers, a member timeout with an audit-log reason, and `DiscordAPIError` / `RateLimitError` / `HTTPError` handling with token redaction.
- `examples/py/rest_errors.py`: discord.py bot with `max_ratelimit_timeout`, a `/timeout` command handling `Forbidden`, `NotFound` and `HTTPException.code`/`status`, a `/snowflake` command using `snowflake_time`, and history pagination by time.

## Official docs

Append `.md` to any docs URL for markdown (for example `https://docs.discord.com/developers/topics/rate-limits.md`); `https://docs.discord.com/llms.txt` indexes every page. **Fetch the live page whenever exact limits, error codes or headers matter.**

- https://docs.discord.com/developers/reference (versioning, auth, snowflakes, User-Agent, image formatting, uploads)
- https://docs.discord.com/developers/topics/rate-limits
- https://docs.discord.com/developers/topics/opcodes-and-status-codes (HTTP and JSON error codes)
- https://docs.discord.com/developers/resources/audit-log (`X-Audit-Log-Reason`)
- https://docs.discord.com/developers/resources/message (Get Channel Messages, Bulk Delete, `nonce`)
- https://docs.discord.com/developers/interactions/receiving-and-responding (endpoints exempt from the global limit)
- https://docs.discord.com/developers/change-log (filter by the HTTP API tag)
