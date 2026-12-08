# Discord development rules

> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

These are the rules every Discord skill, the `discord-code-reviewer` agent and generated code follow. Cite them by ID (for example "violates R5"). IDs are stable: never renumber; add new rules at the end.

Each rule has: **Rule**, **Why**, **Comply** (discord.js v14 / discord.py 2.x), **Source**. Official pages are under `https://docs.discord.com/developers/`; append `.md` to read one as markdown. Facts marked "as of 2026-12" are volatile: re-check the live page or the changelog before relying on them.

| ID | Title |
|---|---|
| R1 | Keep secrets out of code, logs and commits; rotate on leak |
| R2 | Request only the Gateway intents you use |
| R3 | Request only the permissions and OAuth2 scopes you need |
| R4 | Prefer application commands over message-content prefix commands |
| R5 | Acknowledge interactions within 3 seconds; follow up within 15 minutes |
| R6 | Register commands from a deploy script: guild in dev, global in prod |
| R7 | Respect rate limits and avoid invalid-request bans |
| R8 | Use restrictive `allowed_mentions` for user-supplied content |
| R9 | Verify Ed25519 signatures on every HTTP request from Discord and answer PING |
| R10 | Keep Gateway connections healthy and shard before 2500 guilds |
| R11 | Check permissions at runtime and handle 50013/50001 |
| R12 | Use versioned `custom_id` values and restart-safe component handlers |
| R13 | No self-bots or user-account automation |
| R14 | Handle API data as the Developer Policy and Terms require |
| R15 | Pin API v10 and send a valid User-Agent |
| R16 | Never hard-code guild, channel, role or user IDs; snowflakes are strings |
| R17 | Check the changelog and live docs before relying on recent or volatile behavior |
| R18 | Respect installation and interaction contexts |
| R19 | Use OAuth2 safely: authorization code grant, `state`, PKCE, server-side secrets |

---

## R1. Keep secrets out of code, logs and commits; rotate on leak

**Rule.** Bot tokens, OAuth2 client secrets, incoming-webhook URLs (they embed a token) and user OAuth2 tokens live only in environment variables or a secret manager. Never commit them, print them, put them in client-side bundles (Activities, browsers, game clients), or paste them into chat. If one is exposed, reset it immediately in the Developer Portal.

**Why.** The bot token authorizes every action the bot can take. The portal shows a new token only once, after "Reset Token". The Developer Terms require credentials to stay confidential and forbid embedding them in open-source projects (per the Help Center text of the Terms, not in the API docs; re-check live).

**Comply.**
- Both libraries: read `DISCORD_TOKEN` from the environment (`process.env.DISCORD_TOKEN` / `os.environ["DISCORD_TOKEN"]`), fail fast if missing, ship `.env.example` with empty values, git-ignore `.env*` except the example.
- Serverless: use the platform's secret store for the token (for example `wrangler secret put DISCORD_TOKEN` on Cloudflare Workers). Public values such as the public key and application ID can be plain configuration (`vars`).
- Leak response: the `discord-security-compliance` skill (its secrets and tokens reference).

**Source.** `quick-start/getting-started` (token handling, Reset Token), `platform/oauth2-and-permissions` (treat tokens like passwords), `tutorials/hosting-on-cloudflare-workers` (secrets), Developer Terms of Service (credential confidentiality): https://support-dev.discord.com/hc/en-us/articles/8562894815383

## R2. Request only the Gateway intents you use

**Rule.** Pass only the intents your features need when identifying. `GUILD_MEMBERS`, `GUILD_PRESENCES` and `MESSAGE_CONTENT` are privileged: enable them in the portal only if a core feature needs them, and prefer the alternatives in "You Might Not Need a Privileged Intent".

**Why.** Requesting a privileged intent that is not enabled or approved closes the connection with code 4014 (discord.js error `Used disallowed intents`, discord.py `PrivilegedIntentsRequired`); invalid intents close it with 4013. As of 2026-12, apps that reach 10,000 unique users who can see them must apply for privileged intent access and reapply yearly (changelog 2026-06-10). Privileged intents also gate some REST endpoints (for example List Guild Members needs `GUILD_MEMBERS`).

