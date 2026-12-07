# discord-development (`discord-dev`)

An **unofficial** Claude Code plugin for building on the Discord platform. It gives Claude verified knowledge, development rules and workflows for Discord bots, HTTP interaction apps, user-installable apps, commands, components, messages, permissions and OAuth2, webhooks and Activities. Voice, monetization, the Social SDK and game integrations are planned. It is not affiliated with or endorsed by Discord.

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
| `discord-messages` | Sending and editing messages, embeds, attachments and upload limits, `allowed_mentions`, replies and forwards, polls, threads and forum posts, markdown and timestamps, emojis, reactions, stickers |
| `discord-rest-api` | Calling the HTTP API directly or through `@discordjs/rest` / discord.py: headers, rate limits and 429s, error codes, pagination, snowflakes, CDN, audit-log reasons |
| `discord-oauth2-permissions` | Permission bitfields, overwrites and effective permissions, role hierarchy, command permissions, install links, "Sign in with Discord" (OAuth2 with `state` and PKCE), scopes, Linked Roles, Teams |
| `discord-activities` | Activities with the Embedded App SDK: authorize and authenticate, the backend token exchange, the Discord proxy and URL mappings, local development with a tunnel, multiplayer instances, layout and mobile |
| `discord-webhooks-and-events` | Incoming webhooks (execute, threads and forums, rotation) and Webhook Events, the signed HTTP events Discord sends to your app |
| `discord-testing` | Testing bots and apps: pure logic, handlers with fake interactions, command payload snapshots, signed HTTP contract tests, test applications and guilds |
| `discord-security-compliance` | Token handling and leaks, request verification, least privilege, privileged-intent review, Developer Policy and Terms |
| `discord-stack-migration` | Porting a bot between discord.js and discord.py: equivalence tables, command and `custom_id` parity, data, cutover |
| `discord-deploy-and-scale` | Setting up the development environment per stack and OS, deploy targets (VPS, Docker, Cloudflare Workers, PaaS), process management, scaling basics |

### Commands

| Command | What it does |
|---|---|
| `/discord-dev:doctor [dev|deploy] [target]` | Checks this machine for what the project needs (runtime versions, package managers, FFmpeg for voice, git, deploy tools), explains each gap and proposes install commands for your OS. It installs nothing without your confirmation. |
| `/discord-dev:review [path] [focus]` | Reviews Discord code (the changed files, a path or the project) against the plugin's development rules R1–R19. Each finding has a file, line, rule, fix and official source. It changes code only for the findings you pick. |
| `/discord-dev:docs <question>` | Answers a Discord API, discord.js or discord.py question from the current official documentation, with a source link for each claim. |
| `/discord-dev:migrate <target> [folder]` | Migrates the bot to another stack (`python`, `typescript`) or library version (`discord.js-v14`, `discord.py-2`, fork → `discord.py`). Inventories the project, writes `MIGRATION_PLAN.md` and waits for your approval, builds the new project in a separate folder (stack ports) or in place (upgrades), then checks that commands and `custom_id`s still match. It never deploys, stops or starts a bot. |

### Agents

| Agent | What it does |
|---|---|
| `discord-migrator` | Runs the plan, execute and verify phases of `/discord-dev:migrate`. |
| `discord-code-reviewer` | Read-only reviewer behind `/discord-dev:review`. Claude may also use it after writing a large amount of Discord code. |
| `discord-docs-researcher` | Answers factual questions from the official docs with citations, for `/discord-dev:docs` and for other agents. |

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

Requirements: Node.js 18 or newer on `PATH` (used by the hooks and by `/discord-dev:doctor`).

## Data and network

- **Hooks** run locally with Node.js:
  - The session-start hook reads dependency manifests (`package.json`, `pyproject.toml`, `requirements*.txt`, `Pipfile`, `setup.cfg`) in your project folder and up to two levels below it.
  - The write hook inspects the content Claude is about to write and runs `git check-ignore` on the target path.
  - They make **no network requests**, store nothing, and send nothing anywhere.
- **`/discord-dev:doctor`** runs `scripts/env-check.mjs` locally. It reads the same manifests plus lockfiles, `.nvmrc`/`.python-version` and deploy files (`Dockerfile`, `wrangler.toml`, …), checks whether `.env` exists (never its contents) and whether git ignores it, and runs version probes such as `node`, `npm`, `pnpm`, `yarn`, `bun`, `python`/`py`, `uv`, `poetry`, `git`, `ffmpeg`, `docker`, `wrangler`, `pm2` and your OS package manager (`winget`, `brew`, `apt-get`…). It asks the project's Python which Discord packages are installed. The script makes no network requests and changes nothing. Any install command Claude proposes afterwards runs only after you confirm it, and may download software from that package manager's sources.
- **`/discord-dev:migrate`** runs `scripts/inventory.mjs` locally. It reads the project's source files (`.js`, `.ts`, `.py`…), manifests and `.env.example`-style templates (variable names only, never `.env` values) and writes `migration-inventory.json` and `MIGRATION_PLAN.md` to the migration folder. It makes no network requests. The agent then writes the new project only after you approve the plan, and runs local compile checks (`python -m py_compile`, `tsc`). Installing the new project's dependencies is a step you confirm. To check command parity, the `discord-stack-migration` skill's dump scripts import the old and new projects' command modules and print their command definitions as JSON. They blank `DISCORD_TOKEN` and block Discord login (and, in Python, Discord REST calls), but the project's own import-time code still runs, so point database variables at a throwaway store first.
- **Skills** are plain instructions. They tell Claude to read the official Discord documentation at `https://docs.discord.com` when exact or recent details matter. That fetch happens through Claude Code's normal web tools, under your permission settings.
- **`/discord-dev:docs`** and the `discord-docs-researcher` agent fetch pages from `https://docs.discord.com` and the official library documentation (`discord.js.org`, `discordpy.readthedocs.io`, the libraries' GitHub repositories) with Claude Code's web tools, under your permission settings. They send only the page requests, not your code.
- **`/discord-dev:review`** reads your source files locally and may fetch official docs pages the same way. It runs `git status` and `git diff` to find changed files.
- The plugin does not collect, store or transmit personal data.

## License

[Apache License 2.0](LICENSE). Discord's documentation, which the skills link to, is © Discord and licensed CC BY-SA 4.0. The skills paraphrase it and link to the source.
