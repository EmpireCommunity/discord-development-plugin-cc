> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1 (v14 branch 6c70403: @discordjs/ws 2.0.4, @discordjs/core 2.7.0, @discordjs/rest 2.6.3, @discordjs/brokers 1.0.0, @discordjs/proxy 2.1.1, @discordjs/proxy-container 1.0.0; main 1b0ed99 for unreleased brokers changes), npm dist-tags for @discordjs/brokers (2026-12-07), discord.py@2.8.0a (65232c3), airhornbot@2424119 (no license file: described only, nothing copied).

# Scale architecture: from one process to a split deployment

Grow in stages and move to the next one only when a symptom from the decision table appears. Most bots never leave stage 1. Several **different** programs sharing one token (bot + dashboard + workers) is a separate question, answered in `one-token-many-processes.md`. The shard math, `ShardingManager` options and discord.py sharding API are in the `discord-gateway` skill (`references/sharding.md`); process supervision, caches and health checks in `discord-deploy-and-scale` (`references/scaling.md`); caches in `discord-js` (`references/caching-and-partials.md`) and `discord-py`. This file is about **architecture**: which pieces exist at each stage and how data flows between them. Rules cited: R5, R7, R9, R11 (`discord-app-architecture`), O2, O7, O8 (`organization.md`).

## Limits that shape the design

Never hard-code these in code (R7); they are here to explain the architecture. Re-check the pages before relying on them (as of 2026-12).

| Limit | Value | Consequence | Source |
|---|---|---|---|
| Guilds per shard | 2,500; sharding mandatory beyond, close 4011 otherwise | Stage 1 is forced by guild count | `events/gateway#sharding` |
| Identify per day | 1,000 per 24 h across all shards (resumes do not count); exhausting it terminates every session and resets the token | Restart storms are an outage, not an inconvenience | `events/gateway#identifying` |
| Identify concurrency | `max_concurrency` identifies per 5 s; bucket key `shard_id % max_concurrency`, buckets started in order; excess gets op 9 Invalid Session | Multi-host starts need one shared throttler | `events/gateway#sharding-max-concurrency` |
| Large bot sharding | Near 150,000 guilds Discord migrates the bot; shard count must be a multiple of the assigned number (else 4010); daily identifies become `max(2000, guild_count / 1000 * 5)`; Get Current User Guilds needs `shard` (changelog 2026-09-15, breaking) | Always take the count from Get Gateway Bot | `events/gateway#sharding-for-large-bots` |
| Gateway sends | 120 events per connection per 60 s; exceeding disconnects | Presence updates and member requests are per shard budgets | `events/gateway#rate-limiting` |
| Request Guild Members (all members) | 1 per guild per bot per 30 s (changelog 2025-08-14) | Do not re-chunk guilds on every restart | `events/gateway-events#request-guild-members` |
| REST global | 50 requests/s per bot; interaction endpoints are exempt | Several processes with one token share one budget | `topics/rate-limits#global-rate-limit` |
| Invalid requests | 10,000 per 10 min **per IP** (401, 403, 429; `X-RateLimit-Scope: shared` 429s excluded) → temporary Cloudflare ban | All processes behind one egress IP share it | `topics/rate-limits#invalid-request-limit-aka-cloudflare-bans` |
| Interaction deadline | Initial response in 3 s; token valid 15 min | Queues sit behind a deferral (R5) | `interactions/receiving-and-responding` |

Pages are under `https://docs.discord.com/developers/`; append `.md` for markdown.

## Stage 0: one process

```
Discord Gateway ──> [ bot process: client + cache + handlers ] ──> REST
                                     └──> DB (SQLite/Postgres)
```

- One Gateway session, minimal intents, the library's REST client. Templates `bot-discordjs-ts` / `bot-discordpy`.
- Already do now what is expensive later: state in a DB, not memory (O7); handlers call services (O2); jobs idempotent (O8); code shard-aware (never assume one process sees every guild).
- Exactly one instance. Two copies of an unsharded bot each receive every event and double-reply; deploy stop-then-start (`discord-deploy-and-scale`).
- **No Gateway needed?** Commands and components only → HTTP interactions (`templates/http-interactions-worker`), which scale horizontally from day one (see "HTTP interactions" below).

