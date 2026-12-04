# Errors and logging in discord.py

> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.py@2.8.0a.

Sources: `discord/errors.py`, `discord/app_commands/errors.py`, `discord/ext/commands/errors.py`, `discord/utils.py` (`setup_logging`), docs `logging.rst`.

## Exception map

| Exception | Meaning | Typical fix |
|---|---|---|
| `discord.LoginFailure` | Bad token | Reset the token in the Portal and update the env var. Never print the token |
| `discord.PrivilegedIntentsRequired` | Gateway close 4014: a privileged intent is requested in code but not enabled or approved | Enable it under Developer Portal > Bot, or drop it (`discord-gateway`) |
| `discord.HTTPException` | Any failed REST call: `.status` (HTTP), `.code` (Discord JSON error code), `.text` | Check `.code` against https://docs.discord.com/developers/topics/opcodes-and-status-codes |
| `discord.Forbidden` (403) | Missing permission or hierarchy (often code 50013 Missing Permissions, 50001 Missing Access) | Check `channel.permissions_for(guild.me)` first, and tell the user what is missing |
| `discord.NotFound` (404) | Unknown message, channel or interaction (10062 = unknown interaction, usually a missed 3 s deadline) | Defer earlier, and handle deleted objects |
| `discord.DiscordServerError` (5xx) | Discord-side failure | Retry later. The library already retries some cases |
| `discord.RateLimited` | Raised only when a rate limit exceeds the client's `max_ratelimit_timeout` | Normally the library waits for you, so don't loop retries |
| `discord.InteractionResponded` | A second `interaction.response.*` call | Use `interaction.followup.send` or `edit_original_response` |
| `discord.MissingApplicationID` | `tree.sync()` or similar before login | Sync after `login()` (in `setup_hook` or later) |
| `discord.ConnectionClosed` | Gateway closed with a non-resumable code | Read `.code`. The library reconnects when it can |
| `app_commands.CommandInvokeError` | Your app command raised. See `.original` | Fix the underlying error |
| `app_commands.TransformerError` | An option failed to convert | Validate the input and send a friendly message |
| `app_commands.CheckFailure` (`MissingPermissions`, `BotMissingPermissions`, `MissingRole`, `NoPrivateMessage`, `CommandOnCooldown`) | A check failed | Send an ephemeral explanation (`.missing_permissions`, `.retry_after`) |
| `app_commands.CommandSignatureMismatch` | Discord's definition differs from the local one | Sync |
| `app_commands.CommandSyncFailure` | Sync got a 400 (invalid command data) | Fix the names or descriptions it reports |
| `commands.CommandInvokeError` | A prefix or hybrid command raised. See `.original` | |
| `commands.HybridCommandError` | An app-command-side error in a hybrid command. See `.original` | Handle it in `on_command_error` |
| `commands.CommandNotFound`, `MissingRequiredArgument`, `BadArgument`, `CheckFailure`, `CommandOnCooldown`, `NotOwner` | Prefix framework errors | Usually ignore `CommandNotFound` |
| `commands.ExtensionFailed`, `NoEntryPointError`, `ExtensionNotFound` | Loading an extension failed | Check `.original`, the async `setup`, and the dotted path |

## Where errors go

| Surface | Handlers, in call order |
|---|---|
| App command | `@cmd.error`, `Group.on_error` and `Cog.cog_app_command_error` run first (whichever exist), **then `CommandTree.on_error` always runs**. The default tree handler skips commands with local handlers; mirror that guard in your own |
| Prefix and **hybrid** command | `@cmd.error` → `Cog.cog_command_error` → `Bot.on_command_error` (the `on_command_error` event) |
| View item / modal | `View.on_error(interaction, error, item)` / `Modal.on_error(interaction, error)` |
| `tasks.loop` | `@loop.error` (then the loop stops) |
| Event listeners | `Client.on_error(event_method, *args, **kwargs)` (default: log). Use `sys.exc_info()` inside |

Global app-command handler (pass `tree_cls=AppTree` to `commands.Bot`):

```python
log = logging.getLogger(__name__)

class AppTree(app_commands.CommandTree):
    async def on_error(self, interaction: discord.Interaction, error: app_commands.AppCommandError, /) -> None:
        # Mirror the default guard (private API): local handlers already ran for this command.
        if interaction.command is not None and interaction.command._has_any_error_handlers():
            return
        if isinstance(error, app_commands.CommandOnCooldown):
            msg = f"Slow down, try again in {error.retry_after:.0f}s."
        elif isinstance(error, app_commands.CheckFailure):
            msg = "You can't use this command here."
        else:
            log.exception("App command failed", exc_info=error)
            msg = "Something went wrong."
        if interaction.response.is_done():
            await interaction.followup.send(msg, ephemeral=True)
        else:
            await interaction.response.send_message(msg, ephemeral=True)
```

Never show raw exception text or tracebacks to users. Log them instead.

## Logging

- `bot.run(token)` configures logging for you: the `discord` logger at INFO goes to stderr, with color when the terminal supports it. Options: `log_handler=` (pass `None` to disable), `log_formatter=`, `log_level=`, `root_logger=True` (also configure the root logger, so your own `logging.getLogger(__name__)` output shows).
- With `asyncio.run(main())` + `bot.start()`, nothing is configured. Call `discord.utils.setup_logging()` (keyword arguments: `handler=`, `formatter=`, `level=`, `root=`) once at startup. `root` defaults to `True` there (your own loggers are configured too), unlike `bot.run(root_logger=False)`.
- Debug the gateway or HTTP: `setup_logging(level=logging.DEBUG)` or `logging.getLogger("discord.http").setLevel(logging.DEBUG)`. DEBUG output is noisy.
- For files, use `logging.handlers.RotatingFileHandler(...)` passed as `handler=` (see https://github.com/Rapptz/discord.py/blob/master/examples/advanced_startup.py).
- Watch for `Shard ID None heartbeat blocked for more than 10 seconds.` (blocking code; shard id and seconds vary), `Privileged message content intent is missing, commands may not work as expected.` (prefix commands without the intent) and the warning that the application has an interactions endpoint URL set (interactions will not arrive over the gateway).
- Never log tokens, interaction tokens or full webhook URLs.

## Rate limits

discord.py's HTTP client tracks per-route buckets and the global limit, and waits automatically. Your job is to avoid creating pressure: no bulk loops of edits or DMs, no syncing on every boot, and no polling (R7 in `discord-app-architecture`). Large waits are logged by the library. Background on the limits is in https://docs.discord.com/developers/topics/rate-limits.
