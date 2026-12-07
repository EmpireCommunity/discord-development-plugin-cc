# Premium features with discord.py 2.x (Python 3.10+; the monetization APIs used here need 2.4+):
# - /stats         gated by a subscription SKU; non-subscribers get a premium button
# - /redeem        grants coins from a consumable SKU idempotently, then consumes the entitlement
# - /test-premium  owner-only helper that creates or deletes a test entitlement
# - entitlement and subscription events keep a local view in sync
# Run with --sync once to register the commands in DISCORD_DEV_GUILD_ID (see discord-interactions).
# Verified 2026-12-07 against https://docs.discord.com/developers/monetization/* and discord.py 2.8.0a.
#
# .env.example
#   DISCORD_TOKEN=
#   PREMIUM_SKU_ID=        # subscription SKU id (type 5, from skus_list), not the type 6 group
#   COINS_SKU_ID=          # consumable SKU id
#   BOT_OWNER_ID=          # your user id, for /test-premium
#   DISCORD_DEV_GUILD_ID=  # only for --sync

from __future__ import annotations

import logging
import os
import sys
from datetime import datetime, timezone
from typing import Literal

import discord
from discord import app_commands

log = logging.getLogger("premium")


def env_id(name: str) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw.isdigit():
        raise SystemExit(f"{name} is not set to a numeric ID.")
    return int(raw)


PREMIUM_SKU_ID = env_id("PREMIUM_SKU_ID")
COINS_SKU_ID = env_id("COINS_SKU_ID")
COINS_PER_PACK = 100

# Stand-ins for a database. Use a table with a unique key on the entitlement id in production.
coin_balances: dict[int, int] = {}
granted_entitlement_ids: set[int] = set()

# API values (docs corrected 2026-06-16). discord.py's SubscriptionStatus names 1 and 2 the other way round.
API_SUBSCRIPTION_STATUS = {0: "ACTIVE", 1: "INACTIVE", 2: "ENDING"}


def is_active(e: discord.Entitlement) -> bool:
    """Entitlements decide access (never subscription status)."""
    now = datetime.now(timezone.utc)
    return (
        not e.deleted
        and (e.starts_at is None or e.starts_at <= now)
        and (e.ends_at is None or e.ends_at > now)
    )


def has_sku(entitlements: list[discord.Entitlement], sku_id: int, guild_id: int | None) -> bool:
    # Guild-subscription entitlements carry guild_id and only count in that guild.
    return any(
        e.sku_id == sku_id and is_active(e) and (e.guild_id is None or e.guild_id == guild_id)
        for e in entitlements
    )


def premium_view(sku_id: int) -> discord.ui.View:
    # Only sku_id: no label, emoji, custom_id or url. Clicking it sends no interaction.
    view = discord.ui.View(timeout=None)
    view.add_item(discord.ui.Button(sku_id=sku_id))
    return view


async def grant_consumable(entitlement: discord.Entitlement) -> bool:
    """Idempotent: safe if the same entitlement arrives twice (event + /redeem, reconnects)."""
    if entitlement.sku_id != COINS_SKU_ID or entitlement.consumed or entitlement.deleted or entitlement.user_id is None:
        return False
    if entitlement.id not in granted_entitlement_ids:
        granted_entitlement_ids.add(entitlement.id)
        coin_balances[entitlement.user_id] = coin_balances.get(entitlement.user_id, 0) + COINS_PER_PACK
    await entitlement.consume()  # only after the grant is stored; lets the user buy again
    return True