## Stage 1: internal sharding, one process

```
            ┌ shard 0 ┐
Gateway ──> │ shard 1 │──> one client, one cache, one event loop ──> REST, DB
            └ shard N ┘
```

- **discord.js:** `new Client({ shards: 'auto', ... })` asks Get Gateway Bot for the count. The client's sockets are managed by `@discordjs/ws` (discord.js 14.28 depends on `^1.2.3`). Default `SimpleShardingStrategy` runs every socket on the main thread; `ws: { buildStrategy: (m) => new WorkerShardingStrategy(m, { shardsPerWorker: 2 }) }` moves the WebSocket connections to worker threads, which by default only relay events back to the main thread (a `workerPath` lets workers handle events themselves, with `@discordjs/ws` used directly). The cache and your handlers stay on one thread.
- **discord.py:** `commands.AutoShardedBot` (or `AutoShardedClient`) runs all shards on one event loop; `bot.latencies` and `on_shard_*` events per shard.
- **Limit of this stage:** memory and CPU of one process, and one crash drops every shard.

## Stage 2: several processes, then several hosts

```
host A: [proc shards 0-7 ] ─┐                       ┌─> Postgres (settings, jobs)
host B: [proc shards 8-15] ─┼─ shared identify lock ┤
host C: [proc shards 16-23]─┘  (DB or Redis)        └─> shared store (counters, cooldowns, sessions)
```

