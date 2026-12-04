"""Background loops with discord.ext.tasks."""

from __future__ import annotations

import datetime
import logging

import discord
from discord.ext import commands, tasks

log = logging.getLogger(__name__)

DAILY_AT = datetime.time(hour=9, minute=0, tzinfo=datetime.timezone.utc)


class Tasks(commands.Cog):
    def __init__(self, bot: commands.Bot) -> None:
        self.bot = bot

    async def cog_load(self) -> None:
        # Start once here (or in setup_hook), never in on_ready.
        # Also runs under sync_commands.py; the loops then wait in before_loop until close().
        self.update_presence.start()
        self.daily_summary.start()

    async def cog_unload(self) -> None:
        # Cancel so a reloaded extension does not run two copies.
        self.update_presence.cancel()
        self.daily_summary.cancel()

    @tasks.loop(minutes=10)
    async def update_presence(self) -> None:
        activity = discord.Game(name=f"in {len(self.bot.guilds)} servers")
        await self.bot.change_presence(activity=activity)

    @update_presence.before_loop
    async def before_update_presence(self) -> None:
        await self.bot.wait_until_ready()  # guild cache is ready after this

    @update_presence.error
    async def update_presence_error(self, error: BaseException) -> None:
        # Unhandled errors stop the loop; log and decide whether to restart.
        log.error("update_presence stopped", exc_info=error)

    @tasks.loop(time=DAILY_AT)
    async def daily_summary(self) -> None:
        try:
            log.info("Daily summary: %d guilds, %d cached users", len(self.bot.guilds), len(self.bot.users))
        except Exception:
            # Catch inside the body to keep the loop alive.
            log.exception("daily_summary iteration failed")

    @daily_summary.before_loop
    async def before_daily_summary(self) -> None:
        await self.bot.wait_until_ready()


async def setup(bot: commands.Bot) -> None:
    await bot.add_cog(Tasks(bot))
