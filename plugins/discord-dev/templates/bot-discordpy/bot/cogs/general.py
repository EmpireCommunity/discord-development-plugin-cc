"""/ping: an instant, ephemeral answer."""

from __future__ import annotations

import math
from typing import Protocol

import discord
from discord import app_commands
from discord.ext import commands


class HasLatency(Protocol):
    @property
    def latency(self) -> float: ...


def format_ping(latency_s: float) -> str:
    # Bot.latency is nan (or inf) until the first heartbeat is acknowledged.
    if not math.isfinite(latency_s):
        return "Pong! Heartbeat not measured yet."
    return f"Pong! Gateway heartbeat: {round(latency_s * 1000)} ms."


class General(commands.Cog):
    def __init__(self, bot: HasLatency) -> None:
        self.bot = bot

    @app_commands.command(description="Check that the bot is online and show its gateway latency.")
    # Be explicit about where the command can be installed and used (R18).
    @app_commands.allowed_installs(guilds=True, users=False)
    @app_commands.allowed_contexts(guilds=True, dms=True, private_channels=False)
    async def ping(self, interaction: discord.Interaction) -> None:
        # No I/O before answering, so no defer is needed (R5).
        await interaction.response.send_message(format_ping(self.bot.latency), ephemeral=True)


async def setup(bot: commands.Bot) -> None:
    await bot.add_cog(General(bot))
