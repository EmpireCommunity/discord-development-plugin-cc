# Effective permissions with discord.py 2.x (Python 3.10+):
# 1. compute_effective_permissions(): the documented algorithm on raw API data (int bit math),
#    including implicit permissions, thread rules and timeouts.
# 2. /announce and /timeout: check the bot's and the member's permissions and the role
#    hierarchy before acting, and turn 403s into a clear message.
# channel.permissions_for(member) in discord.py already applies owner, Administrator, overwrites,
# implicit permissions and timeouts, so prefer it (or interaction.app_permissions) in bot code.
#
# Run with --sync once to register the commands in the dev guild.
#
# .env.example
#   DISCORD_TOKEN=
#   DISCORD_DEV_GUILD_ID=

from __future__ import annotations

import datetime
import os
import sys
from dataclasses import dataclass, field
from typing import Literal

import discord
from discord import app_commands

# ---------- 1. The algorithm on raw API data ----------

P = discord.Permissions
ALL = P.all().value
ADMINISTRATOR = P(administrator=True).value
VIEW_CHANNEL = P(view_channel=True).value
CONNECT = P(connect=True).value
SEND_MESSAGES = P(send_messages=True).value
SEND_IN_THREADS = P(send_messages_in_threads=True).value
SET_VOICE_STATUS = P(set_voice_channel_status=True).value
# Ignored without the "send" permission (topics/permissions#implicit-permissions).
NEEDS_SEND = P(mention_everyone=True, send_tts_messages=True, attach_files=True, embed_links=True).value
# Kept while timed out (topics/permissions#permissions-for-timed-out-members).
TIMEOUT_KEEP = P(view_channel=True, read_message_history=True).value


@dataclass
class PermissionInput:
    guild_id: str  # the @everyone role ID equals the guild ID
    owner_id: str
    member_id: str
    member_role_ids: list[str]  # without @everyone
    role_permissions: dict[str, str]  # role ID -> permissions string, including @everyone
    overwrites: list[dict] = field(default_factory=list)  # the channel's, or the PARENT's for a thread
    channel_kind: Literal["text", "voice", "thread"] = "text"
    timed_out_until: datetime.datetime | None = None


def compute_effective_permissions(data: PermissionInput) -> int:
    if data.member_id == data.owner_id:
        return ALL

    # Base: @everyone | every role of the member. Role positions do not matter here.
    perms = int(data.role_permissions.get(data.guild_id, "0"))
    for role_id in data.member_role_ids:
        perms |= int(data.role_permissions.get(role_id, "0"))
    if perms & ADMINISTRATOR:
        return ALL  # also skips overwrites and timeouts

    # Overwrites: @everyone, then all of the member's roles aggregated, then the member.
    for o in data.overwrites:
        if o["id"] == data.guild_id:
            perms = (perms & ~int(o["deny"])) | int(o["allow"])

    role_allow = role_deny = 0
    for o in data.overwrites:
        if o["type"] == 0 and o["id"] != data.guild_id and o["id"] in data.member_role_ids:
            role_allow |= int(o["allow"])
            role_deny |= int(o["deny"])
    perms = (perms & ~role_deny) | role_allow

    for o in data.overwrites:
        if o["type"] == 1 and o["id"] == data.member_id:
            perms = (perms & ~int(o["deny"])) | int(o["allow"])

    now = datetime.datetime.now(datetime.timezone.utc)
    if data.timed_out_until is not None and data.timed_out_until > now:
        perms &= TIMEOUT_KEEP

    # Implicit permissions.
    if not perms & VIEW_CHANNEL:
        return 0
    send_flag = SEND_IN_THREADS if data.channel_kind == "thread" else SEND_MESSAGES
    if not perms & send_flag:
        perms &= ~NEEDS_SEND
    if data.channel_kind == "voice" and not perms & CONNECT:
        # Approximation: the docs give examples, not a full list. Ask
        # GET /channels/{id}/permissions/member/{id} for non-bot members when exactness matters.
        perms &= VIEW_CHANNEL | SET_VOICE_STATUS
    return perms


# ---------- 2. Checking before acting ----------

class Bot(discord.Client):
    def __init__(self) -> None:
        super().__init__(intents=discord.Intents.default())
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self) -> None:
        if "--sync" in sys.argv:
            raw = os.environ.get("DISCORD_DEV_GUILD_ID", "").strip()
            if not raw.isdigit():
                raise SystemExit("Set DISCORD_DEV_GUILD_ID to your test guild ID before using --sync.")
            guild = discord.Object(id=int(raw))
            self.tree.copy_global_to(guild=guild)
            await self.tree.sync(guild=guild)


