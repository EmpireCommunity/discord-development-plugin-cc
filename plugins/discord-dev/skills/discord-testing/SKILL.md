---
name: discord-testing
description: Use when the user wants to test a Discord bot or app offline or in a dev setup, in discord.js (TypeScript) or discord.py, e.g. "unit test my discord bot", "mock ChatInputCommandInteraction", "fake discord.Interaction in pytest", "test reply / deferReply / editReply", "pytest-asyncio with discord.py", "node:test, vitest or jest", "test my messageCreate / on_message handler", "snapshot my command definitions", "test my interactions endpoint signature / PING / 401", "test guild", "dev bot vs prod bot", "test entitlements", "bot tests in CI", "my tests hit the real API", "automate a user account to test". Covers typed fakes, the 3 s defer path, payload snapshots, signed Ed25519 contract tests, a separate test app and guild, and CI secrets. Not for hosting or deploy pipelines (discord-deploy-and-scale), port parity checks (discord-stack-migration), building the endpoint (discord-interactions) or Activity setup (discord-activities).
---

# Testing Discord bots and apps

## Mental model

Almost everything a Discord app does can be tested **offline**: Discord is only the transport that delivers an interaction payload and receives a response. Split the app so that each decision lives in a layer that needs as little of Discord as possible:

```
 5. Integration / E2E     separate TEST application + test guild, human clicks      (few, manual)
 4. HTTP contract tests   signed requests with a local Ed25519 key pair              (one suite per endpoint)
 3. Payload snapshots     builder.toJSON() / tree payload vs committed JSON          (one per app)
 2. Handler tests         handler + typed fake interaction + injected services       (many)
 1. Pure logic            custom_id codec, permission bits, parsing, formatting      (most)
```

Layers 1-4 need no token, no network and no Gateway, so they run on every commit. Layer 5 uses a dedicated test application, never the production one.

## Decision guide

| Question | Answer |
|---|---|
| Where does this logic belong? | If it does not need the interaction object, extract it to a pure function (layer 1). |
| How to test a command or button handler? | Have the handler depend on a **narrow interface** with only what it uses; pass a typed fake (layer 2). Do not construct library classes or monkey-patch them. |
| How to prove the 3 s rule? | Fake the slow service so it asserts the interaction was already deferred when it is called. Inject the defer threshold instead of sleeping. |
| Did a refactor change a command? | Snapshot test of the registered payloads (layer 3); register only when it differs. |
| HTTP-only app? | Contract tests with real signatures from a generated key pair (layer 4): PING→PONG, bad signature→401, slow→type 5 + edit. |
| Need real Discord behavior (permissions, intents, UI)? | Test application + test guild + guild-scoped commands, clicked by a person (layer 5). |
| Monetization? | Test entitlements (subscriptions) or Application Test Mode (one-time purchases); see `references/integration-and-ci.md` §3. |
| Activities? | `DiscordSDKMock` from the Embedded App SDK; see the `discord-activities` skill. |
| Runner? | TS: `node:test` (no dependency), vitest or jest (same patterns). Python: `pytest` + `pytest-asyncio` (`@pytest.mark.asyncio`; check the installed plugin version before configuring modes). |

## Workflow

### 1. Extract pure logic
Move `custom_id` building/parsing, permission math (`BigInt` / `int` bitfields), input parsing and formatting into functions with no library types in their signatures. Test edge cases: malformed or old-version `custom_id` values, limits, empty and multiline strings. Keep fixtures current with recent platform changes (as of 2026-12: obfuscated channels carry the `CHANNEL_OBFUSCATED` flag, changelog 2026-11-16; pinning requires `PIN_MESSAGES` since 2026-02-23). Details: `references/test-strategy.md` §2.

