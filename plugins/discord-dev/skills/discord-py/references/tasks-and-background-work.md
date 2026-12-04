# Tasks, background work and sharding in discord.py

> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.py@2.8.0a.

Sources: `discord/ext/tasks/__init__.py`, `discord/shard.py`, `examples/background_task.py`, `examples/background_task_asyncio.py`, docs `ext/tasks/index.rst`, `faq.rst`.

## tasks.loop

```python
import datetime
from discord.ext import commands, tasks

class Reports(commands.Cog):
    def __init__(self, bot: commands.Bot) -> None:
        self.bot = bot

    async def cog_load(self) -> None:
        self.heartbeat.start()
        self.daily.start()

    async def cog_unload(self) -> None:
        self.heartbeat.cancel()
        self.daily.cancel()

    @tasks.loop(minutes=5)
    async def heartbeat(self) -> None:
        ...

    @heartbeat.before_loop
    async def before_heartbeat(self) -> None:
        await self.bot.wait_until_ready()    # cache is filled after this

    @heartbeat.error
    async def heartbeat_error(self, error: BaseException) -> None:
        ...                                  # log/alert; the loop has stopped

    @tasks.loop(time=datetime.time(hour=9, tzinfo=datetime.timezone.utc))
    async def daily(self) -> None:
        ...
```

`tasks.loop` keyword arguments: `seconds`, `minutes`, `hours` **or** `time` (a `datetime.time` or a list of them; naive times are treated as UTC), plus `count` (stop after N iterations), `reconnect=True` and `name`.

`Loop` API: `start(*args)` (returns the `asyncio.Task`), `stop()` (finish the current iteration, then stop), `cancel()` (cancel now), `restart()`, `is_running()`, `failed()`, `current_loop`, `next_iteration`, `change_interval(...)`, `before_loop`, `after_loop`, `error`, `add_exception_type(...)`, `remove_exception_type(...)`, `clear_exception_types()`.

Behavior worth knowing:

- With `reconnect=True`, the loop retries with exponential backoff on `OSError`, `discord.GatewayNotFound`, `discord.ConnectionClosed`, `aiohttp.ClientError` and `asyncio.TimeoutError`. **Any other exception stops the loop** after calling the `error` handler (default: log it). Catch expected errors inside the body.
- `start()` while the loop is running raises `RuntimeError`. Start loops in `setup_hook` or `cog_load` (which run once), not in `on_ready` (which can run many times).
- Use `wait_until_ready()` in `before_loop`, never in `setup_hook` (deadlock).
- Always `cancel()` in `cog_unload`, or a reloaded extension runs two copies of the loop.
- Keep iterations short and non-blocking. Mind API rate limits, so never poll Discord in tight loops (R7 in `discord-app-architecture`).

## Plain asyncio tasks

- One-off background work: `task = asyncio.create_task(coro())`. Keep a reference (for example in a set on the bot) so it isn't garbage-collected, and cancel pending tasks in `close()`.
- Waiting for an event: `await bot.wait_for("message", check=..., timeout=60)` raises `asyncio.TimeoutError`. Never call it from `setup_hook`.

## Blocking work

discord.py runs on one asyncio loop. Anything that doesn't `await` blocks heartbeats, and the library logs `Shard ID None heartbeat blocked for more than 10 seconds.` (shard id and seconds vary; R10, see https://discordpy.readthedocs.io/en/stable/faq.html).

| Instead of | Use |
|---|---|
| `time.sleep(n)` | `await asyncio.sleep(n)` |
| `requests.get(...)` | `aiohttp.ClientSession` (installed with discord.py). Create one session in `setup_hook` and reuse it |
| sync DB drivers (`sqlite3`, `psycopg2`) | async drivers (`aiosqlite`, `asyncpg`), or `await asyncio.to_thread(fn, ...)` |
| CPU-heavy work (image processing) | `await asyncio.to_thread(fn, ...)` or `loop.run_in_executor(ProcessPoolExecutor(), ...)` |

For interactions, `defer()` **before** the slow part so the 3 s deadline is met (`discord-interactions`).

## Sharding with AutoShardedBot

When and why to shard (it is required at a guild threshold, and you need `max_concurrency` and session start limits) is covered by the `discord-gateway` skill (https://docs.discord.com/developers/events/gateway).

- Swap `commands.Bot` for `commands.AutoShardedBot` (or `discord.Client` for `discord.AutoShardedClient`). The API is otherwise the same.
- With no `shard_count`, the library asks Discord for the recommended count. Pass `shard_count=` and `shard_ids=[...]` to split shards across processes or machines (each process runs a subset, and all of them use the same `shard_count`).
- Per-shard info: `bot.shards` (a mapping of id to `ShardInfo`), `bot.latencies`, `guild.shard_id`. Events: `on_shard_connect`, `on_shard_ready`, `on_shard_disconnect`, `on_shard_resumed`.
- `python -m discord newbot <name> --sharded` scaffolds a sharded bot.
- App commands, views and tasks work unchanged. Sync commands from **one** place (the deploy script), not from every shard process.
- Beyond one machine, plan cross-process state (DB/Redis) and see the `discord-deploy-and-scale` skill when it is available.
