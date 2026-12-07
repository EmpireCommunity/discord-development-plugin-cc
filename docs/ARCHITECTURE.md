# `discord-development` plugin architecture (`discord-dev`)

Status: **approved design, phases 0 to 4 done** (2026-12-07). Decisions are recorded in §12.

## 1. Problems the plugin solves

The plugin must let Claude build anything on Discord: Gateway bots, HTTP-only interaction apps, user-installable apps, Activities, Social SDK integrations, webhooks and OAuth2 apps. It must also set up the Discord application itself. Three constraints shape the design:

1. **Breadth.** The official docs have 189 pages (3.6 MB of MDX), including areas that are thin in model training data: Components V2, Social SDK, Game Stats Widgets, Social Commerce, Component Embeds and Channel Obfuscation.
2. **Volatility.** The API changelog had 30+ entries between August and November 2026, several tagged *Breaking Change*. Skills that hard-code facts go stale within months.
3. **Library version drift.** discord.js `main` is unreleased v15 work, while the published stable line is **v14.28.x** on the `v14` branch. Both are in `reference/`. discord.py `main` is 2.8.0a.

The design therefore has **three layers**:

| Layer | Component | Role |
|---|---|---|
| Stable knowledge | **Skills** | Concepts, decisions, rules, patterns and pitfalls (things that rarely change). Every fact links to the official page. |
| Live knowledge and actions | **MCP server `discord`** | Official-docs search and reading, changelog, calculators, and Discord application setup through the official API. |
| Workflows | **Agents, commands, hooks, templates** | Design, scaffold, configure, review, migrate, and guard secrets. |

## 2. Repository layout

```
discord-development-plugin-cc/                repository (= marketplace)
├── .claude-plugin/marketplace.json           local marketplace listing the plugin
├── plugins/discord-dev/                      ← THE PLUGIN (only distributed content)
│   ├── .claude-plugin/plugin.json
│   ├── skills/                               §3
│   ├── agents/                               §6
│   ├── commands/                             §7
│   ├── hooks/hooks.json + hooks/scripts/*.mjs §9
│   ├── .mcp.json                             §4, §5
│   ├── mcp/discord/                          dependency-free readable .mjs server (§4)
│   ├── scripts/                              Node scripts run by commands (§7.1, §7.2); lib/ is shared with hooks
│   ├── templates/                            §8
│   └── evals/                                cases for `claude plugin eval`
├── tools/                                    maintenance scripts (not distributed)
│   ├── fetch-sources.mjs                     recreates example/ and reference/
│   ├── verify-templates.mjs                  installs, type-checks, tests and builds each template from a clean copy
│   └── check-staleness.mjs                   changelog vs. skills' "Verified" dates (planned)
├── docs/ARCHITECTURE.md                      this file
├── example/  reference/                      third-party study material (git-ignored, read-only)
└── CLAUDE.md  SOURCES.md  README.md  README.pt-BR.md
```

**All scripts (hooks, MCP server, tools) are Node (`.mjs`/TS), with no bash.** The main dev machine runs Windows, and Node is already required by the MCP server. Intra-plugin paths use `${CLAUDE_PLUGIN_ROOT}`, and caches use `${CLAUDE_PLUGIN_DATA}` (`~/.claude/plugins/data/<id>/`, which survives plugin updates).

**Naming.** The manifest `name` is `discord-dev`, so components are namespaced `discord-dev:*` (for example `/discord-dev:new`) and the install id is `discord-dev@discord-development-plugin-cc`. The `displayName` is `discord-development`, which is shown in the UI only. Claude Code has no plugin alias mechanism, and the namespace always comes from the manifest `name`. The marketplace entry name matches the manifest name, as the docs recommend.

## 3. Skills

### 3.1 Principles

- **One skill per product surface**, not per library, except for the two library skills (§3.2, rows 8 and 9).
- **Progressive disclosure.** `SKILL.md` is at most ~300 lines and holds the mental model, decisions, rules and pitfalls. Details go in `references/*.md`, and code goes in `examples/{js,py}/`.
- **Traceability.** Every number (limit, deadline, count) and every endpoint cites its official page (`https://docs.discord.com/developers/...`). Each `references/*.md` starts with `Verified: YYYY-MM-DD against discord-api-docs@<commit>`.
- **Library-agnostic first.** Surface skills describe the protocol, then show discord.js and discord.py. Other libraries get generic guidance and a link.
- **Volatile facts go to the MCP server.** Where the changelog churns (component limits, new flags, permissions), the skill tells Claude to query `discord` docs tools instead of hard-coding a value.
- **English only.** Only the repository README has a Portuguese translation.
- **License.** `discord-api-docs` is CC BY-SA 4.0, so content is **paraphrased and linked**, never copied verbatim.

### 3.2 Catalog

