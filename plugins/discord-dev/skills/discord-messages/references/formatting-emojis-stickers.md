> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Formatting, mentions, timestamps, emojis, reactions and stickers

Sources: https://docs.discord.com/developers/reference#message-formatting, https://docs.discord.com/developers/resources/emoji, https://docs.discord.com/developers/resources/message (reactions), https://docs.discord.com/developers/resources/sticker, https://docs.discord.com/developers/topics/opcodes-and-status-codes, change log 2025-11-20 and 2025-11-24. Paraphrased; values **as of 2026-12**.

## Markdown

The API docs describe only Discord's custom syntax (below). The general markdown subset is documented for users in the Help Center ("Markdown Text 101"). The library helpers are the most reliable list of what the client renders:

| Syntax | discord.js (`@discordjs/formatters`, re-exported) | discord.py |
|---|---|---|
| `**bold**`, `_italic_`, `__underline__`, `~~strike~~` | `bold()`, `italic()`, `underline()`, `strikethrough()` | write the markers |
| `\|\|spoiler\|\|` | `spoiler()` | |
| `` `code` ``, fenced code with a language | `inlineCode()`, `codeBlock(lang, code)` | |
| `> quote`, `>>> block quote` | `quote()`, `blockQuote()` | |
| `# H1`, `## H2`, `### H3`, `-# subtext` | `heading(text, HeadingLevel.Two)`, `subtext()` | |
| Lists | `orderedList()`, `unorderedList()` | |
| `[text](https://url)`, `<https://url>` (no preview) | `hyperlink()`, `hideLinkEmbed()` | |
| Escape user text | `escapeMarkdown(text)` (+ `escapeBold`, `escapeSpoiler`, ...) | `discord.utils.escape_markdown(text)`, `remove_markdown(text)`, `escape_mentions(text)` |

Escaping prevents formatting tricks; it does **not** stop pings. Use `allowed_mentions` for that (`allowed-mentions.md`). In forum and media channels the first message of a post and the channel topic support headings and lists.

## Mentions and other inline syntax

| Target | Syntax | discord.js helper |
|---|---|---|
| User | `<@USER_ID>` (`<@!USER_ID>` is deprecated; treat it like `<@id>`) | `userMention(id)` |
| Channel | `<#CHANNEL_ID>` | `channelMention(id)` |
| Role | `<@&ROLE_ID>` | `roleMention(id)` |
| Slash command | `</name:COMMAND_ID>`, `</name sub:ID>`, `</name group sub:ID>` | `chatInputApplicationCommandMention(...)` |
| Custom emoji | `<:name:ID>`; animated `<a:name:ID>` | `formatEmoji(id, animated)` |
| Timestamp | `<t:UNIX_SECONDS>` or `<t:UNIX_SECONDS:STYLE>` | `time(date, TimestampStyles.X)` |
| Guild navigation | `<id:customize>`, `<id:browse>`, `<id:guide>`, `<id:linked-roles>`, `<id:linked-roles:ROLE_ID>` | `GuildNavigationMentions`, `linkedRoleMention(id)` |
| Game profile | `<@$GAME_ID>` | `gameProfileMention(id)` |

discord.py: `user.mention`, `channel.mention`, `role.mention`, `str(emoji)`, `discord.utils.format_dt(dt, style)`, and `app_command.mention` for fetched `AppCommand` objects.

## Timestamp styles

Values are Unix **seconds** (not milliseconds). Each viewer sees the time in their own time zone and locale.

| Style | Shows | discord.js `TimestampStyles` |
|---|---|---|
| `t` | short time (9:05) | `ShortTime` |
| `T` | medium time with seconds (9:05:42) | `MediumTime` (`LongTime` deprecated alias) |
| `d` | short date, numeric | `ShortDate` |
| `D` | long date with month name | `LongDate` |
| `f` (default) | long date, short time | `LongDateShortTime` (`ShortDateTime` deprecated alias) |
| `F` | full date with weekday, short time | `FullDateShortTime` (`LongDateTime` deprecated alias) |
| `s` | short date, short time | `ShortDateShortTime` |
| `S` | short date, medium time | `ShortDateMediumTime` |
| `R` | relative ("in 3 hours", "5 days ago") | `RelativeTime` |

The `s` and `S` styles and the renamed constants are recent (discord.js 14.28 knows them; discord.py 2.8 `format_dt` lists them, so check your installed version); older library versions may lack them, but the raw `<t:...:s>` string works regardless. Use `R` for countdowns, `f`/`F` for event times. The markup is documented for message content; test it before relying on it in other text fields.

