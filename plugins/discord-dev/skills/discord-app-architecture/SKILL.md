---
name: discord-app-architecture
description: Use when the user starts any Discord project or asks a general Discord development question, such as "make a discord bot", "build a Discord app", "bot or HTTP interactions?", "bot vs Activity vs webhook", "user-installable app", "Developer Portal setup", "where do I get my bot token / application id", "how do I add my bot to a server", "install link", "Sign in with Discord", "discord.js or discord.py?", "how should I host my bot", "serverless Discord bot", "Discord bot best practices". Picks the app type (Gateway bot, HTTP-only interactions app, user-installed app, Activity, Social SDK, incoming webhook, Webhook Events, OAuth2 / Linked Roles app), library and hosting; walks through portal and project setup; owns the development rules R1-R19 other skills cite. Not for in-depth work on commands, components, Gateway events, a specific library or a leaked token, which belong to discord-interactions, discord-components, discord-gateway, discord-js, discord-py and discord-security-compliance.
---

# Discord app architecture (router)

Load this skill first for any Discord work. Decide what is being built, set it up correctly, then hand off to the surface skill that holds the details. Apply the development rules summarized in section 5 to all Discord code. Open `references/rules.md` for the full entry when citing a rule, reviewing code, or when a one-line summary is not enough.

Discord changes often (about 30 changelog entries between August and November 2026, several marked *Breaking Change*). Whenever an exact limit, field list or recent feature matters, fetch the live page: append `.md` to any `https://docs.discord.com/developers/...` URL to get markdown (for example `https://docs.discord.com/developers/resources/application.md`), and use `https://docs.discord.com/llms.txt` as the index of every page. When the plugin's `discord` MCP docs tools are available, prefer `search_docs`, `read_doc` and `changelog`.

## 1. Mental model: what a Discord "application" is

