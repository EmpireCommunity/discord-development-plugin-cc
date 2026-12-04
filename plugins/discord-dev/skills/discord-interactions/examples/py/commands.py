# Application commands with discord.py 2.x (Python 3.10+).
# Slash command with autocomplete + defer + followup, a user-installable command,
# a permission-gated command, and user/message context menus.
#
# Run normally:            python commands.py
# Sync to the dev guild:   python commands.py --sync          (instant, for development)
# Sync globally:           python commands.py --sync-global   (production, once per release)
#
# .env.example
#   DISCORD_TOKEN=
#   DISCORD_DEV_GUILD_ID=

from __future__ import annotations

import asyncio
import os
import sys

import discord
from discord import app_commands


def dev_guild() -> discord.Object:
    # Read only when syncing to the dev guild; never fall back to a placeholder ID.
    raw = os.environ.get("DISCORD_DEV_GUILD_ID", "").strip()
    if not raw.isdigit():
        raise SystemExit("DISCORD_DEV_GUILD_ID is not set. Set it to your test guild ID, or use --sync-global.")
    return discord.Object(id=int(raw))


ITEMS = ["apple", "apricot", "banana", "blueberry", "cherry", "grape", "lemon", "mango"]


class Bot(discord.Client):
    def __init__(self) -> None:
        # Interactions only need default (non-privileged) intents.
        super().__init__(intents=discord.Intents.default())
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self) -> None:
        # Sync is a bulk overwrite: only do it on request, never on every start.
        if "--sync" in sys.argv:
            guild = dev_guild()
            self.tree.copy_global_to(guild=guild)
            synced = await self.tree.sync(guild=guild)
            print(f"Synced {len(synced)} commands to the dev guild")
        elif "--sync-global" in sys.argv:
            synced = await self.tree.sync()
            print(f"Synced {len(synced)} global commands")


bot = Bot()


async def item_autocomplete(interaction: discord.Interaction, current: str) -> list[app_commands.Choice[str]]:
    # Respond fast, max 25 choices. There is no defer for autocomplete.
    return [app_commands.Choice(name=i, value=i) for i in ITEMS if i.startswith(current.lower())][:25]


@bot.tree.command(description="Search the item database")
@app_commands.describe(query="Item name", limit="Max results")
@app_commands.autocomplete(query=item_autocomplete)
@app_commands.allowed_installs(guilds=True, users=True)
@app_commands.allowed_contexts(guilds=True, dms=True, private_channels=True)
async def search(
    interaction: discord.Interaction,
    query: app_commands.Range[str, 1, 100],
    limit: app_commands.Range[int, 1, 10] = 5,
) -> None:
    # Defer FIRST: the work below takes longer than the 3 s deadline.
    await interaction.response.defer(thinking=True)
    await asyncio.sleep(4)  # stand-in for a slow lookup
    results = [i for i in ITEMS if query.lower() in i][:limit]  # validate/filter server-side
    # After defer, edit the original response.
    await interaction.edit_original_response(
        content=f"Found: {', '.join(results)}" if results else f'No results for "{query}".',
        allowed_mentions=discord.AllowedMentions.none(),
    )
    # Extra messages are follow-ups (token valid for 15 minutes).
    await interaction.followup.send("Tip: use /search again to refine.", ephemeral=True)


@bot.tree.command(description="Add a moderation note")
@app_commands.default_permissions(moderate_members=True)  # hidden from others by default
@app_commands.guild_only()
async def note(interaction: discord.Interaction, member: discord.Member, text: app_commands.Range[str, 1, 500]) -> None:
    # Admins can override default permissions: re-check at runtime.
    if not interaction.permissions.moderate_members:
        await interaction.response.send_message("You need Moderate Members.", ephemeral=True)
        return
    await interaction.response.send_message(
        f"Noted for {member.display_name}: {text}",
        ephemeral=True,
        allowed_mentions=discord.AllowedMentions.none(),
    )


@bot.tree.context_menu(name="User Info")
async def user_info(interaction: discord.Interaction, user: discord.User) -> None:
    await interaction.response.send_message(
        f"{user.name} joined Discord {discord.utils.format_dt(user.created_at, 'R')}.", ephemeral=True
    )


@bot.tree.context_menu(name="Quote Message")
async def quote(interaction: discord.Interaction, message: discord.Message) -> None:
    text = message.content[:1500] or "(no text content)"
    await interaction.response.send_message(
        f"> {text}\n- {message.author.name}", allowed_mentions=discord.AllowedMentions.none()
    )


@bot.tree.error
async def on_app_command_error(interaction: discord.Interaction, error: app_commands.AppCommandError) -> None:
    print(f"Command error: {error!r}")
    # Answer with the method that matches the interaction's state.
    message = "Something went wrong."
    try:
        if interaction.response.type is discord.InteractionResponseType.deferred_channel_message:
            # Deferred with thinking: replace the loading message instead of leaving it spinning.
            await interaction.edit_original_response(content=message)
        elif interaction.response.is_done():
            await interaction.followup.send(message, ephemeral=True)
        else:
            await interaction.response.send_message(message, ephemeral=True)
    except discord.HTTPException as exc:
        # The token may have expired (15 min) or the interaction was already answered elsewhere.
        print(f"Could not report the error: {exc!r}")


if __name__ == "__main__":
    bot.run(os.environ["DISCORD_TOKEN"])