## Emojis

- **Unicode emoji**: send the character itself. For reactions, URL-encode it.
- **Guild (custom) emoji**: `<:name:id>`. Using one from another server needs `USE_EXTERNAL_EMOJIS` (and the emoji's `available` flag; boosts can lapse).
- **Application emoji** (as of 2026-12: up to **2000** per app): owned by the app, usable by it in any guild or DM **without** `USE_EXTERNAL_EMOJIS`. Manage them in the Developer Portal or via `GET/POST /applications/{app.id}/emojis`, `PATCH/DELETE .../emojis/{emoji.id}` with the bot token. Prefer them for bot UI icons instead of borrowing guild emojis.
  - discord.js: `await client.application.emojis.fetch()`, `client.application.emojis.create({ attachment, name })`.
  - discord.py: `await client.fetch_application_emojis()`, `client.create_application_emoji(name=..., image=bytes)`.
- Uploads (guild or app): image data URI (JPEG, PNG, GIF, WebP, AVIF), 128x128, at most **256 KiB**. Creating guild emojis needs `CREATE_GUILD_EXPRESSIONS` (bots: required since 2026-02-23; `MANAGE_GUILD_EXPRESSIONS` alone no longer suffices for creating). Emoji routes have per-guild limits that can 429 unexpectedly.
- Fetch emoji images as `.webp` (add `?animated=true` for animated ones).

## Reactions

| Action | Route | Permission |
|---|---|---|
| Add own | `PUT /channels/{c}/messages/{m}/reactions/{emoji}/@me` | `READ_MESSAGE_HISTORY`; `ADD_REACTIONS` if nobody has used that emoji yet |
| Remove own | `DELETE .../reactions/{emoji}/@me` | none |
| Remove someone's | `DELETE .../reactions/{emoji}/{user.id}` | `MANAGE_MESSAGES` |
| List users | `GET .../reactions/{emoji}?type=0\|1&after&limit` (limit 1-100, default 25; type 1 = super reactions) | |
| Clear all / one emoji | `DELETE .../reactions` / `DELETE .../reactions/{emoji}` | `MANAGE_MESSAGES` |

- `{emoji}` is the URL-encoded Unicode character or `name:id` for custom emojis; otherwise `10014 Unknown Emoji`.
- At most 20 different reactions per message (`30010`).
- Reactions are not allowed in archived threads.
- Events need `GUILD_MESSAGE_REACTIONS` / `DIRECT_MESSAGE_REACTIONS` (see `discord-gateway`). For messages not in cache, use discord.js partials (`Message`, `Reaction`, `User`) or discord.py `on_raw_reaction_add`.
- Library: discord.js `message.react('\u{1F44D}' | '<:name:id>' | emojiId)`, `message.reactions.removeAll()`, `reaction.users.remove(userId)`; discord.py `message.add_reaction(emoji)`, `remove_reaction(emoji, member)`, `clear_reaction(emoji)`, `clear_reactions()`.
- For voting, prefer a poll or buttons: reactions are easy to spam and need the reactions intent.

## Stickers

- Send with `sticker_ids` (up to **3**). discord.js `channel.send({ stickers: [id] })`; discord.py `channel.send(stickers=[sticker])`. Stickers from other servers need `USE_EXTERNAL_STICKERS`. V2 messages cannot carry stickers.
- Formats: `PNG` (1), `APNG` (2), `LOTTIE` (3), `GIF` (4). Types: `STANDARD` (1, official packs) and `GUILD` (2).
- Received messages expose `sticker_items` (id, name, format_type); the `stickers` field is deprecated.
- Create a guild sticker: multipart `POST /guilds/{guild.id}/stickers` with `name` (2-30), `description` (empty or 2-100), `tags` (max 200, the client uses an emoji name), `file` (PNG, APNG, GIF or Lottie JSON, max **512 KiB**, 320x320, animated at most 5 s). Lottie only in `VERIFIED`/`PARTNERED` guilds. Needs `CREATE_GUILD_EXPRESSIONS`. Guilds get 5 slots by default plus more per Boost level.
  - discord.js: `guild.stickers.create({ file, name, tags, description })`; discord.py: `guild.create_sticker(name=..., description=..., emoji=..., file=discord.File(...))`.
- Standard packs: `GET /sticker-packs`, `GET /sticker-packs/{pack.id}`, `GET /stickers/{sticker.id}`.
