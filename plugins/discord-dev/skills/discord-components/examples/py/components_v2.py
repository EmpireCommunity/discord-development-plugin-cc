# Components V2 with discord.py 2.6+ (Python 3.10+) using discord.ui.LayoutView.
# Sending a LayoutView sets the IS_COMPONENTS_V2 flag automatically; content, embeds,
# stickers and polls cannot be sent with it. The Refresh button is a DynamicItem that
# carries the owner ID and is re-registered in setup_hook, so old cards keep working.
#
# Run with --sync once to register the slash command in the dev guild.
#
# .env.example
#   DISCORD_TOKEN=
#   DISCORD_DEV_GUILD_ID=

from __future__ import annotations

import io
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


class RefreshButton(discord.ui.DynamicItem[discord.ui.Button], template=r"card:v1:refresh:(?P<owner>[0-9]{17,20})"):
    """Persistent button whose custom_id carries the card owner, so it works after a restart."""

    def __init__(self, owner_id: int) -> None:
        self.owner_id = owner_id
        super().__init__(
            discord.ui.Button(
                label="Refresh", style=discord.ButtonStyle.secondary, custom_id=f"card:v1:refresh:{owner_id}"
            )
        )

    @classmethod
    async def from_custom_id(
        cls, interaction: discord.Interaction, item: discord.ui.Item[Any], match: re.Match[str], /
    ) -> RefreshButton:
        return cls(int(match["owner"]))

    async def interaction_check(self, interaction: discord.Interaction) -> bool:
        # Anyone who can see the card can click it; only the owner may refresh it.
        if interaction.user.id != self.owner_id:
            await interaction.response.send_message("This is not your card.", ephemeral=True)
            return False
        return True

    async def callback(self, interaction: discord.Interaction) -> None:
        # The message already has the V2 flag (it cannot be removed); send a full LayoutView.
        await interaction.response.edit_message(view=ProfileCard(interaction.user))


class ProfileCard(discord.ui.LayoutView):
    def __init__(self, user: discord.abc.User) -> None:
        super().__init__(timeout=None)
        header = discord.ui.Section(
            f"## {user.display_name}",
            f"Member since {discord.utils.format_dt(user.created_at, 'D')}",
            accessory=discord.ui.Thumbnail(user.display_avatar.url, description="Avatar"),
        )
        container = discord.ui.Container(
            header,
            discord.ui.Separator(spacing=discord.SeparatorSpacing.small),
            discord.ui.TextDisplay("**Stats**\nLevel 7 · 1,240 XP"),
            accent_colour=discord.Colour.blurple(),
        )
        # Items render in the order they are added.
        self.add_item(container)
        self.add_item(discord.ui.ActionRow(RefreshButton(user.id)))


class Report(discord.ui.LayoutView):
    def __init__(self) -> None:
        super().__init__()
        # Attachments are hidden in V2 unless a component references them (attachment://).
        self.add_item(discord.ui.TextDisplay("# Weekly report"))
        self.add_item(discord.ui.File("attachment://report.csv"))


class Bot(discord.Client):
    def __init__(self) -> None:
        super().__init__(intents=discord.Intents.default())
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self) -> None:
        # Persistent: handles Refresh clicks on cards sent before a restart.
        self.add_dynamic_items(RefreshButton)
        if "--sync" in sys.argv:
            guild = dev_guild()
            self.tree.copy_global_to(guild=guild)
            await self.tree.sync(guild=guild)


bot = Bot()


@bot.tree.command(name="profile-card", description="Show your profile card")
async def profile_card(interaction: discord.Interaction) -> None:
    await interaction.response.send_message(view=ProfileCard(interaction.user))


@bot.tree.command(description="Send the weekly report as a file")
async def report(interaction: discord.Interaction) -> None:
    # Attach the file in the initial response. The webhook docs reject files[n] on V2 messages
    # sent or edited through webhook endpoints, which is what follow-ups and edits after a
    # defer use. If building the file is slow, post it with channel.send() after deferring.
    csv = discord.File(io.BytesIO(b"day,count\nmon,3\ntue,5\n"), filename="report.csv")
    await interaction.response.send_message(view=Report(), file=csv)


if __name__ == "__main__":
    bot.run(os.environ["DISCORD_TOKEN"])
