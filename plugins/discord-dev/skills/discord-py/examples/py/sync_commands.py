"""Deploy-time command sync. Run when command definitions change, not on every boot.

    python sync_commands.py global            # publish global commands
    python sync_commands.py guild <id>        # copy globals to one guild (testing)
    python sync_commands.py clear-guild <id>  # remove a guild's commands (fixes duplicates)
    python sync_commands.py list [<id>]       # show what Discord currently has

Logs in over REST only (no gateway): login() fetches the application id and runs
setup_hook(), which loads the cogs so the tree holds every command definition.
That also registers persistent views and starts loops (which just wait for a
gateway that never connects); closing the bot unloads the cogs and cancels them.
Needs DISCORD_TOKEN in the environment. Pass guild ids as arguments (R16).
This is the only place commands are registered (R6).
"""

from __future__ import annotations

import asyncio
import os
import sys

import discord

from bot import MyBot


async def run(action: str, guild_id: int | None) -> None:
    guild = discord.Object(id=guild_id) if guild_id else None
    async with MyBot() as bot:  # no startup sync here
        await bot.login(os.environ["DISCORD_TOKEN"])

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
            print(f"Cleared commands in guild {guild.id}.")
        elif action == "list":
            for cmd in await bot.tree.fetch_commands(guild=guild):
                print(f"{cmd.id}  {cmd.type.name:<10} {cmd.name}")
        else:
            raise SystemExit(__doc__)
        # Leaving the "async with" block calls bot.close(), which unloads cogs (stopping loops).


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    action = sys.argv[1]
    guild_id = int(sys.argv[2]) if len(sys.argv) > 2 else None
    try:
        asyncio.run(run(action, guild_id))
    except discord.app_commands.CommandSyncFailure as exc:
        raise SystemExit(f"Invalid command data: {exc}") from exc
    except discord.Forbidden as exc:
        raise SystemExit(f"Missing applications.commands scope in that guild? {exc}") from exc


if __name__ == "__main__":
    main()
