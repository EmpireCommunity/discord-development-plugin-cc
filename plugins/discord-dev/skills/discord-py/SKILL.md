---
name: discord-py
description: Use when writing or debugging a Python bot with discord.py 2.x, such as commands.Bot and setup_hook, cogs, app_commands and tree.sync ("slash commands not showing up" or twice), views, modals, persistent views, LayoutView, tasks.loop, AutoShardedBot, PrivilegedIntentsRequired, InteractionResponded, "coroutine was never awaited", "heartbeat blocked", or porting from 1.x, py-cord, nextcord or disnake, and for building or reviewing a bot that stays on disnake (`import disnake`, `InteractionBot`, `ApplicationCommandInteraction`, `CommandSyncFlags`, `on_button_click`).
---

# discord.py 2.x

This skill covers how to do things **in discord.py**. The protocol rules behind them (deadlines, limits, payload shapes) live in sibling skills: `discord-interactions` (commands, responses, registration), `discord-components` (buttons, selects, modals, Components V2), `discord-gateway` (intents, sharding, close codes) and `discord-security-compliance` (tokens, policy). The development rules come from `discord-app-architecture`. Cite those skills by name instead of repeating them.

## Versions and install (as of 2026-12)

- **Latest release: 2.7.1** (top of the stable changelog, https://discordpy.readthedocs.io/en/stable/whats_new.html). The `main` branch reports `2.8.0a` and is **unreleased**. Check PyPI or the changelog before stating a newer version.
- **Python:** the package declares `requires-python >=3.8`. Write new code for **Python 3.10+** (this plugin's baseline).
- Install: `python -m pip install -U discord.py`. Extras from `pyproject.toml`: `discord.py[voice]` (PyNaCl and `davey`; DAVE E2EE voice support arrived in 2.7), `discord.py[speed]` (orjson, aiodns, Brotli, zstandard).
- `python -m discord -v` prints the Python, discord.py, aiohttp and davey versions. Ask for it first when debugging. `python -m discord newbot <name>` and `newcog <name>` scaffold projects.
- **Components V2** (`ui.LayoutView`, `Container`, `Section`, `TextDisplay`, `MediaGallery`, ...) needs **2.6+**. Modal `ui.Label` and selects in modals need 2.6+, and `Checkbox`, `CheckboxGroup`, `RadioGroup` and `FileUpload` need **2.7+**.

### Fork conflict warning

py-cord, nextcord and disnake are forks of discord.py. **py-cord installs the same `discord` import package** as discord.py, so the two overwrite each other's files when both are installed. nextcord and disnake use their own import names (`nextcord`, `disnake`); still uninstall them when porting so old imports fail loudly. A clash, which shows up as `AttributeError`, `ImportError` or "module has no attribute app_commands".

- Check with `python -m pip list` (look for `py-cord`, `nextcord`, `disnake`, `discord`, `discord.py`) and `python -m pip show discord.py`.
- Fix: uninstall **all** of them, then reinstall only `discord.py` in a fresh virtual environment.
- Code that uses `discord.Bot`, `@bot.slash_command`, `ApplicationContext` or `ctx.respond` is py-cord style, not discord.py. See `references/migration.md`.
- **Staying on disnake** is a valid choice (it is maintained, with DAVE voice since 2.12). Do not apply discord.py APIs to it: read `references/disnake.md` first. It lists the names that differ (no `app_commands` decorators, no `tree.sync`, no `setup_hook`, synchronous extensions, automatic command sync on startup) and a review checklist mapped to R1–R19.

## Mental model

```
discord.Client            gateway connection, cache, events (@client.event)
└─ commands.Bot           + prefix/hybrid commands, cogs, extensions, owner checks
   └─ bot.tree            app_commands.CommandTree: slash and context-menu commands
AutoShardedBot / AutoShardedClient   same API, several shards in one process
```

Startup order (`client.py`): `async with bot` runs internal async setup, then `bot.start(token)` calls `login()`, which fetches application info (so `application_id` is set), then calls **`setup_hook()` once**, then `connect()` opens the gateway, and `on_ready` fires. `on_ready` can fire more than once (after reconnects), so never do one-time setup there.

- `setup_hook` runs **before** the gateway connects. Load extensions, register persistent views, start loops and open DB/HTTP sessions there. Never call `wait_until_ready()` or `wait_for()` inside it, because it deadlocks.
- `bot.run(token)` is the easy path. It sets up logging and runs `asyncio.run`. Use `asyncio.run(main())` with `async with bot: await bot.start(token)` when other async resources (DB pools, aiohttp sessions) must share the lifecycle.
- Everything is `async` on one event loop. Blocking calls (`time.sleep`, `requests`, heavy CPU, sync DB drivers) freeze the heartbeat. The library logs `Shard ID None heartbeat blocked for more than 10 seconds.` (the shard id and seconds vary).

## Decision guide

| Need | Use |
|---|---|
| Slash commands only, tiny bot | `discord.Client` + `app_commands.CommandTree(client)` |
| Cogs, extensions, owner tools, any prefix command | `commands.Bot` (it owns `bot.tree`) |
| Prefix bot with no Message Content intent | `command_prefix=commands.when_mentioned` (mentions are exempt from the intent) |
| One command as both slash and prefix | `@commands.hybrid_command()` (errors go to `on_command_error`) |
| Group of slash subcommands | `app_commands.Group` subclass, or `commands.GroupCog` |
| Buttons and selects in a classic message | `ui.View` (content, embeds and view together) |
| Rich layout (containers, sections, galleries) | `ui.LayoutView` (2.6+). discord.py sets the V2 flag when the view has V2 items, and Discord then rejects `content`/`embeds` (400) |
| Buttons that must survive restarts | `timeout=None` + explicit `custom_id` + `bot.add_view()` in `setup_hook`, or `ui.DynamicItem` + `add_dynamic_items()` when the id carries state |
| Periodic job | `@tasks.loop(...)`; use `asyncio.create_task` only for one-shot work |
| More than one shard in one process | `commands.AutoShardedBot` (see `discord-gateway` for when sharding is required) |

## Workflow

1. **Skeleton.** Subclass `commands.Bot`, pass `intents=` (required since 2.0) and load extensions in `setup_hook`. See `examples/py/bot.py`.
   ```python
   class MyBot(commands.Bot):
       async def setup_hook(self) -> None:
           for ext in ("cogs.general", "cogs.views"):
               await self.load_extension(ext)  # awaited since 2.0
   ```
2. **Intents.** Start from `discord.Intents.default()`, which excludes `members`, `presences` and `message_content`. Enable a privileged intent only if a feature needs it, **and** toggle it in the Developer Portal. Otherwise login fails with `PrivilegedIntentsRequired` (gateway close 4014). See the `discord-gateway` skill.
3. **Cogs and extensions.** One module per feature in `cogs/`, a `commands.Cog` subclass, and a module-level `async def setup(bot): await bot.add_cog(MyCog(bot))`. App commands declared in a cog are added to `bot.tree` on `add_cog` and removed on unload. Use `cog_load` and `cog_unload` (async) for start/stop work. See `references/ext-commands-and-cogs.md`.
4. **App commands.** `@app_commands.command()` in cogs or `@bot.tree.command()` at top level. The docstring becomes the description, and the parameters with their annotations become options. Add `@app_commands.describe`, `rename`, `choices`, `Range[int, 1, 10]`, `Literal`, enums, and `@cmd.autocomplete("param")`. See `references/app-commands.md` and `examples/py/cogs/general.py`.
5. **Sync deliberately.** Defining commands does nothing until `await bot.tree.sync()`, which **bulk-overwrites** the scope it targets.
   - Development: run `python sync_commands.py guild <id>` (it calls `copy_global_to(guild=g)` then `sync(guild=g)`), so the commands appear immediately in one test guild that does **not** also get the published globals. Re-run it only when definitions change. `examples/py/bot.py` can do this at startup only behind the explicit opt-in `DISCORD_SYNC_DEV_GUILD_ON_START=1`.
   - Production: run `await bot.tree.sync()` (global) from a deploy script or an owner-only command when definitions change, **never on every start** (R6). Discord caps command creates at 200 per day per guild (as of 2026-12, https://docs.discord.com/developers/interactions/application-commands). See `examples/py/sync_commands.py`.
6. **Respond within the deadline.** `await interaction.response.send_message(..., ephemeral=True)` (discord.py's `ephemeral` keyword sets the flag for you). For slow work, `await interaction.response.defer()` (or `defer(ephemeral=True)`; `thinking=` only changes component and modal defers), then put the result in the loading message with `await interaction.edit_original_response(...)` and use `interaction.followup.send(...)` only for extra messages. The first follow-up after a deferred reply edits the loading message and ignores `ephemeral=`, which is deprecated behavior, so don't rely on it. Only one `response.*` call per interaction, otherwise you get `InteractionResponded`. Check with `interaction.response.is_done()`. The 3 s / 15 min rule is in the `discord-interactions` skill.
7. **Views and modals.** Subclass `ui.View` and use the `@ui.button` / `@ui.select` decorators. The callback signature is `(self, interaction, item)`. Open a modal with `await interaction.response.send_modal(MyModal())`, which must be the first response. See `references/views-and-modals.md` and `examples/py/cogs/views.py`.
8. **Background work.** `@tasks.loop(minutes=5)` (or `time=datetime.time(...)`). Start it in `cog_load` or `setup_hook`, `cancel()` it in `cog_unload`, and `await self.bot.wait_until_ready()` in `before_loop`. See `references/tasks-and-background-work.md`.
9. **Errors and logging.** Use one global handler per surface: `CommandTree.on_error` (subclass and pass `tree_cls=`) for app commands, and `Bot.on_command_error` for prefix **and hybrid** commands, plus `View.on_error` / `Modal.on_error`. Unwrap `CommandInvokeError.original`. When you don't use `bot.run()`, call `discord.utils.setup_logging()`. See `references/errors-and-logging.md`.

## Rules

Rule IDs refer to the development rules in the `discord-app-architecture` skill (its `references/rules.md`).

- R1: Never hard-code the token. Read `os.environ["DISCORD_TOKEN"]`, keep `.env` out of git and ship `.env.example` with `DISCORD_TOKEN=` empty (see also `discord-security-compliance`).
- R2, R4: Request least-privilege intents. Prefer app commands to prefix commands, since prefix commands need Message Content unless you use the mention prefix.
- R6: Never sync in `on_ready` or on every boot. Sync a dev guild from `sync_commands.py` (or an owner command) in development, and globally from a deploy step.
- R5: Respond or defer every interaction within 3 s. Defer before any I/O that might be slow.
- R10: Never block the loop. Use `asyncio.sleep`, aiohttp (bundled), async DB drivers, and `asyncio.to_thread(...)` for unavoidable sync or CPU work.
- R12: Namespace and version persistent `custom_id`s (`"roles:v1:join"`, `<namespace>:<version>:<action>`) and register the views in `setup_hook` or `cog_load` so they keep working after a restart.
- R8: Set restrictive `allowed_mentions` (for example `discord.AllowedMentions.none()` on the bot) when echoing user content.
- R11: Catch `discord.Forbidden` (403, often code 50013 Missing Permissions) and tell the user what permission is missing, instead of failing silently.
- R7: Let the library handle rate limits. Never loop API calls in tight retries. `HTTPException.status` and `.code` tell you what happened.
- R16: Read guild, channel and role ids from config or the environment (for example the dev guild id), never from literals in code.
- Never name your own file `discord.py` or a folder `discord/`, because that shadows the library.

## Pitfalls and troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Slash commands never appear | Never synced, synced before the cogs loaded, or the bot was invited without the `applications.commands` scope | Load extensions first, then sync. Re-invite with `bot applications.commands` scopes |
| Commands appear twice in the test guild | Global commands **and** `copy_global_to` guild copies both exist | `python sync_commands.py clear-guild <id>` (`clear_commands(guild=g)` + `sync(guild=g)`). Don't copy globals into a guild that also sees the published global commands; use a separate test guild |
| Guild commands vanished after a sync | `sync(guild=g)` with nothing registered for `g` (no `copy_global_to`, no `guild=`) overwrote it with an empty list | Copy or declare guild commands before syncing that guild |
| `CommandSignatureMismatch` / "This command is outdated" | Local definitions differ from what Discord has | Sync the scope that changed |
| `PrivilegedIntentsRequired` at startup | Intent enabled in code but not in the Portal (or not approved) | Toggle it in Developer Portal > Bot, or remove it from code |
| `message.content` is empty | Message Content intent off | Enable it (privileged) or move to app commands |
| Prefix commands stopped working | Custom `on_message` without `await bot.process_commands(message)` | Add the call, or use `@bot.listen("on_message")` |
| "This interaction failed" | No response within 3 s (slow work before `defer`), or an exception before responding | `defer()` first, add error handlers, and check the logs |
| `404 Not Found (error code: 10062): Unknown interaction` or `400 ... (error code: 40060): Interaction has already been acknowledged` | Slow call before the first response, or two processes running on the same token both answering | Defer first. Run exactly one instance per token |
| `InteractionResponded` | Second `response.*` call | Use `interaction.followup.send` or `edit_original_response` |
| `RuntimeWarning: coroutine ... was never awaited` | `load_extension`, `add_cog` or `setup` not awaited (1.x habits) | Make `setup` async and await everything |
| Buttons dead after restart | View not persistent or not re-registered | `timeout=None`, explicit `custom_id`s, `bot.add_view(...)` in `setup_hook` |
| No interactions arrive at all | The app has an Interactions Endpoint URL set, so Discord sends interactions over HTTP instead of the gateway (discord.py logs a warning at login) | Clear the URL in the Portal, or build an HTTP app (see `discord-interactions`) |
| `Shard ID None heartbeat blocked for more than 10 seconds.` | Blocking call on the loop | Make it async or run it in `asyncio.to_thread` |
| `AttributeError: module 'discord' has no attribute 'app_commands'` / `'Bot'` mixups | A fork is installed, or a local file is named `discord.py` | See the fork conflict warning above |
| Loop silently stopped | An unhandled exception in a `tasks.loop` ends it (only connection-type errors are retried) | Add `@loop.error`, catch inside the body, or `add_exception_type(...)` |
| Hybrid command errors not reaching `tree.on_error` | Hybrid commands dispatch to `on_command_error` | Handle `commands.HybridCommandError` there |

## Voice (basics only)

Install `discord.py[voice]` and put FFmpeg on PATH for audio playback. `await channel.connect()` returns a `VoiceClient`. Enable `Intents.voice_states` (it is in `default()`). DAVE end-to-end encryption support (the `davey` package) was added in 2.7, and since 2.7.1 discord.py raises an error when voice is used without `davey` installed. For anything beyond this (audio sources, reconnects, Stage channels, permissions, close codes), load the `discord-voice` skill.

## References

- `references/project-structure.md`: folder layout, `bot.py`, config and env, startup variants, scaffolding, deployment notes.
- `references/app-commands.md`: decorators, parameter types, groups, context menus, autocomplete, checks, user installs, sync strategy, responding.
- `references/ext-commands-and-cogs.md`: `commands.Bot`, prefixes, cogs, extensions and reload, hybrid commands, checks, converters.
- `references/views-and-modals.md`: `View`, `Modal`, `Label`, persistent views, `DynamicItem`, `LayoutView` (Components V2), timeouts.
- `references/tasks-and-background-work.md`: `tasks.loop` options and lifecycle, `asyncio` tasks, blocking work, sharding with `AutoShardedBot`.
- `references/errors-and-logging.md`: exception hierarchy, global and local handlers, `setup_logging`, rate limits.
- `references/migration.md`: 1.x to 2.x changes and moving from py-cord, nextcord or disnake.
- `references/disnake.md`: building and reviewing bots that stay on disnake 2.x: API differences from discord.py, turning off automatic command sync and deploying from a script (R6), persistent components via listeners, Components V2 without `LayoutView`, modals, localization with `bot.i18n`, voice versions for DAVE, and a review checklist.
- `examples/py/`: `bot.py`, `cogs/general.py`, `cogs/views.py`, `cogs/tasks.py` and `sync_commands.py` (run from `examples/py/`).

## Official docs

- discord.py stable docs: https://discordpy.readthedocs.io/en/stable/ (changelog `whats_new.html`, `migrating.html`, `intents.html`, `logging.html`, `faq.html`, `interactions/api.html`, `ext/commands/index.html`, `ext/tasks/index.html`)
- Source and examples: https://github.com/Rapptz/discord.py (`examples/`)
- Discord platform docs: https://docs.discord.com/developers/interactions/application-commands, https://docs.discord.com/developers/interactions/receiving-and-responding, https://docs.discord.com/developers/events/gateway. Append `.md` to any docs.discord.com URL to get the current page as markdown, and use https://docs.discord.com/llms.txt as an index. Fetch the live page whenever exact limits or new features matter.
