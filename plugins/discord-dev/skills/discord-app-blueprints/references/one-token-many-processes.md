> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1 (v14 branch 6c70403), discord.py@2.8.0a (65232c3).

# Blueprint: one bot token, several processes

Sources (paraphrased; pages under `https://docs.discord.com/developers/`): `events/gateway#sharding` (sessions route traffic by `[shard_id, num_shards]`, several sessions may share a shard, events without `guild_id` reach shard 0 only), `events/gateway#identifying` (1,000 Identify calls per 24 h across all shards; exhausting it terminates every session and resets the token), `topics/rate-limits` (50 requests/s global per bot, per-route buckets, `X-RateLimit-Scope`, invalid request limit per IP, interaction endpoints exempt from the global limit), `interactions/receiving-and-responding` (3 s initial response, 15 min token, follow-up endpoints), `interactions/application-commands` (200 creates per day per guild). Library behavior: discord.js `Client#login` opens the Gateway, while `REST` (`@discordjs/rest`, re-exported by discord.js) never does; discord.py `Client.login()` authenticates over HTTP, fetches the application info and runs `setup_hook()`, while `connect()`, `start()` and `run()` open the Gateway, and `Client.get_partial_messageable(id)` sends without fetching the channel.

## When to use

The app is more than one long-running program and they all act as the same bot: the Gateway bot plus a web dashboard, a job worker or scheduler, a game server bridge (`discord-game-integration`), or a second bot process for a heavy feature. This blueprint says which process may do what with the one token. It is about **roles**, not size. For growing a single bot past one process (shards, clusters, split Gateway), read `scale-architecture.md`, which builds on this one.

## App type and install

One Discord application and one bot token (separate dev and prod apps, O4). Nothing about the install changes: scopes and permissions are those of the features (R3). Only the processes that act **as the bot** get the bot token. A dashboard that only signs users in needs the OAuth2 client ID and secret, not the bot token (`discord-oauth2-permissions`).

## Intents

Only the Gateway process declares intents, and only those its events need (R2). REST-only processes have no Gateway connection, so no intents and no cache.

## Roles of the processes

| Role | Holds a Gateway session | Uses the bot token for | How |
|---|---|---|---|
| **Gateway owner** (one per shard set) | Yes | Events, Gateway interactions, REST | discord.js `Client` + `login()`; discord.py `Bot` + `start()`/`run()` |
| **REST-only** (web, worker, scheduler, bridge) | **No** | REST calls only | discord.js `new REST().setToken(token)` + `rest.post(Routes.channelMessages(id), { body })`; discord.py: a plain `discord.Client(intents=discord.Intents.none())`, **not** your bot class (`login()` runs `setup_hook()`, which in the bot loads cogs and starts their task loops), `await client.login(token)` and never `connect()`, then `client.get_partial_messageable(channel_id).send(...)`, and `await client.close()` on shutdown |
| **Deploy step** (CI or a script) | No | Registering commands when they change | R6: never from any process at boot |
| **HTTP interactions endpoint** (optional, N stateless copies) | No | Callbacks and follow-ups use the interaction token, not the bot token | `http-interactions-worker` template |

Two rules hold the design together:

1. **Exactly one session per shard.** Discord allows several sessions with the same `[shard_id, num_shards]` (it is how zero-downtime hand-offs work), so nothing stops a second process from connecting, and each Identify spends the shared daily budget. The libraries do not deduplicate across processes, so a second session for the same shard means duplicate handling. In discord.js, calling `client.login()` in the web process "just to send a message" is exactly this mistake.
2. **Only Discord's view of the token is shared; everything else goes through your database.** Processes talk through tables (or a queue), not through each other's caches.

## Architecture

```
                    ┌──────────────────────────────┐
Discord Gateway ───>│ Gateway owner (bot)           │── REST ──┐
                    │ events, Gateway interactions  │          │
                    │ writes: guilds, settings, ... │          │
                    └──────────────┬───────────────┘          │
                                   │ DB (source of truth)      │   one token:
web dashboard ── REST-only ───────>│ settings, jobs, outbox    │   one 50 req/s global budget,
job worker    ── REST-only ───────>│                           │   shared per-route buckets,
game bridge   ── REST-only ───────>│                           │   one invalid-request limit
                                   │                           │   per egress IP
deploy step (CI) ── command registration only when changed ───┘
```

- **Who answers interactions.** Gateway interactions reach only the process holding that shard. To finish them elsewhere, the owner defers within 3 s (R5), stores a job with the application ID and the interaction token, and the worker completes it with the follow-up endpoints (edit the original response, or send a follow-up) within 15 minutes. Those endpoints authenticate with the interaction token and are exempt from the global limit. To answer from many web processes instead, move interactions to an HTTP endpoint (all at once: once the URL is set they stop arriving over the Gateway).
- **Who sends unprompted messages.** Any REST-only process may, but for volume prefer an **outbox**: producers insert rows, and one sender process (or a few workers claiming rows atomically) calls Discord. One sender means one rate limiter that sees all the traffic.
- **What the others need from the Gateway.** The owner writes what other processes read (guilds the bot is in, channel and role IDs chosen in settings, member counts). The dashboard reads the DB instead of asking the bot process, and falls back to a REST fetch when it truly needs fresh data.

