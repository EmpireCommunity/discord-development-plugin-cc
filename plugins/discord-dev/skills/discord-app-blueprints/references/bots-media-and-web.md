> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord-examples (airhornbot@2424119 no license, discord-example-app@0cb592a MIT, cloudflare-sample-app@a43d1e4 MIT, avatar-remix-bot@711d0ee MIT, linked-roles-sample@c077b2e no license), discord.js@14.28.1. External, read 2026-12-07: Lavalink docs (lavalink.dev: home, `api/`, `api/rest`; MIT per the site footer) and its GitHub releases page.

# Blueprints: media and web apps (music, dashboard, HTTP-only, user-installable)

Docs paths are relative to `https://docs.discord.com/developers/` (append `.md` for markdown). "R#" are the rules in the `discord-app-architecture` skill. Limits marked "as of 2026-12" are volatile (R17). Example repos are described in our own words; nothing is copied from the unlicensed ones.

## Music and audio

### When to use

The bot plays audio in voice or Stage channels: short clips (soundboard style) or queued tracks (music). Protocol, DAVE, libraries and FFmpeg are in the `discord-voice` skill; this blueprint only decides the shape.

### App type and install

Guild install, `contexts [GUILD]`. **Gateway bot, always-on host with outbound UDP.** Voice needs the shard that owns the guild to send Update Voice State (op 4) and receive `VOICE_STATE_UPDATE`/`VOICE_SERVER_UPDATE`; HTTP-only and serverless apps cannot do voice.

### Intents

`GUILDS` + `GUILD_VOICE_STATES`, nothing privileged. airhornbot asks for exactly these two (`bot/src/bot.ts`).

### Permissions and scopes

`bot` + `applications.commands`; `CONNECT`, `SPEAK`; `SEND_MESSAGES`/`EMBED_LINKS` for "now playing". Check `CONNECT` in the user's channel before joining, as airhornbot does (`bot/src/discord/buttons/PlaySoundButton.ts`). Stage specifics: `discord-voice`.

### Architecture

**In-process audio (small, clips, local files)** — Discord's airhornbot:
- Two processes sharing Postgres (Prisma): the **bot** (discord.js, auto or explicit sharding from env) and a **web** process (Express) that serves the static website, streams global usage stats as Server-Sent Events, and exposes an admin API guarded by an API-key header to manage sounds and re-register commands.
- Commands are generated from database rows (one slash command per sound group, plus `/soundboard` that posts buttons). Registration on ready is behind an env flag, off by default (R6).
- Per-guild in-memory queue (`bot/src/utils/AirhornAudio.ts`): the first request creates the queue, joins (waits up to 30 s for Ready), plays local `.opus` files one by one (5 s to start, 5 s to finish), then **disconnects as soon as the queue is empty**; an error drops the queue. A cap on queued items (env, default 3) stops spam. Usage counters are written through a single-concurrency queue (`QueueHandler.ts`).
- It depends on a pre-release `@discordjs/voice` build; follow `discord-voice` for the minimum DAVE-capable versions instead.

**Lavalink node (music at scale)** — Lavalink, described by its docs as a standalone audio-sending node based on Lavaplayer (MIT):
```
user ─/play─▶ bot ─REST /v4/loadtracks─▶ Lavalink ─▶ track list
bot ─op 4 join─▶ Discord ─VOICE_STATE_UPDATE + VOICE_SERVER_UPDATE─▶ bot
bot ─PATCH /v4/sessions/{sid}/players/{guild} {voice:{token,endpoint,sessionId,channelId}}─▶ Lavalink
Lavalink ═ voice UDP ═▶ Discord        Lavalink ─WebSocket events (ready, player/track events)─▶ bot
```
The bot forwards the voice token, endpoint and session to the node and must **not** open the voice connection with its own library. Lavalink session resuming keeps players alive across a bot restart, but if the shard's Gateway connection dies, its audio dies too; if a node dies, leave voice by sending op 4 with `channel_id: null`. Lavalink 4.2.0 was its first release with DAVE support (per its GitHub releases): require 4.2.0+. Use a maintained client from lavalink.dev's Clients page. Bot-side details (voice-state forwarding, DAVE versions, node failure, serving local audio to the node, review checklist): `discord-voice` skill, `references/lavalink.md`.

### Data model

```
guild_music_settings(guild_id PK, dj_role_id NULL, announce_channel_id NULL, idle_timeout_s, default_volume)
queue (per guild): in memory (in-process) or node player + Redis list (Lavalink, several bot processes)
no audio is stored
```

### Interaction design

