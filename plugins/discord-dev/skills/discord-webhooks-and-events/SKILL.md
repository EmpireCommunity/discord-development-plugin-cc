---
name: discord-webhooks-and-events
description: Use when the user is posting to a Discord channel through a webhook URL (CI or GitHub Actions alerts, scripts, sending without a bot, relay bots with custom names and avatars, forum posts, editing webhook messages, Slack or GitHub endpoints, webhook.incoming, a leaked webhook URL) or receiving Discord Webhook Events over HTTP (event webhooks, PING, Ed25519, APPLICATION_AUTHORIZED when someone installs the app, APPLICATION_DEAUTHORIZED, ENTITLEMENT_*, LOBBY_MESSAGE_*, GAME_DIRECT_MESSAGE_*). Covers discord.js WebhookClient and discord.py Webhook/SyncWebhook with aiohttp sessions. Symptoms include 10015 Unknown Webhook, 220001 forum webhook needs thread_name, send() returning None, "The provided webhook URL is not valid", a Webhook Events URL that will not save, events that stopped arriving. Not for interaction follow-ups (discord-interactions) or message formatting (discord-messages).
---

# Discord webhooks and Webhook Events

## Mental model

Two unrelated features share the word "webhook". Identify which one the user means before answering.

| | **Incoming webhook** | **Webhook Events** |
|---|---|---|
| Direction | Your code → Discord channel | Discord → your HTTPS endpoint |
| Identity | A URL `https://discord.com/api/webhooks/{id}/{token}` tied to one channel | The app's **Webhook Events URL** (Developer Portal → Webhooks page, or `event_webhooks_url`) |
| Auth | The token in the URL (a secret) | Ed25519 signature checked with the app's Public Key |
| What flows | Messages: content, embeds, files, polls, components, custom name and avatar | App-level events: authorizations, deauthorizations, entitlements, Social SDK lobby and DM messages |
| Bot needed | No | No |

Two more things carry the name and are **not** this skill: Channel Follower webhooks (type 2, created by following an Announcement channel, no usable token) and Application webhooks (type 3, the `/webhooks/{application.id}/{interaction.token}` routes for interaction follow-ups; see the `discord-interactions` skill).

Webhook Events are not realtime, not ordered and may repeat; Gateway events are realtime over a WebSocket and need a bot; HTTP interactions are user actions that need a typed response. Webhook Events share only the signature scheme with interactions.

## Decision guide

| Goal | Use |
|---|---|
| CI, monitoring, cron, form posts into a known channel | Incoming webhook URL; no bot, no Gateway |
| Let users connect *their* channel to your service | OAuth2 `webhook.incoming` scope (each authorization creates a webhook) |
| Your bot posts under several names/avatars (relays, bridges, character bots) | Bot creates one webhook per channel (`MANAGE_WEBHOOKS`) and reuses it with `username`/`avatar_url` per message |
| Interactive buttons on webhook messages | Only **application-owned** webhooks (created by your app with its bot token). Other webhooks may send non-interactive components with `with_components=true` |
| Post into a forum or media channel | `thread_name` (+ `applied_tags`) to create a post, or `thread_id` to reply in one |
| Know when someone installs your user-installable app, or which guild added your HTTP-only app | Webhook Events `APPLICATION_AUTHORIZED` (the only signal for user installs and for guild installs without a bot; a bot install also gets `GUILD_CREATE`) |
| Delete tokens and data when a user removes the app; Social SDK unlinks | `APPLICATION_DEAUTHORIZED` |
| Track purchases without a Gateway connection | `ENTITLEMENT_CREATE/UPDATE/DELETE` |
| Server-side moderation of Social SDK lobby and game DMs | `LOBBY_MESSAGE_*`, `GAME_DIRECT_MESSAGE_*` |
| Messages, joins, reactions and other guild activity | **Not** Webhook Events: use the Gateway (`discord-gateway` skill) |
| Reading messages or replying to users with a webhook | Impossible: incoming webhooks are write-only. Build a bot or an interactions app |

## Workflow A: incoming webhooks

