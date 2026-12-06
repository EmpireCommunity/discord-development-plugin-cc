# Minimal discord.py voice bot used as an eval fixture. It is never run.
import os

import discord
from discord.ext import commands

intents = discord.Intents.default()
bot = commands.Bot(command_prefix=commands.when_mentioned, intents=intents)


@bot.tree.command(description="Join your voice channel and play a file")
async def play(interaction: discord.Interaction) -> None:
    if not isinstance(interaction.user, discord.Member) or interaction.user.voice is None:
        await interaction.response.send_message("Join a voice channel first.", ephemeral=True)
        return
    await interaction.response.defer()
    vc = await interaction.user.voice.channel.connect()
    vc.play(discord.FFmpegPCMAudio("song.mp3"))
    await interaction.followup.send("Playing.")


bot.run(os.environ["DISCORD_TOKEN"])