- **One host:** discord.js `ShardingManager` (one child per shard or per `shardList` slice, `mode: 'process'` or `'worker'`); discord.py processes started with `shard_ids=[...]` **and** `shard_count=N`. Prefer `respawn: false` plus your own backoff (pitfall in `discord-gateway`'s sharding reference).
- **Several hosts:** every host gets a fixed shard range and the same total count from config: discord.js `Client` options `shards: [ids]` + `shardCount`; `@discordjs/ws` `shardIds: { start, end }` + `shardCount`; discord.py `shard_ids` + `shard_count`. A cluster count plus a cluster index from the orchestrator is enough to compute the range.
- **Identify coordination:** `max_concurrency` is per bot, not per host. The libraries throttle only within one process. With discord.js/`@discordjs/ws`, supply `buildIdentifyThrottler` returning an object with `waitForIdentify(shardId, signal)` backed by a lock per bucket key (`shard_id % max_concurrency`) held for 5 s: a Redis key set with `NX` and a 5 s expiry, or a Postgres advisory lock (`pg_advisory_lock(bucket)`, sleep 5 s, `pg_advisory_unlock`) when you have no Redis. discord.py: override `Client.before_identify_hook(shard_id, *, initial=False)` (called before every Identify; the default sleeps 5 s except on the initial one) to wait on the same lock.
- **Resume across restarts:** only when you drive `@discordjs/ws` `WebSocketManager` yourself (the stage 3 gateway service): it accepts `retrieveSessionInfo(shardId)` / `updateSessionInfo(shardId, info)` (`sessionId`, `sequence`, `resumeURL`, `shardId`, `shardCount`), and storing them in Redis lets a restarted process resume instead of identifying. The discord.js `Client` keeps session info in memory and does not forward these options, and discord.py has no public hook for it, so library bots rely on staggered rollouts and on exiting (code 78) for fatal close codes instead of restarting in a loop.
- **Cross-process state:** everything that must be global (guild count, cooldowns, rate counters, locks, job ownership) goes to the DB (O7, O8), or to Redis or a compatible store when the DB cannot keep up. Per-process caches are local by definition. Guild-scoped state needs neither: a guild's events always reach the one process that holds its shard.
- **Cross-shard queries without storms:** `client.shard.fetchClientValues()` / `broadcastEval()` ask every process and wait for all of them; fine for an owner command, wrong for a hot path or a public `/stats`. Have each process write its own numbers (guild count, latency per shard) to a shared table (or Redis) on change or every minute and read the aggregate. airhornbot does the equivalent at small scale: its web process computes public stats from Postgres and pushes them over server-sent events, never asking the Gateway process.
- **REST budget:** all processes share the 50/s global limit of the token but each process's limiter only sees its own traffic. This is acceptable while 429s stay rare; when they do not, go to the shared proxy of stage 3.
- **Jobs:** run each scheduled job in one place (the process holding shard 0, which also receives DMs and entitlement events, or behind a lock), never in every process (O8).

## Stage 3: split architecture

```
                 ┌───────────────────────┐   publish dispatch    ┌───────────────┐
Discord Gateway ─> gateway service        ├──> Redis streams ────> stateless     │
                 │ @discordjs/ws, no cache│   (consumer groups)   │ workers (N)    │
                 └──────────▲────────────┘ <── gateway sends ─── │ @discordjs/core│
                            │                                     └──────┬────────┘
Discord HTTP ─> load balancer ─> interaction endpoint (N, stateless) ───┤
                                                                         v
                                        shared REST proxy (@discordjs/proxy) ─> Discord REST
                                        state: Postgres + Redis
```

- **Gateway service:** a `WebSocketManager` (from `@discordjs/ws`) with the shard range, no cache, publishing each dispatch to a broker and executing "gateway send" requests (presence, voice state, member requests) that workers publish back. Restarting workers never touches sessions; restarting the gateway service is rare.
- **Broker (`@discordjs/brokers`):** the published `latest` is 1.0.0, which provides `PubSubRedisBroker` and `RPCRedisBroker` on Redis **streams** with consumer groups (`XADD`, `XREADGROUP`, `XACK`; options `group`, `name`, `maxChunk`, `blockTimeout`). Consumers in the same group share the work; each group gets every message. A `RedisGateway` adapter (implements `@discordjs/core`'s `Gateway` interface over the broker) and re-claiming of messages from dead consumers (`maxDeliveredTimes`, `messageIdleTime`) exist only on `main` / 2.0.0 dev builds as of 2026-12. Delivery is at-least-once, so handlers must be idempotent (dedupe on interaction ID or a hash of the event).
- **Workers:** `@discordjs/core` `Client` over any object implementing its `Gateway` interface (stable core 2.7.0 has it), plus `API` for REST. They hold no Gateway connection and can scale with load. Business logic is the same services as before (O2).
- **Shared REST via `@discordjs/proxy`:** `proxyRequests(rest)` is a Node HTTP handler that forwards `/api/...` calls through one `@discordjs/rest` instance, so bucket state is coordinated in one place; it strips `X-RateLimit-*` headers from responses. Clients point at it with `rest: { api: 'http://proxy:8080/api' }`. The `discordjs/proxy` container rejects requests that would hit a limit with 429 and `Retry-After` (no retries inside the proxy), so callers keep their own retry. Its README warns against sharing one proxy between bots. All traffic then leaves from the proxy's IP, which concentrates the invalid-request limit there: alert on 401/403/429 rates.
- **Python:** discord.py has no broker or proxy components; keep discord.py bots at stage 2, or move command handling to HTTP interactions in any language.

## HTTP interactions instead of Gateway interactions

- Commands, components, modals and autocomplete can arrive at an Interactions Endpoint URL as signed POSTs. Each request is independent, so instances behind a load balancer scale horizontally; every instance verifies the signature (R9) and answers in 3 s, deferring and handing slow work to a queue (R5).
- Interaction callbacks and follow-ups are exempt from the global REST limit (`topics/rate-limits#global-rate-limit`).
- Once the URL is set, interactions **stop** arriving over the Gateway: cut over all handlers at once.
- Keep the Gateway only for events you need (joins, messages, voice). App authorization and entitlement events can arrive as Webhook Events over HTTP instead (`events/webhook-events`; `discord-webhooks-and-events` skill).
- Template: `http-interactions-worker`; for Node servers see `discord-js` (`references/rest-and-core.md`).

## Cache strategy

| Cache | Keep | Avoid |
|---|---|---|
| Guilds, channels, roles, own member | Yes: needed for permission checks (R11) | — |
| Members | Only those you act on, or none (`MESSAGE_CREATE` already includes the author's member) | Chunking every guild at startup (1 request per guild per 30 s) |
| Messages | 0 unless you edit or read history | Default per-channel message caches in big bots |
| Presences | Only with a real feature (privileged intent) | — |
| Settings from DB | Short TTL in process or Redis | Unbounded maps keyed by guild |

- discord.js: `makeCache: Options.cacheWithLimits({...})` and `sweepers`; at stage 3, no library cache at all.
- discord.py: `member_cache_flags=discord.MemberCacheFlags.none()` (or `from_intents`), `chunk_guilds_at_startup=False`, `max_messages=None`.
- Discord recommends keeping in memory only what the app needs (`events/gateway#tracking-state`).

## Observability per stage

- **All stages:** Gateway latency per shard, shard status changes (disconnect, reconnect, resume), interaction errors (10062 means a slow acknowledgement), REST 429s by route and scope (discord.js `RESTEvents.RateLimited`; discord.py `discord.http` warnings), memory, event-loop lag.
- **Stage 2:** `session_start_limit.remaining` from Get Gateway Bot (alert well before zero), identify rate, restarts per process.
- **Stage 3:** broker lag (stream length, pending entries per group), worker processing time, proxy 429 and 401/403 counts, interaction endpoint p99 against the 3 s deadline.

## Decision table: symptom → next step

| Symptom | Next step |
|---|---|
| Near 2,500 guilds, or close 4011 | Stage 1: `shards: 'auto'` / `AutoShardedBot` |
| Only commands and buttons, no events needed | HTTP interactions (stateless), skip Gateway scaling |
| One process near its memory limit | Trim caches first; then stage 2 (processes) |
| Event loop lag delays heartbeats or replies | Move CPU work off the loop; `WorkerShardingStrategy`; then stage 2 |
| One crash drops every shard | Stage 2 with one process per shard group |
| One host cannot hold all shards | Stage 2 multi-host with a shared identify throttler and session store |
| Restarts burn `session_start_limit` | Staggered rollouts and exit 78 on fatal codes; a session store for resume once the gateway runs on `@discordjs/ws` directly (stage 3) |
| Frequent 429s across processes, or Cloudflare bans | Fix invalid requests (R7, R11), then the shared REST proxy |
| Deploys need zero downtime and workers scale independently | Stage 3 split (discord.js stack) |
| Over ~150,000 guilds | Large bot sharding rules; count from Get Gateway Bot only |

## airhornbot, as an example of stage 1–2

Discord's airhornbot (`reference/discord-examples/airhornbot`) runs two processes from one `bot/` codebase: `src/bot.ts` (discord.js client with `Guilds` and `GuildVoiceStates` intents, voice playback queued per guild in memory) and `src/web.ts` (Express: an authenticated admin API that edits sounds and registers commands with `@discordjs/rest`, and a public server-sent events stream of usage stats). They share only Postgres through Prisma; usage counters are written through a single-concurrency queue to avoid races. Sharding is chosen by environment: auto, or an explicit shard list plus a total count, which is the stage 2 multi-host pattern. Per-guild voice queues live in the process that owns the guild, which is correct because a guild's events always reach one shard.

## Pitfalls

- Scaling a Gateway bot by adding identical replicas: every replica gets every event.
- Running jobs or `/stats` aggregation in every shard process.
- Per-process cooldowns or rate limits that are global per user (not per guild), which users bypass by acting in a guild on another shard: keep them in the DB or a shared store.
- Assuming the broker delivers exactly once.
- Forgetting that DMs and entitlement events reach shard 0 only.
- Hard-coding a shard count: Get Gateway Bot changes as the bot grows.
