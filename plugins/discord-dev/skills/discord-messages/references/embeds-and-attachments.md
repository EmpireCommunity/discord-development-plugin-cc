> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Embeds, attachments and file uploads

Sources: https://docs.discord.com/developers/resources/message (Embed Object, Attachment Object), https://docs.discord.com/developers/reference#uploading-files, change log 2025-04-03, 2026-06-24, 2026-09-03, 2026-10-28, 2026-11-23. Paraphrased; limits **as of 2026-12**.

## Embed structure (what an app can set)

`title`, `description`, `url`, `timestamp` (ISO8601), `color` (integer, for example `0x5865F2`), `footer { text, icon_url }`, `image { url }`, `thumbnail { url }`, `author { name, url, icon_url }`, `fields [{ name, value, inline }]`.

Apps cannot set `type` (always `rich`), `provider`, `video`, or `height`/`width`/`proxy_url` of images. Image, thumbnail and icon URLs accept `http(s)` and `attachment://`; author `url` accepts only `http(s)`.

## Embed limits

| Field | Max |
|---|---|
| `title` | 256 characters |
| `description` | 4096 |
| `fields` | 25 per embed |
| `field.name` | 256 |
| `field.value` | 1024 |
| `footer.text` | 2048 |
| `author.name` | 256 |
| Embeds per message | 10 |
| **Total** of `title` + `description` + all `field.name` + `field.value` + `footer.text` + `author.name` across **all embeds of the message** | **6000** |

Leading and trailing whitespace is trimmed before counting. Exceeding any limit returns 400 (`50035 Invalid Form Body`; the error body names the offending field path). Multiple embeds with the same `url` are deduplicated: only the first is shown.

Library help:
- discord.js `EmbedBuilder` validates each value in its setter (`setTitle`, `addFields`, ...) but **not** the 6000 total; check `embed.length` (sum per embed) yourself.
- discord.py `discord.Embed` does not validate; `len(embed)` returns the counted length.

## Colors and timestamps

- `color` is an integer RGB. discord.js: `setColor(0x5865f2)`, `setColor(Colors.Blurple)`, or an `[r, g, b]` tuple. discord.py: `colour=discord.Colour.blurple()`, `discord.Colour(0x5865F2)`, `discord.Colour.from_rgb(...)`.
- `timestamp` is rendered in the viewer's local time next to the footer. discord.js `setTimestamp()` (now) or `setTimestamp(date)`; discord.py `timestamp=discord.utils.utcnow()` (use timezone-aware datetimes).
- For dates in message text use timestamp markup `<t:unix:style>` (see `formatting-emojis-stickers.md`), which renders in each viewer's time zone. The docs define it for message content; verify rendering before putting it in embed fields.

## Received embeds (read-only details)

- Types you may receive: `rich`, `image`, `video`, `audio` (inline player, as of 2026-11-23), `gifv`, `article`, `link`, `poll_result`, `components` (website Component Embeds, as of 2026-10-05; see `discord-link-previews`, planned).
- `embed.flags` and attachment `flags` may include `CONTAINS_EXPLICIT_CONTENT`, `CONTAINS_GORE_CONTENT`, `CONTAINS_SELF_HARM_CONTENT` (documented 2026-10-28). Scanning can finish **after** the message is sent, so the flags may only appear in a later `MESSAGE_UPDATE`. If the app reposts user media, re-check the flags on its own message and in later updates, and remove flagged media.
- Without the Message Content intent, `embeds` and `attachments` of other users' messages arrive empty (see `discord-gateway`).

## Uploading files (multipart)

- Requests with files use `multipart/form-data`. Each file goes in a part named `files[n]` with a `filename` in `Content-Disposition`; JSON parameters go in a `payload_json` part (or as individual form fields).
- The optional `attachments` array describes each upload: `id` = the `n` from `files[n]`, plus `filename`, `title`, `description` (alt text, max 1024 characters), `is_spoiler`, and for voice messages `duration_secs` and `waveform`.
- Size: whole request at most **25 MiB**; each file at most **20 MiB** by default (per file since 2025-04-03; raised from 10 MiB on 2026-09-03). Boosted guilds can allow more; interactions expose the effective limit as `attachment_size_limit` (bytes). Always read that value instead of hard-coding. discord.py's `Guild.filesize_limit` is a hard-coded table (`utils.DEFAULT_FILE_SIZE_LIMIT_BYTES` = 10 MiB for boost tiers 0 and 1 in 2.7.1 and 2.8.0a), so it under-reports the limit since 2026-09-03. In interactions use `Interaction.filesize_limit`, which discord.py reads from `attachment_size_limit`.
- `attachment://filename.ext` references an uploaded file from an embed `image`, `thumbnail`, `footer.icon_url` or `author.icon_url`. Only `.jpg`, `.jpeg`, `.png`, `.webp` and `.gif` work in embeds. The name must match exactly (case and extension); otherwise the file shows as a separate attachment and the embed image is empty.
- Components V2 messages show attachments only through File, Thumbnail or Media Gallery components (see `discord-components`).

### Spoilers (as of 2026-06-24)

The API now has `is_spoiler` in the attachment request and an `IS_SPOILER` attachment flag; the legacy `SPOILER_` filename prefix still works. Both libraries still use the prefix: discord.js `new AttachmentBuilder(buf, { name }).setSpoiler()` renames to `SPOILER_name`; discord.py `discord.File(fp, filename, spoiler=True)`. When checking received attachments, read the `IS_SPOILER` flag rather than the filename.

### Library mapping

| Need | discord.js 14 | discord.py 2.x |
|---|---|---|
| File from buffer | `new AttachmentBuilder(buffer, { name: 'a.png', description: 'alt' })` | `discord.File(io.BytesIO(data), filename='a.png', description='alt')` |
| File from path | `new AttachmentBuilder('./a.png')` or `files: ['./a.png']` | `discord.File('a.png')` |
| Send | `channel.send({ embeds: [embed], files: [file] })` | `channel.send(embed=embed, file=file)` / `files=[...]` (max 10 in discord.py) |
| Embed image from upload | `embed.setImage('attachment://a.png')` | `embed.set_image(url='attachment://a.png')` |
| Raw REST | `@discordjs/rest` `rest.post(Routes.channelMessages(id), { body, files: [{ name, data }] })` | no public raw REST client; use `Messageable.send` |

### Attachment URLs

Attachment CDN URLs are signed and expire (`ex`, `is`, `hm` query parameters). Do not store them long-term; store the message and attachment IDs and re-fetch the message to get a fresh URL. When passing a Discord CDN URL into an embed image, the bare URL without parameters is accepted and refreshed by Discord.

## Errors not covered in SKILL.md

The common ones (`50035`, `50006`, missing embed image, `40005`) are in the SKILL.md pitfalls table.

| Symptom | Cause | Fix |
|---|---|---|
| 400 `50035` on an embed that passes every per-field limit | Combined text over 6000 across all embeds | Split into several messages or shorten |
| `50013` on upload | Missing `ATTACH_FILES` | Grant it in the channel |
| Old attachment links stop working | Signed CDN URLs expired | Re-fetch the message for fresh URLs |
