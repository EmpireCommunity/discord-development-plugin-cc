# Incoming webhooks with discord.py 2.x (Python 3.10+), no bot login needed.
# - notify_sync(): SyncWebhook for scripts and cron jobs (needs the `requests` package).
# - forum_post(): async Webhook with an aiohttp session you own: creates a forum post with an
#   embed (thread_name), replies in the new thread (thread=...), then edits the reply.
#
#   pip install discord.py requests
#
# .env.example
#   DISCORD_WEBHOOK_URL=
#   DISCORD_FORUM_WEBHOOK_URL=
#   DISCORD_FORUM_TAG_ID=

from __future__ import annotations

import asyncio
import os
from typing import Any

import aiohttp
import discord

# Nothing pings, whatever the text contains (@everyone, role or user mentions).
NO_PINGS = discord.AllowedMentions.none()


def notify_sync(text: str) -> None:
    # The URL contains the webhook token: keep it in the environment, never log it.
    webhook = discord.SyncWebhook.from_url(os.environ["DISCORD_WEBHOOK_URL"])
    try:
        # wait=True makes Discord return the created message (and surface errors);
        # with the default wait=False, send() returns None.
        message = webhook.send(text, username="Nightly job", allowed_mentions=NO_PINGS, wait=True)
        print(f"sent message {message.id}")
    except discord.NotFound:
        # 404 / 10015 Unknown Webhook: it was deleted. Stop using this URL.
        print("Webhook no longer exists; remove it from configuration.")
    except discord.HTTPException as exc:
        print(f"Execute Webhook failed: {exc.status} {exc.code} {exc.text}")


async def forum_post() -> None:
    # discord.py does not manage (or close) a session you pass in: own its lifetime.
    async with aiohttp.ClientSession() as session:
        webhook = discord.Webhook.from_url(os.environ["DISCORD_FORUM_WEBHOOK_URL"], session=session)

        embed = discord.Embed(title="Release 3.2.0", description="Changelog and migration notes.", colour=0x5865F2)
        # applied_tags expects ForumTag objects but only reads .id, so discord.Object works for a
        # URL-only webhook at runtime (type checkers will flag it).
        tag_id = os.environ.get("DISCORD_FORUM_TAG_ID")
        tags: list[Any] = [discord.Object(id=int(tag_id))] if tag_id else []
        try:
            starter = await webhook.send(
                embed=embed,
                thread_name="Release 3.2.0",  # only for forum/media channel webhooks; not combinable with thread=
                applied_tags=tags,
                username="Release bot",
                allowed_mentions=NO_PINGS,
                wait=True,  # return a WebhookMessage instead of None
            )

            # The new post is a thread; its id is the channel id of the created message.
            thread = discord.Object(id=starter.channel.id)
            reply = await webhook.send("Binaries are uploading...", thread=thread, allowed_mentions=NO_PINGS, wait=True)
            await webhook.edit_message(reply.id, content="Binaries uploaded.", thread=thread, allowed_mentions=NO_PINGS)
        except discord.NotFound:
            print("Webhook no longer exists (10015); remove it from configuration.")
        except discord.HTTPException as exc:
            if exc.code == 220001:
                print("Forum/media webhooks need thread_name or thread.")
            elif exc.code == 220003:
                print("thread_name only works for forum or media channel webhooks.")
            else:
                print(f"Execute Webhook failed: {exc.status} {exc.code} {exc.text}")


if __name__ == "__main__":
    notify_sync("Backup finished.")
    asyncio.run(forum_post())
