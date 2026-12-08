> Verified: 2026-12-08 against disnake `master` (9b14d20; latest release in `docs/whats_new.rst`: 2.12.2), discord.py@2.8.0a (65232c3) and discord-api-docs@0a2391b. disnake is MIT-licensed; nothing below is copied from it. `master` contains unreleased changes (`changelog/` fragments): the notes say where a behavior is unreleased. Check the installed version with `python -m pip show disnake`.

# Building and reviewing disnake bots

disnake is a fork of discord.py with its own application-command, component and localization APIs. Read this when a project imports `disnake` and stays on it. To port it to discord.py instead, use `references/migration.md`. Everything else in this plugin applies (rules R1–R19 in `discord-app-architecture`, organization rules O1–O12 in `discord-app-blueprints`, the Discord API facts in `discord-interactions`, `discord-components` and the rest); only the **library code** differs. Never review a disnake bot by analogy with discord.py: many names exist in only one of the two.

Contents:
1. Versions and install
2. discord.py advice that is wrong in disnake
3. Commands and syncing (R4, R6, R18)
4. Responding (R5)
5. Components, persistence and Components V2 (R12)
6. Modals
7. Intents, mentions, snowflakes (R2, R8, R16)
8. Extensions and startup
9. Localization (O9)
10. Voice
11. Review checklist

## 1. Versions and install

- Python **3.10+** (`pyproject.toml`); 2.12.0 dropped 3.8 and 3.9.
- Latest release in the changelog: **2.12.2**. Require **2.12.1+** for any bot that uses voice (DAVE since 2.12.0, close-code fixes in 2.12.1; §10); 2.11+ for Components V2 and the new modal components; 2.10+ for `install_types`/`contexts`, monetization, polls and the soundboard.
- `pip install -U "disnake[voice]"` adds PyNaCl and `dave.py` (needed for voice). Do not install discord.py, py-cord or nextcord in the same environment (`SKILL.md`, fork warning).

## 2. discord.py advice that is wrong in disnake

| discord.py | disnake |
|---|---|
| `discord.Interaction`, parameter `interaction` | `disnake.ApplicationCommandInteraction` (aliases `CommandInteraction`, `AppCmdInter`), `MessageInteraction` for components, `ModalInteraction` for modals; conventionally named `inter` |
| `@app_commands.command`, `describe`, `choices`, `Range`, `Transform` | `@bot.slash_command` / `@commands.slash_command` (in cogs); descriptions from docstrings or `commands.Param(description=...)`; `commands.Range[int, 0, 10]`, `commands.String[str, 1, 100]`, `commands.LargeInt`; converters via `Param(converter=...)`. `disnake.app_commands` exists but only holds data classes (`SlashCommand`, `Option`, …) |
| `bot.tree`, `await bot.tree.sync()` | No command tree. disnake **syncs automatically on startup by default** (§3) |
| `async def setup_hook(self)` | Does not exist. Load extensions before `bot.run()`; register persistent views in `on_ready` with a once-guard; `Cog.cog_load` runs as a task |
| `await bot.load_extension()`, `async def setup(bot)`, `await bot.add_cog()` | All **synchronous**: `def setup(bot)`. An `async def setup` is never awaited: its cog is not added and Python only logs a "coroutine was never awaited" warning |
| `intents=` is required | Optional; omitted means `Intents.default()` (everything except `members`, `presences`, `message_content`) |
| Button callback `(self, interaction, button)`, `View.on_error(interaction, error, item)` | `(self, button, inter)`; `View.on_error(error, item, inter)`; `Modal.on_error(error, inter)` |
| `ui.LayoutView`, `ui.DynamicItem` | Do not exist (§5) |
| `@app_commands.allowed_installs` / `allowed_contexts` | `@commands.install_types(guild=, user=)` / `@commands.contexts(guild=, bot_dm=, private_channel=)` |
| `app_commands.Translator`, `locale_str` | `disnake.Localized` and `bot.i18n` (§9) |
| `tree.on_error`, `on_app_command_completion` | `on_slash_command_error(inter, error)`, `on_slash_command_completion`, and the same pair for `user_command` / `message_command` |

## 3. Commands and syncing (R4, R6, R18)

