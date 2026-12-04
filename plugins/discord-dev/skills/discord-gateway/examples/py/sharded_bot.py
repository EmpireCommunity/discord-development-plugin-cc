"""discord.py 2.x bot that runs all of its shards in one process with AutoShardedBot.

.env.example:
    DISCORD_TOKEN=

Run: python sharded_bot.py (with DISCORD_TOKEN set in the environment)
"""

import logging
import os
import sys
from typing import NoReturn

import discord
from discord.ext import commands

log = logging.getLogger("sharded_bot")

intents = discord.Intents.none()
intents.guilds = True
intents.guild_messages = True  # mention-prefix commands below; mentions carry content without message_content
intents.dm_messages = True  # DMs carry no guild_id, so they always arrive on shard 0

# A mention-prefix command keeps this example free of command registration. Real bots should prefer
# application (slash) commands (rule R4); see the discord-interactions skill.
bot = commands.AutoShardedBot(
    command_prefix=commands.when_mentioned,  # usage: "@YourBot shards" (in a server or a DM)
    intents=intents,
    # No shard_count: the library uses the recommended count from GET /gateway/bot.
    # To split shards across processes, pass both, e.g. shard_ids=[0, 1] and shard_count=4.
    chunk_guilds_at_startup=False,  # don't request every member list at startup
)


@bot.event
async def on_shard_ready(shard_id: int) -> None:
    # Presence is per shard; without shard_id, change_presence updates every shard.
    await bot.change_presence(activity=discord.CustomActivity(name=f"Shard {shard_id}"), shard_id=shard_id)
    log.info("Shard %s ready", shard_id)


@bot.event
async def on_shard_disconnect(shard_id: int) -> None:
    log.warning("Shard %s disconnected; the library will try to resume", shard_id)


@bot.event
async def on_shard_resumed(shard_id: int) -> None:
    log.info("Shard %s resumed", shard_id)


@bot.command(name="shards")
async def shards_command(ctx: commands.Context) -> None:
    # Guild events are routed by (guild_id >> 22) % shard_count; DMs always arrive on shard 0.
    shard_id = ctx.guild.shard_id if ctx.guild is not None else 0
    lines = [f"Shard {sid}: {latency * 1000:.0f} ms" for sid, latency in bot.latencies]
    await ctx.reply(
        f"This conversation is on shard {shard_id} of {bot.shard_count}.\n" + "\n".join(lines),
        mention_author=False,
    )


# Fatal configuration errors: restarting cannot fix them and each restart spends an Identify
# (1,000 per day; running out resets the token). Exit with EX_CONFIG and configure the process
# manager (for example systemd RestartPreventExitStatus=78) not to restart on that code.
EX_CONFIG = 78
FATAL_CLOSE_CODES = {4004, 4010, 4011, 4012, 4013, 4014}


def fatal(message: str) -> NoReturn:
    print(message, file=sys.stderr)
    raise SystemExit(EX_CONFIG)


def main() -> None:
    try:
        bot.run(os.environ["DISCORD_TOKEN"], log_level=logging.INFO)
    except discord.PrivilegedIntentsRequired:  # close code 4014
        fatal("Enable the privileged intents on the Bot page, or remove them from the code.")
    except discord.LoginFailure:
        fatal("Invalid token: reset it on the Bot page and update DISCORD_TOKEN.")
    except discord.ConnectionClosed as exc:
        if exc.code in FATAL_CLOSE_CODES:  # e.g. 4010 invalid shard, 4011 sharding required
            fatal(f"Shard {exc.shard_id} closed with fatal code {exc.code}; fix the configuration.")
        raise  # other failures exit non-zero; let the process manager restart with backoff


if __name__ == "__main__":
    main()
