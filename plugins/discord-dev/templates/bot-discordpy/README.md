# discord-bot (discord.py 2.x)

A Gateway bot with slash commands and a button that keeps working after restarts. Python 3.10+, `discord.py` >=2.7,<3.

| Command | What it does |
|---|---|
| `/ping` | Ephemeral reply with the gateway heartbeat. |
| `/counter` | Posts a button only its owner can press. The count lives in the button's `custom_id` (`counter:v1:<owner_id>:<count>`) and a `DynamicItem` parses it, so old buttons work after a restart. |

## Setup

1. Create an application in the [Developer Portal](https://discord.com/developers/applications) (or run `/discord-dev:setup` with the discord-dev plugin, which also applies `discord.app.json`).
2. Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN` and `DISCORD_DEV_GUILD_ID` (a private test server). Never commit `.env`. To keep the token out of the environment, set `DISCORD_TOKEN_FILE` to a file that holds only the token instead (a Docker or Compose secret, a Kubernetes secret volume, or a systemd credential with `%d/<name>`); setting both is an error.
3. Invite the bot to the test server with the `bot` and `applications.commands` scopes (`/discord-dev:invite` builds the link).
4. Create a virtual environment, install, register the commands in the test server, and run:

```sh
python -m venv .venv
.venv\Scripts\activate            # Windows; macOS/Linux: source .venv/bin/activate
python -m pip install -e ".[dev]"
python -m bot.sync guild          # guild commands in DISCORD_DEV_GUILD_ID, visible at once
python -m bot
```

## Commands for development

| Command | Does |
|---|---|
| `python -m bot` | Runs the bot. Exits with code 78 on a bad token or a disallowed intent. |
| `python -m bot.sync guild [<id>]` | Registers the commands in a test guild. Run it only when commands change, never on every start. |
| `python -m bot.sync global` | Registers global commands (production). |
| `python -m bot.sync clear-guild [<id>]` / `list [<id>]` | Removes a guild's commands (fixes duplicates) / lists what Discord has. |
| `python -m bot.sync dump` | Prints the command payloads; no token, no network. |
| `python -m pytest` | Handler tests with fake interactions and the command payload snapshot (no token, no network). |

The payload snapshot is `commands.global` in `discord.app.json`. After changing a command, run `UPDATE_SNAPSHOTS=1 python -m pytest` (PowerShell: `$env:UPDATE_SNAPSHOTS=1; python -m pytest`), review the diff, and commit it. Don't use `guild` sync in a server that also sees your global commands, or they show up twice there.

## Layout

```
bot/__main__.py         entry point: .env, logging, start, exit 78 on fatal configuration errors
bot/config.py           .env loading (python-dotenv) and checks
bot/client.py           TemplateBot (guilds intent only, no mentions), cogs loaded in setup_hook, app command error handler
bot/cogs/general.py     /ping
bot/cogs/counter.py     /counter and the CounterButton DynamicItem (registered in cog_load)
bot/sync.py             guild/global sync helper
tests/                  handler tests and the payload snapshot (pytest + pytest-asyncio)
discord.app.json        app settings for the discord-dev plugin (/discord-dev:setup, /discord-dev:sync)
```

To add a command, add an `@app_commands.command` to a cog (or a new cog listed in `bot/client.py` `EXTENSIONS`), add a test, update the snapshot and run `python -m bot.sync guild`. Defer (`await interaction.response.defer()`) before any slow work: Discord needs an answer within 3 seconds.

## Production

Pin your dependencies (for example `python -m pip freeze > requirements.lock` in a clean venv, or a uv or poetry lockfile) and run `python -m bot` under a supervisor (systemd, pm2, Docker) that does not restart on exit code 78. Register global commands with `python -m bot.sync global` when they change. See the discord-dev plugin's `discord-deploy-and-scale` skill.

Based on the discord.py `examples/` (cogs, app commands, `views/dynamic_counter.py`).
