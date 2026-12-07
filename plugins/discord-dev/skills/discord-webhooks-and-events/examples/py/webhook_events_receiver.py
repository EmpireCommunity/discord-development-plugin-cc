# Webhook Events receiver with aiohttp + PyNaCl (Python 3.10+).
# Route: POST /discord/webhook-events. Verifies Ed25519 on every request, answers PING (type 0)
# with 204, hands each event off, answers 204 (within 3 s), and processes it in a background task.
# Serve it behind HTTPS and set the URL on the portal's Webhooks page (or event_webhooks_url via
# PATCH /applications/@me; discord.py's AppInfo.edit has no parameter for it).
#
#   pip install aiohttp pynacl
#
# .env.example
#   DISCORD_PUBLIC_KEY=
#   DISCORD_APPLICATION_ID=
#   PORT=8080

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from typing import Any

from aiohttp import web
from nacl.exceptions import BadSignatureError
from nacl.signing import VerifyKey

log = logging.getLogger("webhook-events")

# Public Key from the portal's General Information page (hex). Not secret, but app-specific.
VERIFY_KEY = VerifyKey(bytes.fromhex(os.environ["DISCORD_PUBLIC_KEY"].strip()))

PING, EVENT = 0, 1  # outer payload "type"
GUILD_INSTALL = 0  # APPLICATION_AUTHORIZED data.integration_type
APPLICATION_ID = os.environ.get("DISCORD_APPLICATION_ID")  # optional sanity check

_background: set[asyncio.Task[None]] = set()
_seen: dict[str, float] = {}


def is_valid_signature(signature: str | None, timestamp: str | None, raw_body: bytes) -> bool:
    if not signature or not timestamp:
        return False
    try:
        # Signed message = timestamp + raw body bytes, exactly as received.
        VERIFY_KEY.verify(timestamp.encode() + raw_body, bytes.fromhex(signature))
        return True
    except (BadSignatureError, ValueError):
        return False


def is_duplicate(event: dict[str, Any]) -> bool:
    # Retries can deliver the same event twice and order is not guaranteed. There is no event id,
    # so derive a key; that the timestamp stays identical across retries is an assumption, not
    # documented. Prefer idempotent effects (upsert entitlements by id). Use a database in production.
    data = event.get("data") or {}
    key = f"{event.get('type')}:{event.get('timestamp')}:{data.get('id') or (data.get('user') or {}).get('id', '')}"
    now = time.monotonic()
    for k, seen_at in list(_seen.items()):
        if now - seen_at > 3600:
            del _seen[k]
    if key in _seen:
        return True
    _seen[key] = now
    return False


async def handle_event(event: dict[str, Any]) -> None:
    if is_duplicate(event):
        return
    event_type = event.get("type")
    data: dict[str, Any] = event.get("data") or {}

    if event_type == "APPLICATION_AUTHORIZED":
        user_id = data["user"]["id"]
        scopes = " ".join(data.get("scopes", []))
        if data.get("integration_type") == GUILD_INSTALL:
            log.info("Installed to guild %s by %s; scopes %s", (data.get("guild") or {}).get("id"), user_id, scopes)
        else:
            log.info("Authorized by user %s; scopes %s", user_id, scopes)
    elif event_type == "APPLICATION_DEAUTHORIZED":
        # Delete stored OAuth2 tokens and per-user data here.
        log.info("Deauthorized by user %s", data["user"]["id"])
    elif event_type in ("ENTITLEMENT_CREATE", "ENTITLEMENT_UPDATE", "ENTITLEMENT_DELETE"):
        # Upsert by entitlement id so retries and reordering are harmless.
        log.info("%s %s sku %s", event_type, data.get("id"), data.get("sku_id"))
    elif event_type in ("LOBBY_MESSAGE_CREATE", "LOBBY_MESSAGE_UPDATE", "GAME_DIRECT_MESSAGE_CREATE", "GAME_DIRECT_MESSAGE_UPDATE"):
        log.info("%s received; queue it for moderation", event_type)
    else:
        # New event types appear over time: log and ignore.
        log.info("Unhandled webhook event %s", event_type)


async def safe_handle_event(event: dict[str, Any]) -> None:
    try:
        await handle_event(event)
    except Exception:
        log.exception("Webhook event handler failed")


async def webhook_events(request: web.Request) -> web.Response:
    raw_body = await request.read()

    # Verify BEFORE parsing or answering PING. Discord sends invalid signatures on purpose.
    if not is_valid_signature(
        request.headers.get("X-Signature-Ed25519"), request.headers.get("X-Signature-Timestamp"), raw_body
    ):
        return web.Response(status=401, text="invalid request signature")

    try:
        payload = json.loads(raw_body)
    except ValueError:
        return web.Response(status=400)

    if APPLICATION_ID and payload.get("application_id") != APPLICATION_ID:
        log.warning("Event for another application: %s", payload.get("application_id"))
    elif payload.get("type") == EVENT and isinstance(payload.get("event"), dict):
        # Once the 204 is sent Discord will not retry, so production code should first INSERT the raw
        # body into a table or queue (fast) and let a worker process it. DEMO ONLY: an in-memory task
        # is lost on crash or redeploy. It is not awaited, so it never delays the 204 (avoid blocking
        # calls inside it). Keep a reference so it is not garbage-collected.
        task = asyncio.create_task(safe_handle_event(payload["event"]))
        _background.add(task)
        task.add_done_callback(_background.discard)

    # PING and events are both acknowledged with 204 and an empty body.
    return web.Response(status=204)


def make_app() -> web.Application:
    app = web.Application(client_max_size=1024 * 1024)
    app.router.add_post("/discord/webhook-events", webhook_events)
    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    web.run_app(make_app(), port=int(os.environ.get("PORT", "8080")))