client = Bot()
tree = client.tree


def missing_names(needed: discord.Permissions, have: discord.Permissions) -> list[str]:
    return [name for name, value in needed if value and not getattr(have, name)]


@tree.command(description="Post an announcement in a channel")
@app_commands.guild_only()
@app_commands.default_permissions(manage_messages=True)
@app_commands.checks.has_permissions(manage_messages=True)  # re-check: admins can override the default
@app_commands.describe(channel="Where to post", text="What to post")
async def announce(
    interaction: discord.Interaction,
    channel: discord.TextChannel | discord.Thread,
    text: str,
) -> None:
    assert interaction.guild is not None
    me = interaction.guild.me
    target = channel  # discord.py resolved it from the cache (TransformerError if it could not)
    have = target.permissions_for(me)  # overwrites + implicit + timeout + thread rules
    needed = discord.Permissions(view_channel=True)
    if isinstance(target, discord.Thread):
        needed.send_messages_in_threads = True
    else:
        needed.send_messages = True
    # The invoker must be allowed to post there too, or the bot becomes a proxy into channels
    # they cannot see or write in (default_permissions is only a default; admins can override it).
    assert isinstance(interaction.user, discord.Member)
    if missing_names(needed, target.permissions_for(interaction.user)):
        await interaction.response.send_message(f"You can't post in {target.mention} yourself.", ephemeral=True)
        return
    missing = missing_names(needed, have)
    if missing:
        await interaction.response.send_message(
            f"I can't post in {target.mention}. Missing: {', '.join(missing)}.", ephemeral=True
        )
        return
    await target.send(text, allowed_mentions=discord.AllowedMentions.none())
    await interaction.response.send_message("Posted.", ephemeral=True)


@tree.command(description="Time out a member")
@app_commands.guild_only()
@app_commands.default_permissions(moderate_members=True)
@app_commands.checks.has_permissions(moderate_members=True)  # the invoker, in this channel
@app_commands.checks.bot_has_permissions(moderate_members=True)  # the bot, from app_permissions
@app_commands.describe(member="Who to time out", minutes="How long (max 28 days)")
async def timeout(
    interaction: discord.Interaction,
    member: discord.Member,
    minutes: app_commands.Range[int, 1, 40320],
) -> None:
    assert interaction.guild is not None and isinstance(interaction.user, discord.Member)
    guild, me, invoker = interaction.guild, interaction.guild.me, interaction.user
    # Timeouts cannot target the owner or administrators (the API returns 403).
    if member.id == guild.owner_id or member.guild_permissions.administrator:
        await interaction.response.send_message("I can't time out the owner or an admin.", ephemeral=True)
        return
    # Role hierarchy: the target's highest role must be below the bot's...
    if member.top_role >= me.top_role:
        await interaction.response.send_message(
            f"{member.mention}'s highest role is not below mine; move my role higher.", ephemeral=True
        )
        return
    # ...and, as a policy, below the moderator's (the owner is exempt).
    if invoker.id != guild.owner_id and member.top_role >= invoker.top_role:
        await interaction.response.send_message("Their highest role is not below yours.", ephemeral=True)
        return
    await member.timeout(datetime.timedelta(minutes=minutes), reason=f"By {invoker} via /timeout")
    await interaction.response.send_message(f"{member.mention} is timed out for {minutes} minute(s).", ephemeral=True)


@tree.error
async def on_app_command_error(interaction: discord.Interaction, error: app_commands.AppCommandError) -> None:
    if isinstance(error, app_commands.BotMissingPermissions):
        message = f"I need: {', '.join(error.missing_permissions)}."
    elif isinstance(error, app_commands.MissingPermissions):
        message = f"You need: {', '.join(error.missing_permissions)}."
    elif isinstance(error, app_commands.CommandInvokeError) and isinstance(error.original, discord.Forbidden):
        # 50013 / 50001: permissions changed between the check and the call (R11). Do not retry.
        message = "Discord refused: I am missing a permission or cannot see that channel."
    else:
        message = "Something went wrong."
        print(f"Unhandled error in /{interaction.command.name if interaction.command else '?'}: {error!r}", file=sys.stderr)
    if interaction.response.is_done():
        await interaction.followup.send(message, ephemeral=True)
    else:
        await interaction.response.send_message(message, ephemeral=True)


if __name__ == "__main__":
    client.run(os.environ["DISCORD_TOKEN"])