`/play query` (autocomplete must answer within 3 s: cache searches), `/queue`, `/skip`, `/pause`, `/stop`, `/leave`. Controls on the now-playing message: `music:v1:ctl:<pause|skip|stop>` (the guild comes from the interaction, not the `custom_id`); at click time check the clicker is in the bot's voice channel (or has the DJ role). airhornbot's buttons carry JSON in `custom_id` with a name and version `v`, and reject outdated versions with "run the command again": the right idea (R12), but JSON wastes the 100-character budget; prefer `ns:v1:action:args`.

### Scaling path

In-process (one process, clips, a few dozen concurrent streams per host; CPU grows with every FFmpeg/Opus pipeline) → shard the bot (`discord-gateway`) → Lavalink node: move audio to one or more Lavalink nodes and balance players by node stats; the bot stays light.

### Pitfalls

- Idle handling: leave when the queue ends or when no humans remain (track `VOICE_STATE_UPDATE`); always clean up connections and FFmpeg processes.
- Never pass user strings to FFmpeg or a node as raw paths (`discord-voice`).
- Two playback owners for one guild (two processes, or library + Lavalink) fight over the connection: one owner per guild.
- Old voice stacks without DAVE fail with close code 4017 (`discord-voice`).

### Policy and safety risks

Discord's docs say nothing about audio sources. The operator is responsible for having the rights to what is streamed and for each source site's terms; Lavalink search prefixes for third-party sites do not make streaming them permitted. Prefer licensed, user-uploaded or own audio; state this neutrally to the user and point to `discord-security-compliance`. Receiving or recording users' audio is user data (`discord-voice` policy section, R14).

### Start from

`bot-discordjs-ts` or `bot-discordpy`, then the `discord-voice` examples (`music-player.ts`, `voice_bot.py`).

### Sources

`topics/voice-connections`, `events/gateway-events` (Update Voice State, Voice Server Update), `events/gateway#list-of-intents`; airhornbot `bot/src/**`, `bot/prisma/schema.prisma`; https://lavalink.dev/, https://lavalink.dev/api/, https://lavalink.dev/api/rest, https://github.com/lavalink-devs/Lavalink/releases.

## Web dashboard with "Sign in with Discord"

### When to use

Admins configure a bot per server in a browser (settings, logs, stats) instead of long command chains.

### App type and install

The bot (any delivery model) plus a web server that is a **confidential OAuth2 client** using the authorization code grant with `state` and PKCE (R19; details in `discord-oauth2-permissions`).

### Intents

None for the web side. The bot keeps its own; it needs `GUILDS` to keep a "guilds the bot is in" table current.

### Permissions and scopes

