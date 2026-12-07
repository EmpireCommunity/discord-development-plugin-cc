> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (@discordjs/rest@2.6.3), discord.py@2.8.0a.

# Snowflakes, ID serialization and CDN image URLs

Source: https://docs.discord.com/developers/reference (sections Snowflakes, ID Serialization, Image Formatting, Signed Attachment CDN URLs).

## 1. Snowflake layout

A snowflake is an unsigned 64-bit integer, unique across Discord (a child object can share its parent's ID in a few cases).

| Bits | Field | Extract |
|---|---|---|
| 63-22 (42 bits) | Milliseconds since the **Discord epoch**, 2015-01-01T00:00:00Z = `1420070400000` | `(id >> 22) + 1420070400000` |
| 21-17 (5 bits) | Internal worker ID | `(id & 0x3E0000) >> 17` |
| 16-12 (5 bits) | Internal process ID | `(id & 0x1F000) >> 12` |
| 11-0 (12 bits) | Per-process increment | `id & 0xFFF` |

Build a snowflake for a moment in time (for pagination cursors): `(timestamp_ms - 1420070400000) << 22`. In JavaScript do this with BigInt (see below); `<<` on a `number` truncates to 32 bits and silently produces a wrong ID. The low 22 bits are 0, so it sorts before every real ID created in that millisecond.

## 2. Why IDs are strings, and how to handle them

- The HTTP API always returns snowflakes as **JSON strings**, because 64-bit integers overflow in some languages. JavaScript `number` is exact only up to 2^53, so `Number(id)` or `JSON.parse` of an unquoted ID silently corrupts it (R16).
- Rare exception: if **you** send a small non-snowflake value in an ID field, Discord may echo it back as a JSON integer (for example in `not_found` of a members chunk). IDs that originate from Discord are always strings.
- Other large integers are strings too: permission bitfields (`permissions`, `allow`, `deny`), and since 2026-05-07 (as of 2026-12) the application object's `flags_new`, which carries flag bits above bit 30 while `flags` stays a 32-bit integer for compatibility.

### JavaScript / TypeScript

```ts
const DISCORD_EPOCH = 1_420_070_400_000n;

export const snowflakeToDate = (id: string) => new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH));
export const snowflakeFromTime = (ms: number) => ((BigInt(ms) - DISCORD_EPOCH) << 22n).toString();
export const compareSnowflakes = (a: string, b: string) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
```

- Keep IDs typed as `string` (`Snowflake` in discord-api-types and discord.js). Never compare IDs of different lengths as strings; use `BigInt` (or compare length first).
- discord.js: `SnowflakeUtil.timestampFrom(id)` (from `@sapphire/snowflake`'s `DiscordSnowflake`), and `createdTimestamp` / `createdAt` on structures.
- Store IDs as strings, or as `BIGINT`/`NUMERIC` columns, never as JS numbers or 32-bit integers.

### Python

- Python integers are unbounded; discord.py exposes `.id` as `int` and `.created_at` (aware UTC datetime) on every model.
- `discord.utils.snowflake_time(id)` returns the creation datetime; `discord.utils.time_snowflake(dt, high=False)` builds a snowflake (`high=True` sets the low 22 bits); `discord.utils.DISCORD_EPOCH` is `1420070400000`.
- `discord.Object(id=...)` wraps a bare ID for APIs that expect an object with `.id`.
- When building raw JSON yourself, send IDs as strings.

## 3. CDN image URLs

Base: `https://cdn.discordapp.com/`. Build `<base><path>/<hash>.<ext>`, optionally `?size=N`.

- **Size:** any power of two from 16 to 4096 (`?size=256`). Ignored for default avatars and stickers.
- **Format:** chosen by the extension: `.png`, `.jpg`/`.jpeg`, `.webp`, `.gif`, and `.json` (Lottie, stickers only).
- **Animated hashes start with `a_`.** On endpoints that support GIF, request `.gif`, or `.webp?animated=true` for animated WebP. Discord recommends WebP for animated images, because ones uploaded as WebP or AVIF do not convert cleanly to GIF (as of 2026-12).
- **Custom emoji:** request `.webp` (Discord recommends it; animated WebP/AVIF emoji do not convert cleanly to GIF).

Common endpoints (fetch the live table for the full list, including achievements, store assets, scheduled event covers and guild tag badges):

| Asset | Path | Formats |
|---|---|---|
| Custom emoji | `emojis/{emoji_id}.{ext}` | PNG, JPEG, WebP, GIF |
| Guild icon | `icons/{guild_id}/{icon}.{ext}` | PNG, JPEG, WebP, GIF |
| Guild splash / discovery splash | `splashes/{guild_id}/{splash}`, `discovery-splashes/{guild_id}/{splash}` | PNG, JPEG, WebP |
| Guild banner / user banner | `banners/{guild_id}/{banner}`, `banners/{user_id}/{banner}` | PNG, JPEG, WebP, GIF |
| User avatar | `avatars/{user_id}/{avatar}.{ext}` | PNG, JPEG, WebP, GIF |
| Default user avatar | `embed/avatars/{index}.png` | PNG |
| Guild member avatar / banner | `guilds/{guild_id}/users/{user_id}/avatars/{hash}`, `.../banners/{hash}` | PNG, JPEG, WebP, GIF |
| Avatar decoration | `avatar-decoration-presets/{asset}.png` | PNG |
| Application icon / cover | `app-icons/{application_id}/{icon or cover_image}` | PNG, JPEG, WebP |
| Application asset (Rich Presence) | `app-assets/{application_id}/{asset_id}` | PNG, JPEG, WebP |
| Team icon | `team-icons/{team_id}/{icon}` | PNG, JPEG, WebP |
| Role icon | `role-icons/{role_id}/{icon}` | PNG, JPEG, WebP |
| Sticker | `stickers/{sticker_id}.{png, json or gif}` | PNG, Lottie, GIF |

- **Default avatar index:** `(user_id >> 22) % 6` for users on the new username system; `discriminator % 5` for legacy users. `@discordjs/rest` exports `calculateUserDefaultAvatarIndex(userId)`; discord.py has `user.default_avatar`.
- **Sticker GIFs** are served from `https://media.discordapp.net/stickers/{sticker_id}.gif`, not the CDN base.
- Standard CDN asset URLs are unsigned and do not expire.

### Library helpers

- `@discordjs/rest` `CDN` (`rest.cdn`): `avatar`, `banner`, `icon`, `emoji`, `appIcon`, `appAsset`, `guildMemberAvatar`, ... Options `{ extension, size, forceStatic }`; default extension `webp`. For `a_` hashes it switches to `gif` unless `forceStatic: true`; `emoji` accepts `animated` with WebP. Invalid sizes throw `RangeError`.
- discord.js: `user.displayAvatarURL({ size, extension, forceStatic })`, `guild.iconURL(...)`, and so on.
- discord.py `Asset`: `url`, `is_animated()`, `with_size(n)`, `with_format(fmt)`, `with_static_format(fmt)`, `replace(size=, format=, static_format=)`, `await asset.read()` / `save(fp)`. Animated assets default to `.gif`, static to `.png`, with `?size=1024`.

## 4. Attachment URLs are signed and expire

Uploaded attachments (`https://cdn.discordapp.com/attachments/...`) carry signature parameters: `ex` (hex expiry timestamp), `is` (hex issue timestamp) and `hm` (signature).

- Do not store attachment URLs long-term; re-fetch the message to get a fresh URL.
- When passing a CDN URL back into an API field (embed image `url`, webhook `avatar_url`), you may pass it without the query parameters and Discord will render and refresh it.
- Since 2026-10-28 (as of 2026-12) attachments and embeds carry content-scanning flags (`CONTAINS_EXPLICIT_CONTENT`, `CONTAINS_GORE_CONTENT`, `CONTAINS_SELF_HARM_CONTENT`); check them before reposting media elsewhere.
