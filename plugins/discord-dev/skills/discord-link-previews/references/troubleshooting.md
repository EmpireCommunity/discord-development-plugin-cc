> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Troubleshooting link previews

Sources: https://docs.discord.com/developers/link-previews/overview, https://docs.discord.com/developers/link-previews/component-embeds, https://docs.discord.com/developers/resources/message (message flags, embed types), https://docs.discord.com/developers/events/gateway (Message Content intent), discord.js `Embed`/`Message#suppressEmbeds`, discord.py `Embed.from_dict`, `on_message_edit`, `on_raw_message_edit`. Paraphrased.

## 1. Diagnosis order

1. **Embed Debugger** (https://discord.com/developers/embeds): paste the URL; it shows the tags Discord read and the chosen layout. Start here.
2. **Raw HTML:** fetch the page the way the crawler does and read the response, not the DOM after scripts:
   `curl -sS -A "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)" -D - -o page.html https://example.com/post` (on Windows PowerShell call `curl.exe`). Check status (2xx), `Content-Type`, `Content-Disposition`, the redirect chain and that the `<meta>` tags are in `page.html`.
3. **Timing:** time the page plus each image and video it references; everything must fit in **10 s** together. Declare `og:image:width`/`height` so Discord does not have to download images just to measure them.
4. **Limits:** `og:site_name` ≤ 256 characters, image alt ≤ 4096, URLs ≤ 2048, or no preview at all.
5. **Cache:** after fixing, reshare with a new query string (`?v=2`); the old card stays cached for about 30 minutes.

## 2. Crawler access

- Documented user agents (Component Embeds page, as of 2026-12): `Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)` for the page and `Discordbot/2.0` for linked component-embed JSON. Allow-list the `Discordbot` substring in bot management (Cloudflare Bot Fight Mode, WAF rules, rate limiters), not exact strings.
- The docs do **not** say whether Discord honors `robots.txt`, nor publish crawler IP ranges. Do not promise either. If previews fail only in production, compare server or CDN logs for `Discordbot` requests and their status codes.
- Login walls, cookie-consent interstitials, age gates and geo-blocking all return something other than the tagged HTML. Serve the tags without them for crawler requests, or put the tags on the interstitial response too.
- More than 5 redirects (for example `http` → `https` → `www` → locale → trailing slash ...) means no preview. Share the canonical URL or shorten the chain.
- Discord makes a single `GET`. Test that exact request (with a cache-busting query string such as `?v=2`) rather than a `HEAD` or a browser visit.

## 3. Framework notes

- **Client-rendered SPAs** (Create React App, Vite SPA, Angular without SSR): tags set by `react-helmet` or similar after load are invisible. Use SSR or static generation, or have the server inject per-route tags into the HTML shell before sending it.
- **Next.js, Nuxt, SvelteKit, Astro:** use the server-side metadata or head API so tags are in the first HTML response; confirm with step 2 above.
- **Static hosting / CDN:** cached HTML may hold old tags after a deploy; purge the CDN, then reshare with `?v=2` for Discord's own cache.
- **Images behind signed or expiring URLs:** the preview keeps pointing at that URL after your signature expires (the docs do not say how long Discord keeps or re-fetches media); prefer stable public URLs.

## 4. Symptom table (beyond SKILL.md)

| Symptom | Cause | Fix |
|---|---|---|
| Preview works for some pages, not others | Per-route tags missing; title or description over the byte limits trimmed oddly; some routes redirect more | Audit those routes with the curl command |
| Wrong image chosen | An earlier `og:image` in a shared layout template; gallery from several `og:image` tags | Emit one `og:image` per page, or exactly the set you want (≤ 4) |
| Gallery when a single big image was wanted | Several `og:image` tags | Keep one, plus `twitter:card` `summary_large_image` |
| Title from `<title>` not used | `<title>` is used only together with `<meta name="description">` and only when no OG/Twitter title or description exists | Add `og:title` and `og:description` |
| Timestamp missing | Date not full RFC 3339 with time and offset | `2026-09-15T12:00:00Z` |
| Markdown shows literally | Not `og:type` `rich` | Set `og:type` `rich`, or write plain text |
| Component embed ignored after a CMS change | Payload grew past 3000 bytes (escapes count 6 bytes each), or a button gained a disallowed key | Run the validator in the examples; strip `custom_id`, `sku_id` |
| Linked component JSON ignored | `href` relative, or on an unrelated domain | Absolute URL on the same host, a subdomain or the parent domain |
| Only the first 5 links in a message preview | Links-per-message limit (5) | Expected |

## 5. Bots and link previews

**Suppressing previews on a bot's own messages.** Set the `SUPPRESS_EMBEDS` message flag (`1 << 2`). It is accepted on create, edit, webhook and interaction responses, and can be set and unset on edit.
- discord.js: `channel.send({ content, flags: MessageFlags.SuppressEmbeds })`; later `message.suppressEmbeds(true | false)`.
- discord.py: `channel.send(content, suppress_embeds=True)`; later `message.edit(suppress=True)`.
- On **other users'** messages an app may edit only `flags`, and only with the `MANAGE_MESSAGES` permission in that channel; include the existing flag bits when you set them (see `discord-oauth2-permissions`).

**Reading previews.** Link previews are added asynchronously; discord.py's docs note that an embed being attached later arrives as a message **update**, not in the original create event. Handle both.
- Without the **Message Content** intent, `embeds` on other users' messages is empty (exceptions: the app's own messages, DMs, messages that mention the app, message-command targets).
- discord.js 14.28: `client.on(Events.MessageUpdate, (oldMsg, newMsg) => ...)`; the raw embed is in `newMsg.embeds[i].data`. For Component Embeds, check `data.type === 'components'` and read `data.components` (cast if your `discord-api-types` version lacks the field). Partial messages need `Partials.Message` to receive updates for uncached messages (see `discord-js`).
- discord.py 2.x: `Embed.from_dict` keeps type, title, description, url, flags, color, timestamp, thumbnail, video, provider, author, fields, image and footer, but **drops `components` and `audio`**, and its `EmbedType` literal does not list `components` or `audio` (2.8.0a). Use `on_raw_message_edit(payload)` and read `payload.data.get("embeds", [])`; `on_message_edit` fires only for cached messages.

**Do not treat preview content as trusted.** It comes from third-party websites. If a bot reposts preview media, check the embed `flags` (`CONTAINS_EXPLICIT_CONTENT`, `CONTAINS_GORE_CONTENT`, `CONTAINS_SELF_HARM_CONTENT`) or unfurled media `content_scan_metadata`, which can be added later in a Message Update (change log 2026-10-28; see `discord-messages`). discord.py `EmbedFlags` exposes only `contains_explicit_media` and `content_inventory_entry` (2.8.0a), so test gore (`1 << 6`) and self-harm (`1 << 7`) on the raw `flags` value.
