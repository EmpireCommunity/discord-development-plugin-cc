"""Bot entry point (discord.py 2.7+, Python 3.10+).

Run from this folder so the ``cogs`` package resolves:

    python -m pip install -U "discord.py>=2.7,<3"
    python bot.py

Environment (.env.example):

    DISCORD_TOKEN=
    DISCORD_DEV_GUILD_ID=
    DISCORD_SYNC_DEV_GUILD_ON_START=

Register commands with sync_commands.py (R6). Startup sync is an explicit dev-only opt-in.
"""

from __future__ import annotations

import asyncio
import logging
import os

import discord
from discord import app_commands
from discord.ext import commands

log = logging.getLogger(__name__)

INITIAL_EXTENSIONS = ("cogs.general", "cogs.views", "cogs.tasks")


class AppTree(app_commands.CommandTree):
    """Global error handler for slash and context-menu commands."""

    async def on_error(self, interaction: discord.Interaction, error: app_commands.AppCommandError, /) -> None:
        # The tree's on_error runs even after a local @cmd.error / cog handler. Skip those commands,
        # like the default implementation does (private API, mirrors CommandTree.on_error).
        if interaction.command is not None and interaction.command._has_any_error_handlers():
            return
        if isinstance(error, app_commands.CommandOnCooldown):
            message = f"Slow down, try again in {error.retry_after:.0f}s."
        elif isinstance(error, app_commands.MissingPermissions):
            message = "You need: " + ", ".join(error.missing_permissions)
        elif isinstance(error, app_commands.CheckFailure):
            message = "You can't use this command here."
        else:
            log.error("App command %r failed", interaction.command and interaction.command.name, exc_info=error)
            message = "Something went wrong."

        if interaction.response.is_done():
            await interaction.followup.send(message, ephemeral=True)
        else:
            await interaction.response.send_message(message, ephemeral=True)


class MyBot(commands.Bot):
    def __init__(self, *, dev_guild_id: int | None = None, sync_dev_guild_on_start: bool = False) -> None:
        super().__init__(
            # Mention prefix works without the privileged Message Content intent.
            command_prefix=commands.when_mentioned,
            intents=discord.Intents.default(),
            allowed_mentions=discord.AllowedMentions.none(),
            help_command=None,
            tree_cls=AppTree,
        )
        self.dev_guild_id = dev_guild_id  # from the environment, never a literal (R16)
        self.sync_dev_guild_on_start = sync_dev_guild_on_start

    async def setup_hook(self) -> None:
        # Runs once, after login and before the gateway connects.
        for extension in INITIAL_EXTENSIONS:
            await self.load_extension(extension)

        # R6: commands are registered by sync_commands.py, not on every boot.
        # Explicit dev-only opt-in (DISCORD_SYNC_DEV_GUILD_ON_START=1) for a private test guild
        # that does not also see the published global commands. Never enable it in production.
        if self.sync_dev_guild_on_start and self.dev_guild_id:
            guild = discord.Object(id=self.dev_guild_id)
            self.tree.copy_global_to(guild=guild)
            synced = await self.tree.sync(guild=guild)
            log.info("Synced %d command(s) to dev guild %s", len(synced), self.dev_guild_id)

    async def on_ready(self) -> None:
        # May run again after reconnects; keep it side-effect free.
        # Client.user is Optional (None before login); narrow it instead of re-annotating the property.
        assert self.user is not None
        log.info("Logged in as %s (ID: %s)", self.user, self.user.id)

    async def on_command_error(self, ctx: commands.Context, error: commands.CommandError, /) -> None:
        # Prefix and hybrid commands end up here (hybrid slash errors too).
        if isinstance(error, commands.CommandNotFound):
            return
        # Respect local handlers (@cmd.error / cog_command_error), like the default implementation.
        if (ctx.command and ctx.command.has_error_handler()) or (ctx.cog and ctx.cog.has_error_handler()):
            return
        if isinstance(error, (commands.UserInputError, commands.CheckFailure)):
            await ctx.send(str(error), ephemeral=True)
            return
        log.error("Command %r failed", ctx.command and ctx.command.qualified_name, exc_info=error)
        await ctx.send("Something went wrong.", ephemeral=True)


def read_dev_guild_id() -> int | None:
    raw = os.environ.get("DISCORD_DEV_GUILD_ID", "").strip()
    return int(raw) if raw else None


async def main() -> None:
    discord.utils.setup_logging()  # bot.start() does not configure logging by itself
    token = os.environ["DISCORD_TOKEN"]
    sync_on_start = os.environ.get("DISCORD_SYNC_DEV_GUILD_ON_START", "").strip() == "1"
    async with MyBot(dev_guild_id=read_dev_guild_id(), sync_dev_guild_on_start=sync_on_start) as bot:
        await bot.start(token)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
