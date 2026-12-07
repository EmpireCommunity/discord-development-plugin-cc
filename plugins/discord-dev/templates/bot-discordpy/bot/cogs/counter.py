"""/counter: a restart-safe button (R12).

All state lives in the custom_id, and ``CounterButton`` is registered with ``add_dynamic_items``
in ``cog_load``, so buttons posted before a restart or deploy keep working. Nothing is kept in memory.

custom_id: ``counter:v1:<owner_id>:<count>`` (at most 100 characters). Changing the layout? Add a
``counter:v2`` item and keep this one registered for messages already posted.
"""

from __future__ import annotations

import logging
import re
from typing import Any

import discord
from discord import app_commands
from discord.ext import commands

from bot.client import send_error

log = logging.getLogger(__name__)

MAX_COUNT = 999_999
COUNTER_TEMPLATE = re.compile(r"counter:v1:(?P<owner>[0-9]{17,20}):(?P<count>[0-9]{1,6})")


# ---------- pure logic: no discord.py objects ----------
def counter_custom_id(owner_id: int, count: int) -> str:
    return f"counter:v1:{owner_id}:{count}"


def parse_counter_id(custom_id: str) -> tuple[int, int] | None:
    """custom_ids come back from old messages: treat them as untrusted."""
    match = COUNTER_TEMPLATE.fullmatch(custom_id)
    return (int(match["owner"]), int(match["count"])) if match else None


# ---------- the button ----------
class CounterButton(discord.ui.DynamicItem[discord.ui.Button], template=COUNTER_TEMPLATE):
    def __init__(self, owner_id: int, count: int = 0) -> None:
        super().__init__(
            discord.ui.Button(
                label=f"Count: {count}",
                style=discord.ButtonStyle.primary,
                custom_id=counter_custom_id(owner_id, count),
                disabled=count >= MAX_COUNT,
            )
        )
        self.owner_id = owner_id
        self.count = count

    @classmethod
    async def from_custom_id(
        cls, interaction: discord.Interaction, item: discord.ui.Item[Any], match: re.Match[str], /
    ) -> CounterButton:
        return cls(int(match["owner"]), int(match["count"]))

    async def callback(self, interaction: discord.Interaction) -> None:
        # The library only logs exceptions from dynamic items, so answer the user here.
        try:
            # Anyone who sees the message can click: re-check ownership on every click.
            if interaction.user.id != self.owner_id:
                await interaction.response.send_message(
                    "Only the person who ran /counter can press this button.", ephemeral=True
                )
                return
            # UPDATE_MESSAGE edits the message the button is on; it is the initial response.
            await interaction.response.edit_message(view=counter_view(self.owner_id, min(self.count + 1, MAX_COUNT)))
        except Exception:
            log.exception("Counter button failed")
            await send_error(interaction, "Something went wrong with this button.")


def counter_view(owner_id: int, count: int) -> discord.ui.View:
    view = discord.ui.View(timeout=None)
    view.add_item(CounterButton(owner_id, count))
    return view


class Counter(commands.Cog):
    def __init__(self, bot: commands.Bot) -> None:
        self.bot = bot

    async def cog_load(self) -> None:
        # Re-attaches the handler to every counter button ever posted. Sends nothing.
        self.bot.add_dynamic_items(CounterButton)

    async def cog_unload(self) -> None:
        self.bot.remove_dynamic_items(CounterButton)

    @app_commands.command(description="Post a counter button that only you can press.")
    @app_commands.allowed_installs(guilds=True, users=False)
    @app_commands.allowed_contexts(guilds=True, dms=True, private_channels=False)
    async def counter(self, interaction: discord.Interaction) -> None:
        await interaction.response.send_message(
            "Press the button to count. Only you can press it.", view=counter_view(interaction.user.id, 0)
        )


async def setup(bot: commands.Bot) -> None:
    await bot.add_cog(Counter(bot))