1. **Get a webhook.**
   - Manually: a server admin creates one in the Discord client (server or channel settings, Integrations) and copies the URL.
   - With the bot: list the channel's webhooks and reuse one your app owns (`application_id` equals your app id and `token` present), else `POST /channels/{id}/webhooks` (`name` 1-80 chars, no "clyde"/"discord"). Needs `MANAGE_WEBHOOKS` and `VIEW_CHANNEL`. Caps: 15 per channel, 1000 per guild.
   - For end users: the `webhook.incoming` OAuth2 flow (details in `references/incoming-webhooks.md`; OAuth2 mechanics in the `discord-oauth2-permissions` skill).
2. **Store the URL as a secret** (R1). It is the only credential: anyone with it can post, edit, and delete the webhook. Keep it in `DISCORD_WEBHOOK_URL` or a secret manager; never log it, commit it, or ship it to a browser or game client. The plugin's `guard-secrets` hook flags webhook URLs with tokens written into files.
3. **Execute.** `POST` the URL with JSON (or multipart for files). Decide on:
   - `?wait=true` when you need the message id or want errors reported. With the API default (`false`) Discord answers 204, and a message that fails to save produces no error.
   - `allowed_mentions: { "parse": [] }` for any external text (R8).
   - `username` / `avatar_url` overrides per message.
   - `?thread_id=` (unarchives automatically) or `thread_name` + `applied_tags` for forum/media channels. Exactly one of the two is required there.
   - `flags`: only `SUPPRESS_EMBEDS`, `SUPPRESS_NOTIFICATIONS`, `IS_COMPONENTS_V2`. With V2, send only `components`.
4. **Edit or delete** with `/messages/{message.id}` routes on the same URL (add `thread_id` for messages in threads). Send `allowed_mentions` again on edits.
5. **Handle failures.** 404 / `10015`: the webhook is gone; remove it and **never retry** (repeated 404s get you restricted). 429: wait `retry_after`. Library clients queue and retry 429s for you.
6. **Rotate on leak**: there is no token reset. Delete the webhook (with the bot, or `DELETE` on the URL itself) and create a new one, then update consumers. For the wider leak response, use the `discord-security-compliance` skill.

Library entry points:
- discord.js: `new WebhookClient({ url }, { allowedMentions: { parse: [] } })`. New forum post: `send({ threadName, appliedTags, embeds })`. Reply in a thread: `send({ threadId, content })`. Never pass `threadName` and `threadId` together (220002). Also `username`, `avatarURL`, `withComponents`, `editMessage`, `deleteMessage`. It always uses `wait=true`. A logged-in bot uses `channel.createWebhook()` / `fetchWebhooks()` and gets `Webhook` objects.
- discord.py: `discord.Webhook.from_url(url, session=aiohttp_session)` (async; you own and close the session) or `discord.SyncWebhook.from_url(url)` (needs `requests`). New post: `send(embed=..., thread_name=..., wait=True)`. Reply: `send("...", thread=discord.Object(id=thread_id), wait=True)`. Mixing `thread` and `thread_name` raises `TypeError`. Use `allowed_mentions=discord.AllowedMentions.none()`. Without `wait=True`, `send()` returns `None`.

Details, limits and quirks: `references/incoming-webhooks.md` and `references/library-webhooks.md`.

## Workflow B: receiving Webhook Events

1. **Build the endpoint first**: public HTTPS, `POST`, reads the **raw** body.
2. **Verify every request** (R9): `X-Signature-Ed25519` over `X-Signature-Timestamp + rawBody` with the app's Public Key. Failure or missing headers → **401**. Verify before parsing JSON and before answering PING; Discord deliberately sends bad signatures and removes the URL if you accept them.
3. **Answer PING**: outer `type: 0` → **204 with an empty body** (not `{"type":1}` as for interactions).
4. **Persist, then acknowledge**: outer `type: 1` → store the raw event durably (insert into a table or queue; fast), then answer 204 within **3 seconds**, then process. Discord retries only unanswered events (exponential backoff, up to 10 minutes), so an event held only in memory after the 204 is lost on a crash. Endpoints that fail too often get disabled and the owner is emailed.
5. **Dispatch on `event.type`**, read `event.data`, ignore unknown types with 204. Deduplicate (there is no event id) and do not assume order.
6. **Test locally** with a throwaway key pair (`examples/js/send-test-ping.ts`): signed PING → 204, tampered PING → 401.
7. **Register**: Developer Portal → Webhooks → Endpoint URL, enable Events, tick types, save. Or `PATCH /applications/@me` (`event_webhooks_url`, `event_webhooks_status: 2`, `event_webhooks_types`); library helpers in `references/webhook-events.md` §3.
8. **Monitor** `event_webhooks_status` (`GET /applications/@me`): `3` means disabled by Discord.

