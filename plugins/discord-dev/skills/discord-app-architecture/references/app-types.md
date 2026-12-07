# Discord app types compared

> Verified: 2026-12-04 against discord-api-docs@0a2391b.

All URLs are relative to `https://docs.discord.com/developers/`. Append `.md` to fetch a page as markdown. Values marked "as of 2026-12" can change: re-check the live page.

## Summary table

| Type | Receives | Sends / acts | Credentials used | Hosting | Main limits and gotchas | Skill |
|---|---|---|---|---|---|---|
| **Gateway bot** | Real-time Gateway events filtered by intents; interactions over the same socket (unless an endpoint URL is set) | REST as the bot; presence; voice | Bot token | Always-on process (VPS, container, PaaS worker) | Privileged intents need portal toggle and, at 10,000 unique users, review (as of 2026-12); heartbeats/resume; sharding mandatory at 2500 guilds per shard; `max_concurrency` and daily session start limit | `discord-gateway`, `discord-js`, `discord-py` |
| **HTTP-only interactions app** | Interactions as signed HTTP POSTs to the Interactions Endpoint URL | Interaction responses in the HTTP reply or via webhook endpoints with the interaction token; optional REST as the bot | Public key (verify); bot token only if calling REST | Serverless/edge or any HTTPS server | Must verify Ed25519 on every request and answer PING, or Discord removes the URL; 3 s initial response; no Gateway events, no presence, no voice; setting the URL stops Gateway delivery of interactions | `discord-interactions` |
| **User-installable app** (`USER_INSTALL`) | Interactions from wherever the installing user invokes it (their DMs, group DMs, any server) | Interaction responses; no server actions on its own | Same as above (Gateway or HTTP) | Same as the delivery model chosen | Visible only to the authorizing user; bounded by that user's permissions in the channel; `PRIVATE_CHANNEL` context is only meaningful with `USER_INSTALL`; existing commands must be updated when adding the context | `discord-interactions` |
| **Guild-installed app** (`GUILD_INSTALL`, default) | Interactions and, with a bot user, events in the server | Bot acts with the role permissions granted at install | Bot token, public key | As above | Installer needs `MANAGE_GUILD`; visible to all members; command permissions decide who can use what | `discord-interactions`, `discord-gateway` |
| **Activity** (Embedded App SDK) | SDK events inside an iframe; your backend receives OAuth2 codes | Calls SDK commands; backend calls REST with the user's access token | Client ID, client secret (backend only), optional bot token | Static web hosting + small backend; all traffic through Discord's proxy via URL mappings | Enabling Activities and URL mappings are portal-only; enabling creates a default Entry Point ("Launch") command; age-gated Activities may require age confirmation (2026-09 changelog) | `discord-activities` |
| **Social SDK integration** | SDK callbacks in the game client; optional Webhook Events on the backend | Friends, lobbies, DMs, voice, Rich Presence through the SDK | Client ID; OAuth2 (PKCE on mobile); Public Client toggle only for quick start | Your game (C++, Unity, Unreal) + optional backend | Requires a developer Team and enabling the SDK in the portal (form); DMs may route to Message Requests under age assurance | planned `discord-social-sdk`, `discord-game-integration` |
| **Incoming webhook** | Nothing | Posts messages to one channel (custom username/avatar per message, threads/forums) | The webhook URL (contains a token: treat as secret) | Anywhere that can POST | One-way; cannot read events or answer users; stop using a webhook that returns 404 | `discord-webhooks-and-events` |
| **Webhook Events** | Signed HTTP POSTs for subscribed app-level events (authorization, deauthorization, entitlements, Social SDK lobby and game DM messages; the quest enrollment event is listed but currently unavailable) | Nothing by itself | Public key (verify) | Any HTTPS endpoint | Verify Ed25519; reply 204 within 3 s; Discord retries with backoff up to 10 minutes; status can become `DISABLED_BY_DISCORD` on inactivity | `discord-webhooks-and-events` |
| **OAuth2 web app / Linked Roles** | OAuth2 redirects with `code`, `state`, `iss` | REST with the user's bearer token (scopes); role connection metadata for Linked Roles | Client ID + client secret (server), redirect URIs | Web server | Use `state` and PKCE; the implicit grant is not for production; Linked Roles need `role_connections.write` and a verification URL | `discord-oauth2-permissions` |

