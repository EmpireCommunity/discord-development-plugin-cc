# app_commands in discord.py

> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.py@2.8.0a.

Protocol background (option types, limits, contexts, the 3 s / 15 min rule) is in the `discord-interactions` skill. This file covers the discord.py API only (`discord/app_commands/`, `discord/interactions.py`).

## Where commands live

| Where | How |
|---|---|
| `discord.Client` | `self.tree = app_commands.CommandTree(self)` then `@client.tree.command()` |
| `commands.Bot` | `bot.tree` already exists. Use `@bot.tree.command()` at top level |
| Inside a `commands.Cog` | `@app_commands.command()` on a method `(self, interaction, ...)`. It is added to `bot.tree` on `add_cog` and removed on unload |
| Slash group | Subclass `app_commands.Group` (pass `name=` / `description=` as class kwargs) or make the cog a `commands.GroupCog` (`group_name=`, `group_description=`) |
| Ad hoc group | `grp = app_commands.Group(name="tag", description="...")`, then `@grp.command()`, then `bot.tree.add_command(grp)` |

The docstring becomes the description (or pass `description=`). Parameter names become option names. A parameter is optional if it has a default or is `Optional[...]`.

## Decorators (verified in `app_commands/commands.py`, `checks.py`)

| Decorator | Purpose |
|---|---|
| `app_commands.command(name=, description=, nsfw=, extras=)` | Define a slash command |
| `app_commands.context_menu(name=)` | User or Message context-menu command (top level only, see below) |
| `app_commands.describe(param="...")` | Option descriptions (also parsed from the docstring's Args/Parameters sections) |
| `app_commands.rename(param="display-name")` | Display name differs from the Python name |
| `app_commands.choices(param=[Choice(name=, value=)])` | Fixed choices |
| `app_commands.autocomplete(param=callback)` or `@cmd.autocomplete("param")` | Dynamic suggestions (max 25 returned) |
| `app_commands.guilds(id, ...)` | Register as guild commands for those guilds |
| `app_commands.guild_only()`, `dm_only()`, `private_channel_only()`, `allowed_contexts(guilds=, dms=, private_channels=)` | Interaction contexts |
| `app_commands.guild_install()`, `user_install()`, `allowed_installs(guilds=, users=)` | Installation contexts for user-installable apps (R18, see `discord-interactions`) |
| `app_commands.default_permissions(manage_guild=True)` | Default member permissions. Admins can override them in server settings, so it is not a security check |
| `app_commands.check(predicate)` | Custom check, `predicate(interaction) -> bool` (sync or async) |
| `app_commands.checks.has_permissions(...)`, `bot_has_permissions(...)`, `has_role(...)`, `has_any_role(...)` | Runtime checks (raise `MissingPermissions` and similar) |
| `app_commands.checks.cooldown(rate, per, key=...)`, `dynamic_cooldown(factory, key=...)` | Cooldowns (raise `CommandOnCooldown` with `.retry_after`) |

`commands.Bot(..., allowed_contexts=..., allowed_installs=...)` sets defaults for the whole tree.

## Parameter annotations (`app_commands/transformers.py`)

| Annotation | Option |
|---|---|
| `str`, `int`, `float`, `bool` | string, integer, number, boolean |
| `discord.Member`, `discord.User`, `Union[discord.Member, discord.User]` | user. A plain `discord.Member` raises `TransformerError` when the target is not a member (DMs, user left the guild), so prefer the `Union` where that can happen |
| `discord.Role`, `Union[Member, Role]` | role, mentionable |
| `discord.TextChannel`, `VoiceChannel`, `Thread`, `app_commands.AppCommandChannel`, `Union[...]` of channels | channel, with channel types restricted to the annotation |
| `discord.Attachment` | attachment |
| `app_commands.Range[int, 1, 100]`, `Range[str, 1, 50]` | min/max value or length |
| `typing.Literal["a", "b"]`, an `enum.Enum` subclass | choices generated automatically |
| `app_commands.Transform[T, MyTransformer]` | custom conversion (`async def transform(self, interaction, value)`) |
| `app_commands.Timestamp` (2.7+) | Discord timestamp input to an aware `datetime` (UTC) |

Unsupported annotations raise `TypeError` at definition time. `Interaction.namespace` exposes the other options' current values (useful in autocomplete).

## Autocomplete

```python
@app_commands.command()
async def fruit(self, interaction: discord.Interaction, name: str) -> None:
    await interaction.response.send_message(f"You picked {name}", ephemeral=True)

@fruit.autocomplete("name")
async def fruit_autocomplete(self, interaction: discord.Interaction, current: str) -> list[app_commands.Choice[str]]:
    return [app_commands.Choice(name=f, value=f) for f in FRUITS if current.lower() in f.lower()][:25]
```

- Return at most 25 choices. Suggestions are not validated, so always validate the submitted value in the command.
- Parent checks are not run for autocomplete. Keep the callback fast and avoid API calls (there is no defer for autocomplete).

## Context menus inside cogs

The `context_menu` decorator cannot decorate a method. In a cog, build the command by hand:

```python
class Mod(commands.Cog):
    def __init__(self, bot: commands.Bot) -> None:
        self.bot = bot
        self.report_menu = app_commands.ContextMenu(name="Report message", callback=self.report)
        bot.tree.add_command(self.report_menu)

    async def cog_unload(self) -> None:
        self.bot.tree.remove_command(self.report_menu.name, type=self.report_menu.type)

    async def report(self, interaction: discord.Interaction, message: discord.Message) -> None:
        await interaction.response.send_message("Reported.", ephemeral=True)
```

## Responding (`discord/interactions.py`)

| Call | Use |
|---|---|
| `interaction.response.send_message(content, *, embed=, embeds=, view=, ephemeral=False, allowed_mentions=, silent=, delete_after=, file=, files=)` | First response with a message. It returns `InteractionCallbackResponse`, whose `.resource` is the sent message |
| `interaction.response.defer(ephemeral=False, thinking=False)` | Acknowledge now. For slash commands this shows "thinking"; for components it is a deferred update |
| `interaction.response.edit_message(...)` | Component interactions: edit the message the component is on |
| `interaction.response.send_modal(modal)` | Open a modal (must be the first response) |
| `interaction.followup.send(...)` | After a response or defer (`ephemeral=` and `wait=` supported). It is a `Webhook` |
| `interaction.edit_original_response(...)`, `original_response()`, `delete_original_response()` | Work with the first response message |
| `interaction.response.is_done()` | Whether a response was already sent |

Pass `ephemeral=True` to make the message visible only to the invoking user; discord.py sets the message flag itself. A second `response.*` call raises `discord.InteractionResponded`. A `LayoutView` cannot be combined with `content`/`embeds`.

## Sync strategy

`CommandTree.sync(guild=None)` sends a **bulk overwrite** (HTTP PUT) of everything registered for that scope, and the result replaces what Discord had. Know what each call does:

| Call | Effect |
|---|---|
| `await tree.sync()` | Global commands = all commands without a guild |
| `tree.copy_global_to(guild=g)`, then `await tree.sync(guild=g)` | The test guild gets a copy of the globals right away (development) |
| `await tree.sync(guild=g)` with nothing for `g` | Deletes all of that guild's commands |
| `tree.clear_commands(guild=g)`, then `await tree.sync(guild=g)` | Remove dev copies (fixes "commands shown twice") |
| `tree.clear_commands(guild=None)`, then `await tree.sync()` | Remove every global command |
| `await tree.fetch_commands(guild=None)` | See what Discord currently has |

Recommendations:

- Development: `python sync_commands.py guild <id>` (`copy_global_to` + `sync(guild=...)`), re-run only when definitions change (R6). Use a private test guild that does not also see the published global commands, or every command shows twice. Pass the guild id as an argument or environment variable, never a literal (R16). `examples/py/bot.py` can sync at startup only behind the explicit opt-in `DISCORD_SYNC_DEV_GUILD_ON_START=1`.
- Production: sync globally only when definitions change, from a deploy script (`examples/py/sync_commands.py`) or an owner-only prefix command. Never sync in `on_ready`.
- Discord limits command creates to 200 per day per guild and caps the command count per scope (https://docs.discord.com/developers/interactions/application-commands, as of 2026-12). `copy_global_to` raises `CommandLimitReached` if the guild cap is exceeded.
- `sync` raises `CommandSyncFailure` (a 400 with invalid data, for example a bad name or too-long description), `Forbidden` (missing `applications.commands` scope in that guild) and `MissingApplicationID` (sync before login).

Owner-only sync command pattern (prefix or mention, so it works before any slash command exists):

```python
@commands.command()
@commands.is_owner()
@commands.guild_only()
async def sync(self, ctx: commands.Context, scope: Literal["guild", "global", "clear"] = "guild") -> None:
    if scope == "global":
        synced = await ctx.bot.tree.sync()
    elif scope == "clear":
        ctx.bot.tree.clear_commands(guild=ctx.guild)
        synced = await ctx.bot.tree.sync(guild=ctx.guild)
    else:
        ctx.bot.tree.copy_global_to(guild=ctx.guild)
        synced = await ctx.bot.tree.sync(guild=ctx.guild)
    await ctx.send(f"Synced {len(synced)} command(s) ({scope}).")
```

## Error handling

- Per command: `@mycommand.error` with `async def handler(interaction, error)` (add `self` in a cog).
- Per cog: `async def cog_app_command_error(self, interaction, error)`.
- Per group: override `Group.on_error`.
- Global: subclass `app_commands.CommandTree`, override `on_error(self, interaction, error, /)`, and pass `tree_cls=` to `commands.Bot`. Alternatively decorate a function with `@bot.tree.error`.
- The tree's `on_error` runs **after** local handlers for every failed command (`tree.py`). The default implementation returns early when the command has a local handler; a custom `on_error` must do the same or users get two replies. See `errors-and-logging.md`.
- Unwrap `app_commands.CommandInvokeError.original` for the real exception. See `errors-and-logging.md`.
- Global gate: override `CommandTree.interaction_check(interaction)` (return `False` to block every app command).

## Translations

`app_commands.locale_str` plus a `Translator` subclass set with `await tree.set_translator(...)` (in `setup_hook`, before syncing) localizes names and descriptions. See `app_commands/translator.py`.