Event types (as of 2026-12; fetch the live page for additions): `APPLICATION_AUTHORIZED`, `APPLICATION_DEAUTHORIZED`, `ENTITLEMENT_CREATE`, `ENTITLEMENT_UPDATE`, `ENTITLEMENT_DELETE`, `QUEST_USER_ENROLLMENT` (documented but cannot be received), `LOBBY_MESSAGE_CREATE/UPDATE/DELETE`, `GAME_DIRECT_MESSAGE_CREATE/UPDATE/DELETE`. Payload shapes and per-event use: `references/webhook-events.md`.

## Rules

Rule numbers refer to the development rules in the `discord-app-architecture` skill.

- **Webhook URLs are credentials (R1).** Rotation = delete and recreate.
- **R8.** `allowed_mentions` with an empty `parse` for anything not written by you; on edits too.
- **R7.** Stop using a webhook on its first 404; honour 429s; reuse webhooks instead of creating one per message.
- **R9.** Ed25519 on every Webhook Events request, raw body, 401 on failure, PING → 204.
- **Persist, acknowledge, then work.** Before the 204, only verify and durably store the event. API calls, DMs and heavy processing come after it. Reconcile entitlements with List Entitlements if events may have been lost.
- **Idempotent handlers.** Upsert entitlements by `id`; derive a dedupe key for other events.
- **R17.** The event list and webhook limits change: check the live pages and the change log before stating them.
- **No impersonation.** `username`/`avatar_url` can be anything: never use them to pose as real people or as Discord. Check the Developer Policy through the `discord-security-compliance` skill.

## Pitfalls and troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `404` / `10015 Unknown Webhook` | Webhook deleted (by a moderator, or URL rotated) | Remove it from config; recreate with the bot or ask the user for a new URL. Do not retry |
| `401` / `50027 Invalid Webhook Token` | Token truncated when copied (it contains `-` and `_`) | Re-copy the full URL |
| "The provided webhook URL is not valid" (discord.js), `Invalid webhook URL given.` / `session or client must be given` / "Unclosed client session" (discord.py) | Library URL parsing and session rules | See Troubleshooting in `references/library-webhooks.md` |
| discord.py `send()` returns `None` | Default `wait=False` | `wait=True` |
| `220001` | Forum/media webhook without `thread_name` or `thread_id` | Add one |
| `220002` / discord.py `TypeError` on `thread` + `thread_name` | Both given | Pick one |
| `220003` | `thread_name` on a non-forum webhook | Use `thread_id`, or a forum/media webhook |
| Components silently missing | Non-owned webhook without `with_components=true`, or interactive components on a non-owned webhook | Set `with_components`; for buttons and selects use a webhook your app created |
| 400 with `IS_COMPONENTS_V2` | `content`, `embeds`, files or `poll` included | Move text into Text Display components (`discord-components` skill) |
| `@everyone` pinged from a webhook | No `allowed_mentions` | `parse: []`; on edits too, since edits re-parse with defaults |
| `403 / 50013` creating a webhook | Missing `MANAGE_WEBHOOKS` or `VIEW_CHANNEL` | Grant both in the channel |
| `30007` / `30058` | 15 per channel / 1000 per guild | Reuse webhooks; delete stale ones |
| Webhook Events URL will not save | PING not answered with 204, signature not verified, endpoint not public, wrong Public Key | Run `examples/js/send-test-ping.ts` against it; check the key on General Information |
| URL removed later, email/system DM from Discord | Endpoint accepted an invalid signature in Discord's routine checks | Verify on every request, including PING; never skip verification |
| Events stopped; `event_webhooks_status` is `3` | Disabled by Discord (the docs name inactivity as the usual reason) | Fix the endpoint, set status `2` again |
| Same event processed twice | Retries after a slow or failed 204 | Answer faster; make effects idempotent (upserts) |
| Signature fails only in production | Body parsed/re-encoded by middleware, proxy changes the body, or the wrong app's key | Read the raw bytes before any JSON middleware; one key per app |
| Expecting `MESSAGE_CREATE`/guild events at the Webhook Events URL | Not offered | Use the Gateway |
| `QUEST_USER_ENROLLMENT` never arrives | Not deliverable to apps (as of 2026-12) | Do not depend on it |

