# discord-development-plugin-cc

[Português](README.pt-BR.md)

**discord-development** (`discord-dev`) is a Claude Code plugin for building anything on Discord and for setting up the Discord application itself.

> **Status: in development (v0.3).** Phases 0 to 4 are done: 20 skills, four agents, hooks, the `discord` MCP server, four tested templates and every command listed below. Next come broader evals, a docs freshness checker and testing the setup tools against a real application. See the [roadmap](docs/ARCHITECTURE.md#11-roadmap).

## What it does

- **Skills** for every Discord surface:
  - Gateway bots, HTTP-only interaction apps and user-installable apps
  - Commands, Components V2 and modals
  - Activities (Embedded App SDK)
  - OAuth2, permissions, webhooks and Webhook Events
  - Monetization, voice, Social SDK, game integrations and link previews
  - Deployment, security and testing

  First-class support covers **discord.js v14** and **discord.py 2.x**.
- **Development rules** that every skill and the reviewer follow: least privilege, the interaction deadline, secret handling, rate limits, policy compliance.
- **MCP server `discord`** with two toolsets:
  - **Docs:** search and read the official Discord docs, always current, plus the changelog with breaking changes and calculators for permissions, intents and snowflakes.
  - **Test server:** with a private test server set in the plugin options, Claude syncs commands there and can post, read and delete test messages to check its work against the real API while developing.
  - **Application:** configures your Discord app through the official API, driven by a declarative `discord.app.json`. It covers description, icon, tags, install settings, interactions endpoint, Webhook Events, Linked Roles, limited intents, commands, emojis and test entitlements.

  Some steps can't be done through the API: creating the app, getting the token, Activities URL mappings, redirect URIs and SKUs. For those, the plugin generates an exact checklist.
- **Agents:** architect, code reviewer, docs researcher, migrator.
- **Commands:** `/discord-dev:new`, `setup`, `sync`, `review`, `docs`, `changelog`, `invite`, `doctor` (checks this machine for the dev and deploy tools your stack needs), `migrate` (ports a bot between discord.js and discord.py, or upgrades its library version, with a plan you approve and a command parity check).
- **Templates:**
  - discord.js bot (TypeScript)
  - discord.py bot
  - HTTP interactions on Cloudflare Workers
  - Activity with React and Vite
- **Hooks:**
  - Detect the Discord stack when a session starts.
  - Ask before a bot token or webhook URL is written outside `.env`.

The full design is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Install

```
claude plugin marketplace add Or4cu1o/discord-development-plugin-cc
claude plugin install discord-dev@discord-development-plugin-cc
```

Commands are namespaced `/discord-dev:<command>`.

To try a local checkout without installing:

```
claude --plugin-dir plugins/discord-dev
```

## Repository layout

| Path | Contents |
|---|---|
| `plugins/discord-dev/` | The plugin |
| `.claude-plugin/marketplace.json` | Local marketplace |
| `docs/ARCHITECTURE.md` | Design, skill catalog, roadmap, decisions |
| `tools/` | Maintenance scripts |
| `example/`, `reference/` | Third-party study material, git-ignored (see [SOURCES.md](SOURCES.md)) |

## Contributing

1. Fetch the study material: `node tools/fetch-sources.mjs` (requires git and Node 20+).
2. Open the repo in Claude Code. The `plugin-dev` and `skill-creator` plugins are enabled for this project via `.claude/settings.json`.
3. Follow the rules in [CLAUDE.md](CLAUDE.md). In particular, verify every Discord fact against `reference/`, and write everything in English (except `README.pt-BR.md`, which must stay in sync with this file).
4. Validate with `claude plugin validate .` and `claude plugin validate ./plugins/discord-dev`.

## License

[Apache License 2.0](LICENSE).

Discord's official documentation, which the plugin reads at runtime, is licensed CC BY-SA 4.0 by Discord. The plugin does not redistribute it. This project is not affiliated with or endorsed by Discord.
