> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (@discordjs/rest@2.6.3, discord-api-types@0.38.62), discord.py@2.8.0a.

# Building requests, uploads, audit-log reasons and pagination

Main source: https://docs.discord.com/developers/reference. Endpoint-specific facts cite their resource page.

## 1. Base URL and versions

- Base: `https://discord.com/api`, with the version in the path: `https://discord.com/api/v10/...`.
- As of 2026-12: v10 and v9 are **available**, v8, v7 and v6 are **deprecated** (v6 is still the default when the version is omitted), v5 and older are **discontinued** and return 400. Error 50041 means an invalid version.
- Libraries: `@discordjs/rest` `version` option (default `'10'`), discord.py `Route.BASE` = `https://discord.com/api/v10`.
- All traffic is HTTPS (TLS 1.2).

## 2. Authentication

Format: `Authorization: <TYPE> <TOKEN>`.

| Type | Use | Notes |
|---|---|---|
| `Bot <bot token>` | A bot acting as itself | The token from the Bot page of the app; env only (R1) |
| `Bearer <access token>` | Acting for a user who authorized the app with OAuth2 | Only the endpoints allowed by the granted scopes. `@discordjs/rest`: `authPrefix: 'Bearer'` (instance or per request). See `discord-oauth2-permissions` |
| `Basic base64(client_id:client_secret)` | **Only** the OAuth2 token endpoints | Server-side only |
| none | Webhook-token routes (`/webhooks/{id}/{token}`) and interaction callbacks / follow-ups | The token in the path is the credential. `@discordjs/rest`: `auth: false` |

A 401 means a missing or invalid header. Stop sending with that token (invalid requests count toward the Cloudflare limit).

## 3. Other headers

- **User-Agent (required):** `DiscordBot ($url, $versionNumber)`; extra text may follow. Without a valid one, Cloudflare may block the request (JSON code 40333). `@discordjs/rest` sends `DiscordBot (https://discord.js.org, <version>)` plus `userAgentAppendix`; discord.py sends `DiscordBot (https://github.com/Rapptz/discord.py <version>) Python/<x.y> aiohttp/<version>`.
- **Content-Type (required with a body):** `application/json`, `application/x-www-form-urlencoded` or `multipart/form-data`. A wrong or missing one returns 50035.
- **X-Audit-Log-Reason (optional):** see section 6.

## 4. Query strings

- Booleans: `true`/`True`/`1` and `false`/`False`/`0` are accepted.
- Arrays: repeat the parameter (`?id=1&id=2`) unless the endpoint says otherwise.
- `@discordjs/rest`: `query: makeURLSearchParams({ limit: 100, before })`. It drops `null`/`undefined` and stringifies values; since 2.6.3 (2026-07-19) it accepts arrays, repeated by default (`arrayFormat: 'repeat'`, or `'comma'`).

## 5. Bodies: JSON vs multipart

- **No files:** JSON body with `Content-Type: application/json`. `@discordjs/rest`: `body: {...}` (raw API field names in snake_case, not discord.js option objects).
- **With files:** `multipart/form-data`.
  - Each file is a part named `files[n]` with a `Content-Disposition` that includes `filename`. `n` is a placeholder ID.
  - Non-file fields go either as separate form fields or, usually, as one JSON part named `payload_json`.
  - In the JSON, list the uploads in `attachments: [{ "id": n, "filename": "...", "description": "..." }]` where `id` matches `files[n]`, and reference them as `attachment://<filename>` in embeds or components. Embed images by attachment support `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`.
  - `@discordjs/rest`: `files: [{ name, data, contentType?, key? }]` plus `body`; the body becomes `payload_json` unless `appendToFormData: true`. Default keys are `files[0]`, `files[1]`, ...; set `key: 'files[<id>]'` to choose the placeholder.
  - discord.py builds the multipart and `payload_json` for you from `discord.File`.
- **Editing attachments (PATCH):** the `attachments` array is the full list to keep; existing attachments missing from it are removed. Since 2026-06-24 (as of 2026-12) you can also change `description` and `is_spoiler` of existing attachments; `is_spoiler: true` replaces the legacy `SPOILER_` filename prefix for marking spoilers.
- **Upload size:** limit applies per file; default 20 MiB for users, bots, webhooks and interaction responses since 2026-09-03 (was 10 MiB), higher with Nitro or server boosts. Interactions carry `attachment_size_limit`. Too large: 40005 or 50045. Max attachments per message: 10 (code 30015).
- **Image data fields** (avatars, icons, emoji creation): a data URI, `data:image/png;base64,<data>`, with the matching content type (`image/jpeg`, `image/png`, `image/gif`).

## 6. `X-Audit-Log-Reason`

Source: https://docs.discord.com/developers/resources/audit-log.

