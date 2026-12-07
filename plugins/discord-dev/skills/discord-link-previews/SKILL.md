---
name: discord-link-previews
description: Use when the user wants to control or fix how links to their own website look when posted in Discord (link previews, unfurls, "Discord embed for my site"), covering Open Graph and Twitter Card meta tags (og:title, og:image, og:image:width, og:video, og:type, twitter:card summary_large_image), theme-color, og:pubdate, oEmbed JSON and author lines, galleries, video and audio link previews, preview limits, the roughly 30-minute cache and refreshing it, the Discordbot crawler, the Embed Debugger, SSR for SPAs (React, Next.js), and Component Embeds (a discord:component-embed JSON payload rendered as a Components V2 Container, no bot needed). Symptoms like "no Discord preview for my site", "wrong image in the embed", "preview not updating", "og tags ignored", "SPA has no embed". Also bots that read or suppress link previews (embed type components, SUPPRESS_EMBEDS). Not for embeds a bot sends itself (discord-messages) or Components V2 in bot messages (discord-components).
---

# Discord link previews (unfurling and Component Embeds)

## Mental model

When someone posts a URL in Discord, Discord's crawler fetches that URL once, reads metadata from the **server-sent HTML**, and attaches a preview ("embed") to the message. No JavaScript runs, so tags injected client-side are never seen. Two ways to shape the preview, both controlled entirely by the website, with **no bot or app needed**:

| | Standard preview | Component Embed (as of 2026-12, added 2026-10-05) |
|---|---|---|
| Source | `<meta>` tags (Open Graph, Twitter Card, `theme-color`, dates), JSON-LD `VideoObject`, then oEmbed to fill gaps | A JSON payload `{"component": {Container}}` inline in `<script id="discord:component-embed">` or linked with `<link rel="discord:component-embed">` |
| Layout | Discord picks one of a few layouts from the tags | Any layout built from a subset of Components V2 (Container, Section, Text Display, Thumbnail, Media Gallery, Separator, Action Row with **link** buttons) |
| Images | Up to 4 (gallery) | Up to 10 Media Gallery items per embed |
| Interactivity | None | Link buttons only; nothing sends an interaction |
| Embed `type` a bot sees | `link`, `article`, `image`, `video`, `audio`, `rich`, ... | `components`, with `embed.components` holding the Container |

Discord warns on both docs pages that link previews are **subject to change**: treat limits here as a snapshot (as of 2026-12) and fetch the live pages when exact values matter.

## Decision guide

- **Blog post, docs page, product page, wiki:** standard Open Graph tags plus `twitter:card` = `summary_large_image` and `theme-color`. Start from `examples/html/article-head.html`.
- **Need an author line** ("by X" with a link): only oEmbed can set it (`author_name`, `author_url`). Add a `<link type="application/json+oembed">` and a JSON endpoint.
- **Video page:** `og:type` `video.other` (or `twitter:card` `player`) + `og:video` pointing at an mp4/webm/mov file over https + `og:image` as the poster frame.
- **Direct file link** (image, video or audio file URL): no tags needed; Discord previews the file itself. Audio files get an inline player (as of 2026-11-23).
- **Rich card with headings, lists, several images, buttons to other pages** (patch notes, store item, event page): Component Embed, **plus** Open Graph tags as fallback. Start from `examples/html/component-embed.html`.
- **Bot that posts links:** a URL in a bot message can unfurl like any other link. To hide the preview, set the `SUPPRESS_EMBEDS` flag (see Pitfalls). To show rich content you control, send your own embed or V2 components instead (`discord-messages`, `discord-components`).

## Workflow

### 1. Make the page fetchable
Check the basics the docs require (as of 2026-12): HTML over http(s), a **2xx** response, `Content-Type` `text/html` or `application/xhtml+xml`, no `Content-Disposition: attachment`, at most **5 redirects**, at most **50 MB**, and the whole fetch, including measuring images and video, done within **10 seconds**. The crawler identifies itself as `Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)` for pages and `Discordbot/2.0` for linked JSON. Make sure bot protection, WAF rules, geo-blocks, login walls and cookie interstitials let it through.

### 2. Render tags on the server
For SPAs (React, Vue, Svelte), emit the tags in SSR, SSG or edge-rendered HTML, or serve a prerendered HTML response to crawlers. `document.head` changes after load do nothing. In Next.js, use the framework's server metadata API rather than a client component.

### 3. Write the tags
Full tag table, layouts, image and video rules, oEmbed fields and limits: `references/open-graph-and-oembed.md`. Essentials:
- `og:title`, `og:description`, `og:site_name`, `og:image` with `og:image:width` and `og:image:height` (saves Discord a fetch and keeps you inside the 10 s budget).
- `twitter:card` `summary_large_image` for a large image below the text; without it, one image renders small beside the text.
- `theme-color` as `#RRGGBB` or `#RRGGBBAA` for the accent bar.
- Use absolute image URLs, or relative ones that start with `/`.
- Key names are case-sensitive. First non-empty wins for title, description and site name; last wins for layout, color and date tags.

### 4. Optional: Component Embed
Put one Container (type 17) at the top of a JSON document, at most **3000 bytes** (escape sequences count at full length), at most **40 components** including the Container, Media Gallery items at most **10 across the whole embed**, buttons only with `style` 5 (link) and only the keys `id`, `type`, `url`, `style`, `label`, `emoji`, `disabled`. Some validation failures silently drop the embed, so keep Open Graph tags as fallback. Payload rules and the received-side shape: `references/component-embeds.md`. A validator that checks these rules before you deploy: `validateComponentEmbed` in `examples/js/oembed-server.ts` and `validate_component_embed` in `examples/py/oembed_server.py`.

