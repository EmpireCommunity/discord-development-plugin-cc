---
name: discord-monetization
description: Use when the user wants to monetize a Discord bot or Activity (paid tier, premium plan, selling items, paywalled commands) or is debugging premium features, covering Premium Apps eligibility and payouts, SKUs (durable, consumable, user or guild subscription, portal-only creation, store and SKU links), entitlements (interaction.entitlements, List Entitlements, consuming consumables, ends_at), subscriptions (statuses, upgrades, downgrades), premium buttons (style 6 sku_id, ButtonStyle.Premium, setSKUId, discord.ui.Button sku_id; replaces PREMIUM_REQUIRED), ENTITLEMENT_* and SUBSCRIPTION_* events, test entitlements, Application Test Mode and Activity in-app purchases (getSkus, getEntitlements, startPurchase). Symptoms such as "user paid but is not premium", "test entitlement not showing", "cannot buy the consumable again", "no entitlement events". Not for Nitro checks (premium_type), Social SDK Game Shops (discord-game-integration) or general Activity setup (discord-activities).
---

# Discord monetization (Premium Apps)

## Mental model

Discord sells your premium offerings through its own checkout. Three objects carry the state:

| Object | What it means | Who creates it |
|---|---|---|
| **SKU** | Something for sale: `DURABLE` (2), `CONSUMABLE` (3), `SUBSCRIPTION` (5); `SUBSCRIPTION_GROUP` (6) is system-generated, ignore it. Flags tell user (`USER_SUBSCRIPTION`, `1 << 8`) from guild (`GUILD_SUBSCRIPTION`, `1 << 7`) subscriptions | **You, in the Developer Portal only.** The API can list SKUs, not create them |
| **Entitlement** | "This user (or guild) has access to this SKU". **The source of truth for granting perks** | Discord on purchase; you only for test entitlements |
| **Subscription** | The recurring billing relationship (period, status, renewal SKU) | Discord. Use it for reporting and lifecycle, **never** to decide access |

Your app's job: map SKU **ids** to perks, read entitlements (from interactions, the API, Gateway events or Webhook Events), grant or revoke perks, consume consumables, and prompt purchases with **premium buttons**, store links or, in Activities, `startPurchase`.

## Decision guide

**Which SKU type?**
| Offer | SKU |
|---|---|
| Monthly perks for one person everywhere | User subscription |
| Monthly perks for everyone in one server | Guild subscription (an app offers user **or** guild subscription SKUs, not both at once) |
| Permanent unlock | Durable |
| Use-up item (coins, boost, extra uses) | Consumable; consume it after you record the grant |
| More than 50 items | One consumable "currency" SKU and an in-app ledger (50 SKUs per app, as of 2026-12) |

**Where to read entitlements?**
| Situation | Source |
|---|---|
| Handling a command, button or modal | `interaction.entitlements` (already in the payload, no API call) |
| Background job, web dashboard, Activity backend | `GET /applications/{app.id}/entitlements?user_id=` or `guild_id=` with `exclude_ended=true` |
| Keep a local cache in sync | `ENTITLEMENT_CREATE/UPDATE/DELETE` from the Gateway or Webhook Events |
| Renewal, cancellation, upgrade analytics | `SUBSCRIPTION_*` Gateway events and the Subscription API |
| Inside an Activity client | SDK `getEntitlements()` for UI only, then verify on the backend |

**How to prompt a purchase?**
- Bot or HTTP app: reply with a **premium button** (component style 6, `sku_id` only). It renders the SKU name, price and a shop icon, opens checkout, and sends **no** interaction to your app.
- Anywhere: link to `https://discord.com/application-directory/{app.id}/store` or `.../store/{sku.id}`; in chat these unfurl into cards that open the store or checkout.
- Activity: `discordSdk.commands.startPurchase({ sku_id })` (web only per SDK docs, as of 2026-12).
- Do **not** use interaction response type 10 `PREMIUM_REQUIRED`: deprecated since 2024-06-17 in favor of premium buttons. discord.js marks `sendPremiumRequired()` deprecated; discord.py no longer exposes it.

## Workflow

### 1. Enable monetization (manual, portal)
Team-owned, **verified** app; team owner 18+; team emails verified and 2FA; app uses slash commands or has the Message Content intent approved; Terms of Service and Privacy Policy links set; payouts through Stripe set up by the team owner; Monetization Terms and Developer Policy accepted. As of 2026-12 the docs say Premium Apps is available only to developers in the US, EU and UK. Full checklist and portal steps: `references/setup-and-skus.md`. The plugin MCP tools are named `mcp__plugin_discord-dev_discord__<tool>`; below they appear by short name. `portal_checklist` with `needs: ["monetization"]` lists the manual steps.

