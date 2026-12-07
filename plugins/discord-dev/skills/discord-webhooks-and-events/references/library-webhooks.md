> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Webhooks in discord.js and discord.py

Sources: `packages/discord.js/src/client/WebhookClient.js`, `src/structures/Webhook.js`, `src/structures/MessagePayload.js`, `src/util/Util.js` (`parseWebhookURL`), `src/managers/GuildChannelManager.js`, `typings/index.d.ts` in discord.js 14.28.1; `discord/webhook/async_.py`, `discord/webhook/sync.py`, `discord/channel.py`, `discord/appinfo.py` in discord.py 2.8.0a. API behavior: https://docs.discord.com/developers/resources/webhook.

## discord.js 14.28

### Two classes
| Class | Use when | Returns from `send` |
|---|---|---|
| `WebhookClient` | Only a URL or id + token, **no bot login** (CI, scripts, serverless) | `APIMessage` (raw JSON) |
| `Webhook` | You have a logged-in `Client` (from `channel.createWebhook()`, `channel.fetchWebhooks()`, `guild.fetchWebhooks()`, `client.fetchWebhook(id, token?)`) | `Message` |

```ts
const hook = new WebhookClient({ url: process.env.DISCORD_WEBHOOK_URL! }, { allowedMentions: { parse: [] } });
// or new WebhookClient({ id, token })
```
- `WebhookClientOptions` = `allowedMentions` (default for every send) and `rest`. Call `hook.destroy()` when done in short scripts.
- The URL parser (`parseWebhookURL`, an unanchored regex) looks for `http(s)://[ptb.|canary.]discord.com/api[/vN]/webhooks/{17-19 digit id}/{68 token characters}`. It throws `WebhookURLInvalid` ("The provided webhook URL is not valid.") for a `discordapp.com` host, a missing `/api/` segment, an id outside 17-19 digits, or a token shorter than 68 characters. A **longer** token is silently cut to 68 characters, which then fails with 401 / `50027`. When in doubt, pass `{ id, token }`.

