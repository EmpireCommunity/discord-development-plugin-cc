> Verified: 2026-12-06 against `scripts/inventory.mjs` (schema 1 output categories). Template only; no API facts.

# MIGRATION_PLAN.md template

Copy the block below into `MIGRATION_PLAN.md` in the **destination** (sibling) folder, next to `migration-inventory.json`, and fill it in from the inventory JSON plus a read of the code. The old project stays untouched. One checklist row per inventory item; items the static scan missed get a row too, marked `(manual)`. Use `file:line` evidence from the inventory. Status values (shared with the `discord-migrator` agent, which resumes from the first open row): `todo`, `done`, `blocked (reason)`, `n/a (reason)`, `changed (approved)`.

Stop after writing the plan and ask the user to approve it. Building starts only after approval.

````markdown
# Migration plan: <bot name>, <source stack> → <target stack>

- Source: `<path>` (commit `<sha>`), <library@version>, <runtime@version>
- Target: `<sibling path>`, <library@version>, <runtime@version>
- Application: same application and token (no new app). Test application for pre-cutover runs: <name, or "to be created by the user">
- Inventory: `<destination>/migration-inventory.json` (generated <date>)
- Out of scope: <for example "moving prefix commands to slash commands", "schema changes">

## 1. Summary

<3–5 lines: what the bot does, size (files, lines, commands, events), shard count, data stores, the riskiest parts.>

## 2. Parity checklist

### 2.1 Commands (payload parity)

| # | Command (type) | Source evidence | Target module | Options / settings to match | Status |
|---|---|---|---|---|---|
| C1 | `/ping` (chat_input) | `src/commands/ping.ts:9` | `cogs/general.py` | `private` (bool); contexts [0,1]; integration_types [0] | todo |
| C2 | `Report` (message) | `src/commands/report.ts:4` | `cogs/moderation.py` (ContextMenu in `__init__`) | default_member_permissions | todo |

Dump diff (`commands.js.json` vs `commands.py.json`): <identical / differences listed with approval>.

### 2.2 Events

| # | Event (source) | Target | Partial / raw handling | Intent needed | Source evidence | Status |
|---|---|---|---|---|---|---|
| E1 | `Events.GuildMemberAdd` | `on_member_join` | — | members | `src/events/member-add.ts:5` | todo |
| E2 | `Events.MessageReactionAdd` | `on_raw_reaction_add` | Partials.Message/Reaction → raw | guild_reactions | `src/events/reaction.ts:7` | todo |

### 2.3 Components and custom_id formats

| # | Format (pattern) | Component type | Old parser (evidence) | New handler | Sample ids tested | Status |
|---|---|---|---|---|---|---|
| K1 | `roles:v1:menu` (static) | string select | `src/components/router.ts:22` | persistent `RoleMenuView` via `add_view` | `roles:v1:menu` | todo |
| K2 | `ticket:v1:close:<digits>` | button | `src/components/router.ts:40` | `CloseTicket(DynamicItem, template=r"ticket:v1:close:(?P<id>\d+)")` | 3 real ids | todo |

### 2.4 Modals, collectors, embeds

| # | Item | Source evidence | Target | Notes (timeouts, filters, inline fields) | Status |
|---|---|---|---|---|---|

### 2.5 Gateway, cache and sharding

| Item | Source value (evidence) | Target value | Status |
|---|---|---|---|
| Intents bitfield | `<int>` (`src/index.ts:8`) | `<int>` | todo |
| Partials / raw events | … | … | |
| Message cache | 200 per channel (default) | `max_messages=<n>` | |
| Member cache / chunking | … | `member_cache_flags`, `chunk_guilds_at_startup` | |
| Sharding | `<plan>` | `<plan>` | |
| allowed_mentions (client default and per-message overrides) | … | … | |

### 2.6 Background tasks

| # | Task | Schedule | Source evidence | Target | Status |
|---|---|---|---|---|---|

### 2.7 Data stores

| Store | Source driver | Target driver (registry checked) | Schema owner | Id/timestamp format checked | Status |
|---|---|---|---|---|---|

Schema (tables or collections, key columns and their types, especially id and timestamp columns):

| Table / collection | Columns read | Columns written | Id type | Timestamp unit/format |
|---|---|---|---|---|

### 2.8 Environment variables (names only)

| Name | Used by (evidence) | Same name in target | Status |
|---|---|---|---|
| DISCORD_TOKEN | `src/index.ts:30` | yes | |

### 2.9 Other surfaces

HTTP endpoints, voice, webhooks, dashboards, CLIs, deploy scripts, Dockerfile, process-manager config, CI.

| Item | Source evidence | Target | Status |
|---|---|---|---|

## 3. No 1:1 items and decisions

| Item | Why there is no direct equivalent | Decision |
|---|---|---|

## 4. Risks

| Risk | Likelihood / impact | Mitigation |
|---|---|---|
| Old buttons stop working | … | custom_id test vectors (2.3) |
| Command churn | … | identical dumps before cutover |
| Two bots on one token during cutover | … | disable the old restarter first |
| Data written in a new format | … | same schema and serialization |

## 5. Order of work

1. Prepare the target toolchain (`/discord-dev:doctor`).
2. Scaffold the sibling project: entry point, config from the same env names, logging.
3. Data layer against a copy of the database.
4. Commands, one feature at a time; dump and diff after each.
5. Components and modals with the custom_id test vectors.
6. Events, tasks, then the remaining surfaces.
7. Deploy script (not run against production).
8. Full test pass on the test application.

## 6. Test plan

- Static: type-check / compile, lint.
- Unit: custom_id parsers (every sample id), helpers, data access.
- Payloads: command dump diff = identical (or approved).
- Manual on the test application: <list per feature>.
- Intents bitfield and shard plan compared.

## 7. Verification

<filled in after the build: dump diff result (identical, or each difference with its approval), custom_id formats with the handler and test that covers each, intents integer old/new, shard plan old/new, allowed_mentions mapping, build/test results, manual test results on the test application.>

## 8. Cutover (the user runs it)

<date/time window, steps from parity-and-cutover.md §7 with the concrete commands for this host: stop and disable the old service, start the new one, register commands only if the dumps differ, watch logs for <duration>.>

## 9. Rollback (the user runs it)

<concrete commands: stop and disable the new service, start the old one from `<path>`, re-run the old deploy script only if commands were re-registered.>

## 10. Approval

- [ ] Plan approved by <user> on <date>
````