### 2. Put a seam in every handler
- **discord.js (TS):** declare an interface with only the members used (for example `user.id`, `options.getString(name, true)`, `reply`, `deferReply`, `editReply`) typed with `InteractionReplyOptions` and friends, and type the handler parameter with it. Add `const asX = (i: ChatInputCommandInteraction): X => i;` so the compiler proves the real class still fits. Pass services (store, clock, HTTP clients) as a `deps` argument.
- **discord.py:** keep the command in a Cog that receives its services in `__init__`. The callback may only touch `interaction.user`, `interaction.response.*` and `interaction.edit_original_response`, which a small fake can provide.
- **Gateway event handlers and prefix commands** (`messageCreate` / `on_message`, `guildMemberAdd` / `on_member_join`, `commands.Context`): same seam. Type the handler with the few fields it reads (for example `{ author: { id, bot }, content, reply() }`), call the listener or cog method directly with a fake, and never simulate the Gateway connection. Autocomplete handlers: assert the choices passed to `respond()`.

Why not real objects: discord.js interactions have a `protected` constructor and a private brand in their typings; discord.py `Interaction` needs an internal `ConnectionState`. Fakes are simpler and survive upgrades.

### 3. Write the handler tests
Build a fake that records calls **and enforces the library's response rules** (second initial response throws; editing before responding throws). Assert, per handler:
- the sequence: `reply` only, or `deferReply` → `editReply` (never both `reply` and `deferReply`);
- defer happens **before** the first slow await (R5);
- `flags: MessageFlags.Ephemeral` / `ephemeral=True` where intended (the deferred response sets ephemerality; edits cannot change it);
- `allowedMentions: { parse: [] }` / `discord.AllowedMentions.none()` whenever user text is echoed (R8);
- a failing service still yields an answer.

Call discord.py callbacks through `cog.<method_name>.callback(cog, fake, **params)` (for example `cog.remind.callback(...)`); checks and transformers do not run on that path.

Examples: `examples/js/remind-command.ts` + `examples/js/remind-command.test.ts`; `examples/py/reminders.py` + `examples/py/test_reminders.py`.

### 4. Snapshot command payloads
Snapshot `toJSON()` of every builder the deploy script registers (`examples/js/command-payloads.test.ts`) or the discord.py tree payload (`test_command_payloads_match_snapshot` in `examples/py/test_reminders.py`). For a whole project, reuse the `discord-stack-migration` skill's dump scripts (`dump-commands.ts`, `dump_commands.py`) and snapshot their output. Gate the deploy step on the diff: unchanged payloads are not re-registered, which avoids needless calls and accidental changes (only commands that do not exist yet count toward the 200 creates per day per guild).

### 5. Contract-test the HTTP endpoint
Make the endpoint a `Request → Response` function with injected `waitUntil` and `editOriginal`. Generate an Ed25519 pair per run, sign `timestamp + rawBody`, and cover the minimum suite in `references/http-contract-tests.md` (PING, wrong key, tampered body, changed timestamp, malformed headers, fast type 4, slow type 5 then one edit, throwing handler). Discord itself probes endpoints with invalid signatures and removes the URL of endpoints that accept them. Example: `examples/js/interactions-endpoint.ts` + `examples/js/interactions-endpoint.test.ts`.

### 6. Integrate in a test application
Create a separate application and bot for development, install it in a private test guild (and your own account for user installs), register commands **guild-scoped** from the deploy script (they update instantly), and click through a short release checklist. Never use the production token or app for testing. With this plugin, set its `test_guild_id` option to that server: guild-scope command syncs default to it, and the `discord` MCP test tools (`test_server_status`, `test_message_send`, `test_messages_read`, `test_message_delete`) let Claude post a payload to see Discord accept or reject it, read what the running bot posted, and clean up, without leaving that server. Details and CI layout: `references/integration-and-ci.md`.

### 7. Wire CI
Run layers 1-4 on every push with no secrets. Keep the dev app's token, application ID and guild ID as CI secrets, available only to the guild-deploy job on trusted branches. Live smoke tests, if any, are a few read-only REST calls through the library's rate-limited client.

## Rules

Rule IDs (R1-R19) refer to the `discord-app-architecture` skill.