class PremiumBot(discord.Client):
    def __init__(self) -> None:
        super().__init__(intents=discord.Intents.default())  # entitlement events need no intent
        self.tree = app_commands.CommandTree(self)

    async def setup_hook(self) -> None:
        if "--sync" in sys.argv:
            guild = discord.Object(id=env_id("DISCORD_DEV_GUILD_ID"))
            self.tree.copy_global_to(guild=guild)
            synced = await self.tree.sync(guild=guild)
            log.info("Synced %d commands to guild %s", len(synced), guild.id)

    # Arrive only on shard 0 (no guild_id). Keep handlers idempotent and order-independent.
    async def on_entitlement_create(self, entitlement: discord.Entitlement) -> None:
        log.info("entitlement create %s sku=%s user=%s guild=%s", entitlement.id, entitlement.sku_id, entitlement.user_id, entitlement.guild_id)
        try:
            await grant_consumable(entitlement)  # no-op for non-consumables
        except discord.HTTPException:
            log.exception("consumable grant failed; /redeem or a reconciliation job will retry")

    async def on_entitlement_update(self, entitlement: discord.Entitlement) -> None:
        # For subscriptions this fires when the subscription ends; ends_at says when access stops.
        log.info("entitlement update %s ends=%s", entitlement.id, entitlement.ends_at)

    async def on_entitlement_delete(self, entitlement: discord.Entitlement) -> None:
        # Refund, removal by Discord, or a deleted test entitlement: revoke anything granted for it.
        log.info("entitlement delete %s sku=%s", entitlement.id, entitlement.sku_id)

    async def on_subscription_update(self, subscription: discord.Subscription) -> None:
        # Reporting only. Use the raw value: discord.py's enum swaps INACTIVE and ENDING.
        raw = subscription.status.value
        log.info("subscription %s status=%s renews=%s", subscription.id, API_SUBSCRIPTION_STATUS.get(raw, raw), subscription.renewal_sku_ids)


client = PremiumBot()


@client.tree.command(description="Premium statistics")
async def stats(interaction: discord.Interaction) -> None:
    if not has_sku(interaction.entitlements, PREMIUM_SKU_ID, interaction.guild_id):
        await interaction.response.send_message(
            "Statistics are a premium feature.", view=premium_view(PREMIUM_SKU_ID), ephemeral=True
        )
        return
    await interaction.response.send_message("Premium statistics: ...", ephemeral=True)


@client.tree.command(description="Redeem purchased coin packs")
async def redeem(interaction: discord.Interaction) -> None:
    await interaction.response.defer(ephemeral=True, thinking=True)  # API calls may exceed 3 s
    packs = 0
    async for entitlement in client.entitlements(
        user=interaction.user, skus=[discord.Object(id=COINS_SKU_ID)], exclude_ended=True
    ):
        if await grant_consumable(entitlement):
            packs += 1
    balance = coin_balances.get(interaction.user.id, 0)
    if packs:
        await interaction.followup.send(f"Redeemed {packs} pack(s). Balance: {balance} coins.", ephemeral=True)
    else:
        await interaction.followup.send(
            f"Nothing to redeem. Balance: {balance} coins.", view=premium_view(COINS_SKU_ID), ephemeral=True
        )


@client.tree.command(name="test-premium", description="Owner only: toggle a test entitlement for yourself")
async def test_premium(interaction: discord.Interaction, action: Literal["grant", "revoke"]) -> None:
    if str(interaction.user.id) != os.environ.get("BOT_OWNER_ID", "").strip():
        await interaction.response.send_message("Owner only.", ephemeral=True)
        return
    await interaction.response.defer(ephemeral=True, thinking=True)
    sku = discord.Object(id=PREMIUM_SKU_ID)
    if action == "grant":
        # User-subscription SKU assumed; for a guild-subscription SKU pass the guild and EntitlementOwnerType.guild.
        # create_entitlement returns None; the entitlement appears in client.entitlements() afterwards.
        await client.create_entitlement(sku, interaction.user, discord.EntitlementOwnerType.user)
        await interaction.followup.send("Test entitlement created. Reload the Discord client to see it.", ephemeral=True)
        return
    deleted = 0
    async for entitlement in client.entitlements(user=interaction.user, skus=[sku]):
        if entitlement.starts_at is None:  # test entitlements have no dates
            await entitlement.delete()
            deleted += 1
    await interaction.followup.send(f"Deleted {deleted} test entitlement(s). Reload the Discord client to see it.", ephemeral=True)


@client.tree.error
async def on_app_command_error(interaction: discord.Interaction, error: app_commands.AppCommandError) -> None:
    log.exception("command failed", exc_info=error)
    send = interaction.followup.send if interaction.response.is_done() else interaction.response.send_message
    try:
        await send("Something went wrong.", ephemeral=True)
    except discord.HTTPException:
        pass


if __name__ == "__main__":
    token = os.environ.get("DISCORD_TOKEN", "").strip()
    if not token:
        raise SystemExit("DISCORD_TOKEN is not set.")
    client.run(token, root_logger=True)
