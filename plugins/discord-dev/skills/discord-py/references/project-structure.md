# discord.py project structure

> Verified: 2026-12-04 against discord.py@2.8.0a.

## Recommended layout

```
my-bot/
├── bot.py                 # Bot subclass + entry point (asyncio.run(main()))
├── cogs/
│   ├── __init__.py        # optional (empty); namespace packages also resolve "cogs.general"
│   ├── general.py         # one feature per extension module
│   ├── views.py
│   └── tasks.py
├── sync_commands.py       # deploy-time command sync (not run on every boot)
├── requirements.txt       # discord.py>=2.7,<3  (+ your async DB driver, etc.)
├── .env.example           # DISCORD_TOKEN=   DISCORD_DEV_GUILD_ID=
└── .gitignore             # .env, .venv/, __pycache__/, *.log
```

- Run from the project root so `cogs.general` resolves (`python bot.py`). Extension names are dotted module paths, not file paths.
- Never name a file `discord.py` or a folder `discord/`, because it shadows the library.
- Keep one `commands.Cog` per module and a module-level `async def setup(bot)`. Large features can be packages (`cogs/moderation/__init__.py` defines `setup`).
- `python -m discord newbot my-bot` (optionally `--sharded`) and `python -m discord newcog <name>` generate a starting layout (`discord/__main__.py`).

## Configuration

- Read secrets from the environment: `os.environ["DISCORD_TOKEN"]`. Load a `.env` file with a helper such as `python-dotenv` if you like, but never commit it. See `discord-security-compliance`.
- Non-secret config (dev guild id, log level, feature flags) can also be environment variables. Parse ids with `int(...)`.
- Store shared resources on the bot instance (`self.db`, `self.http_session`) and create them in `setup_hook` or before `bot.start`, so cogs reach them via `self.bot`.

## Startup variants

| Variant | When | Notes |
|---|---|---|
| `bot.run(token)` | Simple bots | Sets up `discord` logging to stderr, runs `asyncio.run`, handles Ctrl+C. Pass `log_handler=None` to disable logging setup |
| `asyncio.run(main())` with `async with bot: await bot.start(token)` | You own other async resources | Call `discord.utils.setup_logging()` yourself. `async with` guarantees `bot.close()` |
| `await bot.login(token)` only | Scripts that need the REST API and `setup_hook` but not the gateway (for example syncing commands) | `login()` fetches application info and calls `setup_hook()` |

Lifecycle (from `discord/client.py`): `__aenter__` → `login()` (static login, `application_info()`, sets `application_id`, then `setup_hook()`) → `connect()` → `on_ready` (can fire again after reconnects). `Bot.close()` unloads every extension and cog (so `cog_unload` runs) and then closes the connection.

`advanced_startup.py` in the discord.py `examples/` folder shows the full pattern with a DB pool, an aiohttp session and a rotating log file.

## Subclassing commands.Bot

```python
class MyBot(commands.Bot):
    def __init__(self) -> None:
        super().__init__(
            command_prefix=commands.when_mentioned,   # no Message Content needed
            intents=discord.Intents.default(),
            allowed_mentions=discord.AllowedMentions.none(),
            tree_cls=MyTree,                          # optional CommandTree subclass
        )

    async def setup_hook(self) -> None:
        self.http_session = aiohttp.ClientSession()
        for ext in INITIAL_EXTENSIONS:
            await self.load_extension(ext)

    async def close(self) -> None:
        await super().close()
        session = getattr(self, "http_session", None)  # setup_hook may not have run
        if session is not None:
            await session.close()
```

Other useful constructor options (verify in `ext/commands/bot.py` and `client.py`): `owner_id` / `owner_ids`, `help_command` (pass `None` to disable), `case_insensitive`, `strip_after_prefix`, `allowed_contexts` / `allowed_installs` (defaults for app commands), `max_messages`, `member_cache_flags`, `chunk_guilds_at_startup`, `shard_count` / `shard_ids` (sharded bots).

## Deployment notes

- Run one process per bot token unless you shard deliberately. Two processes with the same token fight over sessions.
- Use a process manager (systemd, Docker restart policy). discord.py reconnects and resumes the gateway on its own.
- Sync commands as a deploy step (`python sync_commands.py global`), not inside the long-running process. See the `discord-deploy-and-scale` skill when it is available, and R6 in `discord-app-architecture`.
