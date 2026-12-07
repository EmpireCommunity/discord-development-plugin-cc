# Link preview server for Discord (Python 3.10+, standard library only).
# - GET /blog/<slug>          HTML with server-rendered Open Graph tags, an oEmbed <link>
#                             and a linked Component Embed <link>
# - GET /oembed?url=...       JSON oEmbed (the only way to add an author line)
# - GET /embeds/<slug>.json   Component Embed JSON, validated against the documented rules
# Verified 2026-12-07 against https://docs.discord.com/developers/link-previews/overview and
# .../link-previews/component-embeds (both "subject to change": recheck limits on the live pages).
# For production, put this logic in your web framework; http.server is for local testing only.
#
# .env.example
#   PORT=3000
#   PUBLIC_BASE_URL=          # e.g. the https origin Discord can reach, without a trailing slash

from __future__ import annotations

import html
import json
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, quote, urlparse

PORT = int(os.environ.get("PORT", "3000"))
BASE_URL = os.environ.get("PUBLIC_BASE_URL", f"http://localhost:{PORT}").rstrip("/")

# Stand-in for a database or CMS.
POSTS: dict[str, dict[str, Any]] = {
    "release-3-2": {
        "title": "Release 3.2: faster search",
        "summary": "Search is now three times faster and supports filters by tag, author and date.",
        "author": {"name": "Docs Team", "url": f"{BASE_URL}/team"},
        "image": {"path": "/static/og/release-3-2.png", "width": 1200, "height": 630, "alt": "Search speed chart"},
        "gallery": ["/static/shots/filters.webp", "/static/shots/results.webp"],
        "published_at": "2026-12-01T09:30:00Z",  # RFC 3339 with time and offset
    }
}

# ---------- Component Embed validation (documented rules, as of 2026-12) ----------

MAX_BYTES = 3000  # whole JSON text; escape sequences count at full length
MAX_COMPONENTS = 40  # including the top-level Container
MAX_GALLERY_ITEMS = 10  # across the whole embed; thumbnails do not count
MAX_URL = 2048
ALLOWED_TYPES = {1, 2, 9, 10, 11, 12, 14, 17}
BUTTON_KEYS = {"id", "type", "url", "style", "label", "emoji", "disabled"}


def validate_component_embed(json_text: str) -> list[str]:
    errors: list[str] = []
    size = len(json_text.encode("utf-8"))
    if size > MAX_BYTES:
        errors.append(f"payload is {size} bytes; the limit is {MAX_BYTES}")
    try:
        doc = json.loads(json_text)
    except ValueError:
        return errors + ["payload is not valid JSON"]
    if not isinstance(doc, dict) or list(doc) != ["component"] or not isinstance(doc["component"], dict):
        return errors + ['payload must be an object with a single "component" key']
    if doc["component"].get("type") != 17:
        errors.append("the top-level component must be a Container (type 17)")

    counts = {"components": 0, "gallery": 0}

    def check_url(url: Any, where: str) -> None:
        if not isinstance(url, str) or not re.match(r"^https?://", url):
            errors.append(f"{where}: URL must be http(s)")
        elif len(url) > MAX_URL:
            errors.append(f"{where}: URL longer than {MAX_URL} characters")

    def walk(c: Any, path: str, depth: int) -> None:
        if not isinstance(c, dict):
            errors.append(f"{path}: not an object")
            return
        counts["components"] += 1
        ctype = c.get("type")
        if ctype not in ALLOWED_TYPES:
            errors.append(f"{path}: component type {ctype} is not allowed in a component embed")
            return
        if ctype == 17 and depth > 0:
            errors.append(f"{path}: a Container cannot contain another Container")
        if ctype == 2:
            if c.get("style") != 5:
                errors.append(f"{path}: only link buttons (style 5) are allowed")
            for key in c:
                if key not in BUTTON_KEYS:
                    errors.append(f'{path}: button key "{key}" invalidates the payload')
            if "label" not in c and "emoji" not in c:
                errors.append(f"{path}: a button needs a label, an emoji or both")
            check_url(c.get("url"), path)
        if ctype == 11:
            if isinstance(c.get("media"), dict):
                check_url(c["media"].get("url"), f"{path}.media")
            else:
                errors.append(f"{path}: a Thumbnail needs a media object")
        if ctype == 12:
            items = c.get("items") if isinstance(c.get("items"), list) else []
            if not 1 <= len(items) <= 10:
                errors.append(f"{path}: a Media Gallery needs 1-10 items")
            counts["gallery"] += len(items)
            for i, item in enumerate(items):
                if isinstance(item, dict) and isinstance(item.get("media"), dict):
                    check_url(item["media"].get("url"), f"{path}.items[{i}].media")
                else:
                    errors.append(f"{path}.items[{i}]: missing media")
        for i, child in enumerate(c.get("components") or []):
            walk(child, f"{path}.components[{i}]", depth + 1)
        if "accessory" in c:
            walk(c["accessory"], f"{path}.accessory", depth + 1)

    walk(doc["component"], "component", 0)
    if counts["components"] > MAX_COMPONENTS:
        errors.append(f"{counts['components']} components; the limit is {MAX_COMPONENTS} including the Container")
    if counts["gallery"] > MAX_GALLERY_ITEMS:
        errors.append(f"{counts['gallery']} Media Gallery items; the limit is {MAX_GALLERY_ITEMS} across the embed")
    return errors


