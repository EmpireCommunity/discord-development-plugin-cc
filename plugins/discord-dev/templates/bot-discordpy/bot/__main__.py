"""Entry point: ``python -m bot``. Commands are registered by ``python -m bot.sync``, never here (R6)."""

from __future__ import annotations

import asyncio
import sys

import discord

from bot.client import TemplateBot
from bot.config import load_env, require_secret

EX_CONFIG = 78  # exit code the process manager must not restart on


async def run(token: str) -> None:
    async with TemplateBot() as bot:
        await bot.start(token)


def main() -> None:
    load_env()
    token = require_secret("DISCORD_TOKEN")  # DISCORD_TOKEN or DISCORD_TOKEN_FILE
    discord.utils.setup_logging()  # bot.start() does not configure logging by itself
    try:
        asyncio.run(run(token))
    except (discord.LoginFailure, discord.PrivilegedIntentsRequired) as exc:
        # A bad token or a disallowed intent: restarting cannot fix it and spends daily Identifies.
        print(f"Fatal configuration error: {exc}", file=sys.stderr)
        raise SystemExit(EX_CONFIG) from None
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
