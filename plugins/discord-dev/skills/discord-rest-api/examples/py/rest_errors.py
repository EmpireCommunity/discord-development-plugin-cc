# HTTP error handling, audit-log reasons, snowflake time and time-based pagination with discord.py 2.x
# (Python 3.10+).
#
# - max_ratelimit_timeout makes long (non-global) rate-limit waits raise discord.RateLimited.
# - /timeout handles Forbidden (50013), NotFound (10007) and other HTTPException codes, and passes
#   reason= (sent as the URL-encoded X-Audit-Log-Reason header).
# - /snowflake shows when any ID was created.
# - /recent counts messages from the last N hours; history() paginates with snowflake cursors.
#
# Run with --sync once to register the slash commands in the dev guild.
#
# .env.example
#   DISCORD_TOKEN=
#   DISCORD_DEV_GUILD_ID=

from __future__ import annotations

import datetime
import logging
import os
import sys

import discord
from discord import app_commands

log = logging.getLogger("rest_errors")


def dev_guild() -> discord.Object:
    # Read only when syncing; never fall back to a placeholder ID.
    raw = os.environ.get("DISCORD_DEV_GUILD_ID", "").strip()
    if not raw.isdigit():
        raise SystemExit("DISCORD_DEV_GUILD_ID is not set. Set it to your test guild ID before using --sync.")
    return discord.Object(id=int(raw))


class RestBot(discord.Client):
    def __init__(self) -> None:
        super().__init__(
            intents=discord.Intents.default(),
            # Raise discord.RateLimited instead of sleeping longer than 60 s on one bucket (minimum 30).
            max_ratelimit_timeout=60.0,
        )
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self) -> None:
        if "--sync" in sys.argv:
            guild = dev_guild()
            self.tree.copy_global_to(guild=guild)
            await self.tree.sync(guild=guild)


bot = RestBot()


def describe_http_error(error: discord.HTTPException) -> str:
    """Branch on the JSON error code (error.code); error.status is the HTTP status."""
    if error.code == 50013:
        return "I am missing a permission (or my role is below the target's highest role)."
    if error.code == 50001:
        return "I cannot see that channel or server."
    if error.code == 50035:
        # error.text holds the message plus one "In <path>: <message>" line per invalid field.
        return f"Discord rejected the request body:\n```\n{error.text[:1500]}\n```"
    if error.status >= 500:
        return "Discord had a server error. Try again in a moment."
    return f"Discord returned error {error.code} (HTTP {error.status})."


@bot.tree.command(name="timeout", description="Time out a member with an audit-log reason")
@app_commands.guild_only()
@app_commands.default_permissions(moderate_members=True)
@app_commands.describe(member="Member to time out", minutes="Duration in minutes", reason="Shown in the audit log")
async def timeout_cmd(
    interaction: discord.Interaction,
    member: discord.Member,
    minutes: app_commands.Range[int, 1, 40320],  # up to 28 days
    reason: app_commands.Range[str, 1, 400],
) -> None:
    # Acknowledge first (3 s rule); the API call may wait on a rate limit.
    await interaction.response.defer(ephemeral=True)
    audit_reason = f"{reason} (by {interaction.user} / {interaction.user.id})"[:512]
    try:
        await member.timeout(datetime.timedelta(minutes=minutes), reason=audit_reason)
    except discord.Forbidden as e:  # 403
        await interaction.followup.send(describe_http_error(e), ephemeral=True)
    except discord.NotFound:  # 404, e.g. 10007 Unknown Member
        await interaction.followup.send("That member is no longer in the server.", ephemeral=True)
    except discord.RateLimited as e:  # not an HTTPException
        await interaction.followup.send(f"Rate limited; try again in {e.retry_after:.0f} s.", ephemeral=True)
    except discord.HTTPException as e:
        log.warning("Timeout failed: status=%s code=%s text=%s", e.status, e.code, e.text)
        await interaction.followup.send(describe_http_error(e), ephemeral=True)
    else:
        until = discord.utils.utcnow() + datetime.timedelta(minutes=minutes)
        await interaction.followup.send(
            f"{member.mention} is timed out until {discord.utils.format_dt(until, 'F')}.",
            ephemeral=True,
            allowed_mentions=discord.AllowedMentions.none(),
        )


@bot.tree.command(name="snowflake", description="Show when a Discord ID was created")
@app_commands.describe(snowflake="Any Discord ID (user, message, channel, ...)")
async def snowflake_cmd(interaction: discord.Interaction, snowflake: str) -> None:
    # Take the ID as a string option: integer options stop at 2^53 - 1, snowflakes need 64 bits.
    if not snowflake.isdigit() or int(snowflake) >> 22 == 0 or int(snowflake) >= 1 << 64:
        await interaction.response.send_message("That is not a valid snowflake.", ephemeral=True)
        return
    value = int(snowflake)
    created = discord.utils.snowflake_time(value)
    # Same value by hand: (id >> 22) + DISCORD_EPOCH = milliseconds since the Unix epoch.
    ms = (value >> 22) + discord.utils.DISCORD_EPOCH
    await interaction.response.send_message(
        f"Created {discord.utils.format_dt(created, 'F')} ({discord.utils.format_dt(created, 'R')}), unix ms {ms}.",
        ephemeral=True,
    )


@bot.tree.command(name="recent", description="Count messages in this channel from the last N hours")
@app_commands.guild_only()
@app_commands.describe(hours="How far back to look")
async def recent_cmd(interaction: discord.Interaction, hours: app_commands.Range[int, 1, 72]) -> None:
    channel = interaction.channel
    if not isinstance(channel, (discord.TextChannel, discord.Thread)) or interaction.guild is None:
        await interaction.response.send_message("Use this in a text channel or thread.", ephemeral=True)
        return
    # Without Read Message History the API returns an empty list instead of an error: check first (R11).
    if not channel.permissions_for(interaction.guild.me).read_message_history:
        await interaction.response.send_message("I need the Read Message History permission here.", ephemeral=True)
        return
    await interaction.response.defer(ephemeral=True)
    since = discord.utils.utcnow() - datetime.timedelta(hours=hours)
    count = 0
    try:
        # after= a datetime becomes a snowflake cursor; history() requests 100 per page and stops at limit.
        async for _ in channel.history(limit=1000, after=since):
            count += 1
    except discord.Forbidden as e:  # e.g. 50001 when the bot cannot view the channel
        await interaction.followup.send(describe_http_error(e), ephemeral=True)
        return
    await interaction.followup.send(f"{count} messages in the last {hours} h (capped at 1000).", ephemeral=True)


@bot.tree.error
async def on_app_command_error(interaction: discord.Interaction, error: app_commands.AppCommandError) -> None:
    original = error.original if isinstance(error, app_commands.CommandInvokeError) else error
    log.exception("Unhandled command error", exc_info=original)
    message = describe_http_error(original) if isinstance(original, discord.HTTPException) else "Something went wrong."
    if interaction.response.is_done():
        await interaction.followup.send(message, ephemeral=True)
    else:
        await interaction.response.send_message(message, ephemeral=True)


if __name__ == "__main__":
    bot.run(os.environ["DISCORD_TOKEN"])
