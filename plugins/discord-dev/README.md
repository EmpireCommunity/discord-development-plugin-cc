# discord-development (`discord-dev`)

An **unofficial** Claude Code plugin for building on the Discord platform. It gives Claude verified knowledge, development rules and workflows for Discord bots, HTTP interaction apps, user-installable apps, commands, components, messages, voice, permissions and OAuth2, webhooks, Activities, monetization, the Social SDK, game integrations and link previews. It adds tested project templates and an MCP server that reads the official docs and configures your Discord application through Discord's API. It is not affiliated with or endorsed by Discord.

> **Status: early development (v0.4).** All planned skills, commands, agents, hooks, templates and the `discord` MCP server are in place. The setup and test-server tools were tested against a real application. Next: broader evals and a docs freshness checker. See the [roadmap](https://github.com/EmpireCommunity/discord-development-plugin-cc/blob/main/docs/ARCHITECTURE.md#11-roadmap).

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
| `discord-py` | discord.py 2.x idioms, cogs, `app_commands`, views, tasks, errors, migration from 1.x and from forks, and how to build and review bots that stay on the disnake fork |
| `discord-messages` | Sending and editing messages, embeds, attachments and upload limits, `allowed_mentions`, replies and forwards, polls, threads and forum posts, markdown and timestamps, emojis, reactions, stickers |
| `discord-rest-api` | Calling the HTTP API directly or through `@discordjs/rest` / discord.py: headers, rate limits and 429s, error codes, pagination, snowflakes, CDN, audit-log reasons |
| `discord-oauth2-permissions` | Permission bitfields, overwrites and effective permissions, role hierarchy, command permissions, install links, "Sign in with Discord" (OAuth2 with `state` and PKCE), scopes, Linked Roles, Teams |
| `discord-activities` | Activities with the Embedded App SDK: authorize and authenticate, the backend token exchange, the Discord proxy and URL mappings, local development with a tunnel, multiplayer instances, layout and mobile |
| `discord-webhooks-and-events` | Incoming webhooks (execute, threads and forums, rotation) and Webhook Events, the signed HTTP events Discord sends to your app |
| `discord-testing` | Testing bots and apps: pure logic, handlers with fake interactions, command payload snapshots, signed HTTP contract tests, test applications and guilds |
| `discord-security-compliance` | Token handling and leaks, request verification, least privilege, privileged-intent review, Developer Policy and Terms, package supply chain, MCP servers and LLM features |
| `discord-stack-migration` | Porting a bot between discord.js and discord.py: equivalence tables, command and `custom_id` parity, data, cutover |
| `discord-deploy-and-scale` | Setting up the development environment per stack and OS, deploy targets (VPS, Docker, Cloudflare Workers, PaaS), process management, scaling basics |
| `discord-voice` | Voice and Stage channels with `@discordjs/voice` or discord.py: joining, playing and receiving audio, FFmpeg and Opus, DAVE end-to-end encryption (required since March 2026), voice close codes, Lavalink-based bots (DAVE on the node, voice-state forwarding, serving local audio to the node), the soundboard and voice channel status |
| `discord-monetization` | Premium apps: SKUs, entitlements, subscriptions, consumables, premium buttons, entitlement events, test entitlements, in-app purchases in Activities |
| `discord-social-sdk` | The Discord Social SDK for games (C++, Unity, Unreal): account linking, provisional accounts, friends, presence, lobbies, chat, voice, linked channels and the backend token flows |
| `discord-game-integration` | Showing a game on Discord: Rich Presence (Social SDK, RPC, `setActivity`), Game Stats Widgets and the Application Identity Profile API, claiming a game, Game Profiles, Social Commerce, Discovery, Community Invites, and bridging a game server with a bot (chat relay, account linking, commands, versioning) |
| `discord-app-blueprints` | Designing and organizing a whole app: organization rules O1-O12 (feature modules, services, config, logs, errors, data, jobs) and blueprints for moderation, tickets, roles, leveling, music, dashboards, serverless and user-installable apps, Activity games and shared experiences, virtual economies with bets (policy first), several processes on one bot token, and scaling a bot past one process |
| `discord-link-previews` | How your website looks when its links are posted in Discord: Open Graph and oEmbed, video and audio previews, caching, and Component Embeds |

### Commands

| Command | What it does |
|---|---|
| `/discord-dev:new [bot|http|activity] [discord.js|discord.py] [folder]` | Starts a project from a tested template, or from an idea: the `discord-architect` agent designs it first. Copies the template into a new folder, fits it to what you described, and installs dependencies only after your yes. |
| `/discord-dev:setup [what you are building]` | Connects your Discord application: guides you through creating it and setting the bot token, writes `discord.app.json`, applies the settings the API allows, syncs commands to a test server, lists the remaining portal steps with exact values, and prints the install link. Every write shows a dry run and waits for your yes. |
| `/discord-dev:sync [guild <id>|global|all] [--dry-run]` | Brings the live application in line with `discord.app.json` and the commands in your code. Shows one plan, applies it after your yes, and asks separately before deleting any command. |
| `/discord-dev:invite [guild|user]` | Builds the install link with the minimal permissions your code needs, and explains each one. |
| `/discord-dev:changelog [since] [breaking]` | Summarizes recent Discord API changes and points to the places in your code they affect. |
| `/discord-dev:doctor [dev|deploy] [target]` | Checks this machine for what the project needs (runtime versions, package managers, FFmpeg for voice, git, deploy tools), explains each gap and proposes install commands for your OS. It installs nothing without your confirmation. |
| `/discord-dev:review [path] [focus]` | Reviews Discord code (the changed files, a path or the project) against the plugin's development rules R1–R19 and organization rules O1–O12. Each finding has a file, line, rule, fix and official source. It changes code only for the findings you pick. |
| `/discord-dev:docs <question>` | Answers a Discord API, discord.js or discord.py question from the current official documentation, with a source link for each claim. |
| `/discord-dev:migrate <target> [folder]` | Migrates the bot to another stack (`python`, `typescript`) or library version (`discord.js-v14`, `discord.py-2`, fork → `discord.py`). Inventories the project, writes `MIGRATION_PLAN.md` and waits for your approval, builds the new project in a separate folder (stack ports) or in place (upgrades), then checks that commands and `custom_id`s still match. It never deploys, stops or starts a bot. |

### Agents

| Agent | What it does |
|---|---|
| `discord-architect` | Turns an idea into a verified design, starting from the matching blueprint (app type, stack, intents, permissions, commands, data and policy risks, a draft `discord.app.json`) before any code is written. Used by `/discord-dev:new`. |
| `discord-migrator` | Runs the plan, execute and verify phases of `/discord-dev:migrate`. |
| `discord-code-reviewer` | Read-only reviewer behind `/discord-dev:review`. Claude may also use it after writing a large amount of Discord code. |
| `discord-docs-researcher` | Answers factual questions from the official docs with citations, for `/discord-dev:docs` and for other agents. |

### Templates

Minimal working projects that `/discord-dev:new` copies. Each ships with tests, a `discord.app.json` and a README, and is checked by installing, type-checking, testing and building it from a clean copy.

| Template | What it is |
|---|---|
| `bot-discordjs-ts` | Gateway bot in discord.js v14 and TypeScript: loaders and routing for slash commands, context menu commands, buttons and modals, a persistent button, a modal form, secrets from env or `DISCORD_TOKEN_FILE`, a deploy script, `node:test` tests |
| `bot-discordpy` | Gateway bot in discord.py 2.x: cogs, a persistent `DynamicItem` button, a sync helper, pytest tests |
| `http-interactions-worker` | HTTP-only interactions app on Cloudflare Workers (TypeScript): Ed25519 verification with Web Crypto, deferred replies, a registration script |
| `activity-react-vite` | Activity with the Embedded App SDK: React and Vite client, a Node server for the OAuth2 token exchange |

### MCP server `discord`

Started by Claude Code when the plugin is enabled (Node.js, no dependencies). Its tools appear as `mcp__plugin_discord-dev_discord__<tool>`.

| Toolset | Tools | Needs the bot token? |
|---|---|---|
| Docs | `search_docs`, `read_doc`, `get_object`, `changelog`, `permissions`, `intents`, `snowflake`, `refresh_docs` | No |
| Application | `app_get`, `app_diff`, `app_apply`, `bot_profile_update`, `commands_list`, `commands_sync`, `emojis_sync`, `role_metadata_sync`, `skus_list`, `test_entitlement_create`, `test_entitlement_delete` | Yes |
| Application (offline) | `install_url` (with a client ID), `portal_checklist` | No |
| Test server | `test_server_status`, `test_message_send`, `test_messages_read`, `test_message_delete` | Yes, plus the `test_guild_id` option |

Application tools act only on **your own application**, through Discord's official API, with that application's bot token. Every write tool returns a dry run unless it is called with `confirm: true`, and deleting commands or emojis that are missing from your list needs an extra `allow_delete`. To remove a single emoji, `emojis_sync` takes `delete_names` and leaves every other emoji alone. What the API cannot do (creating the app, the token, OAuth2 redirects, Activities URL mappings, privileged intents above the limit, SKUs) stays manual: `portal_checklist` lists those steps with exact values. The plugin never automates the Developer Portal or a user account.

**Bot token (optional).** Only the application and test-server tools need it; the docs tools work without it. Set the plugin option `bot_token` with `/plugin` → discord-dev → configure (or `claude plugin configure discord-dev --values-stdin`), then restart Claude Code. Claude Code keeps it in your system keychain. Never paste the token into the chat. The project file `discord.app.json` (schema in `mcp/discord/schema/`) describes the settings to apply and holds no secrets. To work on another application, set the option again.

**Test server (recommended).** Create a private Discord server used only for testing (no real members), install your app there, and set the plugin option `test_guild_id` to its ID (Developer Mode → right-click the server → Copy Server ID), then restart Claude Code. While you develop, Claude uses that server to check its work against the real Discord API:

- guild-scope tools (`commands_list`, `commands_sync`) default to it, so command changes show up there at once;
- `test_server_status` shows whether the bot is in it, its permissions and the channel IDs;
- `test_message_send` posts a message payload (embeds, Components V2, polls) so Discord validates it and you can see how it renders; `test_messages_read` shows what your running bot posted; `test_message_delete` removes the bot's own test messages.

The test tools refuse any channel outside that server and need no `confirm`, because they only touch your test server. `install_url` with `test_server: true` builds the install link for it. Use a separate test application and token as well, never your production bot.

### Hooks

- **Session start:** when the project uses a Discord library (discord.js, `@discordjs/*`, discord.py, its forks, the Embedded App SDK…), adds a short note telling Claude which skills apply, and warns about conflicting libraries or outdated versions. Otherwise it stays silent.
- **Before writing files:** if new content contains a Discord bot token or a webhook URL that embeds its token, Claude Code asks you to confirm before saving it. Writes to git-ignored `.env` files are not interrupted. This is a safety net for Claude's Write and Edit tools only. It does not see shell commands or notebook edits, so keep secrets in environment variables as the skills describe.

## Use it

Install from the marketplace:

```
claude plugin marketplace add EmpireCommunity/discord-development-plugin-cc
claude plugin install discord-dev@discord-development-plugin-cc
```

Then just ask, for example: "Create a discord.py bot with a /poll command and vote buttons" or "Why doesn't my discord.js bot receive message content?". The skills load on their own.

Requirements: Node.js 18 or newer on `PATH` (used by the hooks, the MCP server, `/discord-dev:new` and `/discord-dev:doctor`); Node 24 or 26 LTS is recommended, since 18 and 20 are past end of life. The Node templates need Node.js 24.11 or newer (24 or 26 LTS), or Python 3.10 or newer for `bot-discordpy`; `/discord-dev:doctor` checks this.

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
- **MCP server, docs tools.** On first use, then at most about once a day when the docs changed, the server downloads the public `discord/discord-api-docs` repository from `https://codeload.github.com` (about 150 MB, no authentication) after asking `https://api.github.com` for its latest commit. It keeps only the docs pages and a search index (about 5 MB) in the plugin's data folder (`${CLAUDE_PLUGIN_DATA}/docs/`). No token, code or user data is sent. The docs are CC BY-SA 4.0; they are downloaded at run time, not bundled, and every answer names the license and the docs commit.
- **MCP server, application tools.** They call only `https://discord.com/api/v10`, authenticated with the bot token you set in the `bot_token` option: reading and editing the application (`/applications/@me`) and the bot user (`/users/@me`), application commands (global and per guild), application emojis, role connection metadata, SKUs and test entitlements. They send what you ask them to apply: values from `discord.app.json` or the tool arguments, command payloads, and local image files you name (icon, cover, avatar, banner, emojis) as base64. Reads happen whenever such a tool runs; writes only with `confirm: true`. They read only the files whose paths are passed to them, and store image hashes and emoji IDs (no secrets) in `${CLAUDE_PLUGIN_DATA}/app-image-state.json`. The token is never logged, returned or written to disk by the plugin, and the server never reads `.env` files or other environment variables for credentials. `install_url` with a client ID and `portal_checklist` without a token make no network requests.
- **MCP server, test server tools.** Only when the `test_guild_id` option is set, and only for that server: they read the server, the bot's member entry and the channel list (`/guilds/{id}`, `/guilds/{id}/members/{bot}`, `/guilds/{id}/channels`), read a channel and its recent messages (`/channels/{id}`, `/channels/{id}/messages`), post the message payloads Claude writes for a test, and delete messages the bot itself posted. They check that every channel belongs to the test server before doing anything.
- **`/discord-dev:new`** runs `scripts/scaffold.mjs` locally, which copies a template from the plugin into the folder you choose (it refuses a non-empty folder) and renames the project in `package.json` or `pyproject.toml`. It installs nothing and makes no network requests. Installing the new project's dependencies (`npm install`, `pip install`) is a step you confirm, and it downloads packages from npm or PyPI. The `discord-architect` agent may read your project files and the docs the same way as the docs tools above.
- **`/discord-dev:setup`** and **`/discord-dev:sync`** may run the `discord-stack-migration` dump scripts on your project (see `/discord-dev:migrate` above for what they run) to read the exact command payloads.
- The plugin does not collect, store or transmit personal data.

## License

[Apache License 2.0](LICENSE). Discord's documentation, which the skills link to, is © Discord and licensed CC BY-SA 4.0. The skills paraphrase it and link to the source.