**Comply.**
- discord.js: `new Client({ intents: [GatewayIntentBits.Guilds] })` and add only what you use.
- discord.py: start from `discord.Intents.default()` (everything except presences, members and message_content) or `Intents.none()` and enable specific flags.
- HTTP-only apps need no intents at all.

**Source.** `events/gateway#gateway-intents`, `events/gateway#privileged-intents`, `gateway/getting-started-with-privileged-intent-review`, `gateway/you-might-not-need-a-privileged-intent`, `topics/opcodes-and-status-codes` (4013, 4014).

## R3. Request only the permissions and OAuth2 scopes you need

**Rule.** The install link and any OAuth2 URL request the minimum bot permissions and scopes. Never request `ADMINISTRATOR` as a shortcut. User-installed apps need only `applications.commands`.

**Why.** Discord's platform guidance and Developer Policy ask apps to request only needed permissions; excess permissions reduce trust and widen the blast radius of a leaked token.

**Comply.** Derive permissions from the code paths that call REST (see `discord-oauth2-permissions`). Configure Default Install Settings on the Installation page, or `install_params` / `integration_types_config` through `PATCH /applications/@me`.

**Source.** `platform/oauth2-and-permissions`, `resources/application#install-links`, `topics/permissions`, `topics/oauth2#shared-resources-oauth2-scopes`.

## R4. Prefer application commands over message-content prefix commands

**Rule.** Build user input with slash, user and message commands, components and modals. Do not build `!prefix` commands that read every message.

**Why.** Prefix commands require the privileged Message Content intent; without it `content` is empty except for the app's own messages, DMs with the app, messages that mention the app, replies to its regular (non-interaction) messages when the user keeps ping on reply, and the target message of a message context-menu command. Discord names slash commands as the recommended replacement and does not consider duplicating AutoMod a strong reason for the intent.

**Comply.** discord.js: `SlashCommandBuilder` + `interactionCreate`. discord.py: `app_commands` on a `CommandTree` (or `commands.hybrid_command` if both are truly required). See `discord-interactions`.

**Source.** `gateway/you-might-not-need-a-privileged-intent#message-content-intent`, `events/gateway#message-content-intent`.

## R5. Acknowledge interactions within 3 seconds; follow up within 15 minutes

**Rule.** Send the initial response (reply, update, modal, or defer) within 3 s of receiving an interaction. For anything that might be slower (DB, external API, cold start), defer first, then edit the original response or send follow-ups using the interaction token, which is valid for 15 minutes.

**Why.** Missing the 3 s deadline invalidates the token; users see "This interaction failed" and later calls fail with `10062 Unknown interaction`. Responding twice fails with `40060`.

**Comply.**
- discord.js: `await interaction.deferReply()` (ephemeral: `{ flags: MessageFlags.Ephemeral }`), then `interaction.editReply()` / `interaction.followUp()`.
- discord.py: `await interaction.response.defer()`, then `interaction.edit_original_response()` / `interaction.followup.send()`.
- HTTP apps: return the callback in the HTTP response body, or a deferred type, before doing work.

**Source.** `interactions/receiving-and-responding` (3 s and 15 min note), `topics/opcodes-and-status-codes` (10062, 40060).

## R6. Register commands from a deploy script: guild in dev, global in prod

**Rule.** Register commands with a separate deploy step (script or CI), not on every startup. Use guild commands in a dev guild while iterating (they update instantly) and global commands for production.

**Why.** Creates are limited (200 command creates per day per guild, and bulk overwrites count new commands toward it). Re-registering on every boot burns that budget and races between instances. Per-scope caps apply (100 global `CHAT_INPUT`, 15 `USER`, 15 `MESSAGE`, 1 `PRIMARY_ENTRY_POINT`, as of 2026-12).

**Comply.**
- discord.js: a `deploy-commands` script using `REST` + `Routes.applicationGuildCommands(appId, guildId)` or `Routes.applicationCommands(appId)` with a bulk `put`.
- discord.py: call `await bot.tree.sync(guild=...)` from an owner-only command or a one-off script, not unconditionally in `setup_hook`; `tree.copy_global_to(guild=...)` helps for dev.

