> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Component Embeds

Sources: https://docs.discord.com/developers/link-previews/component-embeds, https://docs.discord.com/developers/components/reference (Container, Section, Text Display, Thumbnail, Media Gallery, Separator, Action Row, Button, Unfurled Media Item), https://docs.discord.com/developers/resources/message (embed type `components`, embed `components` field), change log 2026-10-05 ("Component Embeds and Link Preview Docs") and 2026-10-28 (content scanning metadata on unfurled media items). Paraphrased. New feature, flagged as subject to change: **fetch the live page** before relying on a limit.

## 1. What it is (as of 2026-12)

A website can replace its standard link preview with a layout made from a subset of Components V2. Discord reads a JSON document from the page, validates it, and renders a Container as the preview. It is **display-only**: no component sends an interaction, and **no app or bot is needed**. If the payload cannot be shown, Discord falls back to the standard Open Graph preview.

## 2. Prerequisites

- Same fetch rules as standard previews: `text/html` or `application/xhtml+xml`, not an attachment download, tags in server-rendered markup, and the whole fetch, **including every image in the payload**, within 10 s.
- The crawler must reach the page (`Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)`) and, for linked JSON, the JSON URL (`Discordbot/2.0`).
- Open Graph tags present as the fallback.

## 3. Two ways to expose the payload

Both elements take `type="application/json"` or `type="application/vnd.discord.component-embed+json"`. Both have a **3000-byte limit** on the JSON, and escape sequences such as `\u003c` count at their full length (6 bytes).

| | Inline | Linked |
|---|---|---|
| Element | `<script id="discord:component-embed" type="application/json">{...}</script>` inside `<head>` | `<link rel="discord:component-embed" type="application/json" href="https://...">` |
| Location rule | in the fetched page's `<head>` | `href` must be **absolute** and on the page's host, a subdomain of it, or its parent domain (page on `example.com` may link `cdn.example.com` and vice versa) |
| Content-Type of JSON | n/a | any, or none |
| Good for | static pages, one fewer request | a CMS or API that generates the JSON, sharing one JSON across pages |

Inline tip: the JSON lives inside `<script>`, so a literal `</script>` in any string would end the element. Escape `<` as `\u003c` only where a string could contain `</script>` or `<!--`, because each escape costs 6 bytes of the 3000. `JSON.stringify` and Python `json.dumps` do not escape `<`, so do it yourself for inline payloads built from user or CMS text (or use the linked option).

## 4. Payload structure

```json
{ "component": { "type": 17, "accent_color": 5793266, "components": [ ... ] } }
```

- Top level: an object with a single key `component` holding **one Container** (type 17). Nothing else at the top level.
- A Container cannot contain another Container.
- At most **40 components** in total, counting the Container itself.

## 5. Allowed components

| Type | Component | Constraints in a Component Embed |
|---|---|---|
| 17 | Container | Must be the only top-level component; `accent_color`, `spoiler` and `components` as in messages |
| 9 | Section | 1-3 Text Displays plus an accessory (Thumbnail or link Button) as in messages |
| 10 | Text Display | Discord markdown (headings, lists, `[text](url)` links, bold, ...) |
| 11 | Thumbnail | Unfurled media item; does **not** count toward the 10 gallery items |
| 12 | Media Gallery | Items capped at **10 across the whole embed**, not per gallery |
| 14 | Separator | `divider`, `spacing` |
| 1 | Action Row | Holds link buttons |
| 2 | Button | **Only `style` 5 (link).** Allowed keys: `id`, `type`, `url`, `style`, `label`, `emoji`, `disabled`; needs a `label`, an `emoji` or both. **Any other key** (for example `custom_id` or `sku_id`) invalidates the whole payload |

Not allowed: interactive components that need an app (non-link buttons, selects), File (type 13), Label, modal components. Section and Separator field rules follow the component reference; check it for current per-component limits.

## 6. Media

- Thumbnails and gallery items use an unfurled media item: send only `{"url": "https://..."}`. Discord fills in width, height, content type, placeholder and proxy URL after fetching. Since 2026-10-28 unfurled media items can also carry `content_scan_metadata` with explicit, gore and self-harm flags.
- URL scheme `http` or `https`, at most 2048 characters. `attachment://` has no meaning here.
- Images: `.png`, `.gif`, `.jpg`, `.jpeg`, `.webp`, `.avif`. Video: `.mp4`, `.webm`, `.mov`.
- Videos in a Media Gallery render as a still with playback controls; they never start playing on their own.
- Gallery items may carry `description` (alt text) and `spoiler` as in messages.

## 7. Validation and fallback

- Some validation failures mean **no** component embed is shown; the docs recommend the Embed Debugger (https://discord.com/developers/embeds) to diagnose them.
- Always include the usual Open Graph tags next to the payload (`og:title`, `og:description`, `og:image`, `og:url`, `og:type`, `twitter:card`) so a standard card appears when the component embed fails.
- Pre-deploy check, as implemented in `examples/js/oembed-server.ts` (`validateComponentEmbed`) and `examples/py/oembed_server.py` (`validate_component_embed`): byte length of the served JSON, a single top-level Container, no nested Container, allowed types only, total count, gallery items across the embed, link-only buttons with allowed keys and a label or emoji, media URLs http(s) and at most 2048 characters.

## 8. What bots and clients receive

- A message whose link unfurled as a component embed has an embed with `type` = `components` and a `components` array holding the single Container (resource docs, embed structure). Other fields may be absent.
- Reading `embeds` requires the Message Content intent except in the documented exceptions (messages the app sent, DMs with the app, messages that mention the app, message commands' target).
- Library support (as of 2026-12): discord.js 14.28 keeps the raw payload in `Embed#data`, so read `message.embeds[i].data.components` (typings may lag; cast). discord.py 2.x `Embed.from_dict` does not keep `components` or `audio` and its `EmbedType` literal lacks `components`; read the raw payload in `on_raw_message_edit` (`payload.data["embeds"]`) or from `on_raw_message_*` events. Details: `troubleshooting.md` §5.
- To render a similar card inside a bot message, send Components V2 yourself (`discord-components`); the website payload and a bot's V2 message share component types but not rules (bots may use interactive components and attachments).
