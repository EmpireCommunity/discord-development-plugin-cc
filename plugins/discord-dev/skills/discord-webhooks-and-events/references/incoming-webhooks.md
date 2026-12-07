> Verified: 2026-12-06 against discord-api-docs@0a2391b.

# Incoming webhooks: REST reference

Sources: https://docs.discord.com/developers/resources/webhook, https://docs.discord.com/developers/platform/webhooks, https://docs.discord.com/developers/topics/oauth2 (Webhooks), https://docs.discord.com/developers/topics/rate-limits, https://docs.discord.com/developers/topics/opcodes-and-status-codes (JSON error codes), https://docs.discord.com/developers/reference (Uploading Files, Boolean Query Strings), https://docs.discord.com/developers/resources/channel (Follow Announcement Channel), change log 2022-07 (VIEW_CHANNEL requirement) and 2026-09-03 (upload limit). Paraphrased. **Fetch the live page** (append `.md`, for example `https://docs.discord.com/developers/resources/webhook.md`) before relying on exact limits.

## Contents
1. Webhook types and object
2. Creating webhooks (API, OAuth2, follow)
3. Managing webhooks
4. Execute Webhook
5. Webhook messages: get, edit, delete
6. Slack- and GitHub-compatible endpoints
7. Rate limits
8. Errors

## 1. Webhook types and object

| `type` | Name | What it is | Has a usable token? |
|---|---|---|---|
| 1 | Incoming | Posts to one channel through a generated token | Yes (`token`, and `url` from the OAuth2 flow) |
| 2 | Channel Follower | Internal webhook created when a channel follows an Announcement channel; Discord posts crossposts through it | No |
| 3 | Application | Used by interactions (`/webhooks/{application.id}/{interaction.token}`); see the `discord-interactions` skill | Interaction token, 15 min |

Key fields: `id`, `type`, `guild_id?`, `channel_id`, `user?` (creator; omitted when fetched with the token), `name`, `avatar`, `token?`, `application_id` (the app that created it, or null), `source_guild?` / `source_channel?` (followers only; absent if the creator lost access), `url?` (OAuth2 flow only).

The execute URL is `https://discord.com/api/webhooks/{webhook.id}/{webhook.token}`. Whoever has it can post, edit and delete the webhook's messages and delete the webhook, with no other authentication. Treat it as a secret.

## 2. Creating webhooks

### With a bot token: Create Webhook
`POST /channels/{channel.id}/webhooks`, JSON `{ "name": "...", "avatar": <image data or null> }`.
- Needs `MANAGE_WEBHOOKS`. Since 2022-08-08 the webhook management routes (create, list per channel, get, modify, delete without token) also need `VIEW_CHANNEL`, per the change log.
- `name`: 1-80 characters, follows the nickname rules, and must not contain `clyde` or `discord` (case-insensitive).
- Supports `X-Audit-Log-Reason`. Fires the `WEBHOOKS_UPDATE` Gateway event (intent `GUILD_WEBHOOKS`).
- The response includes `token` for Incoming webhooks. A webhook created this way has your app as `application_id`, which makes it **application-owned** (see components below).
- Caps from the error table: 15 webhooks per channel (`30007`), 1000 per guild (`30058`). Reuse an existing webhook (list it, match by `application_id` or name) instead of creating one per message.

### Without a bot: the `webhook.incoming` OAuth2 scope
1. Send the user to `https://discord.com/oauth2/authorize?response_type=code&client_id={id}&scope=webhook.incoming&state={state}&redirect_uri={uri}`.
2. The user picks a server and channel. Discord redirects back with `code`.
3. Exchange the code like any authorization code grant. The token response carries a `webhook` object (`id`, `token`, `url`, `channel_id`, `guild_id`, ...).
4. Store `webhook.id` and `webhook.token` encrypted. **Each authorization creates a new webhook.** To broadcast, iterate over stored pairs and respect rate limits.
- `webhook.incoming` is a passthrough scope: the authorization screen is always shown, even with `prompt=none`.
- OAuth2 details (state, PKCE, token exchange): the `discord-oauth2-permissions` skill.

### Following an Announcement channel
`POST /channels/{channel.id}/followers` with `webhook_channel_id` creates a Channel Follower webhook in the target channel. Needs `MANAGE_WEBHOOKS` in the target. You cannot execute it.

