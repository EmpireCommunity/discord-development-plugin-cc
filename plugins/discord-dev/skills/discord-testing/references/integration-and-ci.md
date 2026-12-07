> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Integration testing, test applications and CI

Sources: https://docs.discord.com/developers/quick-start/getting-started (test server, installing to your account), https://docs.discord.com/developers/interactions/application-commands (guild commands update instantly, 200 creates per day per guild, bulk overwrite), https://docs.discord.com/developers/topics/rate-limits (invalid request limit), https://docs.discord.com/developers/resources/entitlement (Create/Delete Test Entitlement), https://docs.discord.com/developers/monetization/implementing-app-subscriptions and https://docs.discord.com/developers/monetization/implementing-one-time-purchases (testing purchases), https://docs.discord.com/developers/topics/oauth2 (bot vs user accounts), https://docs.discord.com/developers/change-log. Paraphrased.

## 1. A separate test application

Create a second application in the Developer Portal (for example "MyBot (dev)"), ideally owned by the same Team, with its own bot token, public key and OAuth2 secret. Reasons:
- Commands registered while testing never reach production users, and the production token never sits on a laptop or in a CI log (R1).
- Portal settings can differ safely: privileged intents toggled on, an Interactions Endpoint URL pointing at a tunnel, Activities URL mappings to a dev server.
- The dev app stays far below review thresholds. As of 2026-12, privileged intents stay self-service below 10,000 users (changelog 2026-06-10), so a test app can enable what it needs; that says nothing about whether production may.

Install it to a **test server nobody else uses** and, for user-installable apps, to your own account, as the getting-started guide recommends. Use a test guild per developer or per CI pipeline when tests mutate state.

Configuration: `.env.example` lists `DISCORD_TOKEN=`, `DISCORD_APPLICATION_ID=`, `DISCORD_PUBLIC_KEY=`, `DISCORD_DEV_GUILD_ID=` with empty values; real values live in `.env` (git-ignored) or the secret store. Add `DISCORD_PROD_APPLICATION_ID=` to the config as well, and make the deploy script compare against it: refuse global deploys when the current app ID is not the production one, and refuse guild test deploys when it is.

## 2. Guild-scoped commands while testing

- Guild commands update instantly; global commands are for release. Register in the test guild from a deploy script (R6): discord.js `rest.put(Routes.applicationGuildCommands(appId, guildId), { body })`; discord.py `tree.copy_global_to(guild=guild)` then `await tree.sync(guild=guild)`. Details: the `discord-interactions` skill.
- A bulk overwrite replaces **all** command types in that scope. Commands that do not exist yet count toward the limit of **200 creates per day per guild** (error `30034` when exceeded; https://docs.discord.com/developers/topics/opcodes-and-status-codes): do not re-register on every test run. Gate registration on the payload snapshot diff (see `test-strategy.md` §4).
- If the same commands are also registered globally on the same app, users see duplicates in that guild. Keep the dev app guild-only, or clear guild commands (`PUT` with `[]`) when done.

## 3. Monetization tests

- **Subscriptions:** create test entitlements with `POST /applications/{application.id}/entitlements` (`sku_id`, `owner_id`, `owner_type` `1` guild or `2` user) and remove them with `DELETE /applications/{application.id}/entitlements/{entitlement.id}`. They have no `starts_at`/`ends_at` and last until deleted; reload the Discord client to see the change. Test both states: entitled and not.
- **One-time purchases:** do **not** use test entitlements. Use Application Test Mode in the client (Developer Mode + Application Test Mode with the app ID); purchases are not charged, and resulting entitlements have `type` `4` (`TEST_MODE_PURCHASE`).
- **Full payment flow:** team members get a 100% discount on the app's own subscription SKUs (live entitlement, renews until cancelled).
- Unit-test entitlement logic offline with fixture payloads, including test entitlements without dates. Details: the `discord-monetization` skill.
- discord.py pitfalls for these tests (2.7.1 and 2.8.0a): `discord.SubscriptionStatus` names 1 and 2 the other way round from the API (library `ending = 1`, `inactive = 2`; API `INACTIVE` 1, `ENDING` 2), so fixtures built from raw API payloads get the wrong enum name: assert on `status.value` or keep access logic on entitlements. `Client.create_entitlement` returns `None`, so a test that creates one must look it up with `client.entitlements(...)` before deleting it.

## 4. Activities

The Embedded App SDK ships `DiscordSDKMock(clientId, guildId, channelId, locationId)` for running the client outside Discord: override command results with `_updateCommandMocks({...})` and fire events with `emitEvent(...)` / `emitReady()`. Use it for UI tests in a normal browser and for unit tests of SDK-calling code. As of 2026-12 the SDK command `getInstanceConnectedParticipants` is renamed `getActivityInstanceConnectedParticipants` (changelog 2026-10-06), and published SDKs have the new name since 2.4.0 (2.4.0-2.5.0 keep the old one as an alias, SDK `main` drops it): require 2.4.0+, check the installed typings and mock the name your SDK version has (the `discord-activities` skill covers feature detection). Test the OAuth2 token exchange server route like any HTTP handler, with the token endpoint stubbed. See the `discord-activities` skill.

## 5. CI

- **Default CI runs layers 1-4 only:** no token, no network. They are deterministic and fast.
- **Secrets:** store the dev app's token, application ID and guild ID as CI secrets (never in the repo, workflow file or logs); expose them only to jobs that need them, and never to builds from untrusted forks.
- **Deploy job:** on the main branch, run the snapshot test; if the payload changed and the change is approved, register to the **dev guild** with the dev app. Production registration is a separate, manually approved step with the production app's secrets.
- **Live smoke tests (optional):** at most a handful of read-only REST calls with the dev token (for example fetch the current application, list guild commands and compare with the snapshot). Use the library's REST client, which queues on rate-limit headers; never retry in a tight loop. Invalid requests (`401`, `403`, and `429` except those with `X-RateLimit-Scope: shared`) count toward an IP-wide limit of 10,000 per 10 minutes (as of 2026-12), after which the IP is temporarily blocked, and shared CI runners share IPs. Details: the `discord-rest-api` skill.
- Do not keep a Gateway bot connected in CI just to run tests. If a smoke test must log in, log in once, assert `ready`, and close the connection.

## 6. What you can only test by hand

A real user must click: slash command UX, autocomplete, component clicks, modals, ephemeral visibility, user-install contexts, mobile layouts. Keep a short checklist per release and run it in the test guild with the dev app. As of 2026-12 string options accept multiline input on clients (changelog 2026-09-11): include a multiline value in manual and unit test inputs.

## 7. What not to do

- **No self-bots or user-account automation to drive tests (R13).** Discord's terms forbid automating standard user accounts outside the OAuth2/bot API (https://docs.discord.com/developers/topics/oauth2, "Bot vs User Accounts"; the Developer Terms and Developer Policy are on support-dev.discord.com). Accounts and apps can be terminated. That rules out scripting a user client, replaying a user token, or browser automation of the Discord client to "click" your buttons. Real clicks come from real people: test handler logic offline (layers 1-4) and click by hand in the test guild.
- **Never test with the production token** or register test commands on the production app.
- **No real API calls in unit tests** and no unbounded live calls in CI (rate limits and the invalid request limit above).
- **No sleeps for timing.** Inject clocks and thresholds.