User login: `identify guilds` (add `guilds.members.read` only if you need the user's roles or nickname in a server). "Add bot" button: an install URL with `bot applications.commands` and minimal `permissions`; `guild_id` preselects the server and `disable_guild_select=true` locks it. The `guild_id` returned on the redirect is only a hint, not proof the bot joined.

### Architecture

```
/login ─(state + PKCE in session)─▶ discord.com/oauth2/authorize ─▶ /callback: check state, exchange code (server)
  ─▶ GET /users/@me, GET /users/@me/guilds ─▶ session {userId, manageable guild IDs} (tokens discarded or encrypted)
dashboard list = guilds where owner OR (permissions & ADMINISTRATOR) OR (permissions & MANAGE_GUILD)
                 ∩ bot_guilds (maintained by the bot on GUILD_CREATE / GUILD_DELETE)
save settings ─▶ re-authorize server-side ─▶ DB (version++) ─▶ notify bot ─▶ bot drops cached settings
```
- `permissions` on each partial guild is the user's guild-level total (roles, no channel overwrites or implicit permissions), which is exactly what "can manage this server" needs. It is a snapshot from login: on every write, re-check with the bot token via Get Guild Member Permissions (`GET /guilds/{guild.id}/permissions/member/{user.id}`, added 2026-10-30) or the bot's member cache.
- `GET /users/@me/guilds` returns up to 200 guilds, so user tokens need no pagination; cache it per session (R7). (Bot tokens on large bot sharding must pass `shard`, changelog 2026-09-15: another reason to keep `bot_guilds` in your DB.)
- Invalidation, simplest first: the bot reads settings from the DB with a short TTL cache; or a `version` column checked on use; or pub/sub (for example Redis) to push `settings:<guildId>` to every shard.
- Linked Roles: the same web app can host the verification URL (`role_connections_verification_url`, portal or `PATCH /applications/@me`). linked-roles-sample shows the flow (signed short-lived state cookie, `role_connections.write identify`, refresh before pushing metadata) but keeps tokens in a memory map: persist them encrypted.

### Data model

```
bot_guilds(guild_id PK, joined_at)                 guild_settings(guild_id PK, ..., version, updated_by, updated_at)
sessions(id PK, user_id, manageable_guild_ids, expires_at [, access/refresh tokens encrypted, only if needed])
audit(guild_id, user_id, change JSON, at)          -- who changed what from the web
```

### Interaction design

`/dashboard` replies with a **link button** (link buttons carry a `url`, no `custom_id`, and send no interaction) to `https://<your-domain>/guild/<guildId>`. No secrets or tokens in URLs.

### Scaling path

One web instance + bot sharing a DB → several web instances with sessions in DB/Redis → pub/sub invalidation when the bot runs many shards or processes.

### Pitfalls

Trusting client-side permission checks or the redirect's `guild_id`; missing CSRF protection on settings forms; using the implicit grant; logging codes or tokens (R1); settings that make the bot post user text without restrictive `allowed_mentions` (R8). Authorization responses now include `iss` (changelog 2026-10-14): see `discord-oauth2-permissions`.

### Policy and safety risks

Request only `identify guilds`; use the guild list only to show manageable servers; cover the dashboard in the privacy policy; delete sessions and tokens when no longer needed (R14).

### Start from

None for the web part: start from `bot-discordjs-ts` (or `bot-discordpy`) for the bot and a server-rendered web framework, following `discord-oauth2-permissions`. The code exchange in `activity-react-vite` (`server/src/token.ts`) shows a server-side exchange but has no redirect or `state` handling.

### Sources

`topics/oauth2` (authorization code grant, state, bot authorization flow), `resources/user#get-current-user-guilds`, `resources/guild` (guild object `permissions`, Get Guild Member Permissions), `topics/permissions`, `resources/application-role-connection-metadata`, `components/reference#button`, `change-log` (2026-09-15, 2026-10-14, 2026-10-30); linked-roles-sample `src/server.js`, `src/discord.js`, `src/storage.js`.

## HTTP-only serverless app

### When to use

Everything happens through commands, components and modals; no reaction to joins, messages or reactions; no voice or presence. Traffic is bursty or small and you want scale-to-zero or edge hosting. It beats a Gateway bot when there is nothing to listen to.

### App type and install

Interactions Endpoint URL (setting it moves interaction delivery off the Gateway). Guild and/or user install (R18). App-level events (authorization, entitlements) can arrive separately as Webhook Events (`discord-webhooks-and-events`).

### Intents

None: there is no Gateway connection.

### Permissions and scopes

`applications.commands` alone is enough when the app only answers interactions; cloudflare-sample-app's `/invite` builds a link with only that scope. Add `bot` + minimal permissions only for REST calls outside interaction responses (posting elsewhere, roles, threads).

### Architecture

```
Discord ─POST (signed)─▶ verify Ed25519 on raw body (R9) ─▶ PING→PONG ─▶ route by name / custom_id prefix
  ├─ fast: respond inline (type 4 message, 7 update, 9 modal)
  └─ slow: respond 5/6 (deferred) ─▶ background (Workers ctx.waitUntil, or a queue for long/retryable jobs)
                                   ─▶ PATCH /webhooks/{app_id}/{token}/messages/@original  (within 15 min)
```
- **discord-example-app** (MIT): Express + `verifyKeyMiddleware` from `discord-interactions`; a rock-paper-scissors game whose state lives in a plain in-memory object keyed by interaction ID, with IDs like `accept_button_<gameId>`. Fine for the tutorial, wrong for production: lost on restart, not shared between instances, never shared on serverless, and unversioned IDs (R12). Commands already declare `integration_types` and `contexts`, and replies use the Components V2 flag.
- **cloudflare-sample-app** (awwbot, MIT): Workers + `itty-router`, `verifyKey`, payloads in `src/commands.js`, a separate `src/register.js` doing a global bulk `PUT` (R6), secrets via Wrangler, tests in `test/`. It calls Reddit before answering: any external call inside the 3 s window should be deferred instead (R5).

### Data model

No process memory between requests: state goes in `custom_id` or in KV/D1/a hosted DB with a TTL (`discord-components`, custom ID patterns).

### Interaction design

Same as a Gateway app; keep handlers pure (payload in, response out) so they are easy to contract-test (`discord-testing`).

### Scaling path

The platform scales the handler. What does not scale by itself: bot-token REST calls from many isolates share one global limit with no shared limiter, so funnel bulk REST work through a queue; move long jobs to a queue consumer; add a DB when KV consistency is not enough.

### Pitfalls

Parsing JSON before verifying; slow cold starts or external calls without deferring; assuming events exist; serving voice; Discord deliberately sends invalid signatures to test the endpoint, so a lax check gets the URL removed (R9).

### Policy and safety risks

Signature verification is the only authentication: never skip it in production. Same data rules as any app (R14).

### Start from

`http-interactions-worker`.

### Sources

`interactions/overview#preparing-for-interactions`, `interactions/receiving-and-responding` (callback types, 3 s / 15 min, follow-ups), `tutorials/hosting-on-cloudflare-workers`; discord-example-app `app.js`, `commands.js`; cloudflare-sample-app `src/**`, `test/`.

## User-installable apps

### When to use

Personal tools that people carry everywhere (their DMs, group DMs, any server) without asking a server admin: lookups, generators, notes, games between friends.

### App type and install

`USER_INSTALL` (often with `GUILD_INSTALL` too), `contexts` including `BOT_DM` and `PRIVATE_CHANNEL` (R18; details in `discord-interactions`, user-installable apps). Usually HTTP-only. **What works without a bot in the server:** interaction responses and follow-ups, resolved data for options (users, members, attachments), the user's permissions in that channel. **What does not:** bot-token REST against that guild, events from it, voice, reading channel history. Public replies need the invoking user to be able to post there; when the server disables `USE_EXTERNAL_APPS` and the app is not installed in it, responses become ephemeral. With only `USER_INSTALL` authorizing, each interaction allows at most 5 follow-ups.

### Intents

None (HTTP).

### Permissions and scopes

User install: `applications.commands` only.

### Architecture

Discord's **avatar-remix-bot** (MIT, Cloudflare Workers):
```
/remix user instruction ─▶ avatar hash from data.resolved.members|users ─▶ CDN URL (server avatar first)
  ─▶ respond 5 (deferred) + send job to a Cloudflare Queue (stores the interaction token)
queue consumer ─▶ decode/upscale check ─▶ start AI job at a provider with a callback URL
provider callback ─▶ find job in KV (14-day TTL) ─▶ follow-up with the image + [Remix][Retry][Edit]
buttons remix:<jobId> / retry:<jobId> / edit:<jobId> ─▶ modal ─▶ new job
```
Good ideas: works with no bot member (all data comes from `resolved`); a queue for slow work; buttons that point at stored jobs; `allowed_mentions.users` limited to the requester and, at most once per KV TTL window (15 hours in its code, although a comment says 15 minutes), the target, which curbs harassment pings. Do **not** copy: an unauthenticated `POST /register` route that re-registers commands with the bot token; a provider callback route with no authentication; logging the stored job, which includes the interaction token (R1). The interaction token expires after 15 minutes, so long jobs must finish (or post a fallback) before then.

### Data model

```
user_settings(user_id PK, prefs JSON)                       -- keyed by user, never by guild
jobs(job_id PK, requester_id, target_id NULL, token_expires_at, status, output_ref, expires_at)
```

### Interaction design

Reply ephemerally by default when the content is personal and the context is not `BOT_DM`; offer a "share" button. Anyone who sees a message can click its buttons: compare the clicker with `authorizing_integration_owners` and the stored requester before acting (`discord-components`).

### Scaling path

HTTP-only scaling plus per-user rate limits (KV counters, as pronoun-bot does) to cap provider cost; move results to object storage if Discord attachments are not enough.

### Pitfalls

Commands not appearing because `integration_types`/`contexts` were not updated after enabling user install; trying REST calls in guilds where only the user installed the app; public replies failing where the user cannot speak; more than 5 follow-ups.

### Policy and safety risks

Editing other people's avatars or generating media of real people invites harassment and impersonation: rate-limit, keep an audit trail, honor removal requests, and respect the Developer Policy (no message content for AI training without permission; no unsolicited contact). Do not keep fetched avatars longer than the job needs (R14).

### Start from

`http-interactions-worker`, then add `USER_INSTALL` and contexts on each command, and a queue for jobs longer than a few seconds.

### Sources

`resources/application#installation-context`, `interactions/application-commands#contexts`, `interactions/receiving-and-responding` (authorizing integration owners, follow-up limit), `topics/permissions` (`USE_EXTERNAL_APPS`), `tutorials/developing-a-user-installable-app`; avatar-remix-bot `src/commands.ts`, `src/interactions.ts`, `src/queue.ts`, `src/result.ts`, `src/instructPix2Pix.ts`, `example.wrangler.toml`.
