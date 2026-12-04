# discord.ext.commands, cogs and extensions

> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.py@2.8.0a.

Sources: `discord/ext/commands/{bot,cog,core,hybrid,context,converter,errors}.py`, and the docs pages `ext/commands/{commands,cogs,extensions}.rst`.

## commands.Bot essentials

- `commands.Bot(command_prefix, *, intents, ...)`. `command_prefix` is required even for slash-only bots. Use `commands.when_mentioned` (or `commands.when_mentioned_or("!")`) so prefix commands work by mention, which doesn't need the privileged Message Content intent (https://docs.discord.com/developers/events/gateway).
- If you override `on_message`, end it with `await bot.process_commands(message)`. Otherwise prefix commands stop working. Prefer `@bot.listen("on_message")` / `@commands.Cog.listener()`, which don't replace the default handler.
- Owner checks (`commands.is_owner()`, `bot.is_owner(user)`) use the application owner or team, or `owner_id` / `owner_ids` if you set them.

## Cogs

```python
class General(commands.Cog):
    def __init__(self, bot: commands.Bot) -> None:
        self.bot = bot

    async def cog_load(self) -> None:      # async setup (open resources, start loops)
        ...

    async def cog_unload(self) -> None:    # cleanup (cancel loops, close resources)
        ...

    @commands.Cog.listener()
    async def on_member_join(self, member: discord.Member) -> None:  # needs Intents.members
        ...

    @commands.command()
    async def hello(self, ctx: commands.Context) -> None:
        await ctx.send("Hello!")

async def setup(bot: commands.Bot) -> None:
    await bot.add_cog(General(bot))
```

Special cog hooks: `cog_check(ctx)`, `cog_command_error(ctx, error)`, `cog_before_invoke(ctx)`, `cog_after_invoke(ctx)`, `cog_app_command_error(interaction, error)`, `interaction_check(interaction)` (gates the cog's app commands). App commands (`@app_commands.command`) and `app_commands.Group` attributes on a cog are added to `bot.tree` by `add_cog`.

`commands.GroupCog` turns the whole cog into one slash group: `class Tags(commands.GroupCog, group_name="tag", group_description="Manage tags")`, and every `@app_commands.command()` inside becomes `/tag <sub>`.

## Extensions

- An extension is a module with `async def setup(bot)` (and optionally `async def teardown(bot)`).
- `await bot.load_extension("cogs.general")`, `await bot.unload_extension(...)`, `await bot.reload_extension(...)`. All three are **awaited** since 2.0. Load them in `setup_hook`.
- Errors: `ExtensionNotFound`, `ExtensionAlreadyLoaded`, `NoEntryPointError` (no `setup`), `ExtensionFailed` (import or `setup` raised; see `.original`).
- `reload_extension` rolls back to the previous version if the new one fails. After reloading, app command **definitions** changed locally but Discord still has the old ones until you sync.
- Load everything from a folder:
  ```python
  for path in pathlib.Path("cogs").glob("*.py"):
      if path.stem != "__init__":
          await self.load_extension(f"cogs.{path.stem}")
  ```

## Hybrid commands

`@commands.hybrid_command()` / `@commands.hybrid_group(fallback="show")` create a prefix command **and** an app command from one callback that receives a `commands.Context`.

- `ctx.send(...)` replies to the interaction on the first call and sends follow-ups after that. `ctx.send(..., ephemeral=True)` is honored only for the slash path. `await ctx.defer()` defers on the slash path and does nothing on the prefix path. `async with ctx.typing():` covers both (it defers when there is an interaction and shows typing otherwise). Check `ctx.interaction` to tell the two paths apart.
- Use `@app_commands.describe(...)`, `rename`, `choices` and `autocomplete` on hybrids. Use `commands.guild_only()`, `commands.has_permissions()` and similar from `ext.commands`; `guild_only` also sets the app command's contexts.
- Parameters must be representable as options. `Tuple`, `List` and `Dict` annotations are unsupported, and only one `FlagConverter` is allowed per command (it is flattened into options).
- `with_app_command=False` makes it prefix-only.
- Errors from **both** paths go to `on_command_error` / `cog_command_error`. App-command-only errors arrive wrapped in `commands.HybridCommandError` (see `.original`).
- `hybrid_group` slash forms must follow Discord's group rules (a parent with subcommands cannot itself be invoked), which is what `fallback=` is for.

## Checks and cooldowns (prefix / hybrid)

`commands.check(pred)`, `commands.guild_only()`, `commands.is_owner()`, `commands.has_permissions(**perms)`, `commands.bot_has_permissions(**perms)`, `commands.has_role(...)`, `commands.cooldown(rate, per, type=commands.BucketType.user)`. Failures raise subclasses of `commands.CheckFailure` or `commands.CommandOnCooldown`.

## Converters

Annotations convert arguments: `discord.Member`, `discord.TextChannel`, `discord.Role`, `int`, `commands.Range[int, 1, 10]`, `commands.Greedy[discord.Member]`, `Literal[...]`, `commands.Timestamp` (2.7+), custom `commands.Converter` subclasses, `commands.FlagConverter`. Use `commands.parameter(default=..., description=...)` to attach metadata.

## Help command

The default `commands.DefaultHelpCommand` lists only prefix commands. Pass `help_command=None` to disable it in slash-first bots, or subclass `commands.MinimalHelpCommand` / `commands.HelpCommand`.

## Docs

- https://discordpy.readthedocs.io/en/stable/ext/commands/commands.html
- https://discordpy.readthedocs.io/en/stable/ext/commands/cogs.html
- https://discordpy.readthedocs.io/en/stable/ext/commands/extensions.html
- https://discordpy.readthedocs.io/en/stable/ext/commands/api.html
