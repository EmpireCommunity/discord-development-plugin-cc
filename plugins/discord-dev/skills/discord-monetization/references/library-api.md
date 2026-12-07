> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1 (discord-api-types 0.38.62), discord.py@2.8.0a (and 2.7.1 installed).

# Library API map: discord.js and discord.py

Sources: discord.js `packages/discord.js/src/{structures/Entitlement.js,structures/SKU.js,structures/Subscription.js,managers/EntitlementManager.js,managers/SubscriptionManager.js,structures/ClientApplication.js,structures/BaseInteraction.js,structures/interfaces/InteractionResponses.js,util/Events.js}`, `packages/builders/src/components/button/Button.ts`, `typings/index.d.ts`; discord.py `discord/{sku.py,subscription.py,client.py,interactions.py,enums.py,flags.py,ui/button.py,state.py}`, `docs/api.rst`. REST semantics: `entitlements-and-events.md`.

## 1. Name map

| Concept | discord.js 14.28 | discord.py 2.x |
|---|---|---|
| List SKUs | `client.application.fetchSKUs()` → `Collection<id, SKU>` | `await client.fetch_skus()` → `list[SKU]` (2.4) |
| SKU fields | `id`, `type` (`SKUType`), `applicationId`, `name`, `slug`, `flags` (`SKUFlagsBitField`, flags `SKUFlags.Available`/`GuildSubscription`/`UserSubscription`) | `id`, `type` (`SKUType.durable`/`consumable`/`subscription`/`subscription_group`), `application_id`, `name`, `slug`, `flags` (`SKUFlags.available`/`guild_subscription`/`user_subscription`) |
| List entitlements | `client.application.entitlements.fetch({ user, guild, skus, excludeEnded, excludeDeleted, limit, before, after })` → `Collection` | `async for e in client.entitlements(user=, guild=, skus=, exclude_ended=, exclude_deleted=True, limit=100, before=, after=)` (2.4) |
| One entitlement | `client.application.entitlements.fetch(id)` | `await client.fetch_entitlement(id)` |
| Entitlement fields | `id`, `skuId`, `userId`, `guildId`, `applicationId`, `type` (`EntitlementType`), `deleted`, `consumed`, `startsTimestamp`/`startsAt`, `endsTimestamp`/`endsAt` | `id`, `sku_id`, `user_id`, `guild_id`, `application_id`, `type` (`EntitlementType`), `deleted`, `consumed`, `starts_at`, `ends_at` |
| Helpers | `isActive()` (not deleted and not ended), `isTest()` (no start date), `isUserSubscription()` / `isGuildSubscription()` (by `guildId` only), `fetchUser()`, `guild` | `is_expired()` (False when `ends_at` is None), `user`, `guild`, `created_at` |
| Consume | `entitlement.consume()` or `client.application.entitlements.consume(id)` | `await entitlement.consume()` |
| Create test entitlement | `client.application.entitlements.createTest({ sku, user })` or `{ sku, guild }` → `Entitlement` | `await client.create_entitlement(sku, owner, discord.EntitlementOwnerType.user \| .guild)` → **`None`** |
| Delete test entitlement | `client.application.entitlements.deleteTest(entitlementOrId)` | `await entitlement.delete()` |
| Entitlements on an interaction | `interaction.entitlements` → `Collection<id, Entitlement>` (also cached in `client.application.entitlements`) | `interaction.entitlements` → `list[Entitlement]`; also `interaction.entitlement_sku_ids` |
| Subscriptions | `client.application.subscriptions.fetch({ sku, user })` or `{ sku, subscriptionId }` | `sku.subscriptions(user=..., limit=50)` (async iterator, 2.5), `await sku.fetch_subscription(id)` (2.5) |
| Subscription fields | `id`, `userId`, `skuIds`, `entitlementIds`, `renewalSkuIds`, `currentPeriodStartAt`/`EndAt`, `status` (`SubscriptionStatus`), `canceledAt`, `country` | `id`, `user_id`, `sku_ids`, `entitlement_ids`, `renewal_sku_ids`, `current_period_start`/`end`, `status` (`SubscriptionStatus`), `canceled_at` |
| Events | `Events.EntitlementCreate` (`entitlement`), `EntitlementUpdate` (`old \| null, new`), `EntitlementDelete`, `SubscriptionCreate`, `SubscriptionUpdate` (`old \| null, new`), `SubscriptionDelete` | `on_entitlement_create(e)`, `on_entitlement_update(e)`, `on_entitlement_delete(e)`, `on_subscription_create(s)`, `on_subscription_update(s)`, `on_subscription_delete(s)` |
| Premium button | `new ButtonBuilder().setStyle(ButtonStyle.Premium).setSKUId(skuId)` | `discord.ui.Button(sku_id=sku_id)` (style becomes `ButtonStyle.premium` automatically) |
| PREMIUM_REQUIRED (deprecated) | `interaction.sendPremiumRequired()` emits a deprecation warning | Not exposed (`premium_required = 10` is commented out in `InteractionResponseType`) |

