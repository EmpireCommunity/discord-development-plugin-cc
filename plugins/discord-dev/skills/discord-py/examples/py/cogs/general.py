"""General commands: slash, hybrid, autocomplete, defer + follow-up."""

from __future__ import annotations

import asyncio

import discord
from discord import app_commands
from discord.ext import commands

FRUITS = ("Apple", "Banana", "Cherry", "Mango", "Melon", "Pineapple", "Watermelon")


class General(commands.Cog):
    def __init__(self, bot: commands.Bot) -> None:
        self.bot = bot

    # Slash-only command. The docstring becomes the description.
    @app_commands.command()
    @app_commands.checks.cooldown(1, 5.0)  # 1 use per 5 s per user
    async def ping(self, interaction: discord.Interaction) -> None:
        """Show the gateway latency."""
        await interaction.response.send_message(f"Pong! {self.bot.latency * 1000:.0f} ms", ephemeral=True)

    # Hybrid: works as /userinfo and as "@Bot userinfo". Receives a Context, not an Interaction.
    @commands.hybrid_command()
    @commands.guild_only()
    @app_commands.describe(member="Member to inspect (defaults to you)")
    async def userinfo(self, ctx: commands.Context, member: discord.Member | None = None) -> None:
        """Show basic information about a member."""
        target = member or ctx.author
        assert isinstance(target, discord.Member)
        joined = discord.utils.format_dt(target.joined_at, "R") if target.joined_at else "unknown"
        embed = discord.Embed(title=str(target), colour=target.colour)
        embed.set_thumbnail(url=target.display_avatar.url)
        embed.add_field(name="Joined", value=joined)
        embed.add_field(name="Top role", value=target.top_role.mention)
        # ephemeral only applies on the slash path; ignored for prefix invocations.
        await ctx.send(embed=embed, ephemeral=True)

    # Autocomplete: suggestions only, so validate the final value.
    @app_commands.command()
    @app_commands.describe(name="Your favourite fruit", amount="How many (1-10)")
    async def fruit(self, interaction: discord.Interaction, name: str, amount: app_commands.Range[int, 1, 10] = 1) -> None:
        """Pick a fruit."""
        if name not in FRUITS:
            await interaction.response.send_message("Pick one of the suggestions.", ephemeral=True)
            return
        await interaction.response.send_message(f"{amount} x {name}", ephemeral=True)

    @fruit.autocomplete("name")
    async def fruit_autocomplete(self, interaction: discord.Interaction, current: str) -> list[app_commands.Choice[str]]:
        current = current.lower()
        return [app_commands.Choice(name=f, value=f) for f in FRUITS if current in f.lower()][:25]

    # Slow work: defer first (3 s deadline), then follow up within the 15 min token lifetime.
    @app_commands.command()
    async def report(self, interaction: discord.Interaction) -> None:
        """Build a (slow) report."""
        # For slash commands defer() always shows "thinking"; thinking= only matters for components.
        await interaction.response.defer(ephemeral=True)
        await asyncio.sleep(5)  # stand-in for real async I/O; never time.sleep()
        await interaction.followup.send("Report ready.", ephemeral=True)


async def setup(bot: commands.Bot) -> None:
    await bot.add_cog(General(bot))
