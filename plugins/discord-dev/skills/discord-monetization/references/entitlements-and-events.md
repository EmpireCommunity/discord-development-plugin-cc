> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Entitlements, subscriptions and events

Sources: https://docs.discord.com/developers/resources/entitlement, https://docs.discord.com/developers/resources/subscription, https://docs.discord.com/developers/monetization/implementing-app-subscriptions, https://docs.discord.com/developers/monetization/implementing-one-time-purchases, https://docs.discord.com/developers/events/gateway-events (Entitlements, Subscriptions), https://docs.discord.com/developers/events/gateway (sharding: events without `guild_id`), https://docs.discord.com/developers/events/webhook-events, https://docs.discord.com/developers/interactions/receiving-and-responding (`entitlements` field, callback type 10), change log 2024-08-28 / 2024-10-07 / 2024-11-05 (entitlement migration), 2024-10-25 (Webhook Events), 2026-06-16 (subscription status fix). Paraphrased.

## 1. Entitlement object

| Field | Notes |
|---|---|
| `id` | Use as the idempotency key for grants |
| `sku_id` | Map perks by this |
| `application_id` | |
| `user_id?` | The entitled user (the purchaser for user SKUs and one-time purchases) |
| `guild_id?` | Present for guild subscriptions: everyone in that guild is entitled |
| `type` | See below; do **not** gate on it |
| `deleted` | `true` after refunds, Discord removals or test deletion |
| `starts_at` | `?ISO8601`; null for test entitlements |
| `ends_at` | `?ISO8601`; **null while a subscription is ongoing**, set when it ends; null for test entitlements |
| `consumed?` | Consumables: whether you consumed it |

Payloads also carry undocumented keys (`promotion_id`, `gift_code_flags`, `subscription_id`). Do not depend on them.

Types: 1 `PURCHASE`, 2 `PREMIUM_SUBSCRIPTION` (Nitro), 3 `DEVELOPER_GIFT`, 4 `TEST_MODE_PURCHASE`, 5 `FREE_PURCHASE`, 6 `USER_GIFT`, 7 `PREMIUM_PURCHASE` (claimed free by a Nitro subscriber), 8 `APPLICATION_SUBSCRIPTION`. Since the 2024 migration, Discord-managed subscription entitlements arrive as type 1 `PURCHASE`, not 8. Gifts and Nitro claims are valid purchases too, which is why access checks use `sku_id` and dates, not `type`.

## 2. Access check (write once, reuse)

```text
active(e, now) = !e.deleted
                 && (e.starts_at == null || e.starts_at <= now)
                 && (e.ends_at   == null || e.ends_at   >  now)

hasPerk(entitlements, skuIds) = any e in entitlements
                                where e.sku_id in skuIds and active(e, now)
                                and not (SKU is CONSUMABLE)     // consumables are inventory, not access
```

- Guild subscription: match `e.guild_id == interaction.guild_id` as well; a guild entitlement does not apply in other guilds or DMs.
- Consumables: an entitlement with `consumed == false` is an item waiting to be granted. Grant it in your own store (keyed by entitlement id), then consume it.
- Durables: permanent unless `deleted` (refund).

## 3. Endpoints (base `https://discord.com/api/v10`, bot token)

| Endpoint | Purpose |
|---|---|
| `GET /applications/{application.id}/skus` | List SKUs (two per subscription: type 5 and 6) |
| `GET /applications/{application.id}/entitlements` | List entitlements, active and expired. Query: `user_id`, `guild_id`, `sku_ids` (comma-separated), `before`, `after`, `limit` (1-100, default 100), `exclude_ended` (default false), `exclude_deleted` (default true) |
| `GET /applications/{application.id}/entitlements/{entitlement.id}` | One entitlement |
| `POST /applications/{application.id}/entitlements/{entitlement.id}/consume` | Mark a consumable consumed; `204` |
| `POST /applications/{application.id}/entitlements` | Create a **test** entitlement: `sku_id`, `owner_id`, `owner_type` (1 guild, 2 user). Returns a partial entitlement without `starts_at`, `ends_at`, `subscription_id` |
| `DELETE /applications/{application.id}/entitlements/{entitlement.id}` | Delete a **test** entitlement; `204` |
| `GET /skus/{sku.id}/subscriptions` | List subscriptions for a SKU. Query: `before`, `after`, `limit` (1-100, default 50), `user_id` (required except for OAuth queries) |
| `GET /skus/{sku.id}/subscriptions/{subscription.id}` | One subscription |

Typical background check: `GET .../entitlements?user_id={id}&sku_ids={a},{b}&exclude_ended=true`.

## 4. Entitlements on interactions

Every interaction carries `entitlements`: the invoking user's entitlements for this app, including the current guild's guild-subscription entitlements. Read them instead of calling the API in hot paths. (Response type 10 `PREMIUM_REQUIRED` is deprecated; answer with a premium button.)

## 5. Events

### Gateway