All enums in discord.js come from `discord-api-types/v10`, re-exported by `discord.js` (`SKUType`, `SKUFlags`, `EntitlementType`, `EntitlementOwnerType`, `SubscriptionStatus`, `ButtonStyle`). discord.js 14.28.1 accepts `discord-api-types` `^0.38.58`; version 0.38.62 has `SubscriptionStatus.Inactive = 1`, `Ending = 2` (matching the API). Older 0.38.x releases were not checked and may predate the 2026-06-16 correction, so the example maps raw ints instead of using the enum names.

## 2. Gotchas

**discord.js**
- `client.application` is populated once the client is ready; in handlers use `interaction.client.application`.
- `Entitlement#isActive()` ignores `starts_at`; it only checks `deleted` and `ends_at`. Fine in practice, but add a start check if you schedule future grants.
- `isUserSubscription()` is true for **any** entitlement without a guild, including durables and consumables. Check the SKU type instead when it matters.
- `entitlements.fetch()` caches by default (`cache: true`); pass `excludeEnded: true` for access checks.
- `ButtonBuilder` with `ButtonStyle.Premium` must not get `setLabel`, `setEmoji`, `setCustomId` or `setURL`; the builder validates this at `toJSON()`.
- `sendPremiumRequired()` is deprecated; v15 work on `main` may remove it. Use the premium button.

**discord.py**
- **`SubscriptionStatus` values are swapped** in discord.py 2.7.1 and 2.8.0a (`ending = 1`, `inactive = 2`), while the API sends `INACTIVE = 1`, `ENDING = 2` (docs corrected 2026-06-16). `subscription.status` will name the wrong state. Compare `subscription.status.value` with the documented ints, or avoid status logic (entitlements decide access anyway). Recheck newer releases.
- `create_entitlement` returns `None`, not the entitlement. Find it with `client.entitlements(user=..., skus=[...])` (test entitlements have `starts_at is None`) to delete it later.
- `is_expired()` is `False` when `ends_at` is `None` (ongoing subscriptions and test entitlements), and it does not look at `deleted`; check both.
- `discord.ui.Button(sku_id=...)` raises `TypeError` if combined with `custom_id` or `url`, but does **not** stop you passing `label` or `emoji`, which the API rejects for premium buttons. Pass only `sku_id`.
- A view holding only a premium button can use `timeout=None`; premium buttons never produce interactions, so no callback is needed.
- Entitlement and subscription events come only on shard 0; with `AutoShardedClient` in one process that is automatic, but with one process per shard only the process running shard 0 sees them.

## 3. Raw API (no library or HTTP-only apps)

- `@discordjs/core` (2.x) exposes them on `api.monetization`: `getSKUs`, `getEntitlements`, `createTestEntitlement`, `deleteTestEntitlement`, `consumeEntitlement`, `getSKUSubscriptions` (see the `discord-js` skill). Check the installed typings before use.
- Otherwise call the REST routes in `entitlements-and-events.md` §3 with `Authorization: Bot <token>` and API v10 (R15).
- For an HTTP-only app, `entitlements` arrive in every interaction payload, and `ENTITLEMENT_*` can be received as Webhook Events (see `discord-webhooks-and-events`).
