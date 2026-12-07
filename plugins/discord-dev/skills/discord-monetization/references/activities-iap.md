> Verified: 2026-12-07 against discord-api-docs@0a2391b, @discord/embedded-app-sdk 2.5.0 (reference/discord-documentation-repository/embedded-app-sdk).

# In-app purchases in Activities

Sources: https://docs.discord.com/developers/monetization/implementing-iap-for-activities, https://docs.discord.com/developers/developer-tools/embedded-app-sdk (getSkus, getEntitlements, startPurchase, ENTITLEMENT_CREATE), https://docs.discord.com/developers/activities/design-patterns (monetization considerations), SDK source `src/commands/{getSkus,getEntitlements,startPurchase}.ts`, `src/generated/schemas.ts`, `src/schema/events.ts`, `src/utils/PriceUtils.ts`, change log 2024-09-26 (Activities GA with monetization commands). Paraphrased. Activity setup itself (ready, authorize, token exchange, proxy): the `discord-activities` skill.

## 1. Flow

1. Enable monetization and create SKUs as for bots (`setup-and-skus.md`). Publish as **Store and API** (also buyable from the app's store, even when the Activity is closed) or **API only** (buyable only from your in-Activity storefront).
2. Client: list products with `getSkus()`, show owned items with `getEntitlements()`, open checkout with `startPurchase({ sku_id })`.
3. Client: on `ENTITLEMENT_CREATE` (SDK event) or when `startPurchase` resolves, ask your **backend** to refresh.
4. Backend: verify with `GET /applications/{app.id}/entitlements?user_id=...` using the bot token, grant perks, consume consumables.
5. Purchases made from the store while the Activity is closed arrive only through Gateway events, Webhook Events or the next API check; do not rely on the SDK event alone.

## 2. SDK commands (as of 2026-12, SDK 2.5.0)

| Command | Request | Response | Platforms (SDK reference) | Scopes |
|---|---|---|---|---|
| `discordSdk.commands.getSkus()` | none | `{ skus: [{ id, name, type, price: { amount, currency }, application_id, flags, release_date }] }`; SKUs without a price are filtered out | Web, iOS, Android | none |
| `discordSdk.commands.getEntitlements()` | none | `{ entitlements: [{ id, sku_id, application_id, user_id, gift_code_flags, type, ... }] }` for the current user | Web, iOS, Android | none |
| `discordSdk.commands.startPurchase({ sku_id })` | `sku_id` (string), optional `pid` | array of entitlements (or null) | **Web only** (iOS and Android marked unsupported) | none |

Event: `discordSdk.subscribe('ENTITLEMENT_CREATE', handler)` delivers `{ entitlement }`. The SDK reference page still labels this event "coming soon" while the IAP guide shows it in use; treat it as a hint and verify on the backend.

Prices: `PriceUtils.formatPrice(sku.price, locale?)` (exported from `@discord/embedded-app-sdk`, default locale `en-US`) formats the already-localized `amount` and `currency`. `amount` is in the currency's **minor units** (cents for USD); `formatPrice` converts it with the currency's exponent, so never print `amount` directly. Pass the user's locale from `userSettingsGetLocale()` (needs the `identify` scope) if you want local formatting.

## 3. Client sketch

```ts
import { DiscordSDK, PriceUtils } from '@discord/embedded-app-sdk';

const discordSdk = new DiscordSDK(import.meta.env.VITE_DISCORD_CLIENT_ID);
await discordSdk.ready();
// ... authorize + authenticate as in the discord-activities skill ...

const { skus } = await discordSdk.commands.getSkus();
const shop = skus.map((s) => ({ id: s.id, name: s.name, price: PriceUtils.formatPrice(s.price) }));

async function buy(skuId: string) {
	await discordSdk.commands.startPurchase({ sku_id: skuId });
	await fetch('/api/entitlements/refresh', { method: 'POST' }); // backend re-verifies
}

await discordSdk.subscribe('ENTITLEMENT_CREATE', () => {
	void fetch('/api/entitlements/refresh', { method: 'POST' });
});
```

## 4. Backend verification (trust the SDK, verify with the API)

- Anyone can open their own RPC connection and pretend to be Discord to your Activity client, so **SDK data is not proof of purchase**. Data from Discord's HTTP API, called from your backend, is the source of truth.
- Identify the user from **your** session (created after the OAuth2 code exchange), never from a user id the client sends.
- Call List Entitlements with `user_id`, `sku_ids` and `exclude_ended=true` with the bot token, apply the access check from `entitlements-and-events.md`, grant, then consume consumables.
- Route `/api/...` through the Activity proxy URL mapping as usual (see `discord-activities`).

Minimal server-side check (Node 18+, no SDK needed):

```ts
async function userEntitlements(userId: string, skuIds: string[]) {
	const appId = process.env.DISCORD_APPLICATION_ID!;
	const qs = new URLSearchParams({ user_id: userId, sku_ids: skuIds.join(','), exclude_ended: 'true' });
	const res = await fetch(`https://discord.com/api/v10/applications/${appId}/entitlements?${qs}`, {
		headers: { Authorization: `Bot ${process.env.DISCORD_TOKEN}` },
	});
	if (!res.ok) throw new Error(`List Entitlements failed: ${res.status}`);
	return (await res.json()) as Array<{ id: string; sku_id: string; deleted: boolean; ends_at: string | null; consumed?: boolean }>;
}
```

## 5. Design rules

- Map perks by SKU **id**; SKUs are never fully removed, so every sold id must keep a perk.
- Use durable SKUs for permanent unlocks and consumables for one-use items; consume promptly.
- No paywall before people can join or play, especially early, and no "pay to win" over non-paying participants (activities design patterns page).
- `startPurchase` is web-only per the SDK reference: on mobile, hide the buy button or explain where to buy (store link, or a bot premium button).
- Purchases can fail because of parent-set spending limits (age assurance, 2026-09-22); handle a rejected or canceled `startPurchase` without breaking the Activity.
- Reference implementation: the `sdk-playground` example in https://github.com/discord/embedded-app-sdk-examples (client and server, with the verification pattern).