**Source.** `interactions/application-commands#registering-a-command` (the 200-creates-per-day limit is the Danger callout at the end of that section, before "Making a Global Command"), `interactions/application-commands#making-a-guild-command`, Bulk Overwrite endpoints on the same page.

## R7. Respect rate limits and avoid invalid-request bans

**Rule.** Use the library's built-in limiter; never hard-code limits; on 429 wait `Retry-After`; never poll the API in tight loops; stop using an invalid token or a webhook that returned 404.

**Why.** Limits are per route (bucketed by `X-RateLimit-Bucket`) and global (50 requests/second per bot, as of 2026-12; interaction endpoints are exempt). More than 10,000 invalid requests (401, 403, 429) per 10 minutes gets the IP temporarily blocked by Cloudflare.

**Comply.** discord.js (`@discordjs/rest`) and discord.py (`HTTPClient`) queue and retry automatically; do not wrap them in your own aggressive retries. Avoid 403s by checking permissions first (R11). Prefer Gateway events over polling. For raw HTTP code, parse the `X-RateLimit-*` headers.

**Source.** `topics/rate-limits` (per-route, global, invalid request limit).

## R8. Use restrictive `allowed_mentions` for user-supplied content

**Rule.** Whenever a message includes text a user controls (echo, tags, logs, AI output), set `allowed_mentions` so it cannot ping `@everyone`, roles or arbitrary users. Opt in explicitly to the mentions you intend.

**Why.** For normal bot messages Discord parses all mention types by default; for interactions and webhooks only user mentions are parsed by default. Unfiltered content lets users mass-ping through your bot.

**Comply.**
- discord.js: `allowedMentions: { parse: [] }` per message, or as a `Client` default option.
- discord.py: `allowed_mentions=discord.AllowedMentions.none()` per send, or on the `Client`/`Bot` constructor.

**Source.** `resources/message#allowed-mentions-object`, `interactions/receiving-and-responding` (use `allowed_mentions` when responding with user data).

## R9. Verify Ed25519 signatures on every HTTP request from Discord and answer PING

**Rule.** Interactions Endpoint and Webhook Events endpoints verify `X-Signature-Ed25519` over `X-Signature-Timestamp` + raw body with the app's public key on **every** request, return 401 on failure, and answer PING (`type: 1` → `{ "type": 1 }` for interactions; `type: 0` → 204 for Webhook Events).

**Why.** Discord refuses to save an endpoint URL that fails these checks and keeps sending deliberately invalid signatures afterwards; failing removes the URL and notifies the owner.

**Comply.** Verify against the **raw** body before JSON parsing. JS: Discord's `discord-interactions` package (`verifyKey`), the runtime's Web Crypto (`crypto.subtle.importKey('raw', key, { name: 'Ed25519' }, false, ['verify'])` then `crypto.subtle.verify('Ed25519', ...)`, available in Node and Cloudflare Workers), or a vetted Ed25519 library. Never hand-roll the curve math. Python: PyNaCl or another vetted library. Details and examples: `discord-interactions`.

**Source.** `interactions/overview#setting-up-an-endpoint`, `events/webhook-events#setting-up-an-endpoint`.

## R10. Keep Gateway connections healthy and shard before 2500 guilds

**Rule.** Let the library heartbeat, resume (using `resume_gateway_url`) and reconnect. Never block the event loop or thread that drives the Gateway. Plan sharding early; it is mandatory at 2500 guilds per shard.

**Why.** Missed heartbeats make Discord drop the connection; blocking code delays heartbeats and every event. Each shard holds at most 2500 guilds. Identifies are limited by `max_concurrency` and a daily session start limit.

