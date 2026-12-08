# discord-development-plugin-cc

[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-0.4.0-informational.svg)](plugins/discord-dev/.claude-plugin/plugin.json)
[![Status](https://img.shields.io/badge/status-in%20development-orange.svg)](docs/ARCHITECTURE.md#11-roadmap)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-D97757.svg)](https://code.claude.com/docs/en/plugins/overview)
[![Discord API v10](https://img.shields.io/badge/Discord%20API-v10-5865F2.svg?logo=discord&logoColor=white)](https://docs.discord.com/developers/reference)
[![discord.js v14](https://img.shields.io/badge/discord.js-v14-5865F2.svg)](https://discord.js.org)
[![discord.py 2.x](https://img.shields.io/badge/discord.py-2.x-3776AB.svg?logo=python&logoColor=white)](https://discordpy.readthedocs.io)
[![Node.js 18+](https://img.shields.io/badge/node-%3E%3D18-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org)
[![Last commit](https://img.shields.io/github/last-commit/EmpireCommunity/discord-development-plugin-cc.svg)](https://github.com/EmpireCommunity/discord-development-plugin-cc/commits/main)

[Português](README.pt-BR.md)

**discord-development** (`discord-dev`) is a Claude Code plugin for building anything on Discord and for setting up the Discord application itself.

> **Status: in development (v0.4).** Phases 0 to 5 are done: 21 skills, four agents, hooks, the `discord` MCP server, four tested templates and every command listed below. Next come broader evals and a docs freshness checker. See the [roadmap](docs/ARCHITECTURE.md#11-roadmap).

## Install

```
claude plugin marketplace add EmpireCommunity/discord-development-plugin-cc
claude plugin install discord-dev@discord-development-plugin-cc
```

Then start a new Claude Code session. Commands are namespaced `/discord-dev:<command>`; skills load on their own when your request is about Discord.

Requirements: Node.js 18 or newer on `PATH` (for the hooks, the MCP server and the scripts); Node 24 or 26 LTS is recommended, since 18 and 20 are past end of life. The Node templates need Node.js 24.11 or newer (24 or 26 LTS), or Python 3.10 or newer for the discord.py template. `/discord-dev:doctor` checks your machine.

To try a local checkout without installing:

```
claude --plugin-dir plugins/discord-dev
```

## First use: start or continue any project

Open Claude Code in your project folder (or an empty folder for a new project) and pick the path that fits.

**New project**

1. `/discord-dev:new <your idea>`, for example `/discord-dev:new a ticket bot with a support panel, in discord.py`. The `discord-architect` agent designs the app (type, intents, permissions, commands, data model) from a verified blueprint, then copies the matching template and fits it to the idea. Name a template directly to skip the design: `/discord-dev:new bot discord.js my-bot`.
2. `/discord-dev:setup`. It walks you through creating the app in the Developer Portal and setting the bot token, applies `discord.app.json`, syncs the commands to your test server and prints the install link.
3. Run the project as its README says and try the commands in your test server.

**Existing project**

1. Open the project. At session start the plugin detects the Discord library and its version and warns about conflicts or outdated versions.
2. `/discord-dev:doctor` checks the runtimes and tools the project needs.
3. `/discord-dev:setup` connects the live application to the project: it reads the commands from your code and writes `discord.app.json` if it is missing.
4. `/discord-dev:review` audits the code against the development rules and points to the fixes.

**Every session after that**, just describe what you want ("add a /remind command", "the buttons stop working after a restart"). Use `/discord-dev:sync` after changing commands, and `/discord-dev:changelog` from time to time to see which Discord API changes affect your code.

**Recommended plugin options.** Run `/plugin`, open **discord-dev** and configure:

- **Discord bot token** (`bot_token`): the token of a **test** application. It is kept in your system keychain. Only the application and test-server tools use it. Never paste a token into the chat.
- **Test server ID** (`test_guild_id`): a private server used only for testing. Claude deploys guild commands there and can post, read and delete test messages to check its work against the real API.

Restart Claude Code after changing them.

## Usage guide

Ask in plain language. Some examples:

| You want to… | Ask or run |
|---|---|
| Start from an idea | `/discord-dev:new a leveling bot with XP, level roles and a leaderboard` |
| Add a feature | "Add a /poll command with vote buttons that keep working after a restart" |
| Fix a bug | "My discord.js bot doesn't receive message content", "This interaction failed" |
| Design before coding | "Plan a moderation bot with AutoMod, mod logs and appeals" |
| Build an Activity | "Make a multiplayer drawing game that runs inside a voice call" |
| Look something up | `/discord-dev:docs what is the limit for components in a message?` |
| Configure the app | `/discord-dev:setup`, `/discord-dev:sync`, `/discord-dev:invite` |
| Check before deploying | `/discord-dev:review`, then `/discord-dev:doctor deploy` |
| Port or upgrade a bot | `/discord-dev:migrate python` or `/discord-dev:migrate discord.js-v14` |

Every change to your Discord application (settings, commands, emojis) shows a dry run first and waits for your yes; the test-server tools post and delete test messages only in your private test server, without asking. Installs also wait for your confirmation.

## Useful skills

All 21 skills are listed in the [plugin README](plugins/discord-dev/README.md#skills). These come up most often:

| Skill | Loads when you… |
|---|---|
| `discord-app-architecture` | start a project or ask "bot, HTTP app or Activity?"; it holds the development rules R1–R19 |
| `discord-app-blueprints` | design or organize a whole app: moderation, tickets, roles, leveling, economies and bets, music, dashboards, Activity games, several processes on one token, scaling |
| `discord-interactions` | work on slash, user and message commands, autocomplete, deferral, HTTP endpoints |
| `discord-components` | build buttons, selects, modals and Components V2 layouts |
| `discord-gateway` | deal with intents, events, close codes and sharding |
| `discord-js` / `discord-py` | write library-specific code or migrate versions |
| `discord-activities` | build an Activity with the Embedded App SDK |
| `discord-security-compliance` | handle tokens, a leak, privileged intents, Discord's policies, package supply chain, or MCP servers and AI features |

## Features

- **Skills** for every Discord surface:
  - Gateway bots, HTTP-only interaction apps and user-installable apps
  - Commands, Components V2 and modals
  - Activities (Embedded App SDK)
  - OAuth2, permissions, webhooks and Webhook Events
  - Monetization, voice, Social SDK, game integrations and link previews
  - Deployment, security and testing

  First-class support covers **discord.js v14** and **discord.py 2.x**.
- **Development rules** that every skill and the reviewer follow: least privilege, the interaction deadline, secret handling, rate limits, policy compliance.
- **Organization rules and blueprints** for whole apps: how to lay out a project as it grows, and verified architectures for moderation, tickets, roles, leveling, music, dashboards, serverless and user-installable apps, Activity games, and scaling a bot past one process. Built from the official docs and Discord's own example apps.
- **MCP server `discord`** with these toolsets:
  - **Docs:** search and read the official Discord docs, always current, plus the changelog with breaking changes and calculators for permissions, intents and snowflakes.
  - **Application:** configures your Discord app through the official API, driven by a declarative `discord.app.json`. It covers description, icon, tags, install settings, interactions endpoint, Webhook Events, Linked Roles, limited intents, commands, emojis and test entitlements.

    Some steps can't be done through the API: creating the app, getting the token, Activities URL mappings, redirect URIs and SKUs. For those, the plugin generates an exact checklist.
  - **Test server:** with a private test server set in the plugin options, Claude syncs commands there and can post, read and delete test messages to check its work against the real API while developing.
- **Agents:** architect, code reviewer, docs researcher, migrator.
- **Commands:** `/discord-dev:new`, `setup`, `sync`, `review`, `docs`, `changelog`, `invite`, `doctor` (checks this machine for the dev and deploy tools your stack needs), `migrate` (ports a bot between discord.js and discord.py, or upgrades its library version, with a plan you approve and a command parity check).
- **Templates:**
  - discord.js bot (TypeScript): slash and context menu commands, modals, buttons
  - discord.py bot
  - HTTP interactions on Cloudflare Workers
  - Activity with React and Vite
- **Hooks:**
  - Detect the Discord stack when a session starts.
  - Ask before a bot token or webhook URL is written outside `.env`.

The full design is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Details on each command, the MCP tools and what data the plugin touches are in the [plugin README](plugins/discord-dev/README.md).

## Repository layout

| Path | Contents |
|---|---|
| `plugins/discord-dev/` | The plugin |
| `.claude-plugin/marketplace.json` | Local marketplace |
| `docs/ARCHITECTURE.md` | Design, skill catalog, roadmap, decisions |
| `tools/` | Maintenance scripts |
| `example/`, `reference/` | Third-party study material, git-ignored (see [SOURCES.md](SOURCES.md)) |

## Contributing

1. Fetch the study material: `node tools/fetch-sources.mjs` (requires git and Node 20.11+).
2. Open the repo in Claude Code. The `plugin-dev` and `skill-creator` plugins are enabled for this project via `.claude/settings.json`.
3. Follow the rules in [CLAUDE.md](CLAUDE.md). In particular, verify every Discord fact against `reference/`, and write everything in English (except `README.pt-BR.md`, which must stay in sync with this file).
4. Validate with `claude plugin validate .` and `claude plugin validate ./plugins/discord-dev`.

## License

[Apache License 2.0](LICENSE).

Discord's official documentation, which the plugin reads at runtime, is licensed CC BY-SA 4.0 by Discord. The plugin does not redistribute it. This project is not affiliated with or endorsed by Discord.