## Recent changes (as of 2026-12)

Deauthorization and Social SDK unlinks changed most: 2026-11-19 (breaking: revoking a game's authorization deletes game relationships that cannot move), 2026-09-17 (Unlinking Accounts guide), 2026-05-22 (`invalid_grant` equals a missed `APPLICATION_DEAUTHORIZED`), 2026-02-20 (moderation endpoints fed by `GAME_DIRECT_MESSAGE_*` / `LOBBY_MESSAGE_*`). Uploads: 20 MiB default per file since 2026-09-03, webhooks included. Details: `references/webhook-events.md` §6 and `references/incoming-webhooks.md` §4; source https://docs.discord.com/developers/change-log

## References

- `references/incoming-webhooks.md`: webhook types, creation (API, OAuth2, follow), management routes, every Execute Webhook parameter, edit/delete rules, Slack/GitHub endpoints, rate limits, error codes. Read when building or debugging anything that posts through a webhook.
- `references/webhook-events.md`: comparison with Gateway and interactions, portal and API setup, signature verification per runtime, envelope, every event type with its data, Social SDK and monetization uses, delivery and retry rules, handler design. Read when building a Webhook Events receiver.
- `references/library-webhooks.md`: discord.js `WebhookClient`/`Webhook` and discord.py `Webhook`/`SyncWebhook` options, session handling, URL parsing quirks, view rules. Read when writing library code.

## Examples

- `examples/js/webhook-forum-post.ts`: `WebhookClient` with strict `allowedMentions`, a forum post with an embed (`threadName`, `appliedTags`), a reply in the thread, an edit, the same call with `fetch` and `?wait=true`, and error handling for 10015/220003.
- `examples/js/webhook-events-receiver.ts`: `node:http` + `node:crypto` receiver (no dependencies at runtime) on `POST /discord/webhook-events`: Ed25519 verification, PING → 204, enqueue then 204, dedupe, `APPLICATION_AUTHORIZED` and friends.
- `examples/js/send-test-ping.ts`: local contract test with a throwaway Ed25519 key pair (signed PING, tampered PING, signed event).
- `examples/py/webhook_send.py`: `SyncWebhook` for scripts and async `Webhook` with an owned `aiohttp.ClientSession`, forum post, thread reply, edit.
- `examples/py/webhook_events_receiver.py`: aiohttp + PyNaCl receiver with the same behavior.

## Official docs

Append `.md` to any URL for markdown (for example `https://docs.discord.com/developers/events/webhook-events.md`); `https://docs.discord.com/llms.txt` indexes all pages. **Fetch the live page whenever exact fields, limits or the event list matter.**

- https://docs.discord.com/developers/platform/webhooks
- https://docs.discord.com/developers/resources/webhook
- https://docs.discord.com/developers/events/webhook-events
- https://docs.discord.com/developers/resources/application (event_webhooks_* fields, Edit Current Application)
- https://docs.discord.com/developers/topics/oauth2 (Webhooks, `webhook.incoming`)
- https://docs.discord.com/developers/interactions/overview (signature validation)
- https://docs.discord.com/developers/topics/rate-limits
- https://docs.discord.com/developers/topics/opcodes-and-status-codes
- https://docs.discord.com/developers/change-log
