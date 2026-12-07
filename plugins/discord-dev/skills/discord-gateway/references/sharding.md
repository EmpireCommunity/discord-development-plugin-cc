# Sharding reference

> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a (only the sources actually used).

Sources: https://docs.discord.com/developers/events/gateway#sharding, https://docs.discord.com/developers/events/gateway#get-gateway-bot, https://docs.discord.com/developers/resources/user#get-current-user-guilds.

## Rules from the docs

- One shard handles at most **2,500 guilds**. At 2,500+ guilds sharding is **mandatory**; otherwise the connection closes with **4011 Sharding required**.
- A shard is one Gateway connection that sends `shard: [shard_id, num_shards]` in Identify (`shard_id` is zero-based).
- Guild events are routed by `shard_id = (guild_id >> 22) % num_shards`.
- Events without a `guild_id` go **only to shard 0**: DMs, entitlement and subscription events. A bot that handles DMs must run shard 0 somewhere.
- `GET /gateway/bot` (bot token required) returns `shards`, the **recommended** shard count, plus `session_start_limit`. Don't cache it for long; it changes as the bot joins and leaves guilds. `GET /gateway` (no auth) only returns the URL.
- `num_shards` only routes traffic. You may run several sessions with the same `[id, count]` or mix counts, which allows zero-downtime handover to a new deployment with a different count.
- The `Ready` payload's `guilds` list is filtered to the shard.

## Session start limit and `max_concurrency`

`session_start_limit` has `total`, `remaining`, `reset_after` (ms) and `max_concurrency`.

- `total` is normally 1,000 identifies per 24 h across all shards. Resumes don't count. Running out kills all sessions and resets the token.
- `max_concurrency` is how many Identify calls are allowed per 5 seconds. Shards are bucketed by `rate_limit_key = shard_id % max_concurrency`. Start up to `max_concurrency` shards at once, **one bucket after another in order** (with 32 shards and `max_concurrency` 16: shards 0–15 together, then 16–31). Exceeding it returns Invalid Session (op 9).
- Both libraries queue identifies for you. For a custom (for example cross-process) throttler, discord.js exposes `ws.buildIdentifyThrottler`, and discord.py lets you override the coroutine `Client.before_identify_hook(shard_id, *, initial=False)`, called before every Identify (its default sleeps 5 seconds except before the first Identify).

## Large bot sharding

Applies near **150,000 guilds**; Discord migrates the bot and notifies the owners (system DM and email) with an assigned shard number.

- The shard count must be a **multiple** of the assigned number, or Identify fails with **4010 Invalid shard**. `GET /gateway/bot` always returns a valid count.
- The daily session start limit rises to `max(2000, (guild_count / 1000) * 5)`, and `max_concurrency` increases.
- **Since 2026-09-15 (breaking):** Get Current User Guilds (`GET /users/@me/guilds`) requires the `shard` query parameter for these apps, otherwise it returns 400. Valid values are `0` to `max_concurrency - 1`; iterate over every value to list all guilds. This `shard` is a storage partition, not the Gateway shard id.

## Choosing an architecture

| Scale | Approach |
|---|---|
| < ~2,000 guilds | No sharding needed. Keep the code shard-aware anyway (don't assume one process sees every guild). |
| Approaching 2,500 | Turn on auto sharding (recommended count from Get Gateway Bot). |
| Tens of thousands of guilds | One process per shard or per group of shards, with shared state (cache, rate limits, DB) outside the process. |
| Very large | Large bot sharding rules above; consider the `@discordjs/ws` + `@discordjs/core` stack or a gateway proxy/broker design. See the `discord-deploy-and-scale` skill when available. |

## discord.js 14.28

Two options:

1. **Internal sharding:** `new Client({ intents, shards: 'auto' })`. One process holds every shard; simplest, but one crash takes all shards down and memory grows with guild count.
2. **`ShardingManager`:** spawns your bot file once per shard (`mode: 'process'` by default, or `'worker'`). Options: `totalShards` (default `'auto'`, which calls Get Gateway Bot), `shardList`, `mode`, `respawn` (default true), `token` (defaults to `process.env.DISCORD_TOKEN`), `shardArgs`, `execArgv`. `spawn({ amount, delay, timeout })` defaults: delay 5,500 ms between shards, timeout 30,000 ms per shard ready. The manager emits `shardCreate`.
   - The child script creates a normal `Client`; it picks up its shard ids and count from the environment the manager sets, so don't pass `shards` there.
   - Each process has its own cache. Use `client.shard.fetchClientValues('guilds.cache.size')` or `client.shard.broadcastEval(fn)` for cross-shard data; `client.shard.ids` and `client.shard.count` describe the current process.
   - `ShardClientUtil.shardIdForGuildId(guildId, shardCount)` computes the routing formula.

Example: `../examples/js/sharding.ts`.

## discord.py 2.x

- `discord.AutoShardedClient` / `commands.AutoShardedBot`: one process runs all shards. Without `shard_count` it asks Get Gateway Bot for the recommended number. Pass `shard_ids=[...]` **and** `shard_count=N` to run a subset per process (it raises if `shard_ids` is given without `shard_count`).
- A plain `Client` can run one shard with `shard_id=` and `shard_count=`.
- `bot.latencies` gives `(shard_id, latency)` pairs; `bot.shards` maps id to `ShardInfo`; `bot.get_shard(id)`; `guild.shard_id`.
- Shard events: `on_shard_connect`, `on_shard_ready`, `on_shard_disconnect`, `on_shard_resumed`.
- `change_presence(..., shard_id=None)` updates every shard unless a shard id is given.

Example: `../examples/py/sharded_bot.py`.

## Pitfalls

- Global counters (`client.guilds.cache.size`, `len(bot.guilds)`) only cover the current process when using multiple processes.
- DM handlers must live where shard 0 runs.
- Restart storms burn the identify budget: stagger deploys and respect `max_concurrency`.
- discord.js `ShardingManager` with `respawn: true` restarts a dead shard immediately, with no backoff. If the shard dies on a fatal close code or crashes at startup, that loop spends identifies until the token is reset. Prefer `respawn: false` plus your own exponential backoff in the shard's `death` handler, and skip restarts on a fatal-configuration exit code (see `../examples/js/sharding.ts`). After `death`, call `shard.spawn()`, not `shard.respawn()`: `respawn()` first tries to kill the already-gone process.
- Re-check the recommended count periodically; a fixed `totalShards` will eventually hit 4011 again as the bot grows.
