> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Setup, SKUs and store links

Sources: https://docs.discord.com/developers/monetization/overview, https://docs.discord.com/developers/monetization/enabling-monetization, https://docs.discord.com/developers/monetization/managing-skus, https://docs.discord.com/developers/platform/app-monetization, https://docs.discord.com/developers/resources/sku, change log 2024-06-17 (premium button and store URL schemes), 2024-12-12 (multiple subscription tiers), 2026-09-22 (age assurance). Paraphrased; eligibility, regions and limits change, so **fetch the live pages** before quoting them.

## 1. What can be monetized

- Premium Apps covers **bots** (Gateway or HTTP interactions) and **Activities**. Games using the Social SDK sell through Social Commerce and Game Shops instead (see `discord-game-integration`).
- Two families: recurring monthly **subscriptions** (user or guild) and **one-time purchases** (durable or consumable).
- Discord handles checkout, billing, fraud and receipts; the app grants access. Monetized apps get a store page reachable from the bot's profile and the App Directory.

## 2. Eligibility (as of 2026-12)

| Requirement | Notes |
|---|---|
| App owned by a **team** | Create one on the Teams page and transfer the app; MCP `app_get` shows the owner (team or user) |
| App **verified** | Verification is a separate portal process |
| Team owner at least 18 | |
| Team members' emails verified, 2FA on | |
| Uses slash commands **or** approved for the privileged Message Content intent | |
| Terms of Service URL and Privacy Policy URL on the app | Set them in the portal. They appear on the application object (`terms_of_service_url`, `privacy_policy_url`; MCP `app_get` shows them) but Edit Current Application does not list them as editable |
| No harmful language in name, description, commands or role connection metadata | |
| Payouts configured with a valid payment method | Team owner only, through Stripe |
| Monetization Terms and Developer Policy accepted | https://support.discord.com/hc/articles/5330075836311 and https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy |

- Region: the enabling page says Premium Apps is currently available only to developers in the **United States, European Union and United Kingdom**, with more regions promised later.
- Payouts: a team becomes payout-eligible after **$100** earned, followed by a review. Help Center: https://support-dev.discord.com/hc/articles/17299902720919

## 3. Manual portal steps (the API cannot do these)

1. Enable monetization on the team-owned app (the owner walks through the eligibility checks).
2. Team page → **Payout Settings** → Stripe onboarding (owner only).
3. App → **Monetization → Manage SKUs** → **Create SKU**, choose the type, name it.
4. Customize and price it, then **Publish**.

What the API can do: list SKUs (`GET /applications/{application.id}/skus`, MCP `skus_list`), and create, list and delete test entitlements. Everything else is portal-only (plugin rule: no portal automation).

## 4. SKU types and flags

| `type` | Name | Use |
|---|---|---|
| 2 | `DURABLE` | One-time, permanent |
| 3 | `CONSUMABLE` | One-time, used up; must be consumed before rebuying |
| 5 | `SUBSCRIPTION` | Recurring; **use this id** for entitlements, buttons and tests |
| 6 | `SUBSCRIPTION_GROUP` | Auto-created for every subscription SKU; not used now |

Because of type 6, List SKUs returns **two** SKUs per subscription offering with the same name. Pick the one with `type: 5`.

| Flag | Value | Meaning |
|---|---|---|
| `AVAILABLE` | `1 << 2` (4) | Available for purchase |
| `GUILD_SUBSCRIPTION` | `1 << 7` (128) | Bought by a user, applied to one server; everyone there is entitled |
| `USER_SUBSCRIPTION` | `1 << 8` (256) | Bought by a user for themselves; entitled in every server |

SKU object fields documented: `id`, `type`, `application_id`, `name`, `slug`, `flags`. Responses carry more undocumented keys (`dependent_sku_id`, `access_type`, `features`, `release_date`, `premium`, `manifest_labels`, `show_age_gate`); do not rely on them.

## 5. Limits and customization (as of 2026-12)

- At most **50 SKUs** per app. Over that, sell a consumable in-app currency and track items yourself.
- User subscription SKUs **or** guild subscription SKUs, not both at the same time.
- Multiple subscription tiers of the same type are allowed since 2024-12-12; users upgrade and downgrade between published tiers.
- Prices come from a preset list and are localized to the buyer's currency. Subscriptions charge monthly until canceled. A price change applies only to **new** subscribers.
- SKU name up to 80 characters, description up to 160, an image, and up to 6 benefits (each with a standard or custom emoji, a name up to 80 and a description up to 160). Benefits show on the store page, App Directory and purchase and cancellation flows.

## 6. Publishing states

| Action | Effect |
|---|---|
| New SKU | `Unavailable` until published |
| Publish: **Store and API** | Visible and buyable in the store; buyable through your flows |
| Publish: **API only** | Hidden from the store; per the docs, purchasable only through API calls or the Embedded App SDK (for example an Activity storefront with `startPurchase`). Whether a premium button works for an API-only SKU is not documented: test it |
| **Unpublish** | Removed from sale. Subscriptions stop renewing at period end and stay entitled until then. Past one-time purchases stay entitled. Does not delete |
| **Delete** | Removed in the UI and cannot be republished, but **still returned by List SKUs**. Subscribers are unsubscribed immediately yet stay entitled until period end. Past one-time purchases stay entitled |
| Edit a published SKU | Unpublish first; keep serving existing subscribers until their period ends |

## 7. Store and SKU links (since 2024-06-17)

- Store: `https://discord.com/application-directory/{application.id}/store`
- One SKU: `https://discord.com/application-directory/{application.id}/store/{sku.id}`

In a Discord message they unfurl into a card that opens the store or checkout; in a browser they open the App Directory page. Users can also reach the store from the bot user's profile in a server; only items published to the Store appear there.

## 8. Premium button (component)

- Button `style` **6** with `sku_id`; must **not** have `custom_id`, `label`, `url` or `emoji`.
- Discord renders the shop icon, SKU name and price itself.
- Clicking it opens the purchase flow and sends **no interaction** to your app; learn about the purchase from entitlement events or the next interaction's `entitlements`.
- Usable wherever message components are allowed, for example in a command reply. Not in modals, and not in website Component Embeds (those allow link buttons only).
- Replaces the deprecated `PREMIUM_REQUIRED` (10) interaction response (deprecated 2024-06-17; still functions but may stop being supported).

## 9. Policy and design notes

- What you may sell, refunds and pricing obligations are set by the **Monetization Terms** and the **Developer Policy**, not by the API docs. Fetch them live; `discord-security-compliance` summarizes the policy side.
- Activities design guidance: avoid paywalls before participation, especially early, and avoid paid advantages over non-paying players ("pay to win") (https://docs.discord.com/developers/activities/design-patterns).
- As of 2026-09-22, age assurance may block some purchases through parent-set spending limits (https://support-dev.discord.com/hc/en-us/articles/38338398970263). Treat a failed or abandoned purchase as normal.
