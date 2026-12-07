> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Standard link previews: tags, layouts, oEmbed, limits

Sources: https://docs.discord.com/developers/link-previews/overview, https://docs.discord.com/developers/resources/message (embed types, embed audio structure), change log entries 2026-10-05 (Link Preview docs) and 2026-11-23 (Audio Link Previews), 2023-08-10 (Embed Debugger). Paraphrased. Discord marks link previews as subject to change: **fetch the live overview page** before quoting a limit.

## 1. Fetch requirements (as of 2026-12)

Discord sends one `GET` to the shared URL and parses the returned HTML. A preview needs all of:

| Requirement | Value |
|---|---|
| Scheme | `http` or `https` |
| Tags | present in the HTML the server sends (no script execution) |
| Status | 2xx |
| Content type | `text/html` or `application/xhtml+xml`, not served as an attachment (`Content-Disposition: attachment`) |
| Redirects | at most 5 |
| Body size | at most 50 MB |
| Time | the whole fetch, including measuring images and video, within 10 s |

Crawler user agent, documented on the Component Embeds page: `Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)` for pages, `Discordbot/2.0` for linked JSON.

## 2. How tags are read

- The key is the `name` attribute if present, else `property`. The value is `content` if present, else `value`. So both `<meta property="og:title" content="...">` and `<meta name="og:title" content="...">` work.
- Keys are **case-sensitive** (`og:Title` is ignored).
- Several tags for one field: title, description and site name take the **first non-empty** one; layout, color and date tags take the **last** one in the document.

## 3. Tag reference

| Preview field | Tags read (in priority groups) | Notes |
|---|---|---|
| Title | `og:title`, `twitter:title` | Fallback: `<title>` together with `<meta name="description">`, only as a pair and only when no OG/Twitter title or description exists |
| Description | `og:description`, `twitter:description` | Plain text; with `og:type` `rich` it is rendered as Discord markdown |
| Provider (site name, above the title) | `og:site_name` | oEmbed `provider_name` overrides it |
| Image(s) | `og:image`, `og:image:url`, `og:image:secure_url`, `twitter:image`, `twitter:image:src` | See §5 |
| Image size | `og:image:width`, `og:image:height`, `twitter:image:width`, `twitter:image:height` | Attach to the nearest preceding `og:image` / `twitter:image` |
| Image type | `og:image:type` | Must be a supported format |
| Image alt | `og:image:alt`, `twitter:image:alt` | |
| Video | `og:video`, `og:video:url`, `og:video:secure_url`, `twitter:player:stream` | See §6 |
| Video size | `og:video:width`, `og:video:height`, `twitter:player:width`, `twitter:player:height`, `og:width`, `og:height` | Optional; Discord measures the file |
| Video type | `og:video:type`, `twitter:player:stream:content_type` | `video/mp4`, `video/webm`, `video/quicktime` only |
| Layout | `og:type` (`rich`, `video`, `video.*`, `instapp:photo` matter), `twitter:card` (`player`, `summary_large_image`, `photo` matter) | Other values do not change the layout |
| Accent color | `theme-color` | `#RRGGBB` or `#RRGGBBAA` only |
| Timestamp | `og:pubdate`, `pubdate`, `iso-8601-publish-date` | Full RFC 3339 with time and offset, e.g. `2026-09-15T12:00:00Z` |
| Structured video | JSON-LD top-level schema.org `VideoObject` | Discord reads `name`, `description`, `embedUrl`, `thumbnailUrl`, `uploadDate` |
| oEmbed discovery | `<link type="application/json+oembed" href="...">` | First matching link only; see §8 |

## 4. Layout selection

| Tags | Resulting preview |
|---|---|
| Title + description + one image, no layout tags | Text with a **small** image beside it |
| `twitter:card` = `summary_large_image` | Text with a **large** image below |
| `twitter:card` = `photo`, or the URL is an image file | Image alone, no description |
| `og:type` = `video.other` (or `video`/`video.*`) or `twitter:card` = `player`, plus a video file | Inline player; `og:image` is the poster frame; no description |
| Two or more `og:image` tags | Gallery of up to 4 images |
| `og:type` = `rich` | Markdown-rendered description with a small thumbnail |

## 5. Images

- Formats: `.png`, `.gif`, `.jpg`, `.jpeg`, `.webp`, `.avif`.
- Declare `og:image:width` and `og:image:height`; otherwise Discord downloads the image to measure it (time counts toward the 10 s budget).
- Relative image URLs must begin with `/`. Absolute https URLs are safest.
- Size, type and alt tags apply only after `og:image` / `twitter:image`, not after `og:image:url`, `og:image:secure_url` or `twitter:image:src`. Use the plain names when you declare dimensions.
- Two or more `og:image` tags make a gallery; only 4 are shown. For up to 10 images use a Component Embed.
- A URL that points directly at an image file previews the image with no metadata needed.
- The docs do not give a recommended pixel size. A 1200x630 image is common across platforms and is what the official quick-start example declares.

## 6. Video

- Formats: `.mp4`, `.webm`, `.mov`; point `og:video` at the **file**, not at a player page.
- Set `og:type` to `video` or `video.*`, or `twitter:card` to `player`.
- `og:image` is **required**: Discord shows it as the poster image before playback.
- Serve the file over https.
- If the file cannot be measured and no size is declared, the video is dropped and the preview falls back to a plain link card.

## 7. Audio (as of 2026-12, added 2026-11-23)

A direct link to an audio file gets an inline audio player on web, desktop and mobile, with no HTML metadata. The message embed has type `audio` and an `audio` object (`url`, `proxy_url`, `content_type`, `description`). Supported audio formats are not listed on the overview page; check the live page.

## 8. oEmbed

- JSON only, discovered through `<link type="application/json+oembed" href="https://site/oembed?url=...">`. XML oEmbed is not used.
- oEmbed is applied **after** Open Graph, so most fields only fill gaps:

| oEmbed field | Effect |
|---|---|
| `title` | Title, only if no OG/Twitter title |
| `thumbnail_url` | Image, only if no OG image; needs **both** `thumbnail_width` and `thumbnail_height` or it is ignored |
| `author_name`, `author_url` | Author line. **oEmbed is the only way** to show an author |
| `provider_name`, `provider_url` | Override `og:site_name` and make the site name a link |
| `type` | Layout, only if neither `og:type` nor `twitter:card` set one |

- Ignored: `html`, `url`, `width`, `height`, `cache_age`. Fetch or parse errors are silently ignored (the rest of the preview still renders).
- Include `"version": "1.0"` as the oEmbed spec requires.

## 9. Limits (as of 2026-12)

| Item | Limit | When exceeded |
|---|---|---|
| Title | 70 bytes and 3 lines | trimmed |
| Description | 350 bytes and 20 lines | trimmed |
| `og:site_name` | 256 characters | **no preview at all** |
| Image alt text | 4096 characters | **no preview at all** |
| Any URL | 2048 characters | **no preview at all** |
| Images per link | 4 | extra images hidden |
| Links per message | 5 | later links get no preview |

Limits are in **bytes** for title and description: non-ASCII text (accents, CJK, emoji) reaches them sooner.

## 10. Caching and testing

- Previews are cached for about **30 minutes**. Editing tags and resharing the same URL shows the cached card.
- To see a change immediately, share the URL with a new query string (`?v=2`, `?v=3`, ...). Make sure your server ignores unknown query parameters and still returns the same tags.
- The **Embed Debugger** (https://discord.com/developers/embeds, released 2023-08-10) shows how Discord parses a URL: tags found and the layout chosen.
- There is no documented API to purge Discord's cache for a URL.