## Choosing delivery for interactions

| Question | Gateway delivery | HTTP endpoint delivery |
|---|---|---|
| Need events other than interactions (joins, messages, reactions, voice)? | Yes | No (use Gateway alongside, or Webhook Events for app-level events) |
| Want scale-to-zero / edge hosting? | No | Yes |
| Must handle signature verification yourself? | No | Yes (library or `discord-interactions` helper) |
| Interaction response/follow-up endpoints bound by the bot's global rate limit? | No | No |
| Can both be active? | No: setting an Interactions Endpoint URL switches interaction delivery to HTTP | — |

Sources: `interactions/overview#preparing-for-interactions`, `platform/interactions`, `topics/rate-limits#global-rate-limit`.

## Key numbers (verify live before quoting to users)

| Fact | Value | Source |
|---|---|---|
| Initial interaction response deadline | 3 seconds | `interactions/receiving-and-responding` |
| Interaction token lifetime | 15 minutes | `interactions/receiving-and-responding` |
| Webhook Events acknowledgement | 204 within 3 seconds; retries up to 10 minutes | `events/webhook-events` |
| Guilds per Gateway shard | max 2500; sharding mandatory at 2500+ | `events/gateway#sharding` |
| Privileged intent review threshold | 10,000 unique users who can see the app; reapply yearly; 90-day window after notice (as of 2026-12) | `gateway/getting-started-with-privileged-intent-review` |
| App verification | required to grow past 100 servers; owner identity check via Stripe (per the Help Center, not in the API docs; re-check live) | https://support-dev.discord.com/hc/en-us/articles/23926564536471 |
| Global REST limit | 50 requests/second per bot (as of 2026-12) | `topics/rate-limits#global-rate-limit` |
| Invalid request ban | 10,000 invalid (401/403/429) requests per 10 minutes per IP | `topics/rate-limits` |
| Command caps | 100 global `CHAT_INPUT`, 15 `USER`, 15 `MESSAGE`, 1 `PRIMARY_ENTRY_POINT`; same per guild except entry point | `interactions/application-commands#registering-a-command` |
| Command creates | 200 per day per guild | same |
| Tags on an app | max 5 | `resources/application#edit-current-application` |
| Default install contexts of a new app | guild install only | `resources/application#setting-supported-installation-contexts` |

## Combinations that work well

- **Gateway bot with slash commands**: the standard community bot. Interactions and events share one connection.
- **HTTP interactions + REST**: serverless bot that still creates messages, roles or threads using the bot token from secrets.
- **Gateway bot + Webhook Events**: Gateway for guild events, Webhook Events for entitlement or authorization events without polling.
- **Activity + bot**: a bot command responds with the `LAUNCH_ACTIVITY` callback; the bot posts results back to the channel.
- **Guild + user install**: one app, per-command `integration_types` and `contexts`.
- **OAuth2 + bot**: web dashboard (user OAuth2) that configures the bot's per-guild settings.

## Official docs

- `quick-start/overview-of-apps`
- `platform/bots`, `platform/interactions`, `platform/webhooks`, `platform/oauth2-and-permissions`, `platform/activities`, `platform/social-layer`
- `resources/application`
- `interactions/overview`
- `events/gateway`, `events/webhook-events`
- `topics/oauth2`, `topics/rate-limits`
- `tutorials/developing-a-user-installable-app`, `tutorials/hosting-on-cloudflare-workers`, `tutorials/configuring-app-metadata-for-linked-roles`