| # | Skill | Covers (main sources under `developers/`) | Phase |
|---|---|---|---|
| 1 | `discord-app-architecture` | **Router.** App-type decision tree (Gateway bot, HTTP-only app, user-installable app, Activity, Social SDK, webhook, OAuth2 app), Developer Portal setup (manual steps vs. what the MCP automates), library and hosting choice, and the **development rules** (§3.3). Points to every other skill. `quick-start/*`, `platform/*`, `bots/overview` | 1 |
| 2 | `discord-interactions` | Application commands (slash, user, message), contexts and integration types, guild vs. global registration, autocomplete, receive → respond lifecycle, the 3 s deadline and 15 min token, defer, follow-ups, the HTTP endpoint with Ed25519 verification. `interactions/*`, `tutorials/developing-a-user-installable-app` | 1 |
| 3 | `discord-components` | Components v1 and **V2**, modals, limits, `custom_id` schemes, persistent views, UI patterns. `components/*` | 1 |
| 4 | `discord-messages` | Messages, embeds, attachments, `allowed_mentions`, polls, threads, markdown, stickers, emojis. `resources/{message,poll,emoji,sticker}`, `topics/threads` | 2 |
| 5 | `discord-gateway` | Connection, intents (privileged intents and their review), events, resume and reconnect, sharding (mandatory at 2500 guilds), presence. `events/*`, `gateway/*`, `topics/opcodes-and-status-codes` | 1 |
| 6 | `discord-rest-api` | Versioning, auth headers, rate limits (per route, global, 429), error codes, audit-log reasons, pagination, snowflakes, CDN. `topics/rate-limits`, `reference`, `resources/*` | 2 |
| 7 | `discord-oauth2-permissions` | Permission bitfields, overwrites, role hierarchy, OAuth2 grants, scopes, install URLs, Linked Roles and role connections, Teams. `topics/{oauth2,permissions,teams}`, `tutorials/configuring-app-metadata-for-linked-roles` | 2 |
| 8 | `discord-js` | discord.js **v14 stable**, with v15 notes: Client, partials, caches, collectors, builders, command and event handlers, ShardingManager, `@discordjs/core` + `rest` + `ws` for Gateway-less apps, project layout, migrations v13→v14→v15. `reference/discord.js-v14`, `reference/discord.js` | 1 |
| 9 | `discord-py` | discord.py 2.x: Client and Bot, cogs, `app_commands` and `tree.sync`, `ui.View` and `Modal`, `tasks`, `AutoShardedBot`, migration 1.x→2.x, and a warning about forks (py-cord, nextcord, disnake) that also install the `discord` package. Inspired by `example/discord-py`. | 1 |
| 10 | `discord-voice` | Voice connections, `@discordjs/voice`, discord.py voice, encryption and DAVE E2EE, stage instances, soundboard. `topics/voice-connections`, `resources/{voice,stage-instance,soundboard}` | 4 |
| 11 | `discord-activities` | Embedded App SDK flow (`ready` → `authorize` → backend code exchange → `authenticate`), proxy and URL mapping, CSP, local dev with tunnels, layout and mobile, multiplayer with instance ids, user actions, assets, production readiness, Rich Presence through the SDK. `activities/*`, `developer-tools/embedded-app-sdk`, `reference/.../embedded-app-sdk*` | 2 |
| 12 | `discord-monetization` | SKUs, entitlements, subscriptions, one-time purchases, IAP in Activities, entitlement events, testing with test entitlements. `monetization/*`, `resources/{sku,entitlement,subscription}` | 4 |
| 13 | `discord-webhooks-and-events` | Incoming webhooks (execute, threads, forums) and **Webhook Events** (HTTP events Discord sends to the app). `resources/webhook`, `events/webhook-events`, `platform/webhooks` | 2 |
| 14 | `discord-social-sdk` | Social SDK for C++, Unity and Unreal: account linking (web, mobile, consoles), provisional accounts, relationships, lobbies, DMs, voice, linked channels, rate limits, design guidelines. `discord-social-sdk/*` | 4 |
| 15 | `discord-game-integration` | Rich Presence (RPC and legacy Game SDK vs. Social SDK), Game Stats Widgets and Application Identity Profile, Social Commerce and Game Shops, Game Profiles, Discovery, Community Invites. `rich-presence/*`, `social-layer/*`, `social-commerce/*`, `discovery/*`, `game-development/*` | 4 |
| 16 | `discord-link-previews` | Website unfurling (Open Graph, oEmbed) and Component Embeds. `link-previews/*` | 4 |
| 17 | `discord-deploy-and-scale` | Development environment per stack and OS (runtimes, package managers, FFmpeg for voice, tunnels), hosting (VPS, containers, serverless, Cloudflare Workers for HTTP apps), process management, production sharding, caching, databases, observability, command deployment in CI. Backs `/discord-dev:doctor` (§7.1). `tutorials/hosting-on-cloudflare-workers` | 2 |
| 18 | `discord-security-compliance` | Tokens and secrets (rotation, leaks), signature verification, least privilege (intents, permissions, scopes), Developer Policy and Terms, privacy and data handling, age assurance, moderation (AutoMod, content scanning), prohibited behavior (self-bots, spam). `policies/*`, `resources/auto-moderation` | 1 |
| 20 | `discord-stack-migration` | Moving a bot between stacks (discord.js ↔ discord.py first): concept equivalence tables, parity rules (same command payloads, same `custom_id` formats, same intents and sharding), cutover with the same application and token. Backs `discord-migrator` (§7.2). | 2 |
| 19 | `discord-testing` | Test strategy: unit tests with mocked library objects, a test guild, guild-scoped commands, contract tests for signed HTTP interactions, E2E. Inspired by `example/cc-discord-framework/tests` (no code copied). | 2 |
| 21 | `discord-app-blueprints` | Organization rules O1-O12 and per-scenario blueprints (moderation, tickets, roles and onboarding, leveling and economy, music, dashboard with OAuth2, HTTP serverless, user-installable, real-time and turn-based Activities, shared experiences, monetized Activities) with a staged scale architecture. Built from the docs, the library sources and Discord's own example apps in `reference/discord-examples/`. Used by `discord-architect` and `new`. | 5 |