**Comply.**
- discord.js: no sync I/O or CPU-heavy work in handlers; use `ShardingManager` (or the client's `shards: 'auto'`) as you grow.
- discord.py: only `await` async I/O in handlers; push blocking work to `asyncio.to_thread`/executors; use `AutoShardedBot`/`AutoShardedClient` at scale.
- Details: `discord-gateway`.

**Source.** `events/gateway#sending-heartbeats`, `events/gateway#resuming`, `events/gateway#sharding` (2500), `events/gateway#session-start-limit-object`.

## R11. Check permissions at runtime and handle 50013/50001

**Rule.** Before acting in a guild, check the bot's (and for user-installed apps, the user's) permissions in that channel; catch `50013` (missing permissions) and `50001` (missing access) and tell the user what to grant instead of crashing or retrying.

**Why.** Admins change roles and overwrites at any time; repeated 403s count toward the invalid-request ban (R7). Since channel obfuscation went live for all bots (changelog 2026-11-16), channels the bot cannot view still arrive over the Gateway with `name` `___hidden___` and the `CHANNEL_OBFUSCATED` flag (`1 << 17`), and are omitted from `GET /guilds/{guild.id}/channels`. Detect the flag, never the name. For computed permissions over REST, the Get Guild/Channel Member and Role Permissions endpoints exist since 2026-10-30.

**Comply.**
- discord.js: check `interaction.appPermissions` or `channel.permissionsFor(guild.members.me)`; catch `DiscordAPIError` with `code === RESTJSONErrorCodes.MissingPermissions`.
- discord.py: `interaction.app_permissions`, `channel.permissions_for(guild.me)`, `@app_commands.checks.bot_has_permissions(...)` → handle `app_commands.BotMissingPermissions`; catch `discord.Forbidden`.

**Source.** `topics/opcodes-and-status-codes#json-json-error-codes` (50001, 50013), `topics/permissions`, `topics/rate-limits#invalid-request-limit-aka-cloudflare-bans`, `resources/channel#channel-object-obfuscated-channels`, changelog "Channel Obfuscation is Now Live for All Bots" (2026-11-16) and the member/role permissions endpoints entry (2026-10-30).

## R12. Use versioned `custom_id` values and restart-safe component handlers

**Rule.** Encode a namespace, version and the minimal state in `custom_id` (1-100 characters, unique within a message), for example `ticket:v1:close:<id>`. Route component interactions by parsing it, so buttons sent before a restart still work.

**Why.** Messages outlive processes. In-memory collectors or non-persistent views die on restart, leaving dead buttons and "This interaction failed".

**Comply.**
- discord.js: handle components in the global `interactionCreate` listener by parsing `customId`; use collectors only for short-lived flows.
- discord.py: persistent `ui.View(timeout=None)` with explicit `custom_id`s, registered in `setup_hook` via `bot.add_view(...)`; or dynamic items.
- Details: `discord-components`.

**Source.** `components/reference` (`custom_id` constraints).

## R13. No self-bots or user-account automation

**Rule.** Automate only through a bot user or OAuth2 grants. Never log in with, script, or call the API with a normal user account's token, never automate the Developer Portal UI, and never collect users' passwords or tokens.

**Why.** Discord's Terms forbid automating standard user accounts ("self-bots") outside the OAuth2/bot API, and the Developer Policy forbids soliciting credentials. Accounts and apps can be terminated.

**Comply.** Refuse requests for self-bots, "user token" clients, mass-DM or join tools; offer a bot or user-installable app instead. See `discord-security-compliance`.

**Source.** `topics/oauth2#bot-vs-user-accounts`, Developer Policy: https://support-dev.discord.com/hc/en-us/articles/8563934450327

## R14. Handle API data as the Developer Policy and Terms require

**Rule.** Collect and store only data needed for the app's stated function; publish a privacy policy linked in the portal; let users delete their data; delete data you no longer need; never sell or share it with brokers or ad networks; never scrape; do not use message content to train AI/ML models without Discord's express permission; notify Discord and users of unauthorized access.

**Why.** These are obligations in the Developer Policy and Developer Terms; violations lead to enforcement up to app removal.

**Comply.** Design data retention up front; see the `discord-security-compliance` skill (its policy summary, not legal advice).

**Source.** Developer Policy and Developer Terms of Service (linked from `policies/developer-policy` and `policies/developer-terms-of-service`).

## R15. Pin API v10 and send a valid User-Agent