- **Bot class.** For an app without prefix commands use `commands.InteractionBot` (or `AutoShardedInteractionBot`); `commands.Bot` adds prefix commands. A prefix without the `message_content` intent warns unless it is `commands.when_mentioned` (R4).
- **Declaring.** `@bot.slash_command()` with `inter` first and options as annotated parameters with `commands.Param(...)`; subcommands with `@parent.sub_command()` and `@parent.sub_command_group()` (the parent callback runs before every subcommand). User and message commands: `@bot.user_command(name="…")` and `@bot.message_command(name="…")`. Autocomplete: `Param(autocomplete=fn)` or `@cmd.autocomplete("option")`, a callback `(inter, user_input)` returning up to 25 choices.
- **Automatic sync (R6).** By default (`CommandSyncFlags.default()`: everything except debug output) the bot compares its commands with the registered ones at every startup and overwrites them when they differ, and resyncs after loading or unloading a cog. It is diff-based, so it usually costs only a GET, but it still means **every process start can change what users see**, a half-loaded bot can delete commands (`allow_command_deletion` is on by default), and several shards or processes all try to sync. R6 wants commands deployed from one step. In production:
  - run the bot with `command_sync_flags=commands.CommandSyncFlags.none()`;
  - deploy from a script or CI job that builds the **same bot** (same `default_install_types`, `default_contexts`, `localization_provider` / `strict_localization`, ideally from one factory function shared with the runtime bot, because bot-wide defaults are copied into each command when it is added) and calls `bulk_overwrite_global_commands` (and `bulk_overwrite_guild_commands` for guild-only commands). This is a sketch assembled from the public API; disnake documents no deploy recipe, so test it on the development app first:

    ```python
    import asyncio, os
    import disnake
    from disnake.ext import commands

    from bot.factory import make_bot  # your shared constructor: intents, defaults, localization

    async def main() -> None:
        bot = make_bot(
            application_id=int(os.environ["DISCORD_APPLICATION_ID"]),  # REST-only: no READY to fill it in
            command_sync_flags=commands.CommandSyncFlags.none(),
        )
        bot.i18n.load("locale/")              # before loading commands (section 9)
        bot.load_extensions("bot/cogs")       # the same cogs the bot loads
        await bot.login(os.environ["DISCORD_TOKEN"])  # or your require_secret() helper
        try:
            global_cmds = [c.body for c in bot.application_commands if not c.guild_ids]
            await bot.bulk_overwrite_global_commands(global_cmds)
            per_guild: dict[int, list] = {}
            for c in bot.application_commands:
                for gid in c.guild_ids or ():
                    per_guild.setdefault(gid, []).append(c.body)
            for gid, cmds in per_guild.items():
                await bot.bulk_overwrite_guild_commands(gid, cmds)
        finally:
            await bot.close()

    asyncio.run(main())
    ```
  - Loading the cogs also schedules their `cog_load` tasks, so keep side effects there (database pools, HTTP sessions, background loops) cheap or skip them when a deploy flag is set.
  - In development, `test_guilds=[DEV_GUILD_ID]` registers every command in that guild (instant updates); disnake's own docs say not to use it in production. Leaving sync on there is fine.
- **Install contexts (R18).** Commands default to guild install with guild and bot-DM contexts. Set bot-wide `default_install_types=disnake.ApplicationInstallTypes(guild=True, user=True)` / `default_contexts=disnake.InteractionContextTypes(...)`, or per command with the decorators or `install_types=` / `contexts=`; top-level global commands only. `dm_permission` is deprecated since 2.10 and raises if combined with `contexts`. `inter.context` and `inter.authorizing_integration_owners` tell you where it ran. User installs also need enabling in the Developer Portal.
- **Permissions.** `@commands.default_member_permissions(manage_guild=True)` sets the default; server admins can override it, so still check at runtime (R11).

## 4. Responding (R5)

