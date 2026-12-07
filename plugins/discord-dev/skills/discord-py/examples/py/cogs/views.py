"""Persistent view with a modal (discord.py 2.6+ for ui.Label)."""

from __future__ import annotations

import logging

import discord
from discord import app_commands
from discord.ext import commands

log = logging.getLogger(__name__)


class FeedbackModal(discord.ui.Modal, title="Send feedback"):
    topic = discord.ui.Label(text="Topic", component=discord.ui.TextInput(max_length=100))
    details = discord.ui.Label(
        text="Details",
        description="What happened? (up to 1000 characters)",
        component=discord.ui.TextInput(style=discord.TextStyle.paragraph, max_length=1000),
    )

    async def on_submit(self, interaction: discord.Interaction) -> None:
        assert isinstance(self.topic.component, discord.ui.TextInput)
        assert isinstance(self.details.component, discord.ui.TextInput)
        log.info("Feedback from %s: %s", interaction.user.id, self.topic.component.value)
        # Store it somewhere real (DB, mod channel) here.
        await interaction.response.send_message("Thanks, feedback received.", ephemeral=True)

    async def on_error(self, interaction: discord.Interaction, error: Exception, /) -> None:
        log.error("Feedback modal failed", exc_info=error)
        if not interaction.response.is_done():
            await interaction.response.send_message("Something went wrong.", ephemeral=True)


class SupportPanel(discord.ui.View):
    """Persistent: timeout=None, explicit versioned custom_ids, registered with bot.add_view()."""

    def __init__(self) -> None:
        super().__init__(timeout=None)

    @discord.ui.button(label="Send feedback", style=discord.ButtonStyle.primary, custom_id="support:v1:feedback")
    async def feedback(self, interaction: discord.Interaction, button: discord.ui.Button) -> None:
        # A modal must be the first response, so don't defer before this.
        await interaction.response.send_modal(FeedbackModal())

    @discord.ui.button(label="Show rules", style=discord.ButtonStyle.secondary, custom_id="support:v1:rules")
    async def rules(self, interaction: discord.Interaction, button: discord.ui.Button) -> None:
        await interaction.response.send_message("Be kind. No spam.", ephemeral=True)

    async def on_error(self, interaction: discord.Interaction, error: Exception, item: discord.ui.Item, /) -> None:
        log.error("SupportPanel item %r failed", item, exc_info=error)
        if not interaction.response.is_done():
            await interaction.response.send_message("Something went wrong.", ephemeral=True)


class Views(commands.Cog):
    def __init__(self, bot: commands.Bot) -> None:
        self.bot = bot

    async def cog_load(self) -> None:
        # Re-attach callbacks to panels sent before a restart. This sends nothing.
        self.bot.add_view(SupportPanel())

    @app_commands.command()
    @app_commands.guild_only()
    @app_commands.default_permissions(manage_guild=True)
    async def panel(self, interaction: discord.Interaction) -> None:
        """Post the support panel in this channel (send it once)."""
        channel = interaction.channel
        if not isinstance(channel, discord.abc.Messageable):
            await interaction.response.send_message("Can't post here.", ephemeral=True)
            return
        # Acknowledge first (R5): the channel send below is an extra API round trip.
        await interaction.response.defer(ephemeral=True)
        try:
            await channel.send("Need help? Use the buttons below.", view=SupportPanel())
        except discord.Forbidden:
            # R11: tell the user what is missing instead of failing silently.
            await interaction.followup.send("I need View Channel and Send Messages here.", ephemeral=True)
            return
        await interaction.followup.send("Panel posted.", ephemeral=True)


async def setup(bot: commands.Bot) -> None:
    await bot.add_cog(Views(bot))
