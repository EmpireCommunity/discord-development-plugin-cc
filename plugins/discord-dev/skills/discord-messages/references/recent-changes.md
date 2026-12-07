> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Recent changes affecting messages (as of 2026-12)

Source: https://docs.discord.com/developers/change-log (entries paraphrased; dates are the change-log labels). Re-check the live change log before relying on anything here (rule R17).

## Last 12 months

| Date | Change | What to do |
|---|---|---|
| 2026-11-30 | `USER_JOIN` system messages for a bot being added now carry an `actor` field: the user who added the bot | discord.js 14.28 and discord.py 2.8 do not map it yet; read it from the raw payload (discord.js `Events.Raw`, discord.py `on_socket_raw_receive` with `enable_debug_events=True`, or a raw REST fetch) |
| 2026-11-23 | Direct links to audio files unfurl as an `audio` embed type with an inline player (new embed `audio` structure) | Handle `type: "audio"` when parsing received embeds |
| 2026-11-16 | Channel obfuscation is live for all bots: channels the bot cannot view arrive as `___hidden___` with the `CHANNEL_OBFUSCATED` flag, and Get Guild Channels omits them | Do not try to post into or list threads of obfuscated channels; check the flag (details in `discord-gateway`) |
| 2026-10-28 | Attachment and embed flags `CONTAINS_EXPLICIT_CONTENT`, `CONTAINS_GORE_CONTENT`, `CONTAINS_SELF_HARM_CONTENT` documented; they can be added after sending via `MESSAGE_UPDATE` | Apps that repost user media must check these flags on their own messages and in later updates |
| 2026-10-05 | Website Component Embeds: link previews of type `components` with a Components V2 Container | Expect `embeds[].components` on received messages; authoring is covered by `discord-link-previews` (planned) |
| 2026-09-03 | Default per-file upload limit raised from 10 MiB to **20 MiB** for users, bots, webhooks and interaction responses | Update size checks; prefer `attachment_size_limit` in interactions |
| 2026-06-24 | Attachments: `description` and `is_spoiler` editable on existing attachments; `is_spoiler` in the attachment request and the `IS_SPOILER` flag; `SPOILER_` prefix still works | Read the flag, not the filename. discord.js 14.28 and discord.py 2.8 still spoiler via the filename prefix |
| 2026-06-10 | Privileged intent access (including Message Content) now needs review once an app reaches 10,000 users, with yearly reapplication | Avoid depending on message content; see `discord-gateway` and `discord-security-compliance` |
| 2026-04-14 | **Forwarding requires being able to read the source content**; otherwise error `160014` | Forward only messages the app can read, or get the Message Content intent |
| 2026-03-19 | Search Guild Messages endpoint documented (`GET /guilds/{id}/messages/search`); needs `READ_MESSAGE_HISTORY` and the Message Content intent; `110000`/202 while indexing | Retry after `retry_after`; do not paginate by result count |
| 2026-02-23 (announced 2025-11-20 and 2025-11-24) | `PIN_MESSAGES` is required to pin and unpin (no longer granted by `MANAGE_MESSAGES`); bots need `CREATE_GUILD_EXPRESSIONS` to create emojis and stickers | Request the new permissions in install links |

## Older but still commonly missed

| Date | Change |
|---|---|
| 2025-06-25 | Paginated pin routes `GET/PUT/DELETE /channels/{id}/messages/pins...`; the old `/channels/{id}/pins` routes are deprecated |
| 2025-04-03 | Upload limits apply per attachment instead of per message; interactions carry `attachment_size_limit` |
| 2024-09-04 | Polls can be added when editing a deferred interaction response |
| 2024-07-18 | Application-owned emojis |
| 2024-07-15 | Message forwarding (`message_reference.type = 1`, `message_snapshots`) |

## Library notes

- Timestamp styles `s` (short date, short time) and `S` (short date, medium time) are documented on the Message Formatting page; discord.js 14.28 exposes them as `TimestampStyles.ShortDateShortTime` / `ShortDateMediumTime` and renamed `LongTime` → `MediumTime`, `ShortDateTime` → `LongDateShortTime`, `LongDateTime` → `FullDateShortTime` (old names deprecated). discord.py `format_dt` accepts `s` and `S`.
- discord.js v15 (unreleased `main`) changes message APIs; see the `discord-js` skill before writing v15-specific code.