Skills 1, 2, 5 and 18 are the core that every Discord task touches.

### 3.3 Development rules

The rules live in `skills/discord-app-architecture/references/rules.md` and are loaded by the router skill and by the reviewer agent. This is a draft: each rule gets its source citation when written. Two are already verified in `reference/`: the 3 s deadline and 15 min token (`interactions/receiving-and-responding.mdx:351`), and mandatory sharding at 2500 guilds (`events/gateway.mdx:614`).

- **Secrets.** Bot token, client secret and similar values live only in environment variables or a secret manager, never in code or commits. Rotate immediately on leak.
- **Least privilege.** Request only the intents you use (Message Content, Guild Members and Presence are privileged), only the permissions you need in the install URL, and only the scopes you need.
- **Interactions over prefixes.** Prefer application commands. Prefix commands require Message Content.
- **Interaction deadline.** Respond or defer within 3 s. Long work means defer, then follow up within the 15 min token lifetime.
- **Command registration.** Use guild-scoped commands in development and global commands in production. Never bulk-overwrite commands on every boot; do it from a deploy script.
- **Rate limits.** Use the library's limiter, handle 429 and the global limit, and never poll or spam the API.
- **Mentions.** Use a restrictive `allowed_mentions` whenever content comes from users.
- **HTTP apps.** Verify the Ed25519 signature on every request and answer PING.
- **Gateway resilience.** Handle reconnect and resume, never block the event loop, and plan sharding before 2500 guilds.
- **Runtime permissions.** Check before acting, and turn error 50013 (Missing Permissions) into a helpful message.
- **Components.** Use versioned, parseable `custom_id` values and persistent views that survive restarts.
- **Policy.** No self-bots and no user-account automation. Follow the Developer Policy and data rules.
- **Change awareness.** Check the changelog (`discord` MCP `changelog` tool) before using a recent feature.

## 4. MCP server `discord`: docs toolset

The plugin ships one stdio MCP server, `discord`, with two toolsets. The docs toolset needs **no credentials**.

**Stack:** Node 18+, **dependency-free, readable ES modules** (`mcp/discord/*.mjs`). The server implements the small subset of MCP JSON-RPC over stdio that it needs. It ships no `node_modules`, no minified or bundled output, and no `package.json` plus lockfile in the plugin root. The directory's security scan holds or rejects minified code and lockfile installs (see §10).

**Data source (decision D5):** on first use, and then on a TTL or on demand, the server downloads the `discord/discord-api-docs` tarball from GitHub (public, no auth). It then extracts `developers/**/*.mdx`, builds a small local inverted index and caches everything in `${CLAUDE_PLUGIN_DATA}`. A lighter alternative is to fetch single pages from `https://docs.discord.com/developers/<path>.md` (the docs site serves markdown) and its index at `https://docs.discord.com/llms.txt`. Both destinations must be disclosed in the plugin README. This keeps the docs current, and the plugin **never redistributes** CC BY-SA text. The tradeoff is that the first use needs network access.

