"""Registers the application commands (R6): run it when definitions change, never on every start.

    python -m bot.sync guild [<guild_id>]     copy the commands to one test guild (default:
                                             DISCORD_DEV_GUILD_ID); instant, for development
    python -m bot.sync global                 publish global commands (production)
    python -m bot.sync clear-guild [<id>]     remove a guild's commands (fixes duplicates)
    python -m bot.sync list [<guild_id>]      show what Discord currently has
    python -m bot.sync dump                   print the payloads; no token, no network

sync() is a bulk overwrite: commands missing from the tree are deleted from that scope.
login() works over REST only (no gateway): it fetches the application ID and runs setup_hook,
which loads the cogs, so the tree holds every command definition.
"""

from __future__ import annotations

import asyncio
import json
import sys

import discord

from bot.client import TemplateBot
from bot.config import load_env, optional_int_env, require_secret

ACTIONS = ("guild", "global", "clear-guild", "list", "dump")


async def command_payloads(bot: TemplateBot) -> list[dict]:
    """Loads the cogs without logging in and returns what tree.sync() would send (no translator)."""
    await bot.setup_hook()
    payloads = [command.to_dict(bot.tree) for command in bot.tree.get_commands()]
    return sorted(payloads, key=lambda c: (c["type"], c["name"]))


async def run(action: str, guild_id: int | None) -> None:
    async with TemplateBot() as bot:
        if action == "dump":
            print(json.dumps(await command_payloads(bot), indent=2, sort_keys=True))
            return

        await bot.login(require_secret("DISCORD_TOKEN"))
        guild = discord.Object(id=guild_id) if guild_id else None
        if action in ("guild", "clear-guild") and guild is None:
            raise SystemExit("Pass a guild ID or set DISCORD_DEV_GUILD_ID.")

        if action == "global":
            synced = await bot.tree.sync()
            print(f"Synced {len(synced)} global command(s).")
        elif action == "guild" and guild:
            bot.tree.copy_global_to(guild=guild)
            synced = await bot.tree.sync(guild=guild)
            print(f"Synced {len(synced)} command(s) to guild {guild.id}.")
        elif action == "clear-guild" and guild:
            bot.tree.clear_commands(guild=guild)
            await bot.tree.sync(guild=guild)
            print(f"Cleared the commands of guild {guild.id}.")
        elif action == "list":
            for command in await bot.tree.fetch_commands(guild=guild):
                print(f"{command.id}  {command.type.name:<10} {command.name}")


def main(argv: list[str]) -> None:
    if not argv or argv[0] not in ACTIONS or len(argv) > 2 or (len(argv) == 2 and not argv[1].isdigit()):
        raise SystemExit(__doc__)
    load_env()
    action = argv[0]
    guild_id = int(argv[1]) if len(argv) > 1 else None
    if guild_id is None and action in ("guild", "clear-guild"):
        guild_id = optional_int_env("DISCORD_DEV_GUILD_ID")
    try:
        asyncio.run(run(action, guild_id))
    except discord.app_commands.CommandSyncFailure as exc:
        raise SystemExit(f"Invalid command data: {exc}") from exc
    except discord.Forbidden as exc:
        raise SystemExit(f"Missing the applications.commands scope in that guild? {exc}") from exc
    except discord.LoginFailure as exc:
        raise SystemExit(f"Login failed, check DISCORD_TOKEN: {exc}") from exc


if __name__ == "__main__":
    main(sys.argv[1:])
