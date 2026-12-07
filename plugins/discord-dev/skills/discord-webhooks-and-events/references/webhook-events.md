> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Webhook Events: receiver reference

Sources: https://docs.discord.com/developers/events/webhook-events, https://docs.discord.com/developers/platform/webhooks, https://docs.discord.com/developers/resources/application (event webhook fields, Edit Current Application), https://docs.discord.com/developers/interactions/overview (signature validation), https://docs.discord.com/developers/discord-social-sdk/development-guides/unlinking-accounts, https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-with-discord (Out-of-Band Revocation), https://docs.discord.com/developers/discord-social-sdk/how-to/integrate-moderation, https://docs.discord.com/developers/change-log. Paraphrased. The event list grows: **fetch `https://docs.discord.com/developers/events/webhook-events.md`** before claiming an event does or does not exist.

## Contents
1. What they are, compared with Gateway events and interactions
2. Setting up the endpoint
3. Configuring by API
4. Signature verification
5. Payload envelope
6. Event types and data
7. Delivery: acknowledgement, retries, disabling
8. Design rules for the handler
9. Library support

## 1. What they are

Webhook Events (also called outgoing webhooks or event webhooks) are signed HTTP `POST`s that Discord sends to **your app's Webhook Events URL** when app-level things happen: authorization, deauthorization, entitlements, Social SDK messages. They are unrelated to incoming webhooks (which post into channels) except for the name.

| | Webhook Events | Gateway events | HTTP interactions |
|---|---|---|---|
| Transport | HTTPS POST to the Webhook Events URL | WebSocket the bot keeps open | HTTPS POST to the Interactions Endpoint URL |
| Needs a bot user / token to receive | No | Yes | No |
| Latency / order | Not realtime, order not guaranteed | Realtime, ordered per shard | Realtime |
| PING | `type: 0`, reply **204** with empty body | n/a | `type: 1`, reply 200 with `{"type":1}` |
| Your response | 204, empty body, within 3 s | none | An interaction response within 3 s |
| Signature | Ed25519, same headers and algorithm | n/a (authenticated socket) | Ed25519 |
| Events | The list in section 6 only | Everything allowed by your intents | Commands, components, modals, autocomplete |

`APPLICATION_AUTHORIZED` and `APPLICATION_DEAUTHORIZED` exist **only** as Webhook Events; no Gateway event tells you a user installed or removed a user-installable app. Entitlement events exist on both (Gateway `ENTITLEMENT_*` needs a connected bot). Interactions endpoint details: the `discord-interactions` skill.

## 2. Setting up the endpoint

Order matters, because Discord validates the URL when you save it:
1. Deploy a public HTTPS endpoint that verifies signatures (401 on failure) and answers PING with 204.
2. Developer Portal → your app → **Webhooks** page → Endpoint URL → paste the URL.
3. Turn on Events and tick the event types.
4. Save. If validation passes, events start arriving.

Discord also runs **routine security checks** against the URL afterwards, including deliberately invalid signatures. If your endpoint accepts one, Discord removes the URL and notifies you by email and system DM.

You do not need a Webhook Events URL if Gateway events already cover what you need.

## 3. Configuring by API

`PATCH /applications/@me` (Edit Current Application, bot token) accepts:
| Field | Values |
|---|---|
| `event_webhooks_url` | The endpoint URL |
| `event_webhooks_status` | `1` disable, `2` enable |
| `event_webhooks_types` | Array of event type strings, for example `["APPLICATION_AUTHORIZED","APPLICATION_DEAUTHORIZED"]` |

`GET /applications/@me` returns the same fields. `event_webhooks_status` reads `1` DISABLED (default), `2` ENABLED, or `3` DISABLED_BY_DISCORD (usually due to inactivity, per the docs; fix the endpoint, then set it back to `2`).

Library support: discord.js `client.application.edit({ eventWebhooksURL, eventWebhooksStatus, eventWebhooksTypes })` with `ApplicationWebhookEventStatus` and `ApplicationWebhookEventType` enums, and `ClientApplication#eventWebhooksURL/Status/Types` after `fetch()`. discord.py 2.8's `AppInfo.edit()` has **no** event webhook parameters: send a raw `PATCH /applications/@me`.

## 4. Signature verification

Identical to HTTP interactions:
- Headers `X-Signature-Ed25519` (hex signature) and `X-Signature-Timestamp`.
- Message = `timestamp` + **raw** request body bytes. Verify with the app's **Public Key** (hex, General Information page; `verify_key` on the application object).
- On failure or missing headers: **401**. Verify **before** parsing JSON and before answering PING.

