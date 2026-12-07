# Voice playback with discord.py 2.7+ (Python 3.10+).
# /join, /play <file>, /volume <percent>, /stop, /leave, a per-guild queue that advances
# from the `after` callback, and auto-leave when the channel empties.
#
# Install: python -m pip install -U "discord.py[voice]"   (PyNaCl + davey for DAVE E2EE)
# Also needs FFmpeg on PATH, and libopus on Linux/macOS (discord.py bundles it on Windows).
# Run with --sync once to register the commands in the dev guild.
#
# .env.example
#   DISCORD_TOKEN=
#   DISCORD_DEV_GUILD_ID=
#   AUDIO_DIR=./audio

from __future__ import annotations

import asyncio
import logging
import os
import sys
from collections import defaultdict, deque
from pathlib import Path

import discord
from discord import app_commands

log = logging.getLogger("voice_bot")
AUDIO_DIR = Path(os.environ.get("AUDIO_DIR", "./audio")).resolve()


def dev_guild() -> discord.Object:
    raw = os.environ.get("DISCORD_DEV_GUILD_ID", "").strip()
    if not raw.isdigit():
        raise SystemExit("Set DISCORD_DEV_GUILD_ID to your test guild ID before using --sync.")
    return discord.Object(id=int(raw))


class VoiceBot(discord.Client):
    def __init__(self) -> None:
        intents = discord.Intents.default()  # includes voice_states, which voice needs
        super().__init__(intents=intents)
        self.tree = app_commands.CommandTree(self)
        self.queues: defaultdict[int, deque[Path]] = defaultdict(deque)
        self.starting: set[int] = set()  # guilds where a track is being prepared

    async def setup_hook(self) -> None:
        if "--sync" in sys.argv:
            guild = dev_guild()
            self.tree.copy_global_to(guild=guild)
            await self.tree.sync(guild=guild)


bot = VoiceBot()


def resolve_track(name: str) -> Path | None:
    # Only play files from AUDIO_DIR: never hand user input to FFmpeg as a path or URL.
    path = (AUDIO_DIR / Path(name).name).resolve()
    return path if path.parent == AUDIO_DIR and path.is_file() else None


async def make_source(path: Path) -> discord.AudioSource:
    if path.suffix.lower() in {".ogg", ".opus", ".webm"}:
        # Already Opus: FFmpeg can copy it without re-encoding (cheapest path), but
        # Opus sources cannot be wrapped in PCMVolumeTransformer (no /volume).
        return await discord.FFmpegOpusAudio.from_probe(str(path))
    # PCM path: FFmpeg decodes, discord.py encodes Opus; volume control is possible.
    return discord.PCMVolumeTransformer(discord.FFmpegPCMAudio(str(path), options="-vn"), volume=0.5)


def play_next(guild: discord.Guild) -> None:
    vc = guild.voice_client
    queue = bot.queues[guild.id]
    if not isinstance(vc, discord.VoiceClient) or not vc.is_connected() or not queue:
        return
    if guild.id in bot.starting or vc.is_playing() or vc.is_paused():
        return  # a track is being prepared or is playing; `after` calls us again
    path = queue.popleft()
    bot.starting.add(guild.id)

    def after(error: Exception | None) -> None:
        # Runs in the player thread: never await here, hand off to the event loop.
        if error:
            log.error("Player error in %s: %s", guild.id, error)
        bot.loop.call_soon_threadsafe(play_next, guild)

    async def start() -> None:
        source: discord.AudioSource | None = None
        try:
            source = await make_source(path)  # awaits ffprobe for Opus files
            vc.play(source, after=after)
        except (discord.ClientException, discord.opus.OpusNotLoaded) as exc:
            # "ffmpeg was not found.", "Not connected to voice.", libopus missing on Linux/macOS, ...
            log.error("Cannot play %s: %s", path.name, exc)
            if source is not None:
                source.cleanup()  # stop the FFmpeg process
            bot.loop.call_soon(play_next, guild)  # skip to the next track
        finally:
            bot.starting.discard(guild.id)

    bot.loop.create_task(start())


