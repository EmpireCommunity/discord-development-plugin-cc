> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Sending, editing, deleting, replying and forwarding

Source: https://docs.discord.com/developers/resources/message (paraphrased). Limits are **as of 2026-12**; fetch the live page (append `.md`) before hard-coding them.

## Endpoints at a glance

| Action | Route | Permission notes |
|---|---|---|
| Create Message | `POST /channels/{channel.id}/messages` | `SEND_MESSAGES` in guilds; `SEND_TTS_MESSAGES` for `tts`; `READ_MESSAGE_HISTORY` for replies; in threads `SEND_MESSAGES_IN_THREADS` instead of `SEND_MESSAGES`; `SEND_POLLS` for polls |
| Edit Message | `PATCH /channels/{channel.id}/messages/{message.id}` | Only the author edits `content`, `embeds`, `components`; others with `MANAGE_MESSAGES` may change `flags` only |
| Delete Message | `DELETE /channels/{channel.id}/messages/{message.id}` | `MANAGE_MESSAGES` for other users' messages in guilds |
| Bulk Delete | `POST /channels/{channel.id}/messages/bulk-delete` | Guild only, `MANAGE_MESSAGES`, 2-100 IDs, none older than 2 weeks, no duplicates (otherwise 400) |
| Get Channel Messages | `GET /channels/{channel.id}/messages` | `around`/`before`/`after` are mutually exclusive, `limit` 1-100 (default 50); returns nothing without `READ_MESSAGE_HISTORY` |
| Crosspost | `POST .../messages/{message.id}/crosspost` | Announcement channels; `MANAGE_MESSAGES` for messages the bot did not send |
| Pin / Unpin | `PUT` / `DELETE /channels/{channel.id}/messages/pins/{message.id}` | `PIN_MESSAGES` (the old `/pins/{id}` routes are deprecated) |
| Get Channel Pins | `GET /channels/{channel.id}/messages/pins` | Paginated by `before` (pin timestamp), `limit` 1-50 |
| Search Guild Messages | `GET /guilds/{guild.id}/messages/search` | `READ_MESSAGE_HISTORY` and the Message Content intent; may answer 202 with code `110000` while indexing, retry after `retry_after` |
| Trigger Typing | `POST /channels/{channel.id}/typing` | Lasts about 10 s; Discord advises bots to use it sparingly |

## Create Message body

At least one of `content`, `embeds`, `sticker_ids`, `components`, `files[n]`, `poll` or `shared_client_theme` is required (a forward needs only `message_reference`).

| Field | Limit / note |
|---|---|
| `content` | up to **2000** characters |
| `embeds` | up to **10** rich embeds, **6000** characters combined (see `embeds-and-attachments.md`) |
| `sticker_ids` | up to **3** stickers |
| `files[n]` + `attachments` | multipart upload; whole request at most **25 MiB**; per-file default limit **20 MiB** (raised from 10 MiB on 2026-09-03) |
| `allowed_mentions` | see `allowed-mentions.md` |
| `message_reference` | reply or forward (below) |
| `components` | see the `discord-components` skill |
| `poll` | poll create request (see `polls.md`) |
| `nonce` + `enforce_nonce` | nonce up to 25 characters; with `enforce_nonce: true` a duplicate nonce from the same author within a few minutes returns the existing message instead of creating a new one (idempotent retries) |
| `tts` | needs `SEND_TTS_MESSAGES` |
| `flags` | only `SUPPRESS_EMBEDS`, `SUPPRESS_NOTIFICATIONS`, `IS_VOICE_MESSAGE`, `IS_COMPONENTS_V2` |

Discord may strip invalid Unicode or formatting-breaking characters from `content`; sanitize user strings and restrict mentions.

## Message flags you can set

| Flag | Value | Where | Library |
|---|---|---|---|
| `SUPPRESS_EMBEDS` | `1 << 2` = 4 | create, edit (set and unset), interactions | discord.js `MessageFlags.SuppressEmbeds`, `message.suppressEmbeds()`; discord.py `suppress_embeds=True`, `message.edit(suppress=True)` |
| `EPHEMERAL` | `1 << 6` = 64 | **interaction responses only** | `MessageFlags.Ephemeral` / `ephemeral=True` on `interaction.response.send_message`; see `discord-interactions` |
| `SUPPRESS_NOTIFICATIONS` | `1 << 12` = 4096 | create, interactions | discord.js `MessageFlags.SuppressNotifications`; discord.py `silent=True` ("silent message": badge, no push) |
| `IS_VOICE_MESSAGE` | `1 << 13` | create, interactions | one audio attachment with `duration_secs` and `waveform`; voice messages cannot be edited |
| `IS_COMPONENTS_V2` | `1 << 15` | create, edit (set only, never unset) | see `discord-components` |

Read-only flags you may see on received messages: `CROSSPOSTED`, `IS_CROSSPOST`, `SOURCE_MESSAGE_DELETED`, `HAS_THREAD`, `LOADING`, `HAS_SNAPSHOT` (a forward), `FAILED_TO_MENTION_SOME_ROLES_IN_THREAD`, `URGENT`.

## Editing rules