### 2. Create and publish SKUs (manual, portal)
Monetization → Manage SKUs → Create SKU. Set name (≤ 80), description (≤ 160), image, price from the preset list, up to 6 benefits (limits as of 2026-12). Publish as **Store and API** or **API only** (API only: buyable only through your own flows, such as an Activity storefront). Unpublish or delete with care: both affect existing subscribers. Then list them with the MCP tool `skus_list` (or `GET /applications/{app.id}/skus`) and store the **ids** in config. For subscriptions use the `type: 5` SKU id.

### 3. Gate features in code
- Write one `hasAccess(entitlements, skuIds)` helper for durable and subscription SKUs (consumables are inventory, not access): an entitlement counts when its `sku_id` matches, `deleted` is false, and `ends_at` is null or in the future (test entitlements have neither `starts_at` nor `ends_at`). For guild SKUs, entitlements carry `guild_id`.
- In handlers, check `interaction.entitlements` first; if missing, reply (ephemerally) with a premium button for the right SKU.
- For consumables: on `ENTITLEMENT_CREATE` (or when you see an unconsumed one), record the grant idempotently by entitlement id, **then** call Consume (`POST .../entitlements/{id}/consume`). Users cannot buy the same consumable again until you consume it.
- Revoke on `ENTITLEMENT_DELETE` (refunds, Discord removals, deleted test entitlements) and when `ends_at` passes.

Examples: `examples/js/premium-bot.ts` and `examples/py/premium_bot.py` (premium gate with premium button, consumable redemption, entitlement and subscription events, an owner-only test-entitlement command).

### 4. Track lifecycle
Event sequences for new, canceled, resumed, upgraded and downgraded subscriptions, plus Webhook Events for HTTP-only apps: `references/entitlements-and-events.md`.

### 5. Test
- **Subscriptions:** test entitlements. Use the plugin MCP tools `skus_list` → `test_entitlement_create` (`owner_type` 1 guild, 2 user; dry run unless `confirm: true`) → reload the Discord client → test → `test_entitlement_delete`. Or REST / library calls.
- **One-time purchases:** **not** test entitlements. Use Application Test Mode in the Discord client (purchases not charged; a payment method must be on file); entitlements get `type` 4 `TEST_MODE_PURCHASE`; repeat consumable purchases are allowed without consuming.
- **Full checkout:** team members see a 100% discount on the app's subscriptions; the live test subscription renews until canceled and its entitlement cannot be deleted.
Details: `references/testing.md`.

## Rules

- **Entitlements decide access; subscriptions never do.** Discord states this on the Subscription resource and events pages.
- **Map perks by SKU `id`, never by name or slug.** SKUs are never truly deleted (deleted SKUs still appear in List SKUs) and purchases must keep mapping to a perk.
- **Verify on the server.** Interaction payloads (after signature verification for HTTP apps, R9) and your backend API calls are trusted; Embedded App SDK data is not (a malicious client can fake it). "Trust the SDK, verify with the API."
- **Consume consumables only after the grant is stored,** and make grants idempotent per entitlement id (events can repeat; webhook deliveries can retry).
- **Handle entitlement events on shard 0.** Events without `guild_id` (entitlements, subscriptions, DMs) go only to shard 0; in multi-process sharding, process them there or use Webhook Events.
- **Keep secrets server-side** (R1 in `discord-app-architecture`) and use the bot token only on your backend for entitlement APIs.
- **Follow the Monetization Terms and the Developer Policy** (related: R14 in `discord-app-architecture`, on handling API data). What may be sold, refunds and pricing rules live in those documents, not in the API docs: fetch https://support.discord.com/hc/articles/5330075836311 and see `discord-security-compliance` for the policy summary.
- **Check the changelog** (R17) before relying on monetization behavior: subscription status values were corrected in the docs on 2026-06-16, and age assurance (2026-09-22) can block some purchases with parent-set spending limits.