**Rule.** Use `https://discord.com/api/v10` for raw REST calls and `v=10` on the Gateway URL. Send `User-Agent: DiscordBot ($url, $version)`.

**Why.** Omitting the version routes to the default version, which is the deprecated v6 (as of 2026-12); v9 and v10 are the available versions. Requests without a valid User-Agent may be blocked by Cloudflare.

**Comply.** discord.js v14 (`@discordjs/rest`) and discord.py 2.x already target v10 and set a `DiscordBot (...)` User-Agent; only hand-written HTTP clients need care.

**Source.** `reference#api-versioning`, `reference#user-agent`.

## R16. Never hard-code guild, channel, role or user IDs; snowflakes are strings

**Rule.** Read dev guild, log channel, role and owner IDs from configuration (env vars, per-guild settings in a database, or command options). Store and compare IDs as strings (JS) or ints from the library (Python), never as JS `number`.

**Why.** IDs differ across dev and prod and across every server that installs the app. Snowflakes are 64-bit and Discord serializes them as strings to avoid overflow; JS `number` loses precision.

**Comply.** `process.env.DISCORD_DEV_GUILD_ID` / `int(os.environ["DISCORD_DEV_GUILD_ID"])`; per-guild settings set via a configuration command.

**Source.** `reference#snowflakes`, `reference#id-serialization`.

## R17. Check the changelog and live docs before relying on recent or volatile behavior

**Rule.** Before using a feature or limit that changed in the last ~12 months (Components V2, new flags, intents thresholds, channel obfuscation, new endpoints), confirm it on the live page or the changelog, and note breaking changes.

**Why.** The API changelog had about 30 entries between August and November 2026, several marked *Breaking Change*. Skills are snapshots.

**Comply.** Fetch `https://docs.discord.com/developers/change-log.md` or use the `discord` MCP `changelog` tool when available; append `.md` to any docs URL; `https://docs.discord.com/llms.txt` indexes all pages.

**Source.** `change-log`.

## R18. Respect installation and interaction contexts

**Rule.** Declare `integration_types` (`GUILD_INSTALL` 0, `USER_INSTALL` 1) and `contexts` (`GUILD` 0, `BOT_DM` 1, `PRIVATE_CHANNEL` 2) on each command. At runtime, read the interaction's context and `authorizing_integration_owners` before assuming a bot member, guild data or permissions exist.

**Why.** User-installed apps are not members of the server: they act with the invoking user's permissions, cannot take server actions, and non-ephemeral replies fail where the user cannot post. `PRIVATE_CHANNEL` is only meaningful with `USER_INSTALL`. Adding a new install context does not update existing commands.

**Comply.** discord.js: `setIntegrationTypes(...)` / `setContexts(...)` on builders; discord.py: `@app_commands.allowed_installs(...)` / `@app_commands.allowed_contexts(...)`. Details: `discord-interactions`.

**Source.** `resources/application#installation-context`, `interactions/application-commands#contexts`, `interactions/receiving-and-responding#interaction-object`, `tutorials/developing-a-user-installable-app`.

## R19. Use OAuth2 safely: authorization code grant, `state`, PKCE, server-side secrets

**Rule.** For "Sign in with Discord", Linked Roles, Activities and game account linking, use the authorization code grant with a per-request `state` bound to the user's session and validated on redirect, plus PKCE (S256) where supported. Exchange codes and keep the client secret on the server only. Do not use the implicit grant in production. Request only needed scopes (R3).

**Why.** `state` prevents CSRF/clickjacking on the redirect; the implicit grant leaks tokens via URLs, history and Referer and has no refresh token.

**Comply.** Store `state` in a server session or same-site cookie; compare on callback; reject on mismatch. Revoke tokens on unlink. Details: `discord-oauth2-permissions`. Exception: an Activity's Embedded App SDK `authorize()` has no browser redirect, so the documented pattern passes `state: ''`; the code exchange and the secret still stay on the server (see `discord-activities`).

**Source.** `topics/oauth2#state-and-security`, `topics/oauth2#authorization-code-grant`, `topics/oauth2#implicit-grant`.