- All edit fields are optional and nullable. Send `content: null` to clear content.
- When setting `flags`, include every flag already set; unsupported flag changes are ignored silently.
- Editing `content` recomputes `mentions`, `mention_roles` and `mention_everyone`. If the edit omits `allowed_mentions`, Discord uses its **default** allowances, not the ones from the original send. Both libraries resend the client-level default (`ClientOptions.allowedMentions` / `Client(allowed_mentions=...)`) on edits, which is why a strict client default matters.
- **Attachments on edit (API v10):** new files are appended, and the `attachments` array must list **every** attachment that should remain (kept ones by `id`, new ones by their `files[n]` index). Omitted ones are removed. You can also update `description` and `is_spoiler` of kept attachments (as of 2026-06-24).
  - discord.js: `message.edit({ attachments: [...message.attachments.values()], files: [newFile] })`; `attachments: []` removes all.
  - discord.py: `message.edit(attachments=[*message.attachments, discord.File(...)])`; `attachments=[]` removes all.
- Polls cannot be edited after creation. Voice messages cannot be edited.

## Replies

A reply is a message with `message_reference: { message_id }` (`channel_id`, `guild_id` optional; `fail_if_not_exists` defaults to `true`). The referenced message must exist and must not be a system message; the bot needs `READ_MESSAGE_HISTORY`. With `fail_if_not_exists: false`, a deleted target turns the reply into a normal message.

- discord.js: `message.reply({ content, allowedMentions: { repliedUser: false } })`, or `channel.send({ reply: { messageReference: id, failIfNotExists: false } })`. `ClientOptions.failIfNotExists` sets the default.
- discord.py: `message.reply(content, mention_author=False)`, or `channel.send(..., reference=message)` / `reference=message.to_reference(fail_if_not_exists=False)`.
- Whether the replied-to author is pinged is `allowed_mentions.replied_user` (see `allowed-mentions.md`).

Received replies have `type` 19 and may carry `referenced_message`: absent means Discord did not fetch it; `null` means it was deleted.

## Forwards

A forward sends `message_reference: { type: 1 (FORWARD), message_id, channel_id }` (all three required; `guild_id` optional) and nothing else. The new message carries an immutable `message_snapshots` array (currently one snapshot with a subset of fields, no `author`) and the `HAS_SNAPSHOT` flag.

- Only messages of type `DEFAULT`, `REPLY`, `CHAT_INPUT_COMMAND` or `CONTEXT_MENU_COMMAND` can be forwarded, and not ones with a poll, call or activity.
- The requester needs `VIEW_CHANNEL` on the source.
- **As of 2026-04-14, the app must be able to read the source message's content**; otherwise the API returns error `160014`. Without the Message Content intent, that means only messages the app can read anyway (its own, DMs, mentions of it, the target of a message command). See the `discord-gateway` skill.
- discord.js: `message.forward(channel)`, or `channel.send({ forward: { message, channel } })`. discord.py 2.5+: `message.forward(destination, fail_if_not_exists=True)`.

## Direct messages

Source: https://docs.discord.com/developers/resources/user#create-dm.

- Open (or get the existing) DM channel with `POST /users/@me/channels` and `{ recipient_id }`, then use Create Message on it.
- The docs warn against DMing every member of a server; DMs should normally follow a user action, and opening many DMs quickly can get the bot rate limited or blocked from opening more. Prefer an ephemeral interaction response or an in-channel message.
- Error `50007 Cannot send messages to this user` means Discord refused the DM for that user; the reason is not returned (user privacy settings are a common cause). Catch it and fall back.
- discord.js: `await user.send(options)`, or `await user.createDM()` / `client.users.createDM(user)` then `dm.send(...)`.
- discord.py: `await user.send(...)`, or `await user.create_dm()` / `await client.create_dm(user)`.
- Receiving DMs needs the `DIRECT_MESSAGES` intent (see `discord-gateway`); DM content is readable without the Message Content intent.

## Deleting

- Own messages: always deletable. Others' messages in guilds: `MANAGE_MESSAGES`.
- System message types marked non-deletable (for example `RECIPIENT_ADD`, `CALL`, `THREAD_STARTER_MESSAGE`) cannot be deleted; `AUTO_MODERATION_ACTION` needs `MANAGE_MESSAGES`.
- Bulk delete: 2-100 IDs, all newer than 2 weeks. discord.js `channel.bulkDelete(messagesOrNumber, filterOld)` (`filterOld: true` skips old ones); discord.py `channel.purge(limit=..., check=...)` (falls back to single deletes for old messages) or `channel.delete_messages(messages)`.
- Delayed delete: discord.py `send(..., delete_after=seconds)` or `message.delete(delay=...)`; discord.js has no built-in option, use a timer.

## Library mapping

| Task | discord.js 14 | discord.py 2.x |
|---|---|---|
| Send | `channel.send(options)` (`MessageCreateOptions`) | `channel.send(content, **kwargs)` (`Messageable.send`) |
| Edit | `message.edit(options)` (`MessageEditOptions`) | `message.edit(...)` |
| Delete | `message.delete()` | `message.delete(delay=None)` |
| Fetch | `channel.messages.fetch(id)` / `fetch({ limit, before })` | `channel.fetch_message(id)` / `channel.history(limit=...)` |
| Pin | `message.pin()` | `message.pin()` |
| Crosspost | `message.crosspost()` | `message.publish()` |
| Typing | `channel.sendTyping()` | `async with channel.typing():` |
| Without a channel object | `channel.messages` on a fetched channel, or `@discordjs/core` `api.channels.createMessage(channelId, body)` | `client.get_partial_messageable(channel_id).send(...)` |
