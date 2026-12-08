---
name: discord-app-blueprints
description: Use to plan or organize a whole Discord app once its type is known, such as "how should I structure my bot project", "where do business logic and background jobs go", "design a ticket / moderation / leveling / music bot", "reaction roles", "web dashboard", "scale past one process", "multiplayer game Activity", "where do I keep game state", "economy with coins and bets", "casino or gambling game", "bot and dashboard share one token". Gives organization rules O1-O12 and scenario blueprints for bots, HTTP apps and Activities.
---

# Discord app blueprints

Use this skill to turn an idea into a shape that holds up as the app grows: how the code is organized, and which proven architecture fits the scenario. The `discord-app-architecture` skill picks the app type and owns the development rules R1-R19; this skill adds the organization rules O1-O12 and the per-scenario blueprints. Cite both sets by ID. The surface skills (`discord-interactions`, `discord-components`, `discord-gateway`, `discord-voice`, `discord-activities`, …) hold the API details; the blueprints point to them instead of repeating them.

Every blueprint and rule here is checked against the official docs, the library sources and Discord's own example apps (see `references/*.md` for the sources and commits). Limits change: when a number matters, re-check the cited page (append `.md` to any `https://docs.discord.com/developers/...` URL; `https://docs.discord.com/llms.txt` indexes every page; or use the `discord` MCP docs tools).

## 1. How to use a blueprint

1. **Find the scenario** in the chooser below. Most real apps combine two (for example a tickets bot with a web dashboard, or an Activity with a bot that launches it). Read every matching blueprint.
2. **Read the blueprint's sections in order:** When to use → App type and install → Intents (in Activities: SDK scopes and commands) → Permissions and scopes → Architecture → Data model → Interaction design → Scaling path → Pitfalls → Policy and safety risks → Start from → Sources.
3. **Start from the named template** (`/discord-dev:new`), then add features as feature modules (O1) following the blueprint's data model and `custom_id` scheme (R12, O3).
4. **Design for the next stage, build for this one.** Each blueprint's scaling path says what to do now so the next stage is cheap (state in a DB, idempotent jobs, shard-aware code) and what symptom means it is time to grow (`references/scale-architecture.md`).
5. **Carry the pitfalls and policy risks into the design review.** The `discord-architect` agent lists them in its output; `/discord-dev:review` checks them in code.

## 2. Scenario chooser

| Scenario | Usual app type | Blueprint | Start from |
|---|---|---|---|
| Moderation, AutoMod rules, mod logs, appeals | Gateway bot | `references/bots-community.md` (Moderation and AutoMod) | `bot-discordjs-ts` / `bot-discordpy` |
| Support tickets, intake forms, transcripts | HTTP-only app; Gateway bot for thread events or auto-close | `references/bots-community.md` (Tickets and support) | `http-interactions-worker` or bot templates |
| Self-assign or reaction roles, onboarding, Linked Roles | HTTP app; Gateway bot for events or reactions | `references/bots-community.md` (Roles and onboarding) | `http-interactions-worker` or bot templates; Linked Roles: none (`discord-oauth2-permissions`) |
| Leveling, XP, leaderboards | Gateway bot | `references/bots-community.md` (Leveling and economy) | `bot-discordjs-ts` / `bot-discordpy` |
| Virtual currency, shop, bets, casino-style or chance games | Gateway bot or HTTP-only app | `references/virtual-economy.md` (policy table first) | bot templates or `http-interactions-worker` |
| Music, soundboard, audio playback | Gateway bot with voice | `references/bots-media-and-web.md` (Music and audio) | bot templates + `discord-voice` |
| Web dashboard, "Sign in with Discord" | Bot + OAuth2 web app | `references/bots-media-and-web.md` (Web dashboard with "Sign in with Discord") | bot template + your web stack |
| Commands and components only, serverless | HTTP-only interactions app | `references/bots-media-and-web.md` (HTTP-only serverless app) | `http-interactions-worker` |
| A tool users carry everywhere (DMs, any server) | User-installable app | `references/bots-media-and-web.md` (User-installable apps) | `http-interactions-worker` |
| Real-time multiplayer game in a call | Activity + game server | `references/activities.md` (A) | `activity-react-vite` |
| Turn-based or party game, resumable | Activity + DB (+ bot or HTTP app for launch) | `references/activities.md` (B) | `activity-react-vite` |
| Watch or listen together, whiteboard | Activity + sync server | `references/activities.md` (C) | `activity-react-vite` |
| Paid items or subscriptions in an Activity | Layer on A, B or C | `references/activities.md` (D) + `discord-monetization` | `activity-react-vite` |
| Bot + dashboard + workers or a game bridge sharing one bot token | Any | `references/one-token-many-processes.md` | bot template + REST-only processes |
| Game server talking to the bot (linking, events, commands into the game) | Gateway bot + REST-only bridge | `discord-game-integration` (`references/game-server-bridge.md`) + `references/one-token-many-processes.md` | bot template |
| Bot outgrowing one process (thousands of servers) | Any Gateway bot | `references/scale-architecture.md` (stage guide, not a blueprint) | existing project |

When nothing fits, compose: pick the app type with `discord-app-architecture`, apply O1-O12, and borrow the closest blueprint's data model and pitfalls.

## 3. Organization rules (summary)

Full entries (why, discord.js, discord.py, sources) and the reference project layouts are in `references/organization.md`.

