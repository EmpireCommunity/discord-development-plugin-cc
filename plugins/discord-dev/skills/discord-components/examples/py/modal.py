# Modals with discord.py 2.x (Python 3.10+): Label-wrapped inputs.
# Label and Select-in-modal need 2.6+; FileUpload, RadioGroup, CheckboxGroup and Checkbox need 2.7+.
# Opened from a slash command and from a persistent button.
#
# Run with --sync once to register the slash commands in the dev guild.
#
# .env.example
#   DISCORD_TOKEN=
#   DISCORD_DEV_GUILD_ID=

from __future__ import annotations

import os
import sys
import traceback

import discord
from discord import app_commands


def dev_guild() -> discord.Object:
    # Read only when syncing to the dev guild; never fall back to a placeholder ID.
    raw = os.environ.get("DISCORD_DEV_GUILD_ID", "").strip()
    if not raw.isdigit():
        raise SystemExit("DISCORD_DEV_GUILD_ID is not set. Set it to your test guild ID before using --sync.")
    return discord.Object(id=int(raw))


class FeedbackModal(discord.ui.Modal, title="Send feedback"):  # title max 45 chars
    intro = discord.ui.TextDisplay("Tell us what works and what does not.")

    summary = discord.ui.Label(
        text="Summary",
        description="One line, please",
        component=discord.ui.TextInput(style=discord.TextStyle.short, max_length=100, custom_id="summary"),
    )
    area = discord.ui.Label(
        text="Area",
        component=discord.ui.Select(
            custom_id="area",
            options=[
                discord.SelectOption(label="Commands", value="commands"),
                discord.SelectOption(label="Dashboard", value="dashboard"),
            ],
        ),
    )
    mood = discord.ui.Label(
        text="How was it?",
        component=discord.ui.RadioGroup(
            custom_id="mood",
            options=[
                discord.RadioGroupOption(label="Great", value="great"),
                discord.RadioGroupOption(label="Okay", value="okay"),
                discord.RadioGroupOption(label="Bad", value="bad"),
            ],
        ),
    )
    shots = discord.ui.Label(
        text="Screenshots",
        description="Optional, up to 3 files",
        component=discord.ui.FileUpload(custom_id="shots", required=False, min_values=0, max_values=3),
    )

    def __init__(self) -> None:
        super().__init__(custom_id="feedback:v1:submit")

    async def on_submit(self, interaction: discord.Interaction) -> None:
        # Narrow the component types for the type checker.
        assert isinstance(self.summary.component, discord.ui.TextInput)
        assert isinstance(self.area.component, discord.ui.Select)
        assert isinstance(self.mood.component, discord.ui.RadioGroup)
        assert isinstance(self.shots.component, discord.ui.FileUpload)

        files = self.shots.component.values  # list[discord.Attachment]
        # discord.py's FileUpload has no file_types option, so check the type after submit.
        if any(not (f.content_type or "").startswith("image/") for f in files):
            await interaction.response.send_message("Screenshots must be images.", ephemeral=True)
            return
        text = (
            f"Thanks! [{self.area.component.values[0]}/{self.mood.component.value or 'n/a'}] "
            f"{self.summary.component.value} ({len(files)} file(s))"
        )
        # The submit is a new interaction with its own 3 s deadline.
        await interaction.response.send_message(text, ephemeral=True, allowed_mentions=discord.AllowedMentions.none())

    async def on_error(self, interaction: discord.Interaction, error: Exception) -> None:
        traceback.print_exception(type(error), error, error.__traceback__)
        if not interaction.response.is_done():
            await interaction.response.send_message("Something went wrong.", ephemeral=True)


class FeedbackButton(discord.ui.View):
    def __init__(self) -> None:
        super().__init__(timeout=None)  # persistent

    @discord.ui.button(label="Give feedback", style=discord.ButtonStyle.primary, custom_id="feedback:v1:open")
    async def open_modal(self, interaction: discord.Interaction, button: discord.ui.Button) -> None:
        # The modal must be the FIRST response: do not defer before send_modal.
        await interaction.response.send_modal(FeedbackModal())


class Bot(discord.Client):
    def __init__(self) -> None:
        super().__init__(intents=discord.Intents.default())
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self) -> None:
        self.add_view(FeedbackButton())
        if "--sync" in sys.argv:
            guild = dev_guild()
            self.tree.copy_global_to(guild=guild)
            await self.tree.sync(guild=guild)


bot = Bot()


@bot.tree.command(description="Send feedback")
async def feedback(interaction: discord.Interaction) -> None:
    await interaction.response.send_modal(FeedbackModal())


@bot.tree.command(name="feedback-button", description="Post a feedback button")
async def feedback_button(interaction: discord.Interaction) -> None:
    await interaction.response.send_message("We would love your feedback.", view=FeedbackButton())


if __name__ == "__main__":
    bot.run(os.environ["DISCORD_TOKEN"])
