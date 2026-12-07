"""Activity backend in aiohttp: exchanges the Embedded App SDK authorize() code for an access token.

Exchange only. Before trusting the user, resolve identity with GET /users/@me and check the
Activity instance as examples/js/server.ts does.

POST /api/token  {"code": "..."}  ->  {"access_token": "..."}

.env.example
    DISCORD_APPLICATION_ID=
    DISCORD_CLIENT_SECRET=
    PORT=3001

Run: python token_exchange.py  (Python 3.10+, aiohttp is installed with discord.py)
"""

from __future__ import annotations

import asyncio
import logging
import os

import aiohttp
from aiohttp import web

CLIENT_ID = os.environ["DISCORD_APPLICATION_ID"]  # the OAuth2 client ID
CLIENT_SECRET = os.environ["DISCORD_CLIENT_SECRET"]
PORT = int(os.environ.get("PORT", "3001"))

TOKEN_URL = "https://discord.com/api/oauth2/token"
USER_AGENT = "DiscordBot (https://example.com/my-activity, 1.0.0)"

log = logging.getLogger("activity-backend")


async def http_session(app: web.Application):
    # One shared ClientSession for the app's lifetime.
    timeout = aiohttp.ClientTimeout(total=10)
    async with aiohttp.ClientSession(headers={"User-Agent": USER_AGENT}, timeout=timeout) as session:
        app["http"] = session
        yield


async def token(request: web.Request) -> web.Response:
    try:
        body = await request.json()
    except ValueError:
        return web.json_response({"error": "invalid_body"}, status=400)

    code = body.get("code") if isinstance(body, dict) else None
    if not isinstance(code, str) or not 0 < len(code) <= 256:
        return web.json_response({"error": "invalid_code"}, status=400)

    form = {
        "client_id": CLIENT_ID,
        "client_secret": CLIENT_SECRET,
        "grant_type": "authorization_code",
        "code": code,
    }
    session: aiohttp.ClientSession = request.app["http"]
    try:
        # A dict passed as data= is sent as application/x-www-form-urlencoded.
        async with session.post(TOKEN_URL, data=form) as resp:
            if resp.status in (400, 401):
                # Expired, reused or foreign code: a client error, not an outage.
                return web.json_response({"error": "invalid_code"}, status=400)
            if resp.status != 200:
                log.warning("token exchange failed: HTTP %s", resp.status)  # never log the code or secret
                return web.json_response({"error": "exchange_failed"}, status=502)
            payload = await resp.json()
    except (aiohttp.ClientError, asyncio.TimeoutError):
        log.warning("token exchange failed: network error")
        return web.json_response({"error": "exchange_failed"}, status=502)

    access_token = payload.get("access_token") if isinstance(payload, dict) else None
    if not isinstance(access_token, str):
        return web.json_response({"error": "exchange_failed"}, status=502)

    # Keep refresh_token server-side if needed; the Activity only needs the access token.
    return web.json_response(
        {"access_token": access_token},
        headers={"Cache-Control": "no-store"},
    )


def create_app() -> web.Application:
    app = web.Application(client_max_size=4 * 1024)
    app.cleanup_ctx.append(http_session)
    app.router.add_post("/api/token", token)
    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    web.run_app(create_app(), port=PORT)
