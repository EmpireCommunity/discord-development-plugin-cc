# Legacy (V1) components with discord.py 2.x (Python 3.10+):
# - a persistent View (timeout=None + explicit custom_ids + add_view) that survives restarts
# - a DynamicItem whose custom_id carries state (also persistent)
# - a short-lived confirmation View that disables itself on timeout
#
# Run with --sync once to register the slash commands in the dev guild.
#
# .env.example
#   DISCORD_TOKEN=
#   DISCORD_DEV_GUILD_ID=

from __future__ import annotations

import os
import re
import sys
from typing import Any

import discord
from discord import app_commands


def dev_guild() -> discord.Object:
    # Read only when syncing to the dev guild; never fall back to a placeholder ID.
    raw = os.environ.get("DISCORD_DEV_GUILD_ID", "").strip()
    if not raw.isdigit():
        raise SystemExit("DISCORD_DEV_GUILD_ID is not set. Set it to your test guild ID before using --sync.")
    return discord.Object(id=int(raw))


class PanelView(discord.ui.View):
    """Persistent: no timeout, every item has a fixed custom_id (<= 100 chars)."""

    def __init__(self) -> None:
        super().__init__(timeout=None)

    @discord.ui.button(label="Ping", style=discord.ButtonStyle.primary, custom_id="panel:v1:ping")
    async def ping(self, interaction: discord.Interaction, button: discord.ui.Button) -> None:
        await interaction.response.send_message("Pong!", ephemeral=True)

    @discord.ui.select(
        custom_id="panel:v1:color",
        placeholder="Pick colors",
        min_values=1,
        max_values=2,
        options=[
            discord.SelectOption(label="Red", value="red"),
            discord.SelectOption(label="Green", value="green"),
            discord.SelectOption(label="Blue", value="blue"),
        ],
    )
    async def color(self, interaction: discord.Interaction, select: discord.ui.Select) -> None:
        await interaction.response.send_message(f"You picked: {', '.join(select.values)}", ephemeral=True)

    @discord.ui.select(cls=discord.ui.UserSelect, custom_id="panel:v1:assign", placeholder="Assign a user")
    async def assign(self, interaction: discord.Interaction, select: discord.ui.UserSelect) -> None:
        await interaction.response.send_message(
            f"Assigned {select.values[0].mention}.", allowed_mentions=discord.AllowedMentions.none()
        )


class LikeButton(discord.ui.DynamicItem[discord.ui.Button], template=r"panel:v1:like:(?P<count>[0-9]{1,9})"):
    """State lives in the custom_id, so any old message keeps working after a restart.

    Same scheme as examples/js/buttons-and-selects.ts. The count is display-only and racy:
    two clicks at the same moment both read N and write N + 1, and one user can click twice.
    Store real votes in a database keyed by user.
    """

    def __init__(self, count: int = 0) -> None:
        self.count = count
        super().__init__(
            discord.ui.Button(
                label=f"Like ({count})",
                style=discord.ButtonStyle.secondary,
                custom_id=f"panel:v1:like:{count}",
            )
        )

    @classmethod
    async def from_custom_id(
        cls, interaction: discord.Interaction, item: discord.ui.Item[Any], match: re.Match[str], /
    ) -> LikeButton:
        return cls(int(match["count"]))

    async def callback(self, interaction: discord.Interaction) -> None:
        # Rebuild the whole message layout, not just this button, or the other items disappear.
        view = PanelView()
        view.add_item(LikeButton(self.count + 1))
        # UPDATE_MESSAGE: edit the message the button is attached to.
        await interaction.response.edit_message(view=view)


class ConfirmView(discord.ui.View):
    """Short-lived, in-memory flow: fine to lose on restart because it expires in 30 s."""

    def __init__(self, owner_id: int) -> None:
        super().__init__(timeout=30)
        self.owner_id = owner_id
        self.message: discord.InteractionMessage | None = None

    async def interaction_check(self, interaction: discord.Interaction) -> bool:
        # Anyone who sees the message can click; restrict to the invoker.
        if interaction.user.id != self.owner_id:
            await interaction.response.send_message("Not your prompt.", ephemeral=True)
            return False
        return True

    async def on_timeout(self) -> None:
        for item in self.children:
            if isinstance(item, discord.ui.Button):
                item.disabled = True
        if self.message:
            await self.message.edit(content="Timed out.", view=self)

    @discord.ui.button(label="Delete", style=discord.ButtonStyle.danger)
    async def confirm(self, interaction: discord.Interaction, button: discord.ui.Button) -> None:
        self.stop()
        await interaction.response.edit_message(content="Deleted.", view=None)

    @discord.ui.button(label="Cancel", style=discord.ButtonStyle.secondary)
    async def cancel(self, interaction: discord.Interaction, button: discord.ui.Button) -> None:
        self.stop()
        await interaction.response.edit_message(content="Cancelled.", view=None)


class Bot(discord.Client):
    def __init__(self) -> None:
        super().__init__(intents=discord.Intents.default())
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self) -> None:
        # Re-register persistent handlers on every start (this does not send anything).
        self.add_view(PanelView())
        self.add_dynamic_items(LikeButton)
        if "--sync" in sys.argv:
            guild = dev_guild()
            self.tree.copy_global_to(guild=guild)
            await self.tree.sync(guild=guild)


bot = Bot()


@bot.tree.command(description="Post the control panel")
async def panel(interaction: discord.Interaction) -> None:
    view = PanelView()
    view.add_item(LikeButton())
    await interaction.response.send_message("Control panel", view=view)


@bot.tree.command(description="Demo confirmation prompt")
async def purge_demo(interaction: discord.Interaction) -> None:
    view = ConfirmView(interaction.user.id)
    await interaction.response.send_message("Delete the demo data?", view=view, ephemeral=True)
    view.message = await interaction.original_response()


if __name__ == "__main__":
    bot.run(os.environ["DISCORD_TOKEN"])