# ---------- Rendering ----------


def component_embed_for(slug: str, post: dict[str, Any]) -> str:
    url = f"{BASE_URL}/blog/{slug}"
    children: list[dict[str, Any]] = [
        {
            "type": 9,
            "components": [{"type": 10, "content": f"## [{post['title']}]({url})\n{post['summary']}"}],
            "accessory": {"type": 2, "style": 5, "label": "Read", "url": url},
        }
    ]
    if post["gallery"]:  # a Media Gallery needs 1-10 items
        children.append({"type": 12, "items": [{"media": {"url": BASE_URL + p}} for p in post["gallery"][:10]]})
    children.append({"type": 10, "content": f"-# By {post['author']['name']}"})
    return json.dumps({"component": {"type": 17, "accent_color": 0x5865F2, "components": children}}, separators=(",", ":"))


def page_html(slug: str, post: dict[str, Any]) -> str:
    e = lambda s: html.escape(str(s), quote=True)  # noqa: E731
    url = f"{BASE_URL}/blog/{slug}"
    oembed = f"{BASE_URL}/oembed?url={quote(url, safe='')}"
    img = post["image"]
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{e(post['title'])}</title>
<meta property="og:site_name" content="Example Docs">
<meta property="og:title" content="{e(post['title'])}">
<meta property="og:description" content="{e(post['summary'])}">
<meta property="og:url" content="{e(url)}">
<meta property="og:type" content="article">
<meta property="og:image" content="{e(BASE_URL + img['path'])}">
<meta property="og:image:width" content="{img['width']}">
<meta property="og:image:height" content="{img['height']}">
<meta property="og:image:alt" content="{e(img['alt'])}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#5865F2">
<meta property="og:pubdate" content="{e(post['published_at'])}">
<link rel="alternate" type="application/json+oembed" href="{e(oembed)}">
<link rel="discord:component-embed" type="application/json" href="{e(f'{BASE_URL}/embeds/{slug}.json')}">
</head>
<body><h1>{e(post['title'])}</h1><p>{e(post['summary'])}</p></body>
</html>"""


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, content_type: str, body: str) -> None:
        data = body.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "public, max-age=300")  # Discord caches ~30 min anyway
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:  # noqa: N802 (http.server naming)
        parsed = urlparse(self.path)
        if "discordbot" in (self.headers.get("User-Agent") or "").lower():
            print(f"[discordbot] GET {self.path}")

        if m := re.fullmatch(r"/blog/([a-z0-9-]+)", parsed.path):
            post = POSTS.get(m.group(1))
            if post:
                return self._send(200, "text/html; charset=utf-8", page_html(m.group(1), post))
            return self._send(404, "text/plain; charset=utf-8", "Not found")

        if m := re.fullmatch(r"/embeds/([a-z0-9-]+)\.json", parsed.path):
            post = POSTS.get(m.group(1))
            if not post:
                return self._send(404, "application/json", "{}")
            payload = component_embed_for(m.group(1), post)
            errors = validate_component_embed(payload)
            if errors:  # would be dropped anyway; 404 keeps the Open Graph fallback clean
                print(f"[component-embed] {m.group(1)}: {errors}")
                return self._send(404, "application/json", "{}")
            return self._send(200, "application/json", payload)

        if parsed.path == "/oembed":
            target = parse_qs(parsed.query).get("url", [""])[0]
            prefix = f"{BASE_URL}/blog/"
            post = POSTS.get(target[len(prefix):]) if target.startswith(prefix) else None
            if not post:
                return self._send(404, "application/json", "{}")
            # Discord uses title, author_*, provider_*, thumbnail_* (both sizes) and type.
            body = {
                "version": "1.0",
                "type": "link",
                "title": post["title"],
                "author_name": post["author"]["name"],
                "author_url": post["author"]["url"],
                "provider_name": "Example Docs",
                "provider_url": BASE_URL,
                "thumbnail_url": BASE_URL + post["image"]["path"],
                "thumbnail_width": post["image"]["width"],
                "thumbnail_height": post["image"]["height"],
            }
            return self._send(200, "application/json", json.dumps(body))

        return self._send(404, "text/plain; charset=utf-8", "Not found")


if __name__ == "__main__":
    print(f"Listening on {BASE_URL} (port {PORT})")
    ThreadingHTTPServer(("", PORT), Handler).serve_forever()
