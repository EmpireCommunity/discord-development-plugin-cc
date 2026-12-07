> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Testing monetization

Sources: https://docs.discord.com/developers/monetization/implementing-app-subscriptions (Testing), https://docs.discord.com/developers/monetization/implementing-one-time-purchases (Application Test Mode), https://docs.discord.com/developers/monetization/implementing-iap-for-activities (Testing), https://docs.discord.com/developers/resources/entitlement (Create/Delete Test Entitlement), the plugin's MCP server (`mcp/discord/lib/app-tools.mjs`), discord.js `EntitlementManager`, discord.py `Client.create_entitlement`, `Entitlement.delete`. Paraphrased. General test strategy: the `discord-testing` skill.

## 1. Which method for which SKU

| SKU | Method | Payment flow exercised? |
|---|---|---|
| Subscription (user or guild) | **Test entitlements** | No; toggles access only |
| Subscription | **Live purchase by a team member** (100% discount) | Yes, including renewals |
| Durable or consumable | **Application Test Mode** (never test entitlements, the docs say so explicitly) | Yes, no charge |

## 2. Test entitlements

Properties: valid until deleted, no `starts_at`/`ends_at`/`subscription_id`; reload the Discord client after creating or deleting one to see the change; only entitlements created this way can be deleted.

**With the plugin MCP tools** (need the `bot_token` plugin option; writes are dry runs unless `confirm: true`):
1. `skus_list`: find the SKU id (for subscriptions, the `type` 5 one).
2. `test_entitlement_create` with `sku_id`, `owner_id` (a user id or a guild id) and `owner_type` (`1` guild, `2` user). Run once as a dry run, show the request to the user, then run with `confirm: true`. Note the returned entitlement id.
3. Reload the Discord client and test both states (entitled, not entitled).
4. `test_entitlement_delete` with `entitlement_id` (dry run shows it first), then `confirm: true`.

**With REST:** `POST /applications/{application.id}/entitlements` with JSON `{"sku_id": "...", "owner_id": "...", "owner_type": 2}`; `DELETE /applications/{application.id}/entitlements/{entitlement.id}`.

**discord.js 14.28:**
```ts
const ent = await client.application!.entitlements.createTest({ sku: skuId, user: userId }); // or { sku, guild }
await client.application!.entitlements.deleteTest(ent); // or an entitlement id
```
`createTest` throws if both or neither of `user` and `guild` are given.

**discord.py 2.x:**
```py
await client.create_entitlement(discord.Object(id=sku_id), discord.Object(id=user_id), discord.EntitlementOwnerType.user)
# create_entitlement returns None: find the new entitlement to delete it later.
async for ent in client.entitlements(user=discord.Object(id=user_id), skus=[discord.Object(id=sku_id)]):
    if ent.starts_at is None:  # test entitlements have no dates
        await ent.delete()
```

## 3. Application Test Mode (one-time purchases)

1. Have a payment method on file in User Settings → Billing (it will not be charged).
2. User Settings → Advanced: turn on **Developer Mode** and **Application Test Mode**, enter the application id.
3. An orange bar with the app name appears. Open the app's **Store page** and buy; the docs say the "Go To SKU" button does not work in test mode.
4. Resulting entitlements have `type` 4 `TEST_MODE_PURCHASE`. Consumables can be bought repeatedly without consuming in this mode, so also test the "not yet consumed" path explicitly in code.

## 4. Live subscription by a team member

Team members of the app see a 100% discount at checkout for its subscriptions. The result is a real subscription that renews until canceled; canceling keeps the entitlement until `current_period_end`. Use this to observe the real `SUBSCRIPTION_*` and `ENTITLEMENT_*` sequence. These entitlements cannot be deleted through the API.

## 5. Activities

Follow the same rules: test entitlements for subscriptions, Application Test Mode for one-time items, then confirm the backend granted the right perks. `startPurchase` is web-only per the SDK reference, so test checkout in the browser or desktop client.

## 6. Offline and CI tests

- Keep fixture entitlement payloads for: active subscription (`ends_at` null), ended subscription (`ends_at` in the past), test entitlement (no dates), deleted (refund), guild entitlement (`guild_id` set), unconsumed and consumed consumables, and `type` 4.
- Unit-test the access helper and the consumable grant path (idempotency by entitlement id: deliver the same `ENTITLEMENT_CREATE` twice).
- Never run `test_entitlement_create` or live purchases from CI against a production app.
