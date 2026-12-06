# Scaling and running in production

> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a (only the sources actually used).

Sources: https://docs.discord.com/developers/events/gateway (sharding, session start limit), https://docs.discord.com/developers/reference (snowflakes), https://docs.discord.com/developers/topics/opcodes-and-status-codes (JSON error codes); discord.js `Events`, `RESTEvents`, `Client#isReady()`, `client.ws.ping`; discord.py `Client.is_ready()`, `Client.latency`, `discord.utils.setup_logging()`, the `discord.http` rate-limit warnings. Keep this short: Gateway internals belong to the `discord-gateway` skill.

## Sharding in production

- Sharding is required from 2,500 guilds per shard (close code 4011 otherwise). Shard math, `max_concurrency` buckets, large bot sharding and code are in the `discord-gateway` skill (`references/sharding.md`). Plan it before the bot gets there (R10).
- **Topology, from simple to complex:**
  1. One process, internal sharding: discord.js `shards: 'auto'`, discord.py `AutoShardedBot`. Fine for most bots.
  2. One process per shard on one host: discord.js `ShardingManager`; discord.py processes started with `shard_ids` and `shard_count`. Isolates crashes and spreads CPU.
  3. Several hosts: each host runs a fixed subset of shard IDs with the same total count. Identify concurrency (`max_concurrency`, per 5 seconds) is global per bot, so the hosts must coordinate start-up. This needs external tooling; treat it as a design project, not a config change.
- The daily session start limit (1,000 by default) is shared by every shard and process. Mass restarts of many shards spend it quickly; restart shards gradually.
- Scale Gateway bots by **shards**, never by identical replicas. HTTP-only apps are stateless per request and can run as many instances as needed.

## Caching and memory

- Library caches are usually the largest memory cost. Request only the intents you use (R2): fewer intents mean fewer events and smaller caches.
- discord.js: limit caches with `makeCache: Options.cacheWithLimits({...})` and `sweepers`; details in the `discord-js` skill (`references/caching-and-partials.md`).
- discord.py: `max_messages` (message cache size, `None` disables it), `member_cache_flags`, and `chunk_guilds_at_startup=False`; see the `discord-py` skill.
- Set a memory limit at the supervisor (container limit, PaaS plan) and keep the runtime below it. For Node, `--max-old-space-size` caps the V8 heap; keep it under the container limit to leave room for native memory.
- A memory curve that only climbs usually means an unbounded cache or a listener leak, not a need for a bigger machine.

## A database instead of in-memory state

In-memory maps and arrays vanish on every restart and are not shared between shards or processes. Move state that must survive to storage:

| Need | Typical choice |
|---|---|
| One process on one host, modest writes | SQLite on a persistent path (Docker volume, systemd `StateDirectory=`) |
| Several processes or hosts | A server database (PostgreSQL, MySQL) |
| Shared cooldowns, counters, short-lived cache | Redis or a similar key-value store |

- Store snowflake IDs as strings or 64-bit integers, never as JS `number`; read per-guild settings from the database, not hard-coded IDs (R16).
- Component handlers that must work after restarts decode state from `custom_id` or look it up by message ID (R12).
- Run schema migrations as a deploy step, not at every process or shard start.
- Store only the data the features need and honor deletion (R14).

## Logging and observability

- Log to stdout/stderr and let the supervisor collect it: `journalctl -u <unit>`, `docker logs`, `pm2 logs`, the PaaS log view. Rotate if the supervisor does not (for example pm2's log-rotate module).
- Prefer structured (JSON) logs with the shard ID, guild ID, interaction ID and command name. Never log tokens, `Authorization` headers or full message content (R1, R14).
- **discord.js:** listen to `Events.Warn`, `Events.Error`, `Events.ShardDisconnect`, `Events.ShardReconnecting`, `Events.ShardResume`; `Events.Debug` is very verbose, so enable it only while debugging. REST 429s: `client.rest.on(RESTEvents.RateLimited, ...)`.
- **discord.py:** logs through the `discord` logger. `client.run()` sets up a handler by default (`log_handler=None` disables it); with `client.start()`, call `discord.utils.setup_logging()`. 429 retries appear as "We are being rate limited" warnings from `discord.http`.
- **Metrics worth tracking:** Gateway latency (`client.ws.ping` in ms, `-1` before the first heartbeat; discord.py `client.latency` in seconds, `nan` when not connected), shard status, guild count, event-loop lag (Node `perf_hooks.monitorEventLoopDelay`), memory, 429 count (R7), and interaction errors such as 10062 "Unknown interaction", which usually means an acknowledgement slower than 3 seconds (R5).
- Send unhandled errors to an error tracker and alert on crash loops and on exit code 78 (a fatal configuration error needs a human).

## Health checks

- **Gateway bot:** "healthy" means the process is up **and** the client is ready (`client.isReady()`, `client.is_ready()`) with a finite latency. Expose it on a small HTTP endpoint (for example `GET /healthz`) only when something consumes it: a Docker `HEALTHCHECK`, a PaaS health check or an uptime monitor. `examples/js/graceful-shutdown.ts` and `examples/py/graceful_shutdown.py` include one, off unless `HEALTH_PORT` is set.
- **HTTP-only app:** add a separate `GET /healthz` route. Never point a monitor at the interactions route: unsigned requests must be rejected (R9).
- Health checks must not call the Discord API; polling it burns rate limits (R7).
- A failing health check during start-up is normal (login and `GUILD_CREATE` take time); give it a start period.