## 3. Managing webhooks

| Route | Auth | Notes |
|---|---|---|
| `GET /channels/{channel.id}/webhooks` | Bot, `MANAGE_WEBHOOKS` | List per channel |
| `GET /guilds/{guild.id}/webhooks` | Bot, `MANAGE_WEBHOOKS` | List per guild |
| `GET /webhooks/{webhook.id}` | Bot, `MANAGE_WEBHOOKS` unless your app owns it | |
| `GET /webhooks/{webhook.id}/{webhook.token}` | None | No `user` in the response. Cheap health check for a stored URL |
| `PATCH /webhooks/{webhook.id}` | Bot, `MANAGE_WEBHOOKS` | `name`, `avatar`, `channel_id` (move to another channel) |
| `PATCH /webhooks/{webhook.id}/{webhook.token}` | None | `name`, `avatar` only (no `channel_id`) |
| `DELETE /webhooks/{webhook.id}` | Bot, `MANAGE_WEBHOOKS` | 204 |
| `DELETE /webhooks/{webhook.id}/{webhook.token}` | None | 204 |

**Rotation.** No endpoint regenerates a webhook token. To rotate a leaked URL, delete the webhook and create a new one, then update every consumer. Webhook message routes need the webhook's own token, so after deletion the old webhook's messages can no longer be edited or deleted through them.

## 4. Execute Webhook

`POST /webhooks/{webhook.id}/{webhook.token}`: JSON, or `multipart/form-data` with `payload_json` and `files[n]` for uploads.

### Query parameters
| Param | Default | Effect |
|---|---|---|
| `wait` | `false` | `true`: Discord confirms the send and returns the message object; failures return an error. `false`: `204 No Content`, and a message that fails to save produces **no error** |
| `thread_id` | none | Post into that thread of the webhook's channel. Archived threads are unarchived automatically |
| `with_components` | `false` | Honour `components`. Application-owned webhooks may use all components; others only non-interactive ones |

Booleans in query strings accept `true`/`True`/`1` and `false`/`False`/`0`.

### Body fields
| Field | Notes |
|---|---|
| `content` | Up to 2000 characters |
| `username`, `avatar_url` | Per-message overrides of the webhook's name and avatar. The webhook itself is not modified. A Discord CDN URL can be passed without query parameters |
| `tts` | Text to speech |
| `embeds` | Up to 10. Every embed field may be set except `type` (always `rich`), `provider`, `video`, and image `height`/`width`/`proxy_url` |
| `allowed_mentions` | Controls pings. Use `{ "parse": [] }` for untrusted text; see the `discord-messages` skill |
| `components` | Application-owned webhooks: always allowed, interactive included. Others: ignored unless `with_components=true`, and never interactive |
| `files[n]`, `payload_json`, `attachments` | Uploads. Default per-file limit is 20 MiB as of 2026-12 (raised from 10 MiB on 2026-09-03; boosted servers may allow more) |
| `flags` | Only `SUPPRESS_EMBEDS` (1<<2), `SUPPRESS_NOTIFICATIONS` (1<<12) and `IS_COMPONENTS_V2` (1<<15) |
| `thread_name` | Create a new post/thread with this name. Only for forum or media channel webhooks |
| `applied_tags` | Tag IDs for the new post. Only for forum or media channel webhooks |
| `poll` | A poll create request |

Rules:
- Provide at least one of `content`, `embeds`, `components`, a file, or `poll`.
- In a **forum or media channel**, give exactly one of `thread_id` (query) or `thread_name` (body). Neither: `220001`. Both: `220002`. `thread_name` in any other channel type: `220003`.
- With `IS_COMPONENTS_V2`, the message may hold only `components`; `content`, `embeds`, `files[n]` or `poll` cause a 400. Component layout rules: the `discord-components` skill.
- Discord may strip invalid Unicode or formatting-breaking characters from `content`. Sanitize external strings and restrict `allowed_mentions`.
- A bot-created webhook can use `MENTION_EVERYONE`, `SEND_TTS_MESSAGES` and `USE_EXTERNAL_EMOJIS` only if the bot was installed or explicitly granted those permissions (change log 2022, "Changes to Bot Permissions for Interactions and Webhooks").