| Event | When |
|---|---|
| `ENTITLEMENT_CREATE` | A purchase or grant creates an entitlement (subscriptions: when the user is granted it, with `ends_at` null) |
| `ENTITLEMENT_UPDATE` | For subscription entitlements, **only when the subscription ends**, carrying `ends_at` |
| `ENTITLEMENT_DELETE` | Rare: Discord refunded a subscription, removed an entitlement with internal tooling, or a test entitlement was deleted. Expiry does **not** delete |
| `SUBSCRIPTION_CREATE` | Subscription created; `status` 0 if the entitlement already exists, 1 if not yet. Grant nothing until the entitlement exists |
| `SUBSCRIPTION_UPDATE` | Entitlement granted, renewed (period timestamps), tier change, canceled, ended (processed asynchronously), resumed |
| `SUBSCRIPTION_DELETE` | Very rare |

- No intent is needed for these events (they are not in any intent group).
- They have no `guild_id`, so with sharding they arrive **only on shard 0**.
- Renewals produce no entitlement event (since the 2024 migration). Use `SUBSCRIPTION_UPDATE` or the Subscription API if you need renewal data.

### Webhook Events (HTTP, no Gateway)

As of 2026-12 the Webhook Events page lists `ENTITLEMENT_CREATE`, `ENTITLEMENT_UPDATE` and `ENTITLEMENT_DELETE`, each with an entitlement object as `data`. The original 2024-10-25 announcement listed only `ENTITLEMENT_CREATE`; confirm on the live page. There are **no** `SUBSCRIPTION_*` Webhook Events. Configuration, signature verification and retries: the `discord-webhooks-and-events` skill.

## 6. Subscription object and statuses

Fields: `id`, `user_id`, `sku_ids`, `entitlement_ids`, `renewal_sku_ids` (nullable; the SKU(s) at next renewal, added 2024-12-12), `current_period_start`, `current_period_end`, `status`, `canceled_at` (nullable), `country?` (only with a private OAuth scope). The subscription's start is encoded in its snowflake id.

| Status | Value | Meaning |
|---|---|---|
| `ACTIVE` | 0 | Active and set to renew |
| `INACTIVE` | **1** | Not active, not charged |
| `ENDING` | **2** | Active but will not renew |

As of 2026-12: the docs had `INACTIVE` and `ENDING` swapped until the 2026-06-16 fix; the API always returned 1 = INACTIVE, 2 = ENDING. A subscription can be ACTIVE outside its period (payment retries) or INACTIVE inside it (refund, chargeback). Never grant perks from `status`.

## 7. Lifecycle sequences

| Scenario | Events (in order) | Access |
|---|---|---|
| New subscription | `SUBSCRIPTION_CREATE` (0 or 1) → `ENTITLEMENT_CREATE` → `SUBSCRIPTION_UPDATE` (`entitlement_ids`, `renewal_sku_ids`, status 0) | From `ENTITLEMENT_CREATE` |
| Renewal | `SUBSCRIPTION_UPDATE` (new period timestamps) | Unchanged |
| Cancel | `SUBSCRIPTION_UPDATE` (status 2 ENDING, `canceled_at` set); no entitlement event | Keep until period end |
| Resume before period end | `SUBSCRIPTION_UPDATE` (status 0, `canceled_at` null) | Unchanged |
| Lapse at period end | `ENTITLEMENT_UPDATE` (`ends_at` set) → `SUBSCRIPTION_UPDATE` (status 1, asynchronous) | Ends at `ends_at` |
| Upgrade (same or higher price) | `ENTITLEMENT_UPDATE` (old tier ends now) → `ENTITLEMENT_CREATE` (new tier) → `SUBSCRIPTION_UPDATE` (new `sku_ids`, `entitlement_ids`, period). User pays the difference; period restarts | Switch tier immediately |
| Downgrade | `SUBSCRIPTION_UPDATE` (`renewal_sku_ids` = lower tier) now; at period end `ENTITLEMENT_UPDATE` → `ENTITLEMENT_CREATE` → `SUBSCRIPTION_UPDATE` | Higher tier until period end |
| Refund | `ENTITLEMENT_DELETE` | Revoke |
| Durable purchase | `ENTITLEMENT_CREATE`; possibly `ENTITLEMENT_DELETE` if revoked | Permanent |
| Consumable purchase | `ENTITLEMENT_CREATE` (`consumed: false`) → you grant → you consume | Inventory, not access |

Discord notes these tables are not exhaustive. Design handlers to be order-independent: on any event, refetch the user's (or guild's) entitlements and recompute.

## 8. Consumables

- A user can hold only **one unconsumed** entitlement per consumable SKU; they cannot buy it again until you consume it. (Application Test Mode allows repeats without consuming.)
- Process the purchase and consume **as soon as possible** after `ENTITLEMENT_CREATE`.
- Safe order: insert grant row keyed by entitlement id (unique constraint) → credit items → consume. On restart, list unconsumed entitlements for that SKU and finish any that were credited but not consumed.
- Consuming sets `consumed: true`; the entitlement remains in List Entitlements.

## 9. Storage pattern

Keep a table `entitlements(id PK, sku_id, user_id, guild_id, starts_at, ends_at, deleted, consumed, updated_at)` upserted from every event and from periodic reconciliation (`List Entitlements` with `after` pagination). Compute access from it. Reconcile on startup and on a schedule, because Gateway events can be missed during downtime and Webhook Events stop after repeated failures.