- `inter.response.send_message(...)`, `inter.response.defer(ephemeral=...)`, then `inter.followup.send(...)` or `inter.edit_original_response(...)`. A second response raises `InteractionResponded`. A `send_message` after the 3-second window raises `InteractionTimedOut` (disnake's name for Discord error 10062); a late `defer()` raises a plain `NotFound`.
- `inter.send(...)` chooses for you: the initial response if none was sent, otherwise a follow-up. Convenient, but in reviews check that slow paths **defer first**; `inter.send` does not defer.
- For component interactions `defer()` defaults to a deferred *update* (no new message); pass `with_message=True` for a "thinking" message.
- An ephemeral reply with a `View(timeout=None)` is silently given a 15-minute timeout (ephemeral messages cannot be edited later anyway).
- Unreleased on `master`: response methods return an `InteractionCallbackResponse` instead of `None`.

## 5. Components, persistence and Components V2 (R12)

disnake offers two ways to handle components:

- **Views:** `disnake.ui.View` with decorated callbacks (`(self, button, inter)` order). Persistent views need `timeout=None`, an explicit `custom_id` on every item, and `bot.add_view(view)` on each start (in `on_ready`, guarded so reconnects do not add it twice).
- **Low-level listeners (recommended for persistence):** send components without a view (`components=[disnake.ui.Button(label="Close", custom_id="ticket:v1:close:123")]`) and handle them in `@bot.listen("on_button_click")` / `"on_dropdown"` (or `commands.Cog.listener()` in cogs), dispatching on `inter.component.custom_id`. disnake's own examples describe listeners as persistent by nature, lighter on memory and safe across reloads. There is no `DynamicItem`, so parse the versioned prefix yourself, the same way as R12 and O3 describe: `feature:v1:action:args`, one router, unknown prefixes get an ephemeral "this button has expired" reply.

**Components V2 (2.11+).** Layout classes are `ui.Container`, `ui.Section`, `ui.TextDisplay`, `ui.MediaGallery`, `ui.Separator`, `ui.Thumbnail` and `ui.File`. Send them in `components=[...]`; disnake sets the `IS_COMPONENTS_V2` flag (1 << 15) for you and raises if you also pass `content`, `embeds`, `stickers` or `poll`. The flag cannot be removed from a message later. There is **no `LayoutView`**: `view=` cannot be combined with `components=`, and `View.from_message` rejects V2 messages, so buttons and selects inside a V2 layout are handled with the low-level listeners above. Discord's limits and component types: `discord-components`.

## 6. Modals

- `disnake.ui.Modal(title=..., components=[...], custom_id=...)` subclass with `async def callback(self, inter)`; open with `inter.response.send_modal(modal)`. At most 5 top-level components. Since 2.11 wrap inputs in `ui.Label` (bare `TextInput` and `TextInput.label` are deprecated); selects in labels, `TextDisplay`, and since 2.12 `ui.FileUpload`, `ui.RadioGroup`, `ui.CheckboxGroup`, `ui.Checkbox`.
- Modal objects live in memory with a default `timeout=600` (`None` not allowed) and are lost on restart. For a submit that must survive restarts, send the modal low-level (`inter.response.send_modal(title=, custom_id="feedback:v1", components=[...])`) and handle `on_modal_submit` by `inter.custom_id` prefix, the same router as components.
- Read values with `inter.text_values` (text inputs), `inter.values` (raw) or `inter.resolved_values` (users, roles, attachments, checkbox booleans).
- A modal cannot be opened in response to a modal submit (`ModalChainNotSupported`).

## 7. Intents, mentions, snowflakes (R2, R8, R16)

- Pass `intents=` explicitly even though it is optional: the implicit default enables every non-privileged intent, which is wider than most bots need (R2). Privileged intents (`members`, `presences`, `message_content`) also need the Developer Portal switch.
- `disnake.AllowedMentions` fields default to **True**. Set a restrictive bot-wide default, `allowed_mentions=disnake.AllowedMentions.none()` (or `(everyone=False, roles=False, users=True)`), and widen per message only where needed (R8). Per-message values are merged with the bot default.
- Integer options are capped at ±2^53 by Discord: take IDs as `commands.LargeInt` or `Param(large=True)` (sent as strings), or better as `disnake.User`/`Role`/channel options (R16).

## 8. Extensions and startup

- `bot.load_extension("bot.cogs.tickets")` and `bot.load_extensions("bot/cogs")` are synchronous and run before `bot.run()`; `setup(bot)` and `teardown(bot)` are plain functions. `Cog.cog_load` may be `async` (it runs as a task when the cog is added); `cog_unload` must be synchronous.
- With sync on, loading or unloading a cog triggers a resync two seconds later; with `CommandSyncFlags.none()` it does not.
- Async startup work (database pool, HTTP session) goes in `cog_load` or an `async def start()` override; there is no `setup_hook`.
- Read the token from the environment or a secret file (R1); disnake's examples use `os.getenv`, and the `bot-discordpy` template's `require_secret()` works unchanged.

## 9. Localization (O9)

- Command metadata: put `{{KEY}}` markers in docstrings (disnake looks up `KEY_NAME` and `KEY_DESCRIPTION`) or pass `disnake.Localized("text", key="KEY")`, keep `locale/<locale>.json` files, and call `bot.i18n.load("locale/")` before the bot starts (and in the deploy script). `strict_localization=True` turns missing keys into errors, which is useful in CI; it raises while commands are being added, so load the catalog **before** the extensions (disnake's localization example says the same).
- `bot.i18n` covers command metadata only. Reply texts and their plural forms are your own catalog's job: follow O9's plural rules (CLDR categories, fallback to `other`, never a raw key, a test per locale).
- Pick the reply language from `inter.locale` (or `inter.guild_locale` for public messages).

## 10. Voice

- **DAVE end-to-end encryption, which Discord requires since 2026-03-01, is supported from disnake 2.12.0** via `dave.py` (2.12.2 requires `dave.py~=1.0`). Older disnake versions cannot join voice (close code 4017). Voice gateway v8; close codes 4017, 4021 and 4022 are handled properly since 2.12.1, so require **2.12.1+** for voice bots.
- Without `disnake[voice]` the bot logs that voice is not supported, and creating a `VoiceClient` raises `RuntimeError` naming the missing package (`dave.py` or PyNaCl).
- Only the `aead_xchacha20_poly1305_rtpsize` transport mode is implemented, and there is no receive (recording) API.
- Lavalink bots implement `disnake.VoiceProtocol` the same way as in discord.py: `discord-voice`, `references/lavalink.md`.

## 11. Review checklist

Flag in a disnake bot:
- `command_sync_flags` left at the default (or the `sync_commands=` keyword arguments, deprecated in 2.12 and removed on `master`) in a production process, especially with several shards or processes (R6, §3);
- `test_guilds` in production config (§3);
- `async def setup(bot)` in an extension, or `await bot.load_extension(...)` (§8);
- discord.py names that do not exist (`app_commands.command`, `bot.tree`, `setup_hook`, `LayoutView`, `DynamicItem`) or callbacks with the discord.py argument order (§2);
- persistent buttons without `timeout=None` + `custom_id` + `add_view`, or V2 layouts whose buttons have no listener (§5);
- no bot-wide restrictive `allowed_mentions` while user text is echoed (R8, §7);
- `intents` omitted or `Intents.all()` (R2, §7);
- slow handlers that call `inter.send` without `defer()` first (R5, §4);
- `dm_permission` instead of `contexts` (R18, §3);
- voice on disnake below 2.12.1 or without the `voice` extra (§10).

Do not flag: synchronous `setup`/`load_extension`, `inter` as the parameter name, low-level listeners instead of views, or the absence of a command tree. These are correct disnake.

Sources: disnake `docs/whats_new.rst`, `docs/ext/commands/slash_commands.rst`, `docs/ext/commands/extensions.rst`, `disnake/ext/commands/{bot,interaction_bot_base,flags,base_core,cog,common_bot_base,params}.py`, `disnake/interactions/{base,modal,message}.py`, `disnake/ui/{view,button,modal}.py`, `disnake/flags.py`, `disnake/mentions.py`, `disnake/voice_client.py`, `examples/views/persistent.py`, `examples/interactions/{low_level_components,modal}.py`, `examples/components_v2.py`, https://github.com/DisnakeDev/disnake; Discord: https://docs.discord.com/developers/interactions/application-commands, https://docs.discord.com/developers/components/reference, https://docs.discord.com/developers/topics/voice-connections.
