# discord-development-plugin-cc

## Goal

Build the **definitive Claude Code plugin for Discord development**. The plugin's display name is `discord-development`; its manifest name and command namespace are `discord-dev` (for example `/discord-dev:new`). It gives Claude the knowledge, rules and tools to build **anything** on Discord and to set up the Discord application itself:

- Gateway bots in discord.js (TS/JS) and discord.py (Python)
- HTTP-only interaction apps, user-installable apps, slash, user and message commands, autocomplete
- Components (v1 and V2), modals, embeds
- Activities with the Embedded App SDK (iframe, proxy, URL mapping, OAuth2 code exchange)
- OAuth2, webhooks, Webhook Events, Linked Roles
- Monetization, Rich Presence, Social SDK, game integrations
- Sharding, rate limits, deployment, security, testing, platform policies

The design is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Read it before adding components.

## Layout

```
.claude-plugin/marketplace.json   local marketplace (lists plugins/discord-dev)
plugins/discord-dev/              THE PLUGIN — the only distributed content
docs/ARCHITECTURE.md              design, catalog, roadmap, decisions
tools/                            maintenance scripts (fetch-sources.mjs, …)
.claude/settings.json             dev plugins for this repo (plugin-dev, skill-creator), project scope
example/                          third-party examples (git-ignored, read-only)
reference/                        official docs and library sources (git-ignored, read-only)
SOURCES.md                        origin, commit and license of example/ and reference/
```

`example/` and `reference/` are git-ignored. Recreate them with `node tools/fetch-sources.mjs` (add `--force` to refresh).

## Rules

1. **Never state Discord API behavior from memory.** Before writing a skill or rule about the platform, confirm it in `reference/discord-documentation-repository/discord-api-docs/developers/` (check `change-log.mdx` for recent changes). For libraries, confirm in source: `reference/discord.js-v14/packages/*` (stable v14), `reference/discord.js/packages/*` (unreleased v15 on `main`), and `reference/discord.py/discord/`.
2. **Everything in English**: skills, agents, commands, code, comments, docs. The only exception is `README.pt-BR.md`, the Portuguese translation of `README.md`. Keep both READMEs in sync.
3. `example/` and `reference/` are **read-only** third-party material. Do not edit them.
4. **Respect licenses.** `discord-api-docs` is CC BY-SA 4.0, so paraphrase and link to `https://docs.discord.com/developers/...` instead of copying text.
5. `example/discord-py` and `example/discord-bot-architect` are third-party skills kept as format examples and are **not active**. Check their content against `reference/` before trusting it.
6. **Build components with the dev plugins**:
   - From `plugin-dev`: the `plugin-structure`, `skill-development`, `agent-development`, `command-development`, `hook-development` and `mcp-integration` skills, and the `plugin-validator` and `skill-reviewer` agents.
   - From `skill-creator`: create, eval and optimize skills.

   Run `claude plugin validate .` and `claude plugin validate ./plugins/discord-dev` after every relevant change.
7. **Skills use progressive disclosure.** Keep `SKILL.md` lean, put detail in `references/` and code in `examples/`. Descriptions need concrete triggers. Every fact cites its official page, and every reference file records `Verified: YYYY-MM-DD against discord-api-docs@<commit>`.
8. **All scripts are Node** (`.mjs`/TS), with no bash; the main dev machine is Windows. Use `${CLAUDE_PLUGIN_ROOT}` for plugin paths and `${CLAUDE_PLUGIN_DATA}` for caches.
9. **Developer Portal automation uses only the official API**, authenticated with the app's own bot token. Never automate user accounts or the portal UI.
10. To test locally, run `claude --plugin-dir plugins/discord-dev`.

## Reference map

| Topic | Where |
|---|---|
| REST/Gateway, intents, permissions, rate limits | `reference/discord-documentation-repository/discord-api-docs/developers/{topics,events,resources,gateway,platform}` |
| Interactions, commands, components, modals | `.../developers/{interactions,components}` |
| Application config via API | `.../developers/resources/application.mdx` (Edit Current Application) |
| Activities | `.../developers/activities`, `reference/discord-documentation-repository/{embedded-app-sdk,embedded-app-sdk-examples,getting-started-activity}` |
| Monetization, Social SDK, Rich Presence, game dev | `.../developers/{monetization,discord-social-sdk,rich-presence,game-development,social-layer,social-commerce}` |
| Policies | `.../developers/policies` |
| discord.js | `reference/discord.js-v14/packages/*` (stable), `reference/discord.js/packages/*` (v15 dev), generated docs in `reference/discordjs-docs/` |
| discord.py | `reference/discord.py/discord/`, `reference/discord.py/examples/`, `reference/discord.py/docs/` |
| disnake (fork, review guidance only) | `reference/disnake/disnake/`, `reference/disnake/docs/` |
| Discord's own example bots and apps | `reference/discord-examples/*` (discord-example-app, cloudflare-sample-app, linked-roles-sample, airhornbot, pronoun-bot, avatar-remix-bot, discord-interactions-js); check each license in SOURCES.md |
| Full bot framework (TS/Bun, plugins, tests) | `example/cc-discord-framework` |
| Discord skill format examples | `example/discord-py`, `example/discord-bot-architect` |
