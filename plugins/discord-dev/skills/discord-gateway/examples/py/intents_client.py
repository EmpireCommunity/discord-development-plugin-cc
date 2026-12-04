"""Minimal discord.py 2.x Gateway client that enables only the intents it uses.

.env.example:
    DISCORD_TOKEN=

Run: python intents_client.py (with DISCORD_TOKEN set in the environment)
"""

import logging
import os
import sys
from typing import NoReturn

import discord

# Start from nothing and enable exactly what the handlers below need.
intents = discord.Intents.none()
intents.guilds = True  # guilds, channels, roles, threads: almost every bot needs this cache
intents.guild_messages = True  # on_message in servers
intents.dm_messages = True  # on_message in DMs
intents.guild_reactions = True  # reaction events in servers
# Privileged intents: also enable them on the app's Bot page, or startup raises
# discord.PrivilegedIntentsRequired (close code 4014).
# intents.message_content = True  # read messages that don't mention the bot (prefer slash commands)
# intents.members = True  # on_member_join / on_member_remove and full member lists
# intents.presences = True  # other users' status and activities

client = discord.Client(
    intents=intents,
    activity=discord.CustomActivity(name="Use /help"),  # initial presence, sent in Identify
    status=discord.Status.online,
    max_messages=500,  # message cache size (default 1000); None disables the cache
)


@client.event
async def on_ready() -> None:
    print(f"Ready as {client.user} in {len(client.guilds)} guilds")


@client.event
async def on_message(message: discord.Message) -> None:
    if message.author.bot:
        return
    # In servers, only answer mentions: those messages include content even without message_content.
    if message.guild is not None and client.user not in message.mentions:
        return
    await message.reply(
        f"I can read this message ({len(message.content)} characters). Try my slash commands too.",
        mention_author=False,
        allowed_mentions=discord.AllowedMentions.none(),
    )


@client.event
async def on_raw_reaction_add(payload: discord.RawReactionActionEvent) -> None:
    # Raw events fire even when the message is not in the cache (no partials needed).
    print(f"{payload.user_id} reacted {payload.emoji} to message {payload.message_id}")


# Fatal configuration errors: restarting cannot fix them and each restart spends an Identify
# (1,000 per day; running out resets the token). Exit with EX_CONFIG and configure the process
# manager (for example systemd RestartPreventExitStatus=78) not to restart on that code.
EX_CONFIG = 78
FATAL_CLOSE_CODES = {4004, 4010, 4011, 4012, 4013, 4014}


def fatal(message: str) -> NoReturn:
    print(message, file=sys.stderr)
    raise SystemExit(EX_CONFIG)


def main() -> None:
    token = os.environ["DISCORD_TOKEN"]
    try:
        client.run(token, log_level=logging.INFO)
    except discord.PrivilegedIntentsRequired:  # close code 4014
        fatal("Enable the privileged intents on the Bot page, or remove them from the code.")
    except discord.LoginFailure:
        fatal("Invalid token: reset it on the Bot page and update DISCORD_TOKEN.")
    except discord.ConnectionClosed as exc:
        if exc.code in FATAL_CLOSE_CODES:
            fatal(f"Gateway closed with fatal code {exc.code}; fix the configuration.")
        raise  # other failures exit non-zero; let the process manager restart with backoff


if __name__ == "__main__":
    main()