## Pitfalls and troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| User bought it but the bot says "not premium" | Checking by SKU name or the `SUBSCRIPTION_GROUP` (type 6) id; stale cache; checking `subscription.status` | Compare `sku_id` against the type 5 (or durable/consumable) SKU id; refetch with `exclude_ended=true` |
| `interaction.entitlements` empty in a server with a guild subscription | Interaction from another guild or a DM; wrong SKU type | Guild entitlements apply only to that guild; check `entitlement.guild_id` |
| Test entitlement does nothing | Client not reloaded; wrong `owner_type`; used for a one-time purchase | Reload the client; 1 = guild, 2 = user; use Application Test Mode for one-time SKUs |
| Cannot delete an entitlement | Only entitlements created with Create Test Entitlement can be deleted | Cancel live test subscriptions in User Settings instead |
| User cannot buy the consumable again | Previous entitlement not consumed | Consume after granting |
| No `ENTITLEMENT_*` events | Process does not own shard 0; HTTP-only app without Webhook Events | Handle on shard 0, or subscribe to Webhook Events |
| Cancellation produced no entitlement event | Expected: cancel only sends `SUBSCRIPTION_UPDATE` (`status` ENDING, `canceled_at`); the entitlement ends later with `ENTITLEMENT_UPDATE` | Keep access until `ends_at` |
| discord.py shows `SubscriptionStatus.ending` for a lapsed subscription | discord.py 2.7.1 and 2.8.0a map `ending = 1`, `inactive = 2`; the API (docs fixed 2026-06-16) uses **INACTIVE = 1, ENDING = 2** | Compare `subscription.status.value` against the documented ints, or avoid status logic |
| Premium button rejected (400) | `custom_id`, `label`, `url` or `emoji` set on a style 6 button, or `sku_id` is not an active SKU of this app | Send only `type`, `style: 6`, `sku_id` |
| Activity purchase works on desktop, not mobile | `startPurchase` is listed for Web only in the SDK reference | Offer the store link or a bot-side premium button on mobile |
| Purchase blocked for some users | Parent-set spending limits under age assurance (2026-09-22) | Expected; show a neutral message |
| `premium_type` always 0 | That is Nitro, not your app; it needs the `identify.premium` scope (approved partners only, 2026-05-05) | Use entitlements for your app's premium |

## References

- `references/setup-and-skus.md`: eligibility checklist, payouts, SKU creation and customization limits, publishing states, store and SKU links, SKU object, types and flags, policy pointers. Read when setting up monetization or designing SKUs.
- `references/entitlements-and-events.md`: entitlement and subscription objects, every endpoint, access-check logic, consumables, Gateway and Webhook Events, lifecycle tables for subscriptions, upgrades and downgrades. Read when implementing or debugging access.
- `references/testing.md`: test entitlements (MCP tools, REST, discord.js, discord.py), Application Test Mode, live test subscriptions, fixtures. Read before testing.
- `references/activities-iap.md`: Embedded App SDK `getSkus`, `getEntitlements`, `startPurchase`, `ENTITLEMENT_CREATE`, `PriceUtils`, storefront design and backend verification. Read when monetizing an Activity.
- `references/library-api.md`: discord.js 14.28 and discord.py 2.x names for SKUs, entitlements, subscriptions, events and premium buttons, with library-specific gotchas. Read when writing code.

## Official docs

Append `.md` to any URL for markdown; `https://docs.discord.com/llms.txt` indexes all pages. The MCP docs tools (`mcp__plugin_discord-dev_discord__search_docs`, `read_doc`, `changelog`) read the same pages. **Fetch the live pages when limits, eligibility or regions matter.**

- https://docs.discord.com/developers/monetization/overview
- https://docs.discord.com/developers/monetization/enabling-monetization
- https://docs.discord.com/developers/monetization/managing-skus
- https://docs.discord.com/developers/monetization/implementing-app-subscriptions
- https://docs.discord.com/developers/monetization/implementing-one-time-purchases
- https://docs.discord.com/developers/monetization/implementing-iap-for-activities
- https://docs.discord.com/developers/resources/sku, https://docs.discord.com/developers/resources/entitlement, https://docs.discord.com/developers/resources/subscription
- https://docs.discord.com/developers/events/gateway-events (Entitlements, Subscriptions), https://docs.discord.com/developers/events/webhook-events
- https://docs.discord.com/developers/components/reference (Button, premium style)
- https://docs.discord.com/developers/developer-tools/embedded-app-sdk (getSkus, getEntitlements, startPurchase)
- https://docs.discord.com/developers/change-log (tags "Premium Apps", "Breaking Change")
