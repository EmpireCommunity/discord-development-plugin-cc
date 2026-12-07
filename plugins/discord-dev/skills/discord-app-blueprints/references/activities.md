> Verified: 2026-12-07 against discord-api-docs@0a2391b, embedded-app-sdk@b5f4774 (main after the v2.5.0 tag; behavior below is released 2.5.0 unless marked "main only"), embedded-app-sdk-examples@14d6399 (MIT), getting-started-activity@74f026b (no license: described only). External, read 2026-12-07: colyseus/discord-embedded-app-sdk (MIT per its README), Colyseus docs and README (MIT).

# Activity blueprints

Architecture blueprints for Activities (web apps in an iframe, Embedded App SDK). This file decides **shape**: where state lives, how players connect, how the app grows. For SDK names, the auth code, the proxy and the portal steps, use the `discord-activities` skill (`multiplayer-and-launch.md`, `proxy-and-networking.md`, `sdk-commands-and-events.md`, `production-readiness.md`). Rules R1–R19 are in `discord-app-architecture`. Official pages: `https://docs.discord.com/developers/...` (append `.md` for markdown).

Pick a blueprint:

| The idea | Blueprint |
|---|---|
| Everyone acts at once (arena, racing, party brawler, live drawing game) | A. Real-time multiplayer game |
| Players take turns or answer rounds (board, card, trivia, word games) | B. Turn-based or party game |
| People consume or build something together (watch, listen, whiteboard) | C. Shared experience |
| Any of the above plus paid items or subscriptions | D. Monetized Activity (layer on A, B or C) |

## Common to every Activity (read first)

**Auth flow.** `new DiscordSDK` → `ready()` → `commands.authorize` (code) → POST the code to **your** backend → backend exchanges it with the client secret → returns only the `access_token` → `commands.authenticate`. The client secret and bot token never reach the bundle (R1, R19). The `activity-react-vite` template implements this; `discord-activities` explains each step.

**Session identity (do this once, reuse everywhere).** In the token route, also: resolve the user with `GET /users/@me` (never trust an ID from the client), call Get Application Activity Instance (`GET /applications/{app_id}/activity-instances/{instance_id}`, bot token) and require the user in `users`, then issue **your own short-lived signed session token** bound to `(user_id, instance_id)`. Every later HTTP call and WebSocket join presents that token. The Colyseus community template does a version of this: its `/discord_token` route exchanges the code, calls `users/@me` and returns a JWT that the room's `onAuth` verifies (it skips the instance check; add it). Source: https://docs.discord.com/developers/activities/development-guides/multiplayer-experience ("Preventing unwanted activity sessions").

**Where state lives.**

| State | Home | Key |
|---|---|---|
| Live session (lobby, board, positions, playback) | Your server, in memory | `instanceId` (same for everyone in the session; never reused after the last participant leaves) |
| Things that outlive a session (saved games, stats, purchases granted) | Database | your own IDs + `user_id`, `guild_id`/`channel_id` taken from the verified instance `location` |
| UI-only (camera, menus) | Client | none |

Everyone who opens the app in a channel while an instance is running joins that instance and gets the same `instanceId`, so a second group in the same channel shares the session (plan spectators or a queue, not a second room). Instances end when the last participant leaves, and the next launch in the same place gets a new `instanceId` (multiplayer-experience, design-patterns). Persist anything worth keeping **before** you dispose a room.

**Networking.** Serve the SPA and the backend behind the `/` URL Mapping and use relative paths (`/api/token`, `/api/ws`): no extra mapping, and the template's Vite dev proxy already forwards `/api` with `ws: true`. The proxy supports WebSockets (`wss` mappings); **WebRTC is not supported** and WebTransport is not available yet, so peer-to-peer designs are out (https://docs.discord.com/developers/activities/development-guides/networking). `/.proxy/` prefixes still work but are no longer required (change log 2025-07-30). Browsers cannot set headers on a WebSocket: send the session token in the first message, not in the URL.

