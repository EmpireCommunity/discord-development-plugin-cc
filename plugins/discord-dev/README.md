# discord-development (`discord-dev`)

An **unofficial** Claude Code plugin for building on the Discord platform. It gives Claude verified knowledge, development rules and workflows for Discord bots, HTTP interaction apps, user-installable apps, commands and components. Activities, OAuth2, webhooks, monetization and the Social SDK are planned. It is not affiliated with or endorsed by Discord.

> **Status: early development (v0.1).** Core skills and hooks are being built. See the [roadmap](https://github.com/Or4cu1o/discord-development-plugin-cc/blob/main/docs/ARCHITECTURE.md#11-roadmap).

## What's included

### Skills

Claude loads these automatically when your task matches:

| Skill | Use it for |
|---|---|
| `discord-app-architecture` | Starting any Discord project: choosing the app type, Developer Portal setup, library and hosting choice, and the development rules every other skill follows |
| `discord-interactions` | Slash, user and message commands, autocomplete, command registration, interaction responses and deferral, HTTP interaction endpoints, user-installable apps |
| `discord-components` | Buttons, select menus, modals, Components V2 layouts, `custom_id` design, persistent components |
| `discord-gateway` | Intents (including privileged intents), Gateway events, close codes, caching, sharding, presence |
| `discord-js` | discord.js v14 idioms, project structure, errors, caching, sharding, and migration to v14 and v15 |
| `discord-py` | discord.py 2.x idioms, cogs, `app_commands`, views, tasks, errors, and migration from 1.x and from forks |
| `discord-security-compliance` | Token handling and leaks, request verification, least privilege, privileged-intent review, Developer Policy and Terms |

### Hooks

- **Session start:** when the project uses a Discord library (discord.js, `@discordjs/*`, discord.py, its forks, the Embedded App SDK…), adds a short note telling Claude which skills apply, and warns about conflicting libraries or outdated versions. Otherwise it stays silent.
- **Before writing files:** if new content contains a Discord bot token or a webhook URL that embeds its token, Claude Code asks you to confirm before saving it. Writes to git-ignored `.env` files are not interrupted. This is a safety net for Claude's Write and Edit tools only. It does not see shell commands or notebook edits, so keep secrets in environment variables as the skills describe.

## Use it

Install from the marketplace:

```
claude plugin marketplace add Or4cu1o/discord-development-plugin-cc
claude plugin install discord-dev@discord-development-plugin-cc
```

Then just ask, for example: "Create a discord.py bot with a /poll command and vote buttons" or "Why doesn't my discord.js bot receive message content?". The skills load on their own.

Requirements: Node.js 18 or newer on `PATH` (used by the hooks).

## Data and network

- **Hooks** run locally with Node.js:
  - The session-start hook reads dependency manifests (`package.json`, `pyproject.toml`, `requirements*.txt`, `Pipfile`, `setup.cfg`) in your project folder and up to two levels below it.
  - The write hook inspects the content Claude is about to write and runs `git check-ignore` on the target path.
  - They make **no network requests**, store nothing, and send nothing anywhere.
- **Skills** are plain instructions. They tell Claude to read the official Discord documentation at `https://docs.discord.com` when exact or recent details matter. That fetch happens through Claude Code's normal web tools, under your permission settings.
- The plugin does not collect, store or transmit personal data.

## License

[Apache License 2.0](LICENSE). Discord's documentation, which the skills link to, is © Discord and licensed CC BY-SA 4.0. The skills paraphrase it and link to the source.
