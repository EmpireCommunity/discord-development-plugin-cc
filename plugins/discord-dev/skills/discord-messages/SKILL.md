---
name: discord-messages
description: Use when the user is sending, editing, replying to, forwarding or deleting Discord messages or DMs in discord.js, discord.py or REST, covering bulk delete, content limits, embeds (EmbedBuilder, discord.Embed, fields, colors, timestamps, 6000-character total), file uploads (AttachmentBuilder, discord.File, attachment://), allowed_mentions and accidental @everyone pings, silent messages and suppressed embeds, polls and vote events, threads (private, forum and media posts, archiving, members), markdown, mentions, <t:...> timestamps, custom and application emojis, reactions, stickers. Symptoms include 50035 "Invalid Form Body" on an embed, "Cannot send an empty message", embed image not showing, bot pings everyone, 50007 on a DM, 160014 when forwarding, 50083 archived thread. Not for components (discord-components), interaction replies or ephemeral messages (discord-interactions), webhooks (discord-webhooks-and-events), rate limits (discord-rest-api) or empty message.content (discord-gateway).
---

# Discord messages

## Mental model

A message is created with `POST /channels/{channel.id}/messages` and carries any mix of `content` (markdown text), `embeds`, uploaded files, `sticker_ids`, `components`, and a `poll`. Delivery details are separate knobs on the same request:

- **`allowed_mentions`** decides which mentions written in the text actually notify. The API default for regular bot messages is to ping **everything** (users, roles, `@everyone`).
- **`message_reference`** makes the message a reply (type 0) or a forward (type 1).
- **`flags`** set behavior: `SUPPRESS_EMBEDS` (4), `SUPPRESS_NOTIFICATIONS` (4096, a "silent" message), `IS_VOICE_MESSAGE`, `IS_COMPONENTS_V2`. `EPHEMERAL` (64) exists **only in interaction responses**.
- Files travel as `multipart/form-data` (`files[n]` + `payload_json`). An embed can show an uploaded image through `attachment://filename`.

Threads are channels: start one from a message (it shares the message ID), without a message (private by default in the API), or as a post in a forum or media channel (thread + first message in one call). Polls are a message field; they cannot be edited, apps cannot vote, and votes arrive as their own Gateway events.

Reading other users' `content`, `embeds`, `attachments`, `components` and `poll` requires the privileged Message Content intent; without it they arrive empty. That is a Gateway concern; see the `discord-gateway` skill. Prefer interactions for user input (R4).

## Decision guide

| Need | Use |
|---|---|
| Plain text or a short notice | `content` (2000 characters) |
| Structured card with title, fields, color, image, footer, timestamp | Embed (up to 10 per message, 6000 characters total) |
| Rich layout mixing text, media and buttons | Components V2 (see `discord-components`; it forbids `content`, `embeds`, `poll`, stickers) |
| Answer a specific message | Reply (`message_reference.message_id`), and decide explicitly whether to ping its author |
| Re-share a message elsewhere | Forward (type 1); the app must be able to read its content (`160014`) |
| Message one user privately | DM (`user.send()` in both libraries) only after a user action; never mass-DM. Prefer an ephemeral interaction response |
| Message only the invoking user sees | Ephemeral interaction response (`discord-interactions`) |
| Message without a push notification | `SUPPRESS_NOTIFICATIONS` (discord.js `MessageFlags.SuppressNotifications`, discord.py `silent=True`) |
| Link without its preview | `SUPPRESS_EMBEDS` flag, or wrap the URL in `<...>` |
| Let people vote | Poll (native, up to 10 answers, results tallied by Discord). Use buttons when the app needs custom logic or anonymous votes it controls. Avoid reactions for voting |
| Side conversation | Public thread from a message; private thread for invite-only; forum/media post when the channel is thread-only |
| Icons in bot output | Application emojis (up to 2000 per app as of 2026-12, no `USE_EXTERNAL_EMOJIS` needed) |
| Dates and times | `<t:unix_seconds:style>` markup, rendered in each viewer's time zone |
| Post as another name or avatar, or without a bot | Webhook (`discord-webhooks-and-events`) |

## Workflow

### 1. Check the target and permissions

- Text-capable channel? Forum and media channels accept only threads. In threads the bot needs `SEND_MESSAGES_IN_THREADS` (plain `SEND_MESSAGES` has no effect there).
- Add as needed: `ATTACH_FILES` for uploads, `READ_MESSAGE_HISTORY` for replies and reactions, `SEND_POLLS` for polls, `CREATE_PUBLIC_THREADS` / `CREATE_PRIVATE_THREADS`, `MENTION_EVERYONE` to ping `@everyone` or non-mentionable roles, `PIN_MESSAGES` to pin (required since 2026-02-23), `MANAGE_MESSAGES` to delete others' messages or reactions.
- Handle `50013` / `50001` at runtime (R11); never assume the install permissions still apply.

### 2. Build the payload within the limits

Limits as of 2026-12 (fetch the live page before hard-coding):

| Item | Limit |
|---|---|
| `content` | 2000 characters |
| Embeds | 10 per message; title 256, description 4096, 25 fields (name 256, value 1024), footer 2048, author name 256; **6000 combined** across all embeds |
| Files | request at most 25 MiB; each file 20 MiB by default (raised 2026-09-03); interactions report `attachment_size_limit`; discord.py sends at most 10 files |
| Stickers | 3 |
| Poll | question 300, 10 answers of 55, duration in hours up to 32 days |
| Thread name | 1-100; `auto_archive_duration` 60, 1440, 4320 or 10080 minutes |
| `allowed_mentions.users` / `roles` | 100 IDs each |
| `nonce` | 25 characters; add `enforce_nonce: true` for idempotent retries |

Builders: discord.js `EmbedBuilder` (checks per-field lengths, not the 6000 total: check `embed.length`), `AttachmentBuilder`; discord.py `discord.Embed` (no validation; `len(embed)`), `discord.File`. Details: `references/embeds-and-attachments.md`.

### 3. Lock down mentions (R8)

Set a strict client-wide default and opt in per message:
- discord.js: `new Client({ ..., allowedMentions: { parse: [], repliedUser: false } })`; per message `allowedMentions: { users: [id] }`. A per-message value **replaces** the client default.
- discord.py: `Client(..., allowed_mentions=discord.AllowedMentions.none())`; per message `AllowedMentions(users=[member])`, which is **merged** over the client default. Beware: `discord.AllowedMentions()` defaults every attribute to `True`.
- Never combine `parse: ["users"]` with a `users` list (400). Escaping markdown does not stop pings.

Full semantics, API defaults per context, and library differences: `references/allowed-mentions.md`.

### 4. Send, edit, delete

- discord.js: `channel.send(options)`, `message.reply(options)`, `message.edit(options)`, `message.delete()`, `message.forward(channel)`.
- discord.py: `channel.send(...)`, `message.reply(..., mention_author=False)`, `message.edit(...)`, `message.delete(delay=...)`, `message.forward(channel)`.
- Edits: only the author edits `content`/`embeds`/`components`; include **all** attachments to keep (API v10 removes unlisted ones); edits re-parse mentions with the default allowances unless `allowed_mentions` is sent (both libraries resend the client default).
- Bulk delete: 2-100 messages, none older than 14 days.

Endpoint table, flags, reply and forward rules, DMs, pins and search: `references/sending-and-editing.md`.

### 5. Polls, threads, emojis and stickers

- Polls: `references/polls.md` (creation fields, ending early, results, `MESSAGE_POLL_VOTE_ADD/REMOVE` with the `GUILD_MESSAGE_POLLS` intent).
- Threads: `references/threads.md` (types, endpoints, defaults that differ between the API, discord.js and discord.py, archive and lock, members, forum posts and tags).
- Markdown, mentions, timestamps, emojis, reactions, stickers: `references/formatting-emojis-stickers.md`.

### Examples

- `examples/js/messages-showcase.ts` (discord.js 14.28): embed with an `attachment://` image and a silent flag, reply with strict `allowedMentions`, thread from a message, poll with vote logging (partials for uncached polls).
- `examples/py/messages_showcase.py` (discord.py 2.x): the same flow with `discord.File`, `AllowedMentions.none()` as client default, `create_thread`, `discord.Poll` and raw vote events.

## Rules

- **Restrictive `allowed_mentions` for any text you did not write yourself (R8).** Set it client-wide and opt in per message.
- **Validate lengths before sending.** Trim `content` to 2000 and check the embed 6000 total; split long output across messages or attach it as a file.
- **Never hard-code channel, role or user IDs (R16).** Read them from configuration or the event.
- **Do not build features on reading every message (R2, R4).** Use slash commands, message context menu commands, components and modals for input; content of others' messages needs the privileged intent.
- **Use the library limiter for bulk sends and edits (R7).** Do not loop `send` or `react` without awaiting; never mass-DM.
- **Polls are immutable.** To change one, end it and post a new one.
- **Store message and attachment IDs, not CDN URLs.** Attachment URLs are signed and expire.
- **Moderate reposted media.** Check `CONTAINS_*` attachment and embed flags on your messages and later updates when relaying user uploads (as of 2026-10-28).
- **Check the change log before relying on recent behavior (R17).** Message features change often; see `references/recent-changes.md`.

## Pitfalls and troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Bot pings `@everyone` or a role from user text | No `allowed_mentions`; the API default parses everything | Strict client default plus per-message opt-in |
| Reply pings the original author unexpectedly (or never does) | `replied_user` / `repliedUser` / `mention_author` left to defaults | Set it explicitly every time |
| `50035 Invalid Form Body` with an embed path | A field over its limit, or the 6000 total exceeded | Check limits; read the error path |
| `50006 Cannot send an empty message` | All content fields empty (often an undefined variable) | Validate the payload |
| Embed image empty, file shown separately | `attachment://` name differs from the upload name, or not jpg/png/webp/gif | Match `name`/`filename` exactly |
| `40005 Request entity too large` | Typically a file over the per-file limit | Compress or check `attachment_size_limit` |
| Edited message lost its files | API v10 keeps only attachments listed in `attachments` | Pass the existing attachments when editing |
| Edit pings people again | Edit sent without `allowed_mentions` and no strict client default | Set the client default or pass it on edit |
| `160014` when forwarding | The app cannot read the source message's content | Forward only readable messages, or get Message Content access |
| `160002` / `160009` on reply | Missing `READ_MESSAGE_HISTORY` | Grant it, or send without a reference |
| `10008 Unknown Message` on reply | Target deleted and `fail_if_not_exists` is true | `failIfNotExists: false` / `to_reference(fail_if_not_exists=False)` |
| `50013` inside a thread with `SEND_MESSAGES` granted | Threads need `SEND_MESSAGES_IN_THREADS` | Grant it on the parent |
| `50083` | Acting on an archived thread | Unarchive (or send a message, unless locked) first |
| `160004` | A thread already exists for that message | Fetch `message.thread` instead |
| `160006` | Too many active threads in the guild | Archive finished threads |
| Thread created as private (discord.py, API) or public (discord.js) unexpectedly | Default `type` differs by layer | Always pass the thread type explicitly |
| Cannot post in a forum channel | Forum/media channels only accept threads | Create a post with `threads.create({ name, message })` / `forum.create_thread(...)` |
| Poll vote events never arrive | Missing `GuildMessagePolls` / `polls` intent, or uncached message without discord.js partials | Add the intent; use partials or `on_raw_poll_vote_add` |
| `520003` | Tried to edit a poll | End and re-post |
| `10014 Unknown Emoji` on react | Emoji not URL-encoded or not `name:id` | Use the library's `react`/`add_reaction` with the emoji object or `<:name:id>` |
| `30010` | 20 distinct reactions already on the message | Use a poll or buttons |
| `<t:...>` shows a date far in the future | Milliseconds passed instead of seconds | `Math.floor(ms / 1000)` |
| `message.content`, `embeds`, `poll` empty on users' messages | Missing Message Content intent | See `discord-gateway`; prefer interactions |
| `50007 Cannot send messages to this user` | Discord refused the DM (reason not returned; often the user's privacy settings) | Catch it; fall back to an in-guild or ephemeral message |
| `50021` | Action on a system message (for example replying to it) | Skip system message types |

## References

- `references/sending-and-editing.md`: endpoints, create/edit fields, flags, edit semantics, replies, forwards, DMs, deletes, pins, search, library mapping. Read for any send/edit/delete question.
- `references/embeds-and-attachments.md`: embed fields and limits, colors, timestamps, received embed types and content-scan flags, multipart uploads, `attachment://`, spoilers, CDN URLs. Read when building embeds or uploading files.
- `references/allowed-mentions.md`: the object, API defaults per context, library defaults and merge behavior, examples. Read whenever user-controlled text is sent.
- `references/polls.md`: create fields, lifecycle, results, vote events, library mapping, errors. Read when building polls.
- `references/threads.md`: thread types, creation endpoints, forum/media posts, permissions, archive/lock, members, events, library mapping. Read when working with threads.
- `references/formatting-emojis-stickers.md`: markdown helpers, mention syntax, timestamp styles, application and guild emojis, reactions, stickers. Read when formatting text or using emojis and stickers.
- `references/recent-changes.md`: message-related change-log entries of the last 12 months. Read before relying on recent behavior.

## Official docs

Append `.md` to any URL for markdown (for example `https://docs.discord.com/developers/resources/message.md`); `https://docs.discord.com/llms.txt` indexes all pages. **Fetch the live page whenever exact limits, flags or recent features matter.**

- https://docs.discord.com/developers/resources/message
- https://docs.discord.com/developers/resources/poll
- https://docs.discord.com/developers/resources/emoji
- https://docs.discord.com/developers/resources/sticker
- https://docs.discord.com/developers/resources/channel (thread endpoints)
- https://docs.discord.com/developers/topics/threads
- https://docs.discord.com/developers/reference#message-formatting
- https://docs.discord.com/developers/reference#uploading-files
- https://docs.discord.com/developers/topics/opcodes-and-status-codes (JSON error codes)
- https://docs.discord.com/developers/change-log