**As built (phase 3):** the tarball route. The first use downloads about 150 MB (almost all images, which are discarded) and keeps about 5 MB: the `.mdx` pages, a BM25 index over heading-level sections and `meta.json`. After 24 h the server first asks `api.github.com` for the latest commit and downloads again only if it changed. A stale cache answers after 8 s while the refresh finishes in the background; a missing cache waits for the download. Every output ends with the docs commit and the CC BY-SA notice. Old `discord.com/developers/docs/...` URLs resolve to the new paths. `DISCORD_DEV_DOCS_DIR` is a test-only hook (`tools/mcp-smoke.mjs`). Known limits: imported MDX snippets are dropped, and search has no synonyms.

| Tool | Input | Output |
|---|---|---|
| `search_docs` | `query`, `area?` | Top N pages and sections, with snippets and the official URL |
| `read_doc` | `path`, `section?` | Clean markdown for the page or section, with MDX/JSX stripped |
| `get_object` | name (e.g. "Message Object", "Button") | The field table for that object |
| `changelog` | `since?`, `tags?`, `breaking_only?` | Changelog entries, with breaking changes highlighted |
| `permissions` | names ↔ bitfield | Conversion in both directions, using the flag table parsed from the docs |
| `intents` | names ↔ bitfield, or desired events | The intents required, with privileged ones flagged |
| `snowflake` | id | Timestamp, worker and process |
| `refresh_docs` | — | Forces a cache refresh and reports the docs commit |

Library API docs come from Context7 and from `reference/`. The MCP server does not duplicate them in v1.

## 5. MCP server `discord`: application toolset ("Developer Portal")

### 5.1 What can and cannot be automated

Checked against `resources/application.mdx`, `resources/user.mdx`, `interactions/application-commands.mdx`, `resources/emoji.mdx`, `resources/application-role-connection-metadata.mdx` and `resources/entitlement.mdx`.

The public API does **not** cover the whole Developer Portal. It only lets the app edit **itself**, authenticated with its own bot token.

| Portal task | Automatable? | How |
|---|---|---|
| Create the application, get or reset the bot token | **No** | Manual: about 1 minute in the portal. The plugin guides the user step by step. |
| Read the full app config (id, public key `verify_key`, flags, install params, redirect URIs…) | Yes | `GET /applications/@me` |
| Description, icon, cover image, tags (max 5) | Yes | `PATCH /applications/@me` |
| Default install link: `install_params`, `integration_types_config` (guild and user install, scopes, permissions), `custom_install_url` | Yes | `PATCH /applications/@me` |
| Interactions endpoint URL | Yes, if the URL is live and answers Discord's validation PING | `PATCH /applications/@me` |
| Webhook Events: URL, enable/disable, event types | Yes | `PATCH /applications/@me` |
| Linked Roles: verification URL + role connection metadata | Yes | `PATCH /applications/@me`, `PUT .../role-connections/metadata` |
| Privileged intents | **Only the `*_LIMITED` flags** (apps below the review threshold, which since 2026-06-10 is about 10,000 users; the flag table in `resources/application.mdx` still says "100 servers") | `PATCH /applications/@me` `flags`. Apps above the threshold go through intent review in the portal. |
| Bot username, avatar, banner | Yes | `PATCH /users/@me` |
| Application commands, global and per guild (create, edit, delete, bulk overwrite) | Yes | `.../commands`, `.../guilds/{id}/commands` |
| Per-guild command permissions (write) | Not with a bot token | Requires a user OAuth2 Bearer token, so it is out of scope. |
| Application emojis | Yes | `.../applications/{id}/emojis` |
| SKUs (list), test entitlements (create, delete) | Yes | `.../skus`, `.../entitlements` |
| Create SKUs, enable monetization | **No** | Manual, in the portal |
| Enable Activities, URL mappings | **No** | Manual, in the portal (the plugin generates the exact values to paste) |
| OAuth2 redirect URIs, client secret, Public Bot toggle, team ownership, verification, App Directory listing | **No** | Manual, in the portal |

Automating the portal's internal API with a user token, or scripting the portal UI, would be user-account automation forbidden by Discord's terms. The plugin **will not do it**. Manual steps are covered by generated checklists instead.

### 5.2 Design