- **No self-bots or user-account automation to drive tests (R13).** Discord's terms forbid automating normal user accounts outside the OAuth2/bot API; this includes scripted clients, user tokens and browser automation of the Discord client. Refuse and offer the offline layers plus manual clicks.
- **Never test with production credentials or the production app (R1, R6).** Separate application, separate token, guild-scoped commands.
- **Verify signatures in tests exactly as in production (R9).** No "skip verification in test mode" flag that could ship.
- **Respect rate limits in CI (R7).** No re-registration on every run; no retry loops; remember that `401`/`403`/`429` responses (except shared-scope 429s) count toward the invalid request limit.
- **Never hard-code IDs (R16).** Test guild, app and SKU IDs come from env; fixture snowflakes are obviously fake strings.
- **No sleeps.** Inject clocks and thresholds.
- **Keep fakes honest.** Mirror the library's state errors and type fakes against the real option types; re-check after library upgrades.

## Pitfalls and troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| TS error: object literal not assignable to `ChatInputCommandInteraction` | Class has a protected constructor and private members, so structural typing fails | Narrow interface for the handler; or one `as unknown as` helper, knowingly unchecked |
| Tests pass, production says "This interaction failed" | Fake did not enforce one-response rule, or the defer happens after slow I/O | Make the fake throw like the library; assert defer before the service call |
| `InteractionAlreadyReplied` / `InteractionResponded` in tests | Handler replies after deferring | Use `editReply` / `edit_original_response` or a follow-up |
| `node --test`: `ERR_MODULE_NOT_FOUND` for `./x` imports | Type stripping needs explicit `.ts` extensions | Import `./x.ts`; set `allowImportingTsExtensions` + `noEmit` for `tsc` |
| `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` (for example `enum`) when running `.ts` directly | Node type stripping rejects TS-only runtime syntax | Use `as const` objects, or run through tsx/vitest |
| discord.py async test is "skipped" or never awaited | `pytest-asyncio` missing or not in the mode you assume | Install it, mark tests `@pytest.mark.asyncio`, check the plugin version's docs |
| Signature test passes locally, real Discord gets 401 | Body re-serialized before verification, or wrong public key (dev vs prod app) | Verify the raw body; use the public key of the app whose endpoint this is |
| Contract test flaky around the deadline | Real 2 s threshold, sleeps and wall-clock assertions | Inject a small threshold; make the slow handler wait on a promise the test releases |
| `30034` in CI | Commands deleted (`PUT []`) and recreated, or renamed, on every run: more than 200 creates per day in the guild | Do not clear the dev guild per run; register only when the snapshot changed |
| Commands appear twice in the test guild | Same names registered globally and in the guild | Keep the dev app guild-only, or `PUT []` one scope |
| Premium feature untestable | No entitlement for the tester | Create a test entitlement (subscriptions) or use Application Test Mode (one-time purchases) |
| Snapshot fails only on Windows | CRLF line endings | Normalize line endings when reading; write with `\n` |

## References

- `references/test-strategy.md`: layers in detail, pure logic targets, seams and fakes for discord.js and discord.py, what to assert, tooling notes, payload snapshots. Read before writing tests for a bot.
- `references/http-contract-tests.md`: the endpoint contract, the minimum test suite, key generation in Node and Python, deadline testing, framework adapters. Read when testing an HTTP interactions endpoint.
- `references/integration-and-ci.md`: test application and guild, guild-scoped registration, monetization and Activities testing, CI layout and secrets, what not to do. Read when setting up a dev environment or pipeline.

## Official docs

Append `.md` to any URL for markdown; `https://docs.discord.com/llms.txt` indexes all pages. Fetch the live pages when limits matter.

- https://docs.discord.com/developers/interactions/overview (endpoint validation, signature headers, automated security checks)
- https://docs.discord.com/developers/interactions/receiving-and-responding (callback types, 3 s / 15 min, flags)
- https://docs.discord.com/developers/interactions/application-commands (guild vs global, naming, limits)
- https://docs.discord.com/developers/quick-start/getting-started (test server, installing to your account)
- https://docs.discord.com/developers/resources/entitlement (Create/Delete Test Entitlement)
- https://docs.discord.com/developers/monetization/implementing-app-subscriptions and https://docs.discord.com/developers/monetization/implementing-one-time-purchases (testing purchases)
- https://docs.discord.com/developers/topics/rate-limits (invalid request limit)
- https://docs.discord.com/developers/topics/oauth2 (bot vs user accounts, self-bots)
- https://docs.discord.com/developers/change-log