### 5. Test and refresh
- Use the **Embed Debugger** at https://discord.com/developers/embeds: it shows which tags Discord read and which layout it chose.
- Discord caches a preview for about **30 minutes**. Resharing the same URL shows the old card; append a new query string (`?v=2`) to see changes now.
- Then paste the real URL in a private test channel.

## Rules

- **Server-render every tag and payload.** Discord never executes scripts.
- **Always ship Open Graph tags,** even with a Component Embed: they are the fallback when the component payload is rejected.
- **Declare image dimensions** and keep media fast and small; the 10 s budget includes measuring every image in the payload.
- **Keep `og:site_name` to at most 256 characters, image alt text to at most 4096 and every URL to at most 2048.** Over those limits the docs say there is **no preview at all**, not a trimmed one.
- **Do not put secrets or per-user data in previews.** The crawler fetches anonymously, and the resulting card is visible to everyone in the channel.
- **Recheck the live pages (R17)** before relying on a limit: the Link Preview docs and Component Embeds were published on 2026-10-05 and both pages flag previews as subject to change.

## Pitfalls and troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| No preview at all | Tags added by client JS; non-2xx; wrong content type; crawler blocked by WAF, bot protection, auth or geo rules; more than 5 redirects; slow page or media past 10 s | View source (not DevTools Elements) to confirm tags are in the HTML; check server logs for `Discordbot`; run the Embed Debugger |
| No preview, tags look right | `og:site_name` over 256 chars, alt text over 4096, or a URL over 2048 | Shorten them |
| Old title or image after a change | ~30 min preview cache | Share with `?v=2`; wait for the cache to expire |
| Small image instead of a large one | No `twitter:card` `summary_large_image` | Add it |
| Image ignored or slow | Unsupported format (supported: png, gif, jpg/jpeg, webp, avif), relative URL without leading `/`, no declared size and a slow host | Fix format and URL; add `og:image:width`/`height` |
| Dimensions ignored | Declared after `og:image:url`/`og:image:secure_url`/`twitter:image:src` | Use plain `og:image` / `twitter:image` with the size tags after them |
| Video shows as a plain link | No `og:image`, not https, unsupported format, or unmeasurable file with no declared size | Add a poster `og:image`, serve mp4/webm/mov over https, declare width and height |
| Description shows raw `<b>` tags | Descriptions are plain text | Remove HTML, or use `og:type` `rich` for Discord markdown |
| Accent color missing | `theme-color` not 6 or 8 hex digits | `#5865F2` style only |
| oEmbed author missing | No `<link type="application/json+oembed">`, XML oEmbed, or a fetch or parse error (silently ignored) | JSON only; check the endpoint returns valid JSON |
| oEmbed thumbnail ignored | Missing `thumbnail_width` or `thumbnail_height`, or an Open Graph image already set | Send both sizes; OG image wins |
| Component Embed not shown, OG card shown | Payload over 3000 bytes, more than one top-level component, nested Container, non-link button or extra button key, more than 10 gallery items, more than 40 components, linked JSON on another site | Validate with the example validator and the Embed Debugger |
| Bot cannot see the preview | Preview arrives later in a message update; bot lacks the Message Content intent; library drops unknown embed fields | Handle edits/raw updates; see `references/troubleshooting.md` |

More cases (CDNs, redirects, robots, bots reading and suppressing previews): `references/troubleshooting.md`.

## References

- `references/open-graph-and-oembed.md`: fetch requirements, every tag Discord reads, layout selection, images, video, audio, oEmbed fields, accent color and dates, limits, caching. Read when writing or reviewing page metadata.
- `references/component-embeds.md`: inline vs linked payloads, structure, allowed components and keys, media rules, limits, fallback, and what bots receive (embed type `components`). Read before building a Component Embed.
- `references/troubleshooting.md`: diagnosis order, crawler access, framework notes, cache busting, bot-side reading and suppression in discord.js and discord.py. Read when a preview is missing or wrong.

## Examples

- `examples/html/article-head.html`: a complete `<head>` for an article with Open Graph, Twitter Card, `theme-color`, publish date and oEmbed discovery.
- `examples/html/component-embed.html`: a Component Embed (inline script) with Open Graph fallback.
- `examples/js/oembed-server.ts`: Node (no dependencies) server that renders tags server-side, serves an oEmbed endpoint and a linked Component Embed, and validates the payload against the documented limits.
- `examples/py/oembed_server.py`: the same server with the Python standard library.

## Official docs

Append `.md` to any URL for markdown (for example `https://docs.discord.com/developers/link-previews/overview.md`); `https://docs.discord.com/llms.txt` indexes all pages. The plugin's MCP tools `mcp__plugin_discord-dev_discord__search_docs` and `read_doc` search and read the same pages offline. **Fetch the live pages whenever exact limits matter.**

- https://docs.discord.com/developers/link-previews/overview
- https://docs.discord.com/developers/link-previews/component-embeds
- https://docs.discord.com/developers/components/reference (Container and child components)
- https://docs.discord.com/developers/resources/message (embed types `audio` and `components`, `SUPPRESS_EMBEDS`)
- https://docs.discord.com/developers/change-log (2026-10-05 Component Embeds and Link Preview docs; 2026-11-23 Audio Link Previews)
- Embed Debugger: https://discord.com/developers/embeds
