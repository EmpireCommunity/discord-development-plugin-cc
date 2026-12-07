"""The Bot subclass: minimal intents, cogs loaded in setup_hook, one error handler for app commands."""

from __future__ import annotations

import logging

import discord
from discord import app_commands
from discord.ext import commands

log = logging.getLogger(__name__)

# Dotted module paths, loaded in this order. Add a cog: create bot/cogs/<name>.py with setup(bot).
EXTENSIONS = ("bot.cogs.general", "bot.cogs.counter")


async def send_error(interaction: discord.Interaction, message: str) -> None:
    """Ephemeral error with the right method for the interaction's state; never raises."""
    try:
        if interaction.response.type is discord.InteractionResponseType.deferred_channel_message:
            # Deferred: put the error in the loading message. Its visibility was fixed by the defer,
            # and a follow-up here would edit that same message, ignoring ephemeral=True.
            await interaction.edit_original_response(content=message)
        elif interaction.response.is_done():
            await interaction.followup.send(message, ephemeral=True)
        else:
            await interaction.response.send_message(message, ephemeral=True)
    except discord.HTTPException:
        # Usually 10062 Unknown interaction: the 3 s window or the 15 min token already expired.
        log.exception("Could not send the error message")


class AppTree(app_commands.CommandTree):
    """Global error handler for slash and context-menu commands."""

    async def on_error(self, interaction: discord.Interaction, error: app_commands.AppCommandError, /) -> None:
        # Skip commands with a local @cmd.error or cog handler, like the default implementation
        # (private API, mirrors CommandTree.on_error).
        if interaction.command is not None and interaction.command._has_any_error_handlers():
            return
        if isinstance(error, app_commands.CommandOnCooldown):
            message = f"Slow down, try again in {error.retry_after:.0f} s."
        elif isinstance(error, app_commands.CheckFailure):
            message = "You can't use this command here."
        else:
            name = interaction.command.qualified_name if interaction.command else "?"
            log.error("App command %r failed", name, exc_info=error)
            message = "Something went wrong while running this command."
        await send_error(interaction, message)


class TemplateBot(commands.Bot):
    def __init__(self) -> None:
        super().__init__(
            # No prefix commands: the mention prefix never needs the Message Content intent (R4).
            command_prefix=commands.when_mentioned,
            # Least privilege (R2): slash commands and buttons only need the guilds intent.
            # Add intents only for events you handle; enable privileged ones in the portal first.
            intents=discord.Intents(guilds=True),
            # Never ping anyone unless a message opts in explicitly (R8).
            allowed_mentions=discord.AllowedMentions.none(),
            help_command=None,
            tree_cls=AppTree,
        )

    async def setup_hook(self) -> None:
        # Runs once, after login and before the gateway connects. Commands are NOT synced here
        # (R6): run `python -m bot.sync` when they change.
        for extension in EXTENSIONS:
            await self.load_extension(extension)

    async def on_ready(self) -> None:
        # Can fire again after reconnects: keep it free of one-time setup.
        user = self.user  # set once logged in
        log.info("Ready as %s (ID %s) in %d guild(s)", user, user and user.id, len(self.guilds))