- **Declarative app config.** Each project keeps a `discord.app.json` (schema shipped with the plugin) describing what the API can set: profile, install config, endpoint URLs, webhook events, limited intents, commands, emojis and role-connection metadata. The plugin generates it from the code (for example, commands defined in the bot). It works like "infrastructure as code" for the Discord app.
- **Tools.** `app_get`, `app_diff` (local `discord.app.json` vs. live app), `app_apply` (applies the diff; requires `confirm: true`), `bot_profile_update`, `commands_list`, `commands_sync` (global or guild, with dry-run), `emojis_sync`, `role_metadata_sync`, `skus_list`, `test_entitlement_create` and `test_entitlement_delete`, `install_url`, and `portal_checklist` (exact manual steps and values for what the API cannot set).
- **Test server.** A second, non-sensitive `userConfig` option, `test_guild_id`, names a private server used only for testing (env `CLAUDE_PLUGIN_OPTION_TEST_GUILD_ID`). Guild-scope command tools default to it, and four test tools act only inside it: `test_server_status` (membership, server-level permissions, channels, guild commands), `test_message_send` (posts a raw message payload so Discord validates and renders it; `allowed_mentions` none by default), `test_messages_read` and `test_message_delete` (only the bot's own messages). Each checks that the channel belongs to the test server before acting; they need no `confirm` because they cannot reach anything else. This lets the agent check its work against the real API while developing.
- **Credentials.** The bot token comes **only** from the plugin `userConfig` option `bot_token` (`sensitive: true`, kept in the OS credential store). It reaches the server as `${user_config.bot_token}` in `.mcp.json` `env`. The server never reads `.env` files or ambient environment variables for credentials: the directory checklist holds plugins that read a credential already present in the user's environment and send it to a server. The token is never echoed back. Working on several Discord apps means setting the option again (`/plugin` or `claude plugin configure discord-dev --values-stdin`) and restarting. Phase 3 kept it that way: userConfig is per plugin, not per project, and a per-project token file would mean reading credentials from the workspace, which the directory rules discourage.
- **Safety.** Every write tool supports a dry-run, returns a diff, and runs only with an explicit `confirm`. The server sets MCP `destructiveHint` on writes. Global command sync warns when commands would be deleted.

### 5.3 Setup flow (`/discord-dev:setup`)

1. Ask what is being built (or read `discord.app.json`).
2. The user creates the app in the portal and enters the token in the plugin's `bot_token` option, plus the project's own `.env` for the bot runtime. The plugin shows exactly where to click, then validates with `app_get`.
3. Generate or refresh `discord.app.json` from the code. Show `app_diff`, and apply after confirmation.
4. Sync commands to the dev guild.
5. Print the `portal_checklist` for what remains manual (redirect URIs, Activities URL mapping, privileged intents, SKUs), with exact values.
6. Print the install URL.

## 6. Agents

| Agent | Model | Tools | When |
|---|---|---|---|
| `discord-architect` | opus | Read, Grep, Glob, Skill, WebFetch, `discord` docs tools | Turns an idea into a spec, starting from the matching `discord-app-blueprints` blueprint: app type, library, hosting, minimal intents, permissions and scopes, commands and components, data, policy risks, and a draft `discord.app.json`. Does not write code. |
| `discord-code-reviewer` | sonnet | Read, Grep, Glob, Skill, WebFetch, `discord` docs tools | Reviews Discord code against `rules.md` (R1-R19), the organization rules O1-O12 from `discord-app-blueprints` and skill pitfalls. Each finding has file, line, rule and source. Triggered proactively after large changes. |
| `discord-docs-researcher` | sonnet | WebFetch, Read, Grep, Glob, Skill, `discord` docs tools | Answers a factual API question and cites the page. Used by other agents and commands. |
| `discord-migrator` | sonnet | Read, Write, Edit, Grep, Glob, Bash, Skill, `discord` docs tools | Library upgrades (discord.js v13→v14→v15, discord.py 1.x→2.x, fork→discord.py), API breaking changes from the changelog, and **cross-stack migration** (discord.js ↔ discord.py) following §7.2. |

## 7. Commands

Invoked as `/discord-dev:<name>`.

| Command | What it does |
|---|---|
| `new [type] [lib]` | Scaffolds a project from a template (§8), asking for the type and library when missing. Creates `.env.example`, `.gitignore`, a command deploy script, `discord.app.json`, and a README. |
| `setup` | Creates and configures the Discord application (§5.3). |
| `sync` | `app_diff` + `app_apply` + `commands_sync` for an existing project. |
| `review [path] [focus]` | Runs `discord-code-reviewer` (R1-R19 and O1-O12) on the changed files, a path or the project; fixes only the findings the user picks. |
| `docs <question>` | Runs `discord-docs-researcher`; answers with a source URL per claim. |
| `changelog [since]` | Summarizes recent API changes and checks which ones affect the current project. |
| `invite` | Builds the OAuth2 install URL with scopes, minimal permissions (derived from the code) and integration types. |
| `migrate [target]` | Runs `discord-migrator`: a library upgrade (`v14`, `v15`, `discord.py-2`) or a stack change (`python`, `typescript`). See §7.2. |
| `doctor [dev|deploy] [target]` | Checks the machine for the project's stack and OS and proposes the missing tools, installing nothing without confirmation. See §7.1. (`setup` is taken by the Discord application flow.) |

### 7.1 Environment doctor (`/discord-dev:doctor`)

1. `${CLAUDE_PLUGIN_ROOT}/scripts/env-check.mjs` detects the OS, the project stack (shared detection in `scripts/lib/stack.mjs`, also used by the `SessionStart` hook) and the installed tool versions. It prints a JSON report and changes nothing.
2. Claude compares the report with the requirements in `discord-deploy-and-scale` (for example the Node LTS line for discord.js 14, Python 3.10+ for discord.py 2.x, FFmpeg for voice, `wrangler` for Workers) and lists what is missing or outdated.
3. For each gap it shows the install command for the user's OS (winget on Windows, Homebrew on macOS, the distro package manager on Linux, or the official installer) and runs it **only after the user confirms**.
4. `deploy` mode asks for the target (VPS with a process manager, Docker, Cloudflare Workers, a PaaS) and checks only what that target needs. It never deploys by itself.

No hook does this: probing `python`, `docker` and others on every session start would slow every session.

### 7.2 Stack migration (`/discord-dev:migrate <target>`)

1. **Inventory.** `${CLAUDE_PLUGIN_ROOT}/scripts/inventory.mjs` scans the project and writes a JSON inventory: commands and their options, event listeners, intents, partials, components and `custom_id` patterns, dependencies, environment variable names (never values), entry points and data stores. The agent fills gaps that static scanning misses.
2. **Plan.** The agent writes `MIGRATION_PLAN.md`: a parity checklist with one row per inventory item, the target library equivalent, risks, and the order of work. **It stops for the user's approval.**
3. **Execute.** The new project is built in a sibling folder, module by module, so the old bot keeps running. `/discord-dev:doctor` prepares the target stack first.
4. **Verify.** Command payloads must match the old ones (same names, options, contexts and integration types, so no re-registration churn), `custom_id` formats must stay compatible (old messages keep working), and intents and sharding must match. Then type-check or compile, and run the tests.
5. **Cut over.** Same application and token; stop the old process and start the new one. Rollback means restarting the old one.

## 8. Templates

Minimal working projects, each with tests, a README, a `discord.app.json` and a `template.json` (description, requirements and the ordered verify steps). `tools/verify-templates.mjs` copies each one to a temp folder, runs its steps (install, type-check or compile, test, build) and fails on lockfiles or oversized files. `/discord-dev:new` copies a template with `scripts/scaffold.mjs`, which renames the project and installs nothing.

| Template | Based on |
|---|---|
| `bot-discordjs-ts` | `reference/discord.js-v14/packages/create-discord-bot/template/TypeScript` and `example/cc-discord-framework` |
| `bot-discordpy` | `reference/discord.py/examples/` (cogs + app_commands + views) |
| `http-interactions-worker` | `tutorials/hosting-on-cloudflare-workers` (no Gateway, Ed25519 verification) |
| `activity-react-vite` | `getting-started-activity` and `embedded-app-sdk-examples/discord-activity-starter` |

## 9. Hooks

| Event | Script | Behavior |
|---|---|---|
| `SessionStart` | `detect-stack.mjs` | **Implemented.** Reads `package.json`, `pyproject.toml`, `requirements*.txt`, `Pipfile`, `setup.cfg` and `discord.app.json` in the project and up to two levels below. It detects discord.js (with the installed version when `node_modules` is present), `@discordjs/*`, `@discord/embedded-app-sdk`, `discord-interactions`, discord.py and its forks, or hikari. On a match it injects a short `additionalContext` naming the relevant skills. It warns about discord.js below v14, and about discord.py and py-cord both being declared (both install the `discord` package). Without a match it prints nothing. |
| `PreToolUse` (Write\|Edit\|MultiEdit) | `guard-secrets.mjs` | **Implemented.** Detects bot tokens (the first segment must base64-decode to a snowflake, which rules out JWTs) and webhook URLs that carry their token. Outside git-ignored `.env*` files it asks for confirmation (`ask`) instead of denying. `.env.example`-style templates are never exempt. |

Both scripts are Node, use no dependencies, and make no network calls.

An automatic `Stop`/`PostToolUse` review is deliberately left out: it would be costly and intrusive. The reviewer agent's proactive description covers that role.

## 10. Quality and maintenance

- **Authoring.** Every skill is created with `skill-creator` (trigger and outcome evals), reviewed with `plugin-dev:skill-reviewer`, and the plugin is checked with `plugin-dev:plugin-validator` and `claude plugin validate` after each change.
- **Evals.** `plugins/discord-dev/evals/` holds cases for `claude plugin eval`, such as "slash command with a confirm button in discord.py", "my bot doesn't receive message content", and "build an Activity with login".
- **Freshness.** `tools/check-staleness.mjs` compares changelog dates and tags against each `references/*.md` "Verified" date and lists skills to revisit.
- **Versioning.** Semver in `plugin.json`, plus a plugin `CHANGELOG.md`.
- **Local testing.** Use `claude --plugin-dir plugins/discord-dev`, which needs no install and leaves user settings untouched. The local marketplace (`.claude-plugin/marketplace.json`) is for install-flow tests and distribution.

### 10.1 Anthropic directory submission

The plugin is meant for Anthropic's plugin directory. Submissions go through claude.ai/directory/manage with **Plugin path** `plugins/discord-dev`. The pre-submission checklist (https://claude.com/docs/plugins/pre-submission-checklist.md) shapes these choices:

- **Plugin folder files.** `plugins/discord-dev/` holds its own `README.md` (at least 40 words; it is the listing text) and `LICENSE`. A missing README or LICENSE **blocks** submission.
- **Disclosure.** The plugin README describes everything the plugin runs, reads, fetches or sends. Every network destination is named, for example GitHub and docs.discord.com for docs, and discord.com/api with the configured bot token for the application toolset. The security scan rejects behavior the README does not disclose.
- **Readable source.** No minified or bundled code, no `node_modules`, no lockfile installs. Every file stays under 256 KiB and the plugin stays under 512 files, so nothing is held for size.
- **Credentials** only through `userConfig` with `sensitive: true` (§5.2). No credential-shaped strings anywhere, examples included.
- **Expected reviewer holds**, which are not blockers:
  - The name contains a known brand ("discord"). The README and description say the plugin is unofficial and not affiliated with Discord.
  - The hooks and the MCP server run `.mjs` files, which the validator does not follow (it follows only plain shell scripts).
- **Portability.** No `export-ignore`, `export-subst` or `filter` in `.gitattributes`. No `.DS_Store`/`Thumbs.db`, no symlinks or submodules, and portable file names only. The repo stays under 50 MiB archived, which is why `example/` and `reference/` are git-ignored.
- **Versioning.** Raise `version` in `plugin.json` with every release; the directory tracks `main`.

## 11. Roadmap

| Phase | Deliverable |
|---|---|
| **0. Environment** | Done: dev plugins (project scope), `example/` and `reference/` (with `discord.js-v14`), `tools/fetch-sources.mjs`, git repo, local marketplace, plugin manifest. |
| **1. Core** | Done: skills 1, 2, 3, 5, 8, 9 and 18 with `rules.md` (each reviewed with `plugin-dev:skill-reviewer`, examples type-checked with `tsc` against discord.js 14.28.1 and compiled with `py_compile`); hooks; 8 core evals (first run: the right skill triggered in 14/14 Discord cases and 0 times in the negative case; no score gain over baseline yet, so phase 2 adds harder evals on recent platform changes). |
| **2. Breadth** | **2a:** done: `doctor` with `scripts/env-check.mjs` (shared detection in `scripts/lib/stack.mjs`) and skill 17, plus evals (`doctor-voice-bot-dpy` is tagged `needs-shell`: the eval runner refuses shell grants on Windows without a sandbox). Done: `migrate` with `scripts/inventory.mjs`, skill 20 (with offline command dump scripts for discord.js and discord.py that normalize to the same JSON) and agent `discord-migrator`; tested end to end in both directions: a discord.js fixture ported to discord.py and a discord.py fixture (GroupCog, DynamicItem, context menu, prefix commands, tasks) ported to discord.js, each with identical command dumps, passing generated tests and the same intents, plus the eval `port-buttons-djs-to-dpy`. **2b:** done: skills 4, 6, 7, 11, 13 and 19 (each verified against `reference/`, reviewed with `plugin-dev:skill-reviewer`, examples type-checked and compiled, most also run); agents `discord-code-reviewer` and `discord-docs-researcher`; commands `review` and `docs` (both tested headless: the review found all 10 seeded bugs in a fixture); recent-change evals (`channel-obfuscation-hidden`, `member-permissions-endpoint`, `oauth2-iss-parameter`, `attachment-file-types-djs`, `upload-limit-2026`) where the plugin scores 1.0 and the baseline 0, after two descriptions were tuned for triggering; eval `activity-external-api-blocked`. |
| **3. MCP** | Done: dependency-free `discord` stdio server (`mcp/discord/server.mjs`), docs toolset (§4, 8 tools) and application toolset (§5, 13 tools), `discord.app.json` schema and example (`mcp/discord/schema/`), optional sensitive `userConfig.bot_token`, commands `setup`, `sync`, `changelog`, `invite`. Tested offline (`tools/mcp-smoke.mjs`: 79 checks; `tools/mcp-app-test.mjs`: 28 tests against an in-memory fake API covering dry runs, deletion guards, 429, 401, error trees and token redaction), with a real docs download, and headless through `claude -p --plugin-dir`. On 2026-12-07 the read tools and the dry runs of every write tool were run against a real test application (48 global commands, 64 emojis): a re-sync of the live commands planned no changes, a removed command was refused without `allow_delete`, and `app_diff` of the live settings showed no changes after tag order was made order-insensitive (Discord returns tags in no stable order). A real write was then tested: `app_apply` with `confirm: true` changed the description, `app_get` confirmed it, and a second `app_apply` restored the original text byte for byte (`app_diff` then reported no changes). In a test server, `commands_sync` created a guild command (a re-sync then planned no changes), refused to delete it without `allow_delete`, deleted it with it, and the 48 global commands stayed unchanged. Fixes from these runs: order-insensitive tags, localizations kept in full command listings, global-only fields (`integration_types`, `contexts`, `dm_permission`) dropped from guild payloads instead of rejected, and a clear message for 50001 on guild commands. The `test_guild_id` option and the four test tools were then tested in the same test server: a Components V2 message was posted, an invalid one returned the field-level 50035 error, and the bot deleted its own message but refused another bot's. `emojis_sync` gained `delete_names` (delete only the named emojis, no `allow_delete`): tested by creating a test emoji in the real app and deleting only it, leaving its 64 other emojis untouched. |
| **4. Generation and extended platform** | Done: four templates (all pass `tools/verify-templates.mjs`: discord.js 14.28.1 with TypeScript 7.0, discord.py 2.7.1, Wrangler 4.171, Embedded App SDK 2.5.0 with Vite 8 and React 19), `scripts/scaffold.mjs`, command `new`, agent `discord-architect`; skills 10, 12, 14, 15 and 16 (each verified against `reference/`, reviewed with `plugin-dev:skill-reviewer`, examples type-checked and compiled); cross-skill fixes found while building the templates; six evals for the new skills (plugin 12/12 runs passed with the right skill loaded every time, the no-link-previews negative held; baseline 5/12, scoring 0 on Component Embeds, Game Stats Widgets and the discord.py subscription-status swap). Tested headless: `/discord-dev:new bot discord.py` scaffolded the template and stopped before installing. |
| **5. Blueprints** | Done: skill 21 `discord-app-blueprints` (organization rules O1-O12; blueprints for moderation, tickets, roles and onboarding, leveling and economy, music, dashboards with OAuth2, HTTP serverless, user-installable apps, real-time, turn-based, shared and monetized Activities; a staged scale architecture), each fact checked against the docs, the library sources and Discord's example apps, which `tools/fetch-sources.mjs` now fetches into `reference/discord-examples/` (repos without a license are described, never copied). Reviewed with `plugin-dev:skill-reviewer` and fixed. Wired into `discord-architect`, `discord-code-reviewer` (O-rules in findings), the router and `new`. Evals `bot-project-organization` (plugin 2/2, baseline 0/2) and `activity-realtime-game-blueprint` (plugin 2/2 in both runs, baseline 1-2/2); `choose-app-type` still passes after the router description changed. Pre-release check on 2026-12-07: every skill description cut to about 400-480 characters (about 9,000 in total instead of about 20,000), because Claude Code drops descriptions once the skill listing passes 1% of the context window; full suite after the cut: the plugin scores 1.0 on 25 of 26 cases (the 26th, `doctor-voice-bot-dpy`, needs a shell the Windows runner does not grant), the baseline scores 0 on 10 of them; templates, MCP tests, hooks, scripts, skill examples (tsc and py_compile) and read-only calls against the real test application all pass. |

## 12. Decisions

| # | Decision | Outcome |
|---|---|---|
| D1 | Names | Repository `discord-development-plugin-cc`; plugin `discord-dev` (command namespace and install id) with display name `discord-development` (§2). |
| D7 | License and hosting | Apache-2.0, the same as the official Claude Code plugins. Public repository at https://github.com/EmpireCommunity/discord-development-plugin-cc. |
| D2 | First-class libraries | discord.js (v14, with v15 notes) and discord.py 2.x. Other libraries get generic guidance. |
| D3 | Token-based tooling | Folded into the application toolset (§5) in phase 3. The token comes from a sensitive `userConfig` option, and every write has a dry-run and requires confirmation. |
| D8 | Distribution | Submit to Anthropic's plugin directory and follow its checklist (§10.1). |
| D4 | Language | Everything in English. The repository README also has a Portuguese version (`README.pt-BR.md`). |
| D5 | Docs source for the MCP | Runtime download of the official repo, cached in `${CLAUDE_PLUGIN_DATA}`. No bundled snapshot (licensing and freshness). |
| D9 | Environment and migration | `doctor` and `migrate` are commands backed by readable Node scripts and skills, with no MCP and no new hook. Installs and the migration plan always need the user's confirmation. Migration targets a sibling folder and keeps command and `custom_id` parity. Moved from phase 4 to phase 2a. |
| D6 | Developer Portal automation | Official API only (§5.1). App creation and token retrieval stay manual. No user-token or UI automation. |
