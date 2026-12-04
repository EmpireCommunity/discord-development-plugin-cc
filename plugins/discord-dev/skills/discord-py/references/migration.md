# Migrating to discord.py 2.x

> Verified: 2026-12-04 against discord.py@2.8.0a.

Sources: `docs/migrating.rst` (the official 1.x → 2.0 guide), `docs/whats_new.rst`, and the library source. Full guide: https://discordpy.readthedocs.io/en/stable/migrating.html.

## Before you start

1. Run `python -m discord -v` and `python -m pip list`. Confirm that exactly one of `discord.py`, `py-cord`, `nextcord`, `disnake` is installed (see the fork warning in `SKILL.md`). Work in a fresh virtual environment.
2. Pin the target: `discord.py>=2.7,<3` (2.7.1 is the latest release as of 2026-12; `main` is 2.8.0a and unreleased).
3. Python 3.8+ is the library minimum (2.0 dropped 3.7 and older). Use 3.10+ for new code.

## 1.x → 2.x checklist

| 1.x | 2.x |
|---|---|
| `discord.Client()` / `commands.Bot(prefix)` with no intents | `intents=` is **required** (`discord.Intents.default()` plus what you need) for `Client`, `Bot`, `AutoShardedClient`, `AutoShardedBot` |
| Reading `message.content` freely | 2.x uses API v10, where message content is privileged. Enable `intents.message_content` in code **and** in the Portal, or move to app commands / mention prefix |
| `loop=` constructor arg, `bot.loop.create_task(...)` before run | Removed (`connector=` was removed in 2.0 and re-added in 2.5). Use `setup_hook()` for async setup, or `asyncio.run(main())` with `async with bot: await bot.start(token)` |
| `def setup(bot): bot.add_cog(Cog(bot))` | `async def setup(bot): await bot.add_cog(Cog(bot))` |
| `bot.load_extension("x")` at module level | `await bot.load_extension("x")` inside `setup_hook` (the same goes for `unload_`, `reload_`, `add_cog` and `remove_cog`) |
| `Cog.cog_unload` sync only | It may be `async`. A new `async def cog_load` was added |
| `user.avatar_url`, `guild.icon_url`, `*_url_as(...)` | `user.display_avatar.url` (or `user.avatar`, which may be `None`), `guild.icon`, `asset.replace(size=..., format=...)` / `with_size(...)` |
| `datetime.datetime.utcnow()` comparisons with naive datetimes | All library datetimes are timezone-aware UTC. Use `discord.utils.utcnow()` |
| `await member.edit(...)` then reading `member.nick` | Edits return a **new** object: `member = await member.edit(...)` |
| `await channel.history().flatten()`, `.next()`, `.get()`, `.filter()` | Plain async iterators: `[m async for m in channel.history(limit=100)]` |
| `discord.Embed.Empty` | `None` |
| `discord.InvalidArgument` | `TypeError` / `ValueError` |
| `on_member_update` for status or activity changes | `on_presence_update` (needs the presences intent) |
| `client.logout()` | `await client.close()` |
| `channel.trigger_typing()` | `await channel.typing()` or `async with channel.typing():` |
| `Webhook.from_url(url, adapter=AsyncWebhookAdapter(session))` | `Webhook.from_url(url, session=session)` (`SyncWebhook` for sync code) |
| `MissingPermissions.missing_perms` | `.missing_permissions` |
| Errors printed to stderr | Logged via `logging`. `bot.run()` configures it, otherwise call `discord.utils.setup_logging()` |
| User accounts and self-bots | Removed. They violate Discord's terms (R13, `discord-security-compliance`) |
| No slash commands (third-party add-ons such as `discord-py-slash-command`) | Native `discord.app_commands` + `bot.tree` + `tree.sync()`. Remove the add-on |
| No components (`discord-components` add-on) | Native `discord.ui` (`View`, `Modal`, and `LayoutView` in 2.6+) |

`tasks` changes: calling `stop()` in `before_loop` now prevents the first iteration, `change_interval()` applies immediately, and `loop=None` is no longer accepted.

## Fork → discord.py

The forks branched from discord.py 1.7 while it was paused (2021), then added their own slash-command APIs. Conceptually the port is the same everywhere: **commands move into `app_commands` on `bot.tree`, and syncing becomes explicit**.

The fork-side names below are summarized from the forks' public APIs and were **not verified in this repository**. Check the fork's docs when a mapping matters. The discord.py side is verified.

| Fork concept | discord.py 2.x equivalent |
|---|---|
| py-cord `discord.Bot` / `@bot.slash_command()` / `discord.ApplicationContext` / `ctx.respond()` | `commands.Bot` + `@bot.tree.command()` (or `@app_commands.command()` in a cog) receiving a `discord.Interaction`. Use `interaction.response.send_message()`, then `interaction.followup.send()` |
| py-cord `discord.Option(...)` parameter defaults | Annotations plus `@app_commands.describe`, `app_commands.Range[...]`, `@app_commands.choices`, `Literal[...]` |
| py-cord `debug_guilds=[...]` | `@app_commands.guilds(...)`, or `copy_global_to(guild=...)` + `sync(guild=...)` in development |
| nextcord `@nextcord.slash_command()` / `SlashOption(...)` | `@app_commands.command()` + annotations + `describe` / `choices` / `autocomplete` |
| disnake `@bot.slash_command()` / `ApplicationCommandInteraction` (`inter`) / `commands.Param(...)` | `@app_commands.command()` / `discord.Interaction` / annotations + `describe` / `Range` |
| disnake `test_guilds=[...]` | Dev-guild sync as above |
| Forks that auto-register commands on connect | discord.py **never** syncs automatically. Call `await bot.tree.sync()` yourself (deploy script or dev guild in `setup_hook`) |
| `import nextcord` / `import disnake` | `import discord` and `from discord import app_commands` / `from discord.ext import commands, tasks` |
| Fork-specific UI helpers | `discord.ui.View` / `Modal` / `LayoutView`. Callback signature is `(self, interaction, item)`, and the interaction comes first |
| Sync `load_extension` in fork code | `await bot.load_extension(...)` in `setup_hook` |

Port procedure:

1. Uninstall the fork (`python -m pip uninstall py-cord nextcord disnake`) and install `discord.py` in a clean venv.
2. Replace imports and the bot class. Add explicit `intents=`.
3. Convert each slash command to `app_commands`. Hybrid commands (`commands.hybrid_command`) are the closest match for commands that were both prefix and slash.
4. Convert extension loading to async in `setup_hook`.
5. Port views and modals (they are mostly similar, but check callback argument order and `custom_id`s for persistent views).
6. Add the sync step (dev guild + deploy script) and global error handlers (`CommandTree.on_error`, `on_command_error`).
7. Search for leftovers: `slash_command`, `ApplicationContext`, `respond(`, `SlashOption`, `Param(`, `inter.`, `debug_guilds`, `test_guilds`.
