"""Community invites with discord.py 2.x (Python 3.10+).

discord.py's `GuildChannel.create_invite` has no `role_ids` or target-user options, so this
calls Create Channel Invite through the library's HTTP client, which still handles rate limits.
`discord.http.Route` and `client.http.request` are internal APIs: pin your discord.py version.

Uses DISCORD_TOKEN, the plugin-wide name for the bot token (the stats examples use it too).

.env.example
    DISCORD_TOKEN=
    GUILD_ID=
    CHANNEL_ID=
    FOUNDER_ROLE_ID=
    FOUNDER_USER_IDS=          (comma-separated user IDs)

Docs:
    https://docs.discord.com/developers/communities/guides/community-invites
    https://docs.discord.com/developers/resources/channel#create-channel-invite
    https://docs.discord.com/developers/resources/invite
"""

from __future__ import annotations

import os
from typing import Any

import discord
from discord.http import Route

TOKEN = os.environ["DISCORD_TOKEN"]
GUILD_ID = int(os.environ["GUILD_ID"])
CHANNEL_ID = int(os.environ["CHANNEL_ID"])
FOUNDER_ROLE_ID = int(os.environ["FOUNDER_ROLE_ID"])
FOUNDER_USER_IDS = [int(x) for x in os.environ["FOUNDER_USER_IDS"].split(",") if x.strip()]


async def create_founder_invite(
    client: discord.Client, channel: discord.abc.GuildChannel, role: discord.Role, user_ids: list[int]
) -> dict[str, Any]:
    """Create an invite that only `user_ids` (max 1000) can accept and that grants `role`.

    Needs Create Instant Invite and Manage Roles; the role must sit below the bot's top role.
    Roles are granted even to existing members and stay after the invite expires.
    """
    me = channel.guild.me
    perms = channel.permissions_for(me)
    if not (perms.create_instant_invite and perms.manage_roles):
        raise PermissionError("The bot needs Create Instant Invite and Manage Roles in that channel")
    if role >= me.top_role:
        raise PermissionError("The role must sit below the bot's highest role")
    if len(user_ids) > 1000:
        raise ValueError("target_user_ids accepts at most 1000 IDs; use target_users_file for more")

    payload = {
        "max_age": 7 * 24 * 60 * 60,  # seconds; 0 means never expires
        "max_uses": 0,
        "unique": True,
        "role_ids": [str(role.id)],
        "target_user_ids": [str(uid) for uid in user_ids],  # mutually exclusive with target_users_file
    }
    route = Route("POST", "/channels/{channel_id}/invites", channel_id=channel.id)
    return await client.http.request(route, json=payload, reason="Founders community invite")


async def add_target_users(client: discord.Client, code: str, user_ids: list[int]) -> None:
    """Bulk-add allowed users (max 1000 per call) to an existing invite (inviter or MANAGE_GUILD)."""
    route = Route("POST", "/invites/{code}/target-users/bulk-add", code=code)
    await client.http.request(route, json={"user_ids": [str(uid) for uid in user_ids]})


class InviteClient(discord.Client):
    async def on_ready(self) -> None:
        # Use the cache filled at READY (Guilds intent); fetch_guild would return an uncached
        # guild without channels, roles or `me`.
        guild = self.get_guild(GUILD_ID)
        if guild is None:
            raise RuntimeError("The bot is not in that guild")
        channel = guild.get_channel(CHANNEL_ID)
        role = guild.get_role(FOUNDER_ROLE_ID)
        if not isinstance(channel, discord.abc.GuildChannel) or role is None:
            raise RuntimeError("Channel or role not found")
        invite = await create_founder_invite(self, channel, role, FOUNDER_USER_IDS)
        print(f"Founders invite: https://discord.gg/{invite['code']}")
        await self.close()


if __name__ == "__main__":
    InviteClient(intents=discord.Intents(guilds=True)).run(TOKEN)