| ID | Rule |
|---|---|
| O1 | Group code by feature once the app has about ten commands, or features that share nothing (command definitions, handlers, components and services of one feature in one folder); shared plumbing in `core/` |
| O2 | Thin handlers → services → repositories: handlers parse and reply, services take plain values, no Discord objects below the service layer |
| O3 | One interaction router (commands by name, components by `custom_id` prefix, R12) and one event registry |
| O4 | Only the config module reads the environment, validated at startup, with standard `DISCORD_*` names; separate dev and prod applications |
| O5 | Structured logs carrying `interaction_id`, `guild_id` and `shard_id`; never tokens or message content (R1, R14) |
| O6 | Classify errors: user errors → ephemeral reply; expected API errors (50013, 50001, 10062) → warn; bugs → generic reply and error log; bad config → exit at boot |
| O7 | A database with migrations run as a deploy step; IDs stored as text or 64-bit integers (R16); per-guild settings created lazily with defaults |
| O8 | Background jobs are stored in the DB, idempotent (claimed atomically), non-overlapping, and run in exactly one place |
| O9 | Localize with command localizations and the interaction's `locale` / `guild_locale`; plural forms by CLDR category with a fallback, never a raw key |
| O10 | Gate features per guild in data (a `guild_features` table), not with per-guild command sets or code branches |
| O11 | Tests mirror features; services are tested without Discord (`discord-testing`) |
| O12 | Version releases and deploy commands from CI only when their payload changes (R6) |

## 4. Patterns every blueprint shares

- **Start with the smallest surface.** Application commands over message content (R4), no privileged intents unless a feature needs one (R2), HTTP-only when no Gateway events are needed. The blueprints name the exact intents and flag the privileged ones.
- **State lives in a database; memory is a cache.**
- **Interactive messages survive restarts.** Panels, tickets, role pickers and game lobbies use parseable, versioned `custom_id` values (R12) handled by the router (O3), not in-memory collectors.
- **Ack fast, work later.** Anything slower than a quick DB call defers first (R5) and finishes in a follow-up; long work goes to a job (O8).
- **Least privilege per feature.** Each permission in the install link maps to a feature (R3); check it at runtime and explain a missing one (R11). Never ask for Administrator to save time.
- **Data minimization.** Store only what the feature needs, say so in the privacy policy and support deletion (R14); message content and voice are the high-risk items (`discord-security-compliance`).
- **One dev app and test server, one prod app.** Develop against a private test server (this plugin's `test_guild_id` option), deploy commands to it as guild commands, and release globally (R6, O4).

## 5. Pitfalls across scenarios

- **Two copies of an unsharded bot running** (old deploy still alive, two hosts) → every event handled twice, double replies and double XP → stop-then-start deploys, exactly one running process per shard set (`references/scale-architecture.md`).
- **In-memory state** (queues, game rooms, ticket counters) → lost on restart, wrong across shards → move it to the DB or a shared store before adding a second process.
- **Copying a sample's shortcuts** (Administrator permission, wildcard CORS, trusting client-sent IDs) → the blueprints name these and say what to do instead.
- **Picking a Gateway bot by habit** when the app only answers commands → an always-on process, sharding and intents for nothing → HTTP-only (`references/bots-media-and-web.md`).
- **Activity state keyed by channel or guild instead of `instanceId`** → the next launch in that channel attaches to a stale room → key rooms by `instanceId` (`references/activities.md`).

## 6. References

- `references/organization.md` — O1-O12 in full, a feature-module layout for discord.js and discord.py, error classes, and how the templates and Discord's example apps are laid out; read when structuring or reviewing a project.
- `references/virtual-economy.md` — currency, shops and bets: what Discord's Developer and Monetization Policies allow (no monetizing simulated casinos), a ledger data model, idempotent settlement and fair randomness; read before any economy or chance-based feature.
- `references/one-token-many-processes.md` — roles when a bot, a dashboard, workers or a game bridge share one token: one Gateway session per shard, REST-only processes, an outbox, shared rate limits and token rotation.
- `references/scale-architecture.md` — stages from one process to sharding, clusters and a split Gateway/broker/REST-proxy deployment, cache strategy, observability and a symptom → next-step table; read when a bot grows or before promising scale.
- `references/bots-community.md` — blueprints for moderation and AutoMod, tickets, roles and onboarding, leveling and economy.
- `references/bots-media-and-web.md` — blueprints for music and audio, web dashboards with OAuth2, HTTP-only serverless apps and user-installable apps.
- `references/activities.md` — the Activity auth and session pattern, and blueprints for real-time games, turn-based games, shared experiences and monetized Activities.

## 7. Official docs and examples

- https://docs.discord.com/developers/quick-start/overview-of-apps
- https://docs.discord.com/developers/events/gateway (sharding)
- https://docs.discord.com/developers/topics/rate-limits
- https://docs.discord.com/developers/interactions/receiving-and-responding
- https://docs.discord.com/developers/activities/overview
- https://docs.discord.com/developers/change-log
- Discord's example apps: https://github.com/discord/discord-example-app, https://github.com/discord/cloudflare-sample-app, https://github.com/discord/linked-roles-sample, https://github.com/discord/pronoun-bot, https://github.com/discord/avatar-remix-bot, https://github.com/discord/embedded-app-sdk-examples