Messages created by a webhook carry `webhook_id`, and their `author` is the webhook's id, name and avatar, not a real user. Check `webhook_id` (discord.js `message.webhookId`, discord.py `message.webhook_id`) to ignore your own webhook posts and avoid loops.

## 5. Webhook messages: get, edit, delete

All use the token and accept `thread_id` when the message is in a thread.

| Route | Notes |
|---|---|
| `GET /webhooks/{id}/{token}/messages/{message.id}` | Only messages sent with the same token |
| `PATCH /webhooks/{id}/{token}/messages/{message.id}` | Fields: `content`, `embeds`, `flags` (`SUPPRESS_EMBEDS` set or unset; `IS_COMPONENTS_V2` can only be set), `allowed_mentions`, `components` (+ `with_components` query), `files[n]`, `payload_json`, `attachments`, `poll` (only when editing a deferred interaction response). All optional and nullable |
| `DELETE /webhooks/{id}/{token}/messages/{message.id}` | 204 |

Edit rules:
- Without an explicit `allowed_mentions` in the edit, mentions in the new content are parsed with **default** allowances, regardless of what the original message used. Send `allowed_mentions` on every edit.
- New files are appended. To remove or replace files, send `attachments` listing every attachment that should remain, including new ones (API v10).
- To switch a message to Components V2, set the flag and null out any `content`, `embeds`, `files[n]` or `poll` used by the original, or the edit fails with 400.

## 6. Slack- and GitHub-compatible endpoints

| Endpoint | Body | `wait` default | Notes |
|---|---|---|---|
| `POST /webhooks/{id}/{token}/slack` | Slack incoming-webhook format | `true` | Slack's `channel`, `icon_emoji`, `mrkdwn` and `mrkdwn_in` are not supported. `thread_id` accepted |
| `POST /webhooks/{id}/{token}/github` | GitHub webhook deliveries (set it as the repo webhook's Payload URL) | `true` | Supported events, as of 2026-12: `commit_comment`, `create`, `delete`, `fork`, `issue_comment`, `issues`, `member`, `public`, `pull_request`, `pull_request_review`, `pull_request_review_comment`, `push`, `release`, `watch`, `check_run`, `check_suite`, `discussion`, `discussion_comment`. `thread_id` accepted |

Error `220004` says webhook services cannot be used in forum channels.

## 7. Rate limits

- Webhook routes are rate limited per route, and the webhook (`webhook_id`, or `webhook_id` + `webhook_token`) is a top-level resource, so each webhook has its own buckets. The docs publish **no fixed number**: read `X-RateLimit-*` headers and, on 429, wait `retry_after` seconds (body) or `Retry-After` (header). Details: the `discord-rest-api` skill.
- discord.js (`@discordjs/rest`) and discord.py's webhook adapter queue requests and sleep on 429 for you. Hand-written `fetch`/`requests` code must do it.
- **A webhook that returns 404 must not be used again.** The docs say repeated attempts lead to a temporary restriction. Separately, an IP that makes 10,000 invalid requests (401, 403, 429) in 10 minutes is temporarily blocked, so a wrong token (401) retried in a loop is just as harmful.
- Broadcasting to many OAuth2-created webhooks: throttle, and drop each webhook on its first 404.

## 8. Errors

| HTTP / code | Meaning | Fix |
|---|---|---|
| 404, `10015` Unknown Webhook | Deleted webhook or wrong id | Remove the URL from configuration; never retry |
| 401, `50027` Invalid Webhook Token | Token wrong or truncated | Re-copy the URL; tokens contain `-` and `_` |
| `30007` / `30058` | 15 per channel / 1000 per guild reached | Reuse or delete webhooks |
| `50073` | Cannot modify a system webhook | Leave Discord-managed webhooks alone |
| `220001`-`220004` | Forum/media rules above | Add `thread_name` or `thread_id`, not both |
| 400 `50035` Invalid Form Body | Payload validation (content length, embed limits, components without the flag, invalid name) | Read the error path; see `discord-messages` and `discord-components` |
| 403 `50013` Missing Permissions | Bot lacks `MANAGE_WEBHOOKS` or `VIEW_CHANNEL` when managing webhooks | Grant both in that channel |
| 429 | Rate limited | Respect `retry_after`; spread sends |