## Data model

```
guild_settings(guild_id TEXT PK, …, updated_at)          -- written by dashboard, read by bot (short TTL cache)
bot_guilds(guild_id TEXT PK, joined_at, left_at)          -- written by the Gateway owner on GUILD_CREATE/DELETE
outbox(id PK, idempotency_key UNIQUE, kind, payload JSON, -- e.g. kind 'send_message', payload {channel_id, body}
       created_at, not_before, claimed_by, claimed_at, done_at, attempts INT, last_error)
interaction_jobs(interaction_id PK, application_id, token,-- deferred interactions; token valid 15 min, never logged
       kind, payload JSON, created_at, done_at)
```

Claim work atomically, for example `UPDATE outbox SET claimed_by = $1, claimed_at = now() WHERE id = (SELECT id FROM outbox WHERE done_at IS NULL AND claimed_at IS NULL AND not_before <= now() ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *` in Postgres, and re-claim rows whose claim is older than a timeout (O8). PostgreSQL `LISTEN`/`NOTIFY` wakes the sender without polling. No Redis is needed at this scale. Delete interaction tokens once used; they are credentials for 15 minutes.

## Rate limits with one token

- The global budget (50 requests/s per bot as of 2026-12) and every per-route bucket belong to the **token**, but each process's limiter only sees its own requests. Two processes that each stay under a bucket can together exceed it, and both get 429s.
- Low volume (a dashboard saving settings, a few notices): each process uses the library's REST client, which waits on 429 and `Retry-After` (R7). Log the `X-RateLimit-Scope` of every 429.
- Medium volume: route bot writes through the outbox and one sender.
- High volume (discord.js): a shared REST proxy (`@discordjs/proxy`) that every process points its REST base URL at (`scale-architecture.md`, stage 3).
- 401, 403 and 429 responses (except 429s with `X-RateLimit-Scope: shared`) from **all** processes behind one egress IP count toward the same invalid-request limit (10,000 per 10 minutes as of 2026-12) before a temporary Cloudflare block. One misconfigured worker looping on 403 can take the bot offline. Stop on 401 (the token was reset), never retry 403 blindly (R11), alert on the combined rate.

## Token management

- Store the token once in the secret store and mount it into each process that needs it (`DISCORD_TOKEN` or `DISCORD_TOKEN_FILE` in the templates, R1). Processes that do not act as the bot do not receive it.
- Resetting the token (by hand, or by Discord when the daily Identify budget runs out) invalidates it for every process at once. Have one runbook: update the secret, restart every process. REST-only processes should exit with the configuration exit code (78) on 401 instead of retrying.
- Each process logs its role (`gateway`, `web`, `worker`) with every Discord error (O5), so a 429 or 403 can be traced to its source.

## Scaling path

1. Bot plus dashboard, both talking to SQLite or Postgres; the dashboard uses REST for the rare bot action.
2. Add the outbox and a worker when bot actions come from several places or exceed a few per second.
3. Add shards and Gateway processes (`scale-architecture.md` stage 2): still one session per shard, still one deploy step.
4. Move interactions to an HTTP endpoint, or split Gateway and workers with a broker and a shared REST proxy (stage 3), when the Gateway process becomes the bottleneck.

## Pitfalls

- The dashboard or a worker calls discord.js `client.login()` (or discord.py `run()`/`start()`) to send one message: a second Gateway session, duplicate events, wasted Identifies. Use REST only.
- A discord.py worker that reuses the bot's `Bot` subclass for `login()`: `setup_hook()` loads every cog, so scheduled `tasks.loop`s run twice. Use a plain `discord.Client` there.
- An old deploy still running next to the new one: two sessions on the same shards, every command answered twice. Deploy stop-then-start or hand off shards deliberately.
- Every process registers commands at boot: creates count toward 200 per day per guild and the processes race (R6).
- Each process retries 429 or 403 on its own in a loop: the shared IP gets blocked for all of them.
- Expecting DMs, entitlements or subscription events in a process that does not hold shard 0: they reach shard 0 only.
- The web process trusting its own memory for "which guilds have the bot": read the table the Gateway owner maintains, and check the user's permissions in that guild before showing or changing its settings (`bots-media-and-web.md`, web dashboard).
- Passing the bot token to a browser, a game client or a third-party service so it can "post directly": the token is full control of the bot (R1). Expose a narrow API of your own instead.

## Policy and safety risks

The token gives every process full control of the bot: keep it server-side only, never in game clients or front-end bundles (R1, `discord-security-compliance`). Data each process stores is covered by the same privacy policy and deletion duties (R14).

## Start from

`bot-discordjs-ts` or `bot-discordpy` for the Gateway owner; a REST-only process needs no template: reuse the template's config module (`requireSecret`/`require_secret`) and the library's REST client. `http-interactions-worker` when interactions move to HTTP.