Everything (bot, Activity, Social SDK integration) hangs off one **application** registered in the Developer Portal (https://discord.com/developers/applications). Keep these pieces distinct:

| Piece | What it is | Where it lives | Secret? |
|---|---|---|---|
| Application ID (= OAuth2 client ID) | Snowflake identifying the app; used in install URLs and command routes | Portal: General Information | No |
| Public key (`verify_key`) | Hex Ed25519 key used to verify signed HTTP requests from Discord (interactions, Webhook Events) | Portal: General Information | No, but use the right one |
| Bot user + bot token | An automated user account (shows an `APP` tag) authenticated with `Authorization: Bot <token>`; used for the Gateway and most REST calls | Portal: Bot page ("Reset Token" shows it once) | **Yes** |
| OAuth2 client secret | Used to exchange OAuth2 codes for user access tokens | Portal: OAuth2 page | **Yes** |
| Installation contexts | `GUILD_INSTALL` (0, to a server; needs `MANAGE_GUILD` to install) and `USER_INSTALL` (1, to a user; usable in their DMs, group DMs and servers, but limited to the user's own permissions there). New apps support guild install only by default | Portal: Installation page | No |
| Install link + default install settings | Discord Provided Link (scopes `applications.commands` and `bot` only, plus bot permissions) or a custom URL | Portal: Installation page | No |
| Interactions | Slash/user/message commands, components and modals. Delivered **either** over the Gateway (default) **or** to an Interactions Endpoint URL over HTTP, never both | Code + optional endpoint URL | — |
| Intents | Gateway event subscriptions; `GUILD_MEMBERS`, `GUILD_PRESENCES` and `MESSAGE_CONTENT` are privileged | Code + Bot page toggles | — |

Sources: [overview-of-apps](https://docs.discord.com/developers/quick-start/overview-of-apps), [application resource](https://docs.discord.com/developers/resources/application), [interactions overview](https://docs.discord.com/developers/interactions/overview), [reference: authentication](https://docs.discord.com/developers/reference#authentication).

Two APIs sit behind all of this: the **HTTP (REST) API** for reading and changing resources, and the **Gateway** WebSocket for real-time events, presence and voice. An app can use either or both.

## 2. Decision guide: which app type

Ask what the user wants to happen, then pick the smallest surface that does it. Full comparison with limits and sources: `references/app-types.md`.

| Goal | Choose | Why / tradeoff | Load next |
|---|---|---|---|
| Commands, buttons, modals only; no need to react to messages/joins | **HTTP-only interactions app** (Interactions Endpoint URL, no Gateway) | Stateless, serverless-friendly (Cloudflare Workers, Lambda). Must verify Ed25519 and answer PING. Cannot receive Gateway events or set presence | `discord-interactions`, `discord-components` |
| React to server events (joins, reactions, messages, voice) or keep presence | **Gateway bot** | Needs a long-running process, intents, reconnect/resume handling, sharding at scale | `discord-gateway` + `discord-js` or `discord-py` |
| Tools that follow the user everywhere (DMs, any server) without a server admin installing them | **User-installable app** (`USER_INSTALL` context) | No bot member in the server; acts with the invoking user's permissions; non-ephemeral replies can fail where the user cannot post | `discord-interactions` |
| A game or collaborative web UI inside Discord | **Activity** (Embedded App SDK, iframe) | Web stack, runs through Discord's proxy, needs OAuth2 code exchange on a backend; portal-only enablement and URL mappings | planned `discord-activities` |
| Social features (friends, lobbies, voice, Rich Presence) inside your own game | **Discord Social SDK** (C++, Unity, Unreal) | Requires a developer team and enabling the SDK in the portal | planned `discord-social-sdk`, `discord-game-integration` |
| Push one-way notifications into a channel (CI, monitoring) | **Incoming webhook** | No bot, no token handling beyond the webhook URL; cannot read events or answer users | planned `discord-webhooks-and-events` |
| Know when users authorize/deauthorize the app or buy something, without a Gateway | **Webhook Events** endpoint | Signed HTTP POSTs; 204 within 3 s | planned `discord-webhooks-and-events` |
| Sign in with Discord, read a user's guilds, Linked Roles | **OAuth2 web app** (authorization code grant, `role_connections.write` for Linked Roles) | Needs redirect URIs, client secret on a server, `state` + PKCE | planned `discord-oauth2-permissions` |

Common combinations:
- **Gateway bot + slash commands** (most community bots). Interactions arrive on the same Gateway connection.
- **HTTP interactions + REST calls with the bot token** for a serverless bot that still posts messages or edits roles.
- **Guild + user install on the same app**: declare `integration_types` and `contexts` per command (see `discord-interactions`).
- **Activity + bot**: the bot can launch the Activity (`LAUNCH_ACTIVITY` callback) and post results; enabling Activities creates a default Entry Point command.
- **Bot + incoming webhooks** to post under custom names/avatars.

Default recommendation when the user just says "make a Discord bot": slash commands first (no privileged intents); guild install, adding user install when the tool should also work in DMs and in servers the user does not administer; a Gateway bot with discord.js or discord.py unless they want serverless, in which case use HTTP interactions.

## 3. Library and hosting choice

- **discord.js v14 (TypeScript/JavaScript)**: first-class here; stable line is 14.28.x. Also ships `@discordjs/rest`, `@discordjs/ws` and `@discordjs/core` for Gateway-less or custom setups. See `discord-js`.
- **discord.py 2.x (Python 3.10+)**: first-class; `app_commands` for slash commands, `ui.View`/`Modal` for components. py-cord installs the same `discord` import package and conflicts with it; nextcord and disnake use their own import names but have shipped `discord` compatibility shims. Keep exactly one installed; see `discord-py`.
- **Other languages**: Discord does not maintain official SDKs. The docs list vetted community libraries (C#, C++, Go, Java, Rust, PHP, Ruby, Lua, more) and helper packages for verifying HTTP interactions at [community-resources](https://docs.discord.com/developers/developer-tools/community-resources). Give protocol-level guidance from the surface skills and link there.
- **Raw HTTP interactions in JS**: Discord's `discord-interactions` npm package (used in the official Cloudflare Workers tutorial) provides signature verification. See `discord-interactions`.

Hosting rules of thumb:
- Gateway bots need an always-on process (VPS, container, PaaS worker). Serverless functions that sleep cannot hold a WebSocket.
- HTTP-only apps fit serverless/edge runtimes, but every request must be answered within the 3 s interaction deadline (cold starts count).
- Activities need static hosting for the client plus a small backend for the OAuth2 token exchange.
- Detailed deployment, scaling and CI command deployment: planned `discord-deploy-and-scale`.

## 4. Project setup workflow

Follow this order. Step-by-step portal clicks for every app type, and the list of settings the API can change, are in `references/portal-setup.md`.

1. **Create the application** in the Developer Portal (manual; cannot be automated). Prefer creating it under a **Team** if more than one person will maintain it (required for the Social SDK).
2. **Collect identifiers** from General Information: Application ID and Public Key.
3. **Bot token** (Gateway bots and any app calling REST as the bot): Bot page → Reset Token. It is shown once. Paste it straight into `.env`; never into chat logs, code or commits (R1). Manual.
4. **Installation**: choose installation contexts (Guild Install, User Install), install link type (Discord Provided Link is right for most apps) and default install settings: `applications.commands` for user install; `applications.commands` + `bot` with the **minimum** permissions for guild install (R3).
5. **Privileged intents** (Gateway bots only): enable only those the code requests (R2). Apps that reach 10,000 unique users must apply for review (as of 2026-12). Details: `discord-security-compliance`.
6. **Endpoints** (HTTP apps): deploy the handler first (PING + signature verification), then set the Interactions Endpoint URL; Discord validates it on save and re-tests it periodically.
7. **Project files**:
   - `.env` (git-ignored) and a committed `.env.example` with empty values, e.g. `DISCORD_TOKEN=`, `DISCORD_APPLICATION_ID=`, `DISCORD_PUBLIC_KEY=`, `DISCORD_DEV_GUILD_ID=`.
   - `.gitignore` containing `.env` and `.env.*` (but not `.env.example`).
   - A separate **command deploy script** (not run on every boot) that registers commands to the dev guild during development and globally for production (R6).
8. **Dev guild**: create a private test server, install the app there with the install link, and enable Developer Mode in the Discord client to copy IDs. Keep its ID in `.env`, never hard-coded (R16).
9. **Verify**: start the bot or endpoint, run a command in the dev guild, and check logs for close code 4014 (discord.js `Used disallowed intents`, discord.py `PrivilegedIntentsRequired`) or signature failures.

Automation: only the items marked [A] in `references/portal-setup.md` are API-settable, through the plugin's `discord` MCP application tools if installed, otherwise a small script using the bot token. Everything else is manual in the portal; never script the portal UI or use a user token (R13).

## 5. Core rules (summary)

Cite rules by ID. Each full entry in `references/rules.md` adds the why, how to comply in discord.js and discord.py, and sources.

- **R1** Secrets only in env vars or a secret manager; rotate on leak.
- **R2** Request only the Gateway intents you use; privileged ones need justification.
- **R3** Request only the permissions and OAuth2 scopes you need.
- **R4** Prefer application commands over message-content prefix commands.
- **R5** Acknowledge every interaction within 3 s; defer for slow work; follow up within the 15 min token.
- **R6** Register commands from a deploy script: guild-scoped in dev, global in prod.
- **R7** Respect rate limits from headers, handle 429, avoid invalid-request bans.
- **R8** Use restrictive `allowed_mentions` for user-supplied content.
- **R9** Verify Ed25519 signatures on every HTTP request from Discord and answer PING.
- **R10** Make Gateway bots resilient: resume/reconnect, never block the event loop, shard by 2500 guilds.
- **R11** Check permissions at runtime and handle 50013/50001 gracefully.
- **R12** Use versioned, parseable `custom_id` values and handlers that survive restarts.
- **R13** No self-bots or user-account automation.
- **R14** Handle API data per the Developer Policy and Terms (minimal, disclosed, deletable).
- **R15** Pin API v10 and send a proper User-Agent (libraries do both).
- **R16** Never hard-code guild, channel, role or user IDs; in JS keep snowflakes as strings, never `number`.
- **R17** Check the changelog and live docs before relying on recent or volatile behavior.
- **R18** Respect installation and interaction contexts (guild vs user install).
- **R19** OAuth2: authorization code grant with `state` (and PKCE), secrets server-side.

## 6. Routing table

| Situation | Skill |
|---|---|
| Slash/user/message commands, autocomplete, defer, follow-ups, "This interaction failed", "Unknown interaction", HTTP endpoint + Ed25519 | `discord-interactions` |
| Buttons, selects, modals, Components V2, `custom_id` design, persistent views | `discord-components` |
| Intents, events not arriving, `DisallowedIntents`, resume/reconnect, sharding, presence | `discord-gateway` |
| discord.js specifics (Client, partials, caches, collectors, builders, ShardingManager, v15 notes) | `discord-js` |
| discord.py specifics (cogs, `app_commands`, `tree.sync`, views, tasks, forks) | `discord-py` |
| Tokens, leaks, security review, privileged intent review, policy/"is this allowed", privacy, age assurance, AutoMod | `discord-security-compliance` |
| Messages, embeds, attachments, polls, threads (planned) | `discord-messages` |
| REST details, rate limits, error codes, pagination (planned; until then use R7, R11 and the error references of `discord-js` / `discord-py`) | `discord-rest-api` |
| Permission bitfields, OAuth2 grants, install URLs, Linked Roles, Teams (planned) | `discord-oauth2-permissions` |
| Activities / Embedded App SDK (planned) | `discord-activities` |
| Incoming webhooks and Webhook Events (planned) | `discord-webhooks-and-events` |
| Hosting, scaling, CI deploys (planned) | `discord-deploy-and-scale` |
| Tests, test guilds, contract tests (planned) | `discord-testing` |
| Voice, monetization, Social SDK, Rich Presence/game integrations, link previews (planned) | `discord-voice`, `discord-monetization`, `discord-social-sdk`, `discord-game-integration`, `discord-link-previews` |

When a planned skill is not installed yet, work from the official page for that area and still apply the rules in section 5.

## 7. Pitfalls

- **"Interactions endpoint URL could not be verified"** → handler does not answer PING with `type: 1` or rejects/accepts signatures wrongly → fix verification (R9) before saving the URL.
- **Bot connects then closes with 4014 (discord.js `Used disallowed intents`, discord.py `PrivilegedIntentsRequired`)** → code requests a privileged intent not enabled (or not granted) in the portal → enable it or remove it from code (R2).
- **Prefix commands read empty `content`** → no Message Content intent → move to slash commands (R4).
- **Setting an Interactions Endpoint URL silently moves interactions off the Gateway** → a Gateway bot stops receiving them; delivery is one or the other.
- **Commands do not appear** → registered globally while testing, wrong guild, missing `applications.commands` scope, a guild command looked for in DMs (guild commands are not available there), or the command is not declared for that install/interaction context → use guild commands in dev (R6) and set `integration_types`/`contexts` (R18).
- **User-installed command cannot post publicly in a server** → the invoking user lacks permission there → reply ephemerally or handle the failure (R18).
- **Token pasted into source or a chat** → treat as leaked; reset it (R1, `discord-security-compliance`).

## 8. References

- `references/rules.md` — full entries for R1..R19 (why, how to comply, sources); open when citing a rule, reviewing code, or when the summary is not enough.
- `references/app-types.md` — detailed comparison of app types (capabilities, hosting, auth, limits) with sources; read when choosing or combining types.
- `references/portal-setup.md` — Developer Portal checklist per app type and the API-editable vs portal-only settings; read when creating or configuring an app.

## 9. Official docs

- https://docs.discord.com/developers/quick-start/overview-of-apps
- https://docs.discord.com/developers/quick-start/getting-started
- https://docs.discord.com/developers/bots/overview
- https://docs.discord.com/developers/platform/bots
- https://docs.discord.com/developers/platform/interactions
- https://docs.discord.com/developers/platform/webhooks
- https://docs.discord.com/developers/platform/oauth2-and-permissions
- https://docs.discord.com/developers/platform/activities
- https://docs.discord.com/developers/platform/social-layer
- https://docs.discord.com/developers/resources/application
- https://docs.discord.com/developers/developer-tools/community-resources
- https://docs.discord.com/developers/tutorials/developing-a-user-installable-app
- https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers
- https://docs.discord.com/developers/change-log