**What to log.** `instance_id`, `launch_id`, user IDs, event type, latency, errors, funnel steps (launch → first action → game start → game end, games per session, group size: the metrics Discord suggests in https://docs.discord.com/developers/activities/design-patterns). Never codes, access tokens, session tokens or the secret (R1). Keep only what the feature needs (R14).

**Local testing.** Two loops: (1) UI loop in a normal browser with `DiscordSDKMock` (chosen when `frame_id` is missing from the URL). The mock's `instanceId` is a fixed constant, so several tabs land in the same room; `sdk-playground/packages/client/src/discordSdk.tsx` gives each tab a random mock user stored in `sessionStorage`, a good pattern for multi-player UI tests. A mock cannot get a real OAuth code, so the server needs a dev-only bypass; the Colyseus template's `mock_code` branch is marked "remove in production": gate yours on an explicit dev flag and test that production rejects it. (2) Real loop: dev application, tunnel to Vite, `/` mapping to the tunnel host, two or more real accounts on desktop **and** a phone. Details: `discord-activities` (`proxy-and-networking.md`), `discord-testing`.

**Production readiness.** Separate dev/staging/prod applications, own host on `/`, hashed assets, static egress IP, `INVALID_COMMAND` fallbacks, layout and mobile checks: `discord-activities` `production-readiness.md`.

**Reference implementations (study, do not copy blindly).**
- `embedded-app-sdk-examples/discord-activity-starter` (MIT): Vite client in `packages/client`, Express server in `packages/server/src/app.ts` with one `/api/token` route. Single-player skeleton, no shared state.
- `embedded-app-sdk-examples/sdk-playground` (MIT): React client, Cloudflare Worker server; `packages/server/src/handlers/` has the instance check (`getActivityInstanceHandler.ts`), proxy header verification (`proxyAuthExampleHandler.ts` + `packages/shared/src/crypto.ts`) and IAP (`iapHandler.ts`).
- `embedded-app-sdk-examples/nested-messages` (MIT): a parent page owns the SDK and relays messages to a nested iframe; the pattern for game engines that need their own document.
- `getting-started-activity` (no license): the docs tutorial's minimal Vite client plus a ~40-line Express `/api/token` server.
- No in-repo example keeps shared multiplayer state. The examples README lists community templates; **colyseus/discord-embedded-app-sdk** (MIT; `apps/client` PixiJS + Vite, `apps/server` Colyseus) is the closest to blueprint A. Colyseus (https://colyseus.io, MIT) is an authoritative Node.js multiplayer framework: rooms with lifecycle hooks (`onCreate`, `onAuth`, `onJoin`, `onLeave`, `onDispose`), state declared as `Schema` classes that it syncs to clients as binary delta patches (default patch rate 50 ms), client input through `room.send` to the room's message handlers, matchmaking with `joinOrCreate`, `allowReconnection` for dropped clients, and multi-process scaling with Redis (`RedisPresence`, `RedisDriver`) where each room lives on one process. The template keys rooms with `filterBy(['channelId'])` and `maxClients = 4`, and its `move` handler stores client coordinates without checks. Change those three things: key by `instanceId` (Discord's documented key), handle more participants than seats (spectators) instead of letting overflow players be matched into another room, and validate every message.

---

## A. Real-time multiplayer game

### When to use

All players act simultaneously and see each other within a fraction of a second. If a 1-second delay would be fine, use B.

### App type and install

Activity with a small authoritative game server. Guild and user install (`applications.commands`) so it launches in servers, DMs and group DMs. No Gateway bot needed.

### SDK scopes and commands

`identify` only to start (R3). Participants (`getActivityInstanceConnectedParticipants`, SDK 2.4.0+, and `ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE`) and `ACTIVITY_LAYOUT_MODE_UPDATE` need no scope. Add `rpc.voice.read` only to show who is speaking (`SPEAKING_START`/`SPEAKING_STOP`), `guilds.members.read` only for server nicknames and avatars, `rpc.activities.write` only for `setActivity` presence. No Gateway intents.

### Permissions and scopes

Install scope `applications.commands` only (R3). Bot token on the server for the instance check. `openInviteDialog` fails without `CREATE_INSTANT_INVITE` and in DMs. OAuth2 redirect URI placeholder per `discord-activities`.

### Architecture

```
Discord client iframe  https://<app_id>.discordsays.com
  SPA ── POST /api/token ─┐
  SPA ══ WSS  /api/ws ════╡  Discord proxy (CSP, URL Mapping "/" -> game.example.com)
                          ▼
  game.example.com  HTTP: static SPA, /api/token (exchange, /users/@me, instance check, session token)
                    WS:   rooms = Map<instanceId, Room>; fixed-rate tick; snapshots + deltas
                          │ bot token: GET /applications/{id}/activity-instances/{instance_id}
                          ▼
                     discord.com/api        DB: match results, stats (written on room dispose)
```
- **Join:** WS opens → first message `{session_token}` → server verifies it, looks up or creates `rooms[instanceId]`, sends a **full snapshot**, then deltas. Late joiners get the same snapshot and start as spectators until the next round if joining mid-round would be unfair (design-patterns: drop-in, drop-out).
- **Tick and sync:** clients send **inputs** (with a sequence number), never positions or results. The server simulates at a fixed rate, validates, and broadcasts state changes; clients interpolate other players and may predict their own movement, reconciling with the server's last processed sequence. Pick the rate from the game's needs; a framework such as Colyseus sends patches every 50 ms by default.
- **Reconnection:** on socket close keep the player's seat for a grace period (Colyseus: `allowReconnection`); the client reconnects with the same session token and receives a fresh snapshot. Refresh the session token before it expires.
- **Host migration:** the server owns the state, so nothing migrates. A "leader" (who picks settings, starts rounds) is only a role: reassign it to the longest-connected remaining player when the leader's socket closes or they leave the participants list.
- **Instance end:** when no sockets remain after the grace period, persist results, then dispose the room. A disconnected socket is not proof of leaving; the participants event is the client's view, and the instance API is the server's.
- **Mobile and layout:** support touch input; respect safe areas (`--discord-safe-area-inset-*` CSS variables); set a default orientation for phones and tablets in the portal and, if needed, `setOrientationLockState`; in PIP and grid layouts show a compact or spectator view and keep the socket open; react to `THERMAL_STATE_UPDATE` (`SERIOUS`/`CRITICAL`) by lowering effects; for orientation use CSS media queries rather than the docs' `ORIENTATION_UPDATE` (absent from SDK `main`); keep the first bundle small and avoid heavy WASM on iOS (design-patterns, https://docs.discord.com/developers/activities/development-guides/layout, .../mobile). If an engine needs its own document, follow `nested-messages`.

### Data model

```
Room (memory):  instanceId, launchId, location {guildId?, channelId}, phase, tick,
                players: Map<userId, {sessionId, connected, lastInputSeq, role, displayName}>,
                spectators: Set<userId>, world state (game-specific)
Match (DB):     id, instance_id, guild_id?, channel_id, started_at, ended_at, result JSON
PlayerStats:    user_id, games, wins, ... (only what the game shows)
```

### Interaction design

Keep the default Entry Point command (handler `DISCORD_LAUNCH_ACTIVITY`) unless you need your own launch message. Optional `/play` slash command or a "Play" button answered with `LAUNCH_ACTIVITY` (callback 12) within 3 s (R5); its `custom_id` follows R12, for example `arena:v1:launch`. In-game UI is your own HTML, not message components. Prompt `openInviteDialog` when a round lacks players.

### Scaling path

(1) One process, rooms in memory: handles many concurrent instances; the limit is CPU per tick. (2) Several processes: every connection for one `instanceId` must reach the process that holds that room. Either route by `instanceId` in front (consistent hashing, or a room registry in Redis that maps `instanceId` → node), or use the framework's clustering (Colyseus: Redis presence and driver, a public address per process). Through Discord's proxy, per-node addresses need URL Mappings; parameter matching (`/node/{n}` → `{n}.game.example.com`) covers many nodes with one mapping (https://docs.discord.com/developers/activities/development-guides/local-development, URL mapping rules). (3) Persist results asynchronously; shard the database by nothing until you must.

### Pitfalls

- Keying rooms by `channelId` or `guildId`: a new launch in the same channel can attach to a stale room. Key by `instanceId`.
- Trusting client messages (positions, scores, "I won"): validate types, bounds, rates and game rules on the server.
- Seat limits that split one instance across two rooms; show spectators instead.
- Absolute `wss://host` URLs: blocked by the CSP; use relative `/api/ws` or a mapped prefix.
- Relying on WebRTC or P2P: unsupported.
- Using `getInstanceConnectedParticipants` on SDK `main` or a future major (removed there); require SDK 2.4.0+ and the new name.

### Policy and safety risks

Any in-game chat or user-drawn content is user-generated content: provide reporting and moderation (Developer Policy, see `discord-security-compliance` `policy-summary.md`). Privacy: for sessions that mix users from different servers, anonymize names and avatars by default (design-patterns). Age assurance (change log 2026-09-22) may require users to confirm their age group for age-restricted Activities.

### Start from

`activity-react-vite`; add a WebSocket endpoint to `server/src/server.ts` on `/api/ws` and a room manager module. Alternative: start from colyseus/discord-embedded-app-sdk (MIT) instead of a plugin template, and apply the three fixes above plus the instance check from the template's `server/src/token.ts`.

### Sources

activities/development-guides/multiplayer-experience, .../networking, .../local-development, .../layout, .../mobile, activities/design-patterns, developer-tools/embedded-app-sdk, interactions/receiving-and-responding (callback 12), change-log; colyseus/discord-embedded-app-sdk (`apps/server/src/app.config.ts`, `apps/server/src/rooms/MyRoom.ts`, `apps/client/src/main.ts`); https://docs.colyseus.io (rooms, state sync, scalability).

---

## B. Turn-based or party game

### When to use

Players act in turns or timed rounds (board and card games, trivia, drawing-and-guessing rounds, word games). Latency of a second is fine; sessions may pause and resume.

### App type and install

Activity plus backend; guild and user install. Add an interactions endpoint (HTTP) only if you use an `APP_HANDLER` Entry Point, a `/play` command or turn-reminder messages.

### SDK scopes and commands

`identify`. Participants and layout events (no scope). `shareLink` and `openInviteDialog` (no scope). No intents.

### Permissions and scopes

Bot token server-side for the instance check. Posting reminder messages needs either an interaction token (valid 15 minutes, R5) or a bot in the server with Send Messages (R11); user-installed apps cannot post where the user cannot (R18).

### Architecture

A server-side state machine; WebSocket for push (polling also works but costs more). Every transition is a validated command:
```
LOBBY ──start (leader, >= min players)──▶ TURN(player, deadline) ──move valid──▶ TURN(next) ...
   ▲                                          │ deadline passed: auto-skip / forfeit
   └──────────────── rematch ◀── FINISHED ◀───┘ win condition (computed on server)
```
- **Persistence across sessions:** keep `Game` in the database, not only in memory, and bind the running instance to it (`instanceId → gameId`). Because the next launch gets a new `instanceId`, resuming works through either the verified `location` (offer "resume the unfinished game in this channel") or a share link: `shareLink({ message, custom_id })` with an opaque game reference; on launch `discordSdk.customId` returns it. Treat `customId` as untrusted: look it up server-side and check the user may join that game.
- **Idle players:** a per-turn deadline stored with the game; a server timer (or a job that scans due deadlines after restarts) skips or forfeits. Start a grace timer when a player leaves the participants list or their socket closes.
- **Launching:** default Entry Point (Discord posts the launch message), or `APP_HANDLER` (handler 1) when you want your own message or to gate launches: your endpoint answers `LAUNCH_ACTIVITY` within 3 s. A bot or HTTP app can post "Your turn" with a button whose interaction is answered with `LAUNCH_ACTIVITY` (discord.js 14 exposes `launchActivity()` on command, component and modal-submit interactions). See `discord-activities` `multiplayer-and-launch.md`.
- **Invites:** call `openInviteDialog` when the lobby is below the minimum (it fails in DMs and without `CREATE_INSTANT_INVITE`; check `guildId` and `getChannelPermissions` first).

### Data model

```
Game:       id, status (lobby|active|finished), rules_version, location {guild_id?, channel_id},
            state JSON (board, hands, scores), turn_user_id, turn_deadline, version (optimistic lock)
GamePlayer: game_id, user_id, seat, joined_at, left_at
Session:    instance_id -> game_id (expires with the instance)
```
Use the `version` column for compare-and-set so two simultaneous moves cannot both apply.

### Interaction design

Entry Point command (one global, type 4); optional `/play` or `/resume` with `contexts` per R18. Reminder buttons: `turn:v1:open:<gameId>` (R12), answered with `LAUNCH_ACTIVITY`. Do not DM players turn reminders unless they opted in (Developer Policy: no unsolicited DMs).

### Scaling path

(1) One process + SQLite or Postgres. (2) Several stateless processes: the database is the source of truth; push via a pub/sub channel per `gameId` (for example Redis) so any process can notify sockets it holds. (3) Move deadline handling to a single scheduler or a queue.

### Pitfalls

Keeping games only in memory (a deploy kills every game); trusting the client to say whose turn it is; timers that do not survive restarts; resuming from an unchecked `customId`; posting reminders after the interaction token expired.

### Policy and safety risks

No real-money gambling mechanics (Developer Policy: no illegal gambling). Free-text answers (trivia, drawing guesses) are user content: filter or report as in A. Avoid paywalls before first play (design-patterns).

### Start from

`activity-react-vite` (add the database and a WS endpoint). For `APP_HANDLER` or reminders, add `http-interactions-worker` (HTTP) or `bot-discordjs-ts` / `bot-discordpy` if you already run a bot.

### Sources

activities/development-guides/multiplayer-experience, .../growth-and-referrals, .../user-actions, activities/design-patterns, interactions/application-commands (Entry Point handlers), interactions/receiving-and-responding, developer-tools/embedded-app-sdk (`shareLink`, `openInviteDialog`).

---

## C. Shared experience (watch together, listen together, whiteboard)

### When to use

The point is doing something together rather than winning: synchronized media, a shared canvas, a collaborative playlist. Discord warns Activities are not screen sharing: each participant should affect the experience (design-patterns).

### App type and install

Activity plus backend; guild and user install. Media and assets come from hosts you map.

### SDK scopes and commands

`identify`; `rpc.voice.read` if you show speakers; participants and layout events. `openExternalLink` (user confirms) for content that cannot play inside. No intents.

### Permissions and scopes

Bot token for the instance check. Every media, CDN or API host needs a URL Mapping (or `patchUrlMappings` for libraries that hard-code hosts).

### Architecture

- **Playback sync (watch, listen):** the server holds one authoritative record per instance: `{itemId, status, anchorPosition, anchorServerTime, rate, version}`. Clients estimate their clock offset to the server (a few ping round trips, keep the lowest-latency sample) and compute `position = anchorPosition + (serverNow - anchorServerTime) × rate`. Small drift: nudge `playbackRate`; large drift: seek. Every control (play, pause, seek, skip) is a request to the server, which bumps `version` and broadcasts; clients ignore stale versions.
- **Host controls:** Discord suggests host controls so playback is not chaotic, while everyone can still participate (suggest or vote on the queue). Reassign the host as in A.
- **Whiteboard:** an append-only operation log per instance with server-assigned sequence numbers; late joiners get the latest snapshot plus later operations; snapshot periodically. A CRDT library is an option when offline edits matter; plain server ordering is enough otherwise.
- **Content availability:** if an item is not available to everyone (for example region-restricted), say so when it is queued and when it plays (design-patterns).

### Data model

`Session(instance_id, host_user_id, playback record, queue[{item_id, added_by}])`; whiteboard: `Board(id, instance_id or saved_board_id, snapshot, last_seq)`, `Op(board_id, seq, user_id, payload)`. Persist boards users choose to save; drop the rest when the instance ends.

### Interaction design

Default Entry Point; optional `/watch <link>` style command whose input you validate server-side and answer with `LAUNCH_ACTIVITY`. `openShareMomentDialog` for sharing a created image (upload it to Discord's CDN first; see `discord-activities`).

### Scaling path

Same as A (instance affinity), but traffic is light; one process goes far. Media bandwidth is the real cost: serve files from a CDN you map, not through your app server.

### Pitfalls

Syncing by "everyone press play now" (drifts within minutes); letting each client control playback directly; embedding third-party players whose scripts and media load from unmapped hosts (`blocked:csp`); forgetting mobile volume and audio behavior (test on devices).

### Policy and safety risks

You must have the rights to show or stream the content you serve, and third-party players and APIs have their own terms; check them before building, and follow Discord's Developer Terms (compliance with laws) and Developer Policy (summary in `discord-security-compliance`). Shared canvases and queues are user content: moderation and reporting as in A.

### Start from

`activity-react-vite`; add a WS endpoint and the playback or board module.

### Sources

activities/design-patterns (Co-Watching / Co-Listening, Interaction over Isolation), activities/development-guides/networking, .../local-development (mapping rules), .../user-actions, developer-tools/embedded-app-sdk.

---

## D. Monetized Activity (layer on A, B or C)

### When to use

You sell cosmetics, consumables, unlocks or a subscription inside the Activity. Detail: the `discord-monetization` skill (`activities-iap.md`).

### App type and install

As the base blueprint; monetization must be enabled for the app (https://docs.discord.com/developers/monetization/enabling-monetization). SKUs are created in the portal and published to "Store and API" or "API only" (only buyable from your storefront).

### SDK scopes and commands

`getSkus` and `getEntitlements` for display, `startPurchase({ sku_id })` to open Discord's purchase modal, `PriceUtils.formatPrice` for localized prices. `startPurchase` is listed as supported on **Web only, not iOS or Android** in the SDK reference (as of 2026-12): check `discordSdk.platform` (`mobile` / `desktop`) and hide or replace buy buttons on mobile.

### Permissions and scopes

Bot token on the backend for List Entitlements (`GET /applications/{app_id}/entitlements?user_id=…`) and Consume an Entitlement.

### Architecture

```
client: getSkus -> storefront -> startPurchase -> (SDK ENTITLEMENT_CREATE, or purchase promise resolves)
           └─ POST /api/entitlements/refresh (session token) ─▶ backend: List Entitlements (bot token)
backend source of truth: List Entitlements + ENTITLEMENT_* via Webhook Events or Gateway -> grant perks (DB)
consumables: grant once per entitlement id, then POST .../entitlements/{id}/consume
```
- **Trust the SDK for display, verify on the server** before granting anything: a forged RPC client can fake `getEntitlements` (https://docs.discord.com/developers/monetization/implementing-iap-for-activities, "Data Security Considerations").
- Take the user ID from the session token, never from the request path. `sdk-playground`'s `iapHandler.ts` accepts `user_id` in the URL and answers with `Access-Control-Allow-Origin: *`: fine for a demo, not for production.
- The SDK has an `ENTITLEMENT_CREATE` event and the IAP guide tells you to subscribe to it, while the SDK reference page still marks it "coming soon": use it only as a hint to refresh, and always re-verify on the backend.
- Map perks by SKU **id**, never by name; a SKU can be unpublished or deleted in the portal, but entitlements already bought stay valid (subscriptions until the end of the billing period) and deleted SKUs still appear in List SKUs, so keep the perk mapping for every SKU you ever sold (https://docs.discord.com/developers/monetization/managing-skus).

### Data model

`Grant(entitlement_id PK, user_id, sku_id, granted_at, consumed_at?)`; inventory or perks per user. The primary key on `entitlement_id` makes granting idempotent across webhook retries and client refreshes.

### Interaction design

Storefront in the Activity; optional bot-side premium button (button style 6 with `sku_id`) or store link for mobile users. Filter out test-mode entitlements (type `TEST_MODE_PURCHASE` = 4) in production views.

### Scaling path

Single backend first; move entitlement processing to a queue fed by Webhook Events when volume grows.

### Pitfalls

Granting from client data; not consuming consumables (the user cannot buy again); showing a buy button that fails on mobile; paywalls before first play and pay-to-win (design-patterns advises against both).

### Policy and safety risks

Sell paid features through Discord's Premium Apps where supported (Developer Policy, see `discord-security-compliance`); parent-set spending limits and age assurance may block some purchases (change log 2026-09-22); no gambling-like mechanics with real money.

### Start from

`activity-react-vite` plus the base blueprint; add an entitlements module on the server. SKU listing and test entitlements: the MCP tools and flows in `discord-monetization`.

### Sources

monetization/implementing-iap-for-activities, monetization/enabling-monetization, resources/entitlement (List, Consume, `TEST_MODE_PURCHASE`), events/webhook-events (`ENTITLEMENT_CREATE`), developer-tools/embedded-app-sdk (`startPurchase` platforms, `ENTITLEMENT_CREATE`), activities/design-patterns (Monetization Considerations); SDK `src/utils/PriceUtils.ts`, `src/Constants.ts` (`Platform`); `sdk-playground/packages/server/src/handlers/iapHandler.ts`, `packages/client/src/pages/InAppPurchase.tsx`.