### `send(options)` (`WebhookMessageCreateOptions`)
Message options (`content`, `embeds`, `files`, `components`, `allowedMentions`, `flags`, `tts`, `poll`) plus:
| Option | Maps to |
|---|---|
| `username` | `username` (defaults to the webhook's name) |
| `avatarURL` | `avatar_url` |
| `threadId` | `?thread_id=` |
| `threadName` | `thread_name` (forum/media channel webhooks) |
| `appliedTags` | `applied_tags` |
| `withComponents` | `?with_components=` (needed for non-interactive components on webhooks your app does not own) |

- discord.js **always** sends `?wait=true`, so `send()` resolves to the created message or rejects with `DiscordAPIError`. There is no fire-and-forget mode; use `fetch` without `wait` if you really want 204s.
- `flags` is passed through `MessageFlagsBitField`; the API accepts only `SuppressEmbeds`, `SuppressNotifications` and `IsComponentsV2` on execute.
- `nonce`, `reply`, `stickers`, `forward` and `sharedClientTheme` are not available on webhook sends.

### Other methods
`fetchMessage(id, { threadId })`, `editMessage(idOrMessage, { ...edit options, threadId, withComponents })`, `deleteMessage(idOrMessage, threadId)`, `edit({ name, avatar, channel, reason })` (changing `channel` needs bot auth), `delete(reason)`, `sendSlackMessage(body)` (Slack-compatible endpoint, `wait=true`), and the `url` getter. On `Webhook`: `isIncoming()`, `isChannelFollower()`, `isApplicationCreated()`, `isUserCreated()`.

### Creating and finding webhooks with a bot
```ts
const hooks = await channel.fetchWebhooks();
const hook = hooks.find((w) => w.applicationId === client.application!.id && w.token)
	?? (await channel.createWebhook({ name: 'Relay', reason: 'Relay setup' }));
```
`createWebhook({ name, avatar?, reason? })` on text, announcement, voice, stage, forum and media channels (`ChannelWebhookCreateOptions`). The returned `Webhook` has a `token` because your app created it. Check `isIncoming()` and `token` before sending; followers and webhooks created by others come back without a token.

### Messages from webhooks
`message.webhookId` is set on webhook messages. In a relay bot, ignore messages whose `webhookId` is one of your own webhooks to avoid loops.

### Webhook Events settings
See `webhook-events.md` §3 (`client.application.edit({ eventWebhooksURL, eventWebhooksStatus, eventWebhooksTypes })`).

## discord.py 2.x

### Two classes
| Class | HTTP client | Use when |
|---|---|---|
| `discord.Webhook` | aiohttp (async) | Inside an asyncio app or a bot |
| `discord.SyncWebhook` | `requests` (blocking; install it separately) | Plain scripts, cron jobs, Flask/Django views |

```python
async with aiohttp.ClientSession() as session:
    hook = discord.Webhook.from_url(url, session=session)
    await hook.send("hi", wait=True)

hook = discord.SyncWebhook.from_url(url)  # optional session=requests.Session()
hook.send("hi")
```
- `Webhook.from_url(url, *, session=..., client=..., bot_token=None)` and `Webhook.partial(id, token, *, session=..., client=..., bot_token=None)`. Pass **either** a `session` or a logged-in `client` (then the client's session and state are reused), or it raises `TypeError`.
- **The library never closes a session you pass in.** Create one per app (or use `async with`) and close it on shutdown. Creating a `ClientSession` per message leaks connections and triggers "Unclosed client session" warnings.
- The URL regex accepts `discord.com` and `discordapp.com`, ids of 17-20 digits and tokens of 60+ characters, but **not** a versioned path: `https://discord.com/api/v10/webhooks/...` raises `ValueError('Invalid webhook URL given.')`. Strip the `/v10` or use `Webhook.partial(id, token, session=...)`.
- `bot_token` is only for routes that need bot auth (for example fetching full webhook info); sending never needs it.

### `send()` keywords
`content`, `username`, `avatar_url`, `tts`, `file`/`files`, `embed`/`embeds` (max 10), `allowed_mentions`, `view`, `thread`, `thread_name`, `wait`, `suppress_embeds`, `silent`, `applied_tags`, `poll`, plus `ephemeral` on async `Webhook` (interaction webhooks only).
- `wait=False` is the default: `send()` returns `None`, and an unsaved message raises no error. Pass `wait=True` to get a `WebhookMessage` (`SyncWebhookMessage` for `SyncWebhook`). Application (interaction) webhooks force `wait=True`.
- `thread=discord.Object(id=...)` maps to `?thread_id=`; `thread_name` creates a forum/media post. Passing both raises `TypeError`.
- `applied_tags` expects `ForumTag` objects (`forum_channel.available_tags` / `get_tag(id)`), but only `.id` is read, so `[discord.Object(id=tag_id)]` works for a URL-only webhook at runtime (type checkers flag it).
- `silent=True` sets `SUPPRESS_NOTIFICATIONS`; `suppress_embeds=True` sets `SUPPRESS_EMBEDS`.
- `view`: `with_components` is set automatically when a view is passed. Views with interactive items (dispatchable) need a webhook bound to a client's state (`from_url(..., client=bot)` or a webhook fetched through the bot) owned by your app, otherwise `ValueError('Webhook views with interactable components require an associated state with the webhook')`. URL buttons and V2 display components work on any webhook.
- `discord.AllowedMentions.none()` is the strict default for external text.

### Other methods
`fetch_message(id, *, thread=...)`, `edit_message(message_id, *, content, embeds, attachments, view, allowed_mentions, thread)`, `delete_message(message_id, *, thread=...)`, `edit(name=, avatar=, channel=)`, `delete()`, `fetch()`. `WebhookMessage.edit()` / `.delete()` wrap the same routes.

### Creating and listing with a bot
`await channel.create_webhook(name=..., avatar=bytes | None, reason=...)`, `await channel.webhooks()`, `await guild.webhooks()`, `await client.fetch_webhook(id)`. Webhook types: `discord.WebhookType.incoming`, `.channel_follower`, `.application`.

### Rate limits and errors
The webhook adapters (async and sync) read the rate-limit headers and sleep on 429. Errors map to `discord.NotFound` (404, including `10015`), `discord.Forbidden`, and `discord.HTTPException` (`.status`, `.code`, `.text`).

### Webhook Events settings
`AppInfo.edit()` has no `event_webhooks_*` parameters in 2.8.0a; see `webhook-events.md` §3 for the raw `PATCH /applications/@me`.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| discord.js `WebhookURLInvalid` "The provided webhook URL is not valid." | See the URL parser rules above (`discordapp.com`, no `/api/`, short token, odd id length) | Use `https://discord.com/api/webhooks/{id}/{token}` or pass `{ id, token }` |
| discord.js 401 / `50027` with a URL that looks right | Token longer than 68 characters silently truncated | Pass `{ id, token }` |
| discord.js `WebhookTokenUnavailable` | A `Webhook` fetched without a token (created by someone else, or a follower) | Use a webhook your app created, or the URL |
| discord.py `ValueError: Invalid webhook URL given.` | Versioned path (`/api/v10/`) or truncated URL | Strip the version or use `Webhook.partial` |
| discord.py `TypeError: session or client must be given` | `Webhook.from_url` / `partial` without a session | Pass an `aiohttp.ClientSession` or `client=bot`, or use `SyncWebhook` |
| aiohttp "Unclosed client session" | Session created per call and never closed | One session per app, closed on shutdown (`async with`) |
| discord.py `ValueError: Webhook views with interactable components require an associated state with the webhook` | Interactive view on a URL-only webhook | `from_url(url, client=bot)` on a webhook your app created, or non-interactive components only |
| discord.py `ValueError: ephemeral messages can only be sent from application webhooks` | `ephemeral=True` on an incoming webhook | Ephemeral exists only for interaction responses |
| `ModuleNotFoundError: requests` with `SyncWebhook` | `requests` is not a discord.py dependency | `pip install requests` |
