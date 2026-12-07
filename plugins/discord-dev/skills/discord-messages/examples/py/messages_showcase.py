# Channel messages with discord.py 2.x (Python 3.10+).
# On start it posts to DISCORD_CHANNEL_ID (a guild text channel):
#   1. an embed whose image is an uploaded attachment (attachment://banner.png)
#   2. a reply that echoes user-supplied text with strict allowed_mentions
#   3. a message plus a public thread started from it
#   4. a poll, then logs votes as they arrive
# Put a banner.png (PNG/JPEG/WebP/GIF) next to this file before running.
# Required bot permissions in the channel: View Channel, Send Messages, Embed Links,
# Attach Files, Read Message History, Create Public Threads, Send Messages in Threads, Send Polls.
#
# .env.example
#   DISCORD_TOKEN=
#   DISCORD_CHANNEL_ID=
#   DISCORD_PING_USER_ID=

from __future__ import annotations

import datetime
import os
import pathlib

import discord
from discord.utils import escape_markdown, format_dt

TOKEN = os.environ.get("DISCORD_TOKEN", "")
CHANNEL_ID = os.environ.get("DISCORD_CHANNEL_ID", "")
if not TOKEN or not CHANNEL_ID.isdigit():
    raise SystemExit("Set DISCORD_TOKEN and DISCORD_CHANNEL_ID.")

BANNER = pathlib.Path(__file__).with_name("banner.png")

# No message_content intent: the bot only reads its own messages and raw poll votes.
intents = discord.Intents.none()
intents.guilds = True
intents.guild_polls = True  # MESSAGE_POLL_VOTE_ADD / _REMOVE in guilds
# discord.py docs also list message_content for poll events, but the raw events below
# are dispatched without it.

# Strict default for every message this client sends (rule R8). AllowedMentions.none()
# also sets replied_user=False. A per-message AllowedMentions is merged over this one.
client = discord.Client(intents=intents, allowed_mentions=discord.AllowedMentions.none())


async def post_embed_with_image(channel: discord.TextChannel) -> discord.Message:
    # filename must match the attachment:// reference; description is the alt text.
    banner = discord.File(BANNER, filename="banner.png", description="Release banner")

    now = discord.utils.utcnow()
    embed = discord.Embed(
        title="Release 2.4",
        description=f"Rolling out {format_dt(now, 'R')}.",
        colour=discord.Colour.blurple(),
        timestamp=now,  # ISO8601 timestamp shown in the footer area
    )
    embed.add_field(name="Status", value="Stable", inline=True)
    embed.add_field(name="Downtime", value="None", inline=True)
    embed.set_image(url="attachment://banner.png")

    # Title, description, field names/values, footer text and author name across all
    # embeds of one message share a 6000-character budget.
    if len(embed) > 6000:
        raise ValueError("Embed too long")

    # silent=True sets SUPPRESS_NOTIFICATIONS: badge only, no push or desktop notification.
    return await channel.send(embed=embed, file=banner, silent=True)


async def reply_with_strict_mentions(target: discord.Message, user_text: str) -> discord.Message:
    raw_id = os.environ.get("DISCORD_PING_USER_ID", "")
    ping = discord.Object(id=int(raw_id)) if raw_id.isdigit() else None
    intro = f"<@{ping.id}> " if ping else ""

    # user_text may contain "@everyone" or role mentions; escaping keeps markdown literal
    # and allowed_mentions guarantees nobody but the chosen user is pinged.
    content = f"{intro}Feedback received: {escape_markdown(user_text)}"[:2000]
    return await target.reply(
        content,
        allowed_mentions=discord.AllowedMentions(
            everyone=False,
            roles=False,
            users=[ping] if ping else False,  # explicit list of users that may be pinged
        ),
        mention_author=False,  # do not ping the author of the replied-to message
    )


async def start_discussion_thread(channel: discord.TextChannel) -> discord.Thread:
    starter = await channel.send("Discuss the release in the thread below.")
    # Public thread with the same ID as the starter message (one thread per message).
    thread = await starter.create_thread(
        name="release-2-4-discussion",  # 1-100 characters
        auto_archive_duration=1440,  # 60, 1440, 4320 or 10080 minutes
    )
    await thread.send("Thread opened. Keep it on topic.")
    return thread


async def post_poll(channel: discord.TextChannel) -> discord.Message:
    poll = discord.Poll(
        question="Ship on Friday?",  # up to 300 characters
        duration=datetime.timedelta(hours=24),  # whole hours, up to 32 days
        multiple=False,
    )
    poll.add_answer(text="Yes", emoji="\N{THUMBS UP SIGN}")  # up to 10 answers, 55 characters each
    poll.add_answer(text="No", emoji="\N{THUMBS DOWN SIGN}")
    poll.add_answer(text="Next week")
    # Polls cannot be edited after sending. End early with message.end_poll().
    return await channel.send(poll=poll)


@client.event
async def on_raw_poll_vote_add(payload: discord.RawPollVoteActionEvent) -> None:
    # Raw events fire even when the message is not cached. One event per answer.
    print(f"User {payload.user_id} voted for answer {payload.answer_id} on {payload.message_id}")


@client.event
async def on_raw_poll_vote_remove(payload: discord.RawPollVoteActionEvent) -> None:
    print(f"User {payload.user_id} removed a vote from answer {payload.answer_id}")


_posted = False


@client.event
async def on_ready() -> None:
    global _posted
    if _posted:  # on_ready can fire again after a reconnect
        return
    _posted = True

    channel = client.get_channel(int(CHANNEL_ID)) or await client.fetch_channel(int(CHANNEL_ID))
    if not isinstance(channel, discord.TextChannel):
        print("DISCORD_CHANNEL_ID must be a guild text channel.")
        return
    try:
        announcement = await post_embed_with_image(channel)
        await reply_with_strict_mentions(announcement, "Great job @everyone <@&123> **bold**")
        await start_discussion_thread(channel)
        await post_poll(channel)
        print("Demo messages posted.")
    except discord.Forbidden as error:
        # 50013 Missing Permissions / 50001 Missing Access
        print(f"Missing permissions: {error.text}")
    except discord.HTTPException as error:
        print(f"Discord rejected the request ({error.status}, code {error.code}): {error.text}")


client.run(TOKEN)