Implementations:
| Runtime | How |
|---|---|
| Node.js | `node:crypto`: import the key as JWK `{ kty: 'OKP', crv: 'Ed25519', x: <base64url of the 32 key bytes> }` with `createPublicKey`, then `crypto.verify(null, message, key, signature)`. No dependency. See `examples/js/webhook-events-receiver.ts` |
| Workers / Deno / Bun | WebCrypto `Ed25519` (see the `discord-interactions` skill's Worker example) |
| Python | PyNaCl `VerifyKey(bytes.fromhex(key)).verify(message, bytes.fromhex(sig))`, raising `BadSignatureError`. See `examples/py/webhook_events_receiver.py` |

Common mistakes: parsing then re-serializing JSON before verifying (bytes change), using the client secret or bot token instead of the Public Key, frameworks that consume the body stream before you can read it raw, returning 200/500 instead of 401 on a bad signature. The docs define no timestamp freshness window.

## 5. Payload envelope

Outer object:
| Field | Notes |
|---|---|
| `version` | Currently always `1` |
| `application_id` | Your app's id. Reject or log payloads for another id if one endpoint serves several apps (each has its own Public Key) |
| `type` | `0` PING, `1` event |
| `event?` | Present for type 1 |

`event` object:
| Field | Notes |
|---|---|
| `type` | Event type string (section 6) |
| `timestamp` | ISO 8601 time the event happened |
| `data?` | Event-specific object |

There is **no event id** in the envelope.

## 6. Event types and data (as of 2026-12)

| `event.type` | When | `data` |
|---|---|---|
| `APPLICATION_AUTHORIZED` | The app is added to a server or to a user's account | `integration_type?` (`0` guild install, `1` user install), `user`, `scopes` (array), `guild?` (guild installs) |
| `APPLICATION_DEAUTHORIZED` | A user deauthorizes the app | `user` |
| `ENTITLEMENT_CREATE` | A user buys or is granted one of your SKUs | Entitlement object |
| `ENTITLEMENT_UPDATE` | An entitlement changes (for subscriptions: when it ends) | Entitlement object |
| `ENTITLEMENT_DELETE` | An entitlement is deleted | Entitlement object (`deleted: true`) |
| `QUEST_USER_ENROLLMENT` | A user joins a Quest | **Cannot be received by apps**; listed only because it appears on the Webhooks settings page |
| `LOBBY_MESSAGE_CREATE` | Message created in a Social SDK lobby | Lobby message object |
| `LOBBY_MESSAGE_UPDATE` | Lobby message edited | Lobby message object plus edit fields (`edited_timestamp`, `timestamp`) |
| `LOBBY_MESSAGE_DELETE` | Lobby message deleted | `id`, `lobby_id` |
| `GAME_DIRECT_MESSAGE_CREATE` | DM created while at least one participant has an active Social SDK session | Message object (with `channel`, `lobby_id?`) or SDK DM message object |
| `GAME_DIRECT_MESSAGE_UPDATE` | Such a DM is edited | Same |
| `GAME_DIRECT_MESSAGE_DELETE` | Such a DM is deleted | Same |

Social SDK message objects:
- **Lobby message**: `id`, `type`, `content`, `lobby_id`, `channel_id`, `author`, `metadata?` (key-value pairs), `flags`, `application_id?` (only during active SDK sessions). Also used for Linked Channel messages.
- **Message object** in SDK contexts: the normal message object plus `lobby_id?` (Linked Channel messages) and `channel` (with recipient info).
- **SDK DM message**: messages between two provisional accounts that exist only in-game: `id`, `type`, `content`, `author`, `flags`, `application_id`, `channel`, `activity?`, `application?`.

Not documented as events, so do not promise them: quest completion (the platform overview page mentions it, but the events page lists only `QUEST_USER_ENROLLMENT`, which is unavailable), subscription events, guild events.

### How each is used
- **User-installable apps**: `APPLICATION_AUTHORIZED` with `integration_type: 1` is the only signal that someone installed the app to their account. Use it for onboarding or analytics; do not DM users from it without consent.
- **Guild installs without a Gateway** (HTTP-only apps): `APPLICATION_AUTHORIZED` with `integration_type: 0` and `guild` tells you which server added the app.
- **OAuth2 apps and Linked Roles**: `APPLICATION_DEAUTHORIZED` means stored tokens for that user are dead. Delete them and the user's data you no longer have a basis to keep.
- **Social SDK games**: `APPLICATION_DEAUTHORIZED` is the **only out-of-game signal** that a link changed. Every trigger (token revocation via `/oauth2/token/revoke` or `Client::RevokeToken`, removal from Authorized Apps, the unmerge endpoints, a Discord account ban) unmerges the account back to a provisional one and invalidates the user's tokens. Treat it like an in-game unlink; also treat `invalid_grant` on refresh as equivalent if the webhook was missed.
- **Monetization**: `ENTITLEMENT_*` let an HTTP-only app track purchases without a Gateway connection. Upsert by entitlement id. Concepts and SKU flows: the `discord-monetization` skill (planned).
- **Social SDK moderation**: subscribe to `GAME_DIRECT_MESSAGE_CREATE/UPDATE` and `LOBBY_MESSAGE_CREATE/UPDATE`, evaluate the content, then attach results with the moderation-metadata endpoints (for DMs, `PUT /partner-sdk/dms/{user_id_1}/{user_id_2}/messages/{message_id}/moderation-metadata`). Metadata-only updates do **not** fire webhook events.

### Recent changes (as of 2026-12)
- 2026-11-19 (breaking, Social SDK): permanently revoking a game's authorization now also removes the game relationships that cannot move to the new provisional account. Unlink/relink flows triggered by `APPLICATION_DEAUTHORIZED` must not assume game friends stay on the Discord account. https://docs.discord.com/developers/change-log
- 2026-09-17: new Unlinking Accounts guide: always revoke tokens when unlinking, and handle out-of-band unlinks through `APPLICATION_DEAUTHORIZED`. https://docs.discord.com/developers/discord-social-sdk/development-guides/unlinking-accounts
- 2026-05-22: account-linking failure modes documented (ban-driven unmerge, out-of-band revocation; `invalid_grant` on refresh is equivalent to receiving the webhook).
- 2026-02-20: server-side moderation endpoints that combine with the `GAME_DIRECT_MESSAGE_*` and `LOBBY_MESSAGE_*` events.
- Older milestones for context: Webhook Events launched 2024-10-25 with three events; `APPLICATION_DEAUTHORIZED` added 2025-06-05 (Social SDK 1.3).

## 7. Delivery

- Answer every event with **204 and an empty body within 3 seconds**.
- No answer: Discord retries several times with exponential backoff for **up to 10 minutes**.
- Failing too often: Discord stops sending events and emails you. Check `event_webhooks_status` with `GET /applications/@me`: `3` (DISABLED_BY_DISCORD) means Discord turned delivery off; the docs give inactivity as the usual reason.
- Failing the signature checks: the URL is removed (section 2).

## 8. Design rules for the handler

1. Verify, persist, acknowledge, then work. Discord retries only events you did not answer, so before the 204 durably store the raw event (insert into a table or a queue; fast), then answer 204, then process it from the store. An in-memory hand-off (`setImmediate`, `asyncio.create_task`, `ctx.waitUntil` on Workers) loses the event on a crash or redeploy; for `ENTITLEMENT_*` that is a lost purchase. Reconcile with List Entitlements periodically.
2. **Idempotent processing.** Retries cause duplicates and order is not guaranteed. Prefer effects that are upserts (entitlements by `id`, users by `user.id`). A derived dedupe key (type + timestamp + data id or user id) is a heuristic: the docs do not promise that a retry keeps the same `timestamp`.
3. Do not trust ordering: an `ENTITLEMENT_UPDATE` may arrive before its `ENTITLEMENT_CREATE`. When in doubt, re-read the state through the API (List Entitlements).
4. Ignore unknown `event.type` values with a 204; new types appear over time.
5. Return 401 only for signature failures. Return 204 for valid but unwanted events, so Discord does not count them as failures.
6. Keep the Public Key in configuration (`DISCORD_PUBLIC_KEY`). The receiver does not need the bot token unless it calls the API.
7. Treat `user` and message content as personal data (retention, deletion on deauthorization); see `discord-security-compliance`.

## 9. Library support

- Neither discord.js nor discord.py ships a Webhook Events receiver. Use any HTTP server (examples use `node:http` and aiohttp).
- Types: `discord-api-types` (a discord.js dependency; checked in the 0.38.62 copy installed with discord.js 14.28.1, so check your own `node_modules` for newer versions) exports `APIWebhookEvent`, `ApplicationWebhookType`, `ApplicationWebhookEventType`, `APIWebhookEventApplicationAuthorizedData`, and the entitlement data types, but **not** the `LOBBY_MESSAGE_*` or `GAME_DIRECT_MESSAGE_*` events. Keep `event.type` typed as `string` if you handle Social SDK events.
- discord.py has no models for these payloads: work with the parsed JSON dicts.
