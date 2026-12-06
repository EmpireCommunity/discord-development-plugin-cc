"""Graceful shutdown and an optional health endpoint for a discord.py 2.x bot (Python 3.10+).

Fatal Gateway close codes (exit 78) are handled in full in the discord-gateway skill's
examples/py/intents_client.py; combine both in a real bot.

.env.example
    DISCORD_TOKEN=
    HEALTH_PORT=
"""

from __future__ import annotations

import asyncio
import logging
import math
import os
import signal
import sys

import discord
from aiohttp import web  # aiohttp is already a discord.py dependency

EX_CONFIG = 78  # exit code the process manager must not restart on

client = discord.Client(intents=discord.Intents.default())
_background: set[asyncio.Task[None]] = set()  # keeps the shutdown task referenced
log = logging.getLogger("bot")


@client.event
async def on_ready() -> None:
    log.info("Ready as %s", client.user)


async def healthz(_request: web.Request) -> web.Response:
    # Never calls the Discord API; reports local state only.
    latency = client.latency
    ready = client.is_ready() and not client.is_closed() and math.isfinite(latency)
    body = {"ready": ready, "latency_s": latency if ready else None}
    return web.json_response(body, status=200 if ready else 503)


async def start_health_server(port: int) -> web.AppRunner:
    app = web.Application()
    app.router.add_get("/healthz", healthz)
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "0.0.0.0", port).start()
    return runner


async def main() -> None:
    discord.utils.setup_logging()  # client.start() does not configure logging by itself
    token = os.environ["DISCORD_TOKEN"]
    port = int(os.environ.get("HEALTH_PORT") or 0)
    runner = await start_health_server(port) if port > 0 else None

    async with client:
        if sys.platform != "win32":  # add_signal_handler is Unix-only
            loop = asyncio.get_running_loop()

            def request_close() -> None:
                # close() ends the Gateway with code 1000, so start() returns normally.
                task = asyncio.create_task(client.close())
                _background.add(task)
                task.add_done_callback(_background.discard)

            for sig in (signal.SIGTERM, signal.SIGINT):
                loop.add_signal_handler(sig, request_close)
        try:
            await client.start(token)
        finally:
            if runner is not None:
                await runner.cleanup()
            # Close DB pools and flush other resources here.


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except (discord.LoginFailure, discord.PrivilegedIntentsRequired) as exc:
        # Restarting cannot fix a bad token or a disallowed intent.
        print(f"Fatal configuration error: {exc}", file=sys.stderr)
        raise SystemExit(EX_CONFIG) from None
    except KeyboardInterrupt:  # Ctrl+C on Windows
        pass