async def ensure_voice(interaction: discord.Interaction) -> discord.VoiceClient | None:
    assert interaction.guild is not None
    member = interaction.user  # a Member in guild interactions
    channel = member.voice.channel if isinstance(member, discord.Member) and member.voice else None
    if channel is None:
        await interaction.followup.send("Join a voice channel first.")
        return None

    perms = channel.permissions_for(interaction.guild.me)
    if not (perms.view_channel and perms.connect):
        await interaction.followup.send("I need View Channel and Connect there.")
        return None
    if isinstance(channel, discord.VoiceChannel) and not perms.speak:
        await interaction.followup.send("I need Speak there.")
        return None
    if isinstance(channel, discord.StageChannel) and not perms.mute_members:
        await interaction.followup.send("On a Stage I need Mute Members to become a speaker.")
        return None

    vc = interaction.guild.voice_client
    if isinstance(vc, discord.VoiceClient):
        if vc.channel.id != channel.id:
            await vc.move_to(channel)
        return vc
    try:
        # reconnect=True (default) lets discord.py resume or rejoin after drops.
        vc = await channel.connect(timeout=20.0, self_deaf=True)
    except asyncio.TimeoutError:
        log.error("Voice connect timeout: check UDP egress, intents and permissions")
        await interaction.followup.send("Could not connect to voice. Try again later.")
        return None
    except RuntimeError as exc:  # PyNaCl or davey missing
        log.error("Voice dependency error: %s", exc)
        await interaction.followup.send("Voice is not available right now.")
        return None
    except discord.ClientException as exc:  # for example "Already connected to a voice channel."
        log.warning("Voice connect failed: %s", exc)
        await interaction.followup.send("I am already connecting; try again in a moment.")
        return None
    if isinstance(channel, discord.StageChannel):
        # Bots join Stages as suppressed audience members; unsuppress to be heard.
        await interaction.guild.me.edit(suppress=False)
    return vc


@bot.tree.command(description="Join your voice channel")
@app_commands.guild_only()
async def join(interaction: discord.Interaction) -> None:
    await interaction.response.defer(ephemeral=True, thinking=True)
    if await ensure_voice(interaction):
        await interaction.followup.send("Joined.")


@bot.tree.command(description="Queue a file from the bot's audio folder")
@app_commands.guild_only()
@app_commands.describe(file="File name inside the audio folder")
async def play(interaction: discord.Interaction, file: str) -> None:
    await interaction.response.defer(thinking=True)
    vc = await ensure_voice(interaction)
    if vc is None:
        return
    path = resolve_track(file)
    if path is None:
        await interaction.followup.send("No such file.")
        return
    assert interaction.guild is not None
    bot.queues[interaction.guild.id].append(path)
    play_next(interaction.guild)  # no-op while something is playing or starting
    await interaction.followup.send(f"Queued {path.name}.", allowed_mentions=discord.AllowedMentions.none())


@bot.tree.command(description="Set the volume (PCM sources only)")
@app_commands.guild_only()
async def volume(interaction: discord.Interaction, percent: app_commands.Range[int, 0, 200]) -> None:
    vc = interaction.guild.voice_client if interaction.guild else None
    source = vc.source if isinstance(vc, discord.VoiceClient) else None
    if not isinstance(source, discord.PCMVolumeTransformer):
        await interaction.response.send_message("Nothing with adjustable volume is playing.", ephemeral=True)
        return
    source.volume = percent / 100
    await interaction.response.send_message(f"Volume set to {percent}%.")


@bot.tree.command(description="Stop playback and clear the queue")
@app_commands.guild_only()
async def stop(interaction: discord.Interaction) -> None:
    assert interaction.guild is not None
    bot.queues[interaction.guild.id].clear()
    vc = interaction.guild.voice_client
    if isinstance(vc, discord.VoiceClient):
        vc.stop()  # triggers `after`, which finds an empty queue
    await interaction.response.send_message("Stopped.")


@bot.tree.command(description="Leave the voice channel")
@app_commands.guild_only()
async def leave(interaction: discord.Interaction) -> None:
    assert interaction.guild is not None
    bot.queues[interaction.guild.id].clear()
    vc = interaction.guild.voice_client
    if vc is not None:
        await vc.disconnect(force=False)
    await interaction.response.send_message("Left the voice channel.")


@bot.event
async def on_voice_state_update(member: discord.Member, before: discord.VoiceState, after: discord.VoiceState) -> None:
    # Leave when the bot is alone in its channel.
    vc = member.guild.voice_client
    if not isinstance(vc, discord.VoiceClient) or before.channel is None or before.channel.id != vc.channel.id:
        return
    if not any(not m.bot for m in vc.channel.members):
        bot.queues[member.guild.id].clear()
        await vc.disconnect(force=False)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    bot.run(os.environ["DISCORD_TOKEN"], log_handler=None)