- A request header on endpoints whose docs say they support it (bans, kicks, timeouts, role and channel edits, deletes, ...). The value becomes the audit log entry's `reason`.
- 1-512 characters of **URL-encoded** UTF-8. Encode it (`encodeURIComponent`) or non-ASCII text breaks. `@discordjs/rest` (`reason` option) and discord.py (`reason=`; quoted with `urllib.parse.quote`) encode for you.
- Since API v10 the header replaces any `reason` body or query parameter.
- Reasons are visible to server members who can view the audit log and to apps that read it. Do not put secrets or private data in them.
- **Audit log entry merging** (documented 2026-10-29, as of 2026-12): some actions repeated quickly by the same actor update the original entry; only the **first** request's reason is kept, and the merged updates do not fire a Gateway event.

## 7. Pagination

The common pattern: `before` and/or `after` take a snowflake ID, `limit` sets the page size. Because snowflakes are time-ordered, you can build a cursor from a timestamp (`references/snowflakes-and-cdn.md`); `0` also works as "from the beginning".

| Endpoint | Params | Order and limits (as of 2026-12) |
|---|---|---|
| `GET /channels/{id}/messages` | `around` **or** `before` **or** `after` (mutually exclusive), `limit` 1-100, default 50 | Newest first. Without Read Message History returns no messages |
| `GET /guilds/{id}/members` | `after` (highest user ID of the previous page, default 0), `limit` 1-1000, default 1 | Needs the `GUILD_MEMBERS` privileged intent |
| `GET /guilds/{id}/bans` | `before`, `after`, `limit` up to 1000 (default 1000) | Ascending by user ID; if both given only `before` is used |
| `GET /guilds/{id}/audit-logs` | `before`, `after`, `limit` 1-100 (default 50), `user_id`, `action_type` | Entry IDs |
| `GET /users/@me/guilds` | `before`, `after`, `limit` 1-200 (default 200), `with_counts`, `shard` | Since 2026-09-15 apps using **large bot sharding** must pass `shard` (0 to `max_concurrency - 1` from Get Gateway Bot) or get 400; iterate every shard |
| `GET /guilds/{id}/messages/search` | Filter params, results with `total_results` | Do not paginate by `messages.length` (results may be short); may answer 202 / 110000 while indexing. Needs Read Message History and Message Content access |

Loop template (messages, going back in time):

```
before = undefined
repeat:
  page = GET /channels/{id}/messages?limit=100[&before=before]
  if page is empty: stop
  process(page)
  before = last(page).id          # oldest message in this page
  if len(page) < 100: stop
```

Fetch the endpoint's page for any list endpoint not in the table; limits and defaults differ. Libraries:

- discord.py async iterators paginate internally: `channel.history(limit=, before=, after=, around=, oldest_first=)`, `guild.audit_logs(limit=, before=, after=, user=, action=, oldest_first=)` and `guild.fetch_members(limit=, after=)` accept a datetime or an object with an `id`; `guild.bans(limit=, before=, after=)` accepts objects with an `id` (for example `discord.Object(id=...)`). `limit=None` means "everything", so set a cap.
- discord.js returns **one page** per call: `channel.messages.fetch({ limit, before, after, around })`, `guild.bans.fetch({ limit, before, after })`, `guild.members.list({ limit, after })`. Loop yourself with the last ID.

Other HTTP API changes that affect listing (as of 2026-12): since 2026-11-16 `GET /guilds/{id}/channels` omits channels the bot cannot view.

## 8. Idempotency and retries

Source: https://docs.discord.com/developers/reference#consistency and Create Message in https://docs.discord.com/developers/resources/message.

- Discord is eventually consistent: requests may be applied in any order (or not at all), and events may be delivered zero, one or several times. Design handlers to be idempotent.
- Safe to retry after a timeout or 5xx: `GET`, `PUT` (set state, for example add a role or ban), `DELETE` (a repeat after success fails with 404 and an "Unknown ..." code, which you can treat as success), and `PATCH` that sets absolute values.
- Not safe by default: `POST` that creates something (messages, channels, threads, invites). A timed-out request may have succeeded. Both libraries retry 5xx and timeouts for every method, `POST` included (`@discordjs/rest` up to `retries`, default 3; discord.py on 500/502/504/524), so duplicates are possible even without your own retry code; for scripts where that is unacceptable, use a dedicated `REST` with `retries: 0`.
  - For messages, set `nonce` (integer or string up to 25 characters) **and** `enforce_nonce: true`. A second create by the same author with the same nonce within a few minutes returns the existing message instead of creating a duplicate. discord.py sends `enforce_nonce` automatically when you pass `nonce=`; discord.js has `enforceNonce` in `MessageCreateOptions` (and a client-wide `enforceNonce` option).
  - For other resources, check whether the object exists (list or fetch) before re-creating it.
- Always wait out 429s (they were not applied). Never retry 4xx validation errors unchanged.
- Never retry 401/403 in a loop: they count toward the Cloudflare invalid request limit.
