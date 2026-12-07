---
name: discord-stack-migration
description: Use when moving an existing Discord bot between discord.js v14 (TypeScript or JavaScript) and discord.py 2.x in either direction, or translating code between them, e.g. "migrate my discord.js bot to python", "rewrite my discord.py bot in TypeScript", "port bot to another library", "convert discord.js to discord.py", "switch my bot from Node to Python", "what is the discord.py equivalent of Partials", "/discord-dev:migrate python", "/discord-dev:migrate typescript", or after a port when "old buttons stopped working", "commands show up twice" or "the bot replies twice". Covers inventory, MIGRATION_PLAN.md approval, sibling-folder build, equivalence tables, offline command payload dumps and diff, custom_id, intents, sharding and allowed_mentions parity, database driver mapping, cutover and rollback on the same token; pointers for py-cord, nextcord or disnake to discord.py and Gateway to HTTP-only. Not for upgrades within one library (v13 to v14 is discord-js, 1.x to 2.x is discord-py) or new bots.
---

# Discord stack migration (discord.js v14 ↔ discord.py 2.x)

This skill is the knowledge behind `/discord-dev:migrate python|typescript` and the `discord-migrator` agent: how to move a working bot from one stack to the other **without users noticing**. Library idioms live in the `discord-js` and `discord-py` skills; protocol rules live in `discord-interactions`, `discord-components` and `discord-gateway`; rule IDs (R1–R19) come from `discord-app-architecture`. Load those for anything that is not a cross-stack mapping.

## 1. Mental model

A Discord bot's user-visible contract is held **by Discord and by old messages**, not by the code:

| Contract | Held where | Breaks if |
|---|---|---|
| Command payloads | Registered on the application | Names, options, descriptions, permissions, contexts or localizations differ, or commands are re-created |
| `custom_id` formats | Inside every message already posted | The new bot cannot parse an old id, so old buttons and selects fail |
| Gateway behavior | Intents, shard plan, cache policy | Events go missing, a privileged intent is added, memory or startup time changes |
| Message behavior | `allowed_mentions`, embeds, ephemeral flags | Pings or layout change |
| Data | Database schema and serialization | The old bot cannot read rows written by the new one (rollback breaks) |
| Config | Environment variable names | Deploy and rollback need config edits |

So the migration is a **translation under parity constraints**: same application, same token, same contracts, new code. Anything that would change a contract is either fixed or listed in the plan for the user to approve.

The flow:

```
inventory ──▶ MIGRATION_PLAN.md ──(user approves)──▶ build in sibling folder ──▶ verify parity ──▶ cutover
 (scan +       (one row per item,                     (old bot keeps running)    (dumps, ids,        (stop old,
  read code)    risks, order, tests)                                               intents, tests)    start new)
```

## 2. Decision guide

| Situation | Do |
|---|---|
| discord.js v14 (TS/JS) → discord.py 2.x, or the reverse | Full flow below |
| A single snippet to translate, or "what is the X equivalent of Y" | Answer from the equivalence references; no inventory, no plan |
| Old bot on discord.js v13 or discord.py 1.x | Upgrade it in place first (`discord-js` / `discord-py` skills), cut over, then migrate stacks. Never combine both changes |
| Old bot on py-cord, nextcord or disnake → discord.py | Library port, not a stack change: see `discord-py` `references/migration.md`; apply the rules in §5 and `references/parity-and-cutover.md` |
| Gateway bot → HTTP-only interactions app | Architecture change, not a translation: pointers in §8 |
| User wants new features or a new schema "while we're at it" | Record them as out of scope in the plan; do them after cutover |
| Target folder already exists or is not a sibling | Ask the user; never build inside the old project |
| The plan is not approved | Stop. Do not write target code |

## 3. Workflow

### Step 1: Inventory

The destination is a sibling folder (default `<project folder>-python` or `<project folder>-ts`, confirmed with the user). Create it, then run the plugin's static scanner on the old project (it reads files only, never `.env` values, and makes no network calls):

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/inventory.mjs" --cwd <old-project> --out <destination>/migration-inventory.json
```

Use its categories as the plan's skeleton, then **read the code** to confirm each item and add what the scan misses (commands built in loops, ids from helpers):

| Inventory key | Becomes (plan section) |
|---|---|
| `commands`, `commandOptions`, `commandSettings`, `commandRegistration` | plan §2.1 command rows; deploy script; dump/diff |
| `events`, `partials`, `intents`, `cacheSettings` | plan §2.2 event rows, plan §2.5 Gateway/cache rows |
| `customIds`, `components`, `persistentViews`, `collectors` | plan §2.3 custom_id formats, plan §2.4 modals/collectors/embeds |
| `backgroundTasks` | plan §2.6 |
| `dependencies.dataStores` | plan §2.7 (see `references/data-and-dependencies.md`) |
| `envVarNames` | plan §2.8 (names only) |
| `sharding`, `voice`, `httpSurface`, `prefixCommands`, `structure`, `entryPoints` | plan §2.5, §2.9 and the target layout |

Items with `expression` instead of `value` (for example `.setCustomId(ids.close(ticket))`) must be resolved by reading the helper. The scan has no key for mentions or id handling: also grep for `allowedMentions` / `allowed_mentions`, `Number(`, `JSON.stringify`, `.partial` and `config.json`-style token files.

### Step 2: Plan, then stop

Write `<destination>/MIGRATION_PLAN.md` from `references/migration-plan-template.md` (the old folder stays untouched): one checklist row per item with `file:line` evidence, target module and status; the "no 1:1" decisions; risks; order of work; test plan; cutover and rollback steps for this host. **Stop and ask the user to approve it.** Installs (target runtime, packages) also need confirmation; `/discord-dev:doctor` checks the toolchain.

### Step 3: Build in a sibling folder

Build the new project in the destination so the old bot keeps running. Follow the target library skill's layout and examples (`discord-py` `examples/py/bot.py` and cogs, or `discord-js` `examples/js/`). Port by feature, in the plan's order: config and logging, data layer (against a copy of the database), commands, components, events, tasks, remaining surfaces, deploy script. Mark each row `done`, or `blocked` with a reason.

### Step 4: Verify parity

1. **Command payloads.** Run both dump scripts **in place** (never copy them into the old project) and write every output into the destination with `--out` (UTF-8, LF; shell redirection can re-encode on Windows). Before running either, point data-store env vars from the inventory (`DATABASE_URL`, `MONGO_URI`…) at a throwaway store or unset them: project code runs during the dump.
   - JS: `node "${CLAUDE_SKILL_DIR}/examples/js/dump-commands.ts" <js-project>/dist/commands --out <destination>/commands.js.json` on built output, or `npx tsx` instead of `node` on `src/commands` (also when the runtime refuses `.ts` files). Modules with no payload are reported on stderr; class-based layouts need the fallback in `references/parity-and-cutover.md` §1.
   - Python, from the project root in its venv: `python "${CLAUDE_SKILL_DIR}/examples/py/dump_commands.py" <target> --ext cogs.a --ext cogs.b --out <destination>/commands.py.json`. `<target>` is `bot:MyBot` for a subclass whose constructor takes no arguments, `bot:bot` for a module-level instance, or `app:tree` for `Client` + `CommandTree`. Use `--setup-hook` only when `setup_hook` does no I/O or sync; add `--translator module:Class` when `setup_hook` installs a translator and you use `--ext`.
   - `git diff --no-index --exit-code <destination>/commands.js.json <destination>/commands.py.json`.
   Both scripts blank `DISCORD_TOKEN` and block Discord login (the Python one also blocks REST), and they normalize identically (defaults dropped, keys sorted, option and choice order kept), so an empty diff means the same registration. Read `references/parity-and-cutover.md` §1 for the normalization and how to fix each kind of difference.
2. **custom_id formats.** Unit tests feed real sample ids of every format to the new parsers (`references/parity-and-cutover.md` §2).
3. **Intents and shards.** Compare the intent integers: `python -c "import discord; i = discord.Intents.none(); i.guilds = True; i.members = True; print(i.value)"` and `node -e "const { IntentsBitField } = require('discord.js'); console.log(new IntentsBitField(['Guilds', 'GuildMembers']).bitfield)"` (run each where its library is installed). Compare the shard plan.
4. **allowed_mentions.** Map the client default and every per-message override (merge semantics differ).
5. **Build and tests.** Type-check or compile, lint, run tests. Then give the user the steps to exercise every checklist row on a **test application** with guild commands and a database copy, and record the results in the plan's Verification section.

### Step 5: Cutover and rollback (the user runs them)

Never stop, start or deploy a bot yourself. Write the exact commands for this host into the plan and hand them to the user: same application and token; stop the old bot **and disable its restarter**; start the new one; register commands only if the dumps differed and the diff was approved (from the deploy script, R6); watch the logs; click an old persistent button. Rollback is stopping the new bot and starting the old one from its untouched folder. Details: `references/parity-and-cutover.md` §7–8.

## 4. Equivalences that cause most bugs

The full tables are in `references/equivalence-core.md` (runtime) and `references/equivalence-interactions.md` (interactions). The traps to check first:

| Topic | discord.js v14 | discord.py 2.x | Trap |
|---|---|---|---|
| Intent defaults | Explicit list only | `Intents.default()` = all non-privileged | Compare bitfields, do not assume |
| Intent names | `GuildMessages`, `DirectMessages`, `GuildMessageReactions` | `guild_messages`, `dm_messages`, `guild_reactions` | `messages`/`reactions`/`typing` are group flags in Python |
| Uncached data | `Partials.*` + `.partial` + `fetch()` | `on_raw_*` events | Every partial handler becomes a raw listener and back |
| Command metadata | Explicit builder calls | Function name, docstring, `…` defaults | Always pass `name=`/`description=`/`@describe` in Python |
| Context menus | Builder in a module | `@app_commands.context_menu` cannot be used inside a class | Use `app_commands.ContextMenu(...)` + `tree.add_command` in a cog |
| Components | One router parsing `customId` | Persistent `View` (exact ids) and `DynamicItem` (`re.fullmatch` templates) | Prefix matches need `.*`; overlapping templates fire twice |
| Deferring a component | `deferUpdate()` | `response.defer()` | Python's default defer on components is an update |
| Ephemeral | `flags: MessageFlags.Ephemeral` | `ephemeral=True` | |
| Embeds | Field `inline` defaults to off | `add_field(inline=True)` by default | Pass `inline` explicitly |
| allowed_mentions | Per-message replaces client default | Per-message merges with client default | Spell out every field |
| Message cache | 200 per channel | 1000 total | Cached-only events change |
| Sharding | `ShardingManager` (multi-process), `broadcastEval` | `AutoShardedBot` (one process) | No `broadcastEval`; use a shared store |
| Raw REST | `client.rest` + `Routes` | Model methods; `bot.http` is internal | Prefer model methods |
| Ids | Strings | `int` | Keep the stored type; never `Number(id)` in JS |
| Scheduling | `setInterval`, cron libs | `tasks.loop` | An unhandled error stops a loop |

## 5. Rules

- **Approval gate.** Write the plan, then stop until the user approves. Never install, register commands, touch production data or stop a running bot without explicit confirmation; the user runs cutover and rollback.
- **Sibling folder.** Never edit or build the old project; it is the rollback. The plan, the inventory, the dumps and the new code all live in the destination.
- **One change at a time.** No library upgrades, schema or format changes, UX changes or new features in the same migration.
- **Payload parity before registration.** Dumps match, or every difference is approved; register from a deploy script only (R6, R18).
- **custom_id parity.** Every old format parses; persistent views and dynamic items are registered in `setup_hook` / at listener attach time (R12).
- **Same intents, same shard plan** (R2, R10); same `allowed_mentions` behavior (R8).
- **Same env names; no secrets in the plan or the new repo** (R1). The plugin-wide names are `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID`, `DISCORD_DEV_GUILD_ID`, `DISCORD_PUBLIC_KEY`.
- **Same data.** Same database and schema, driver swap only; verify every new package on npm/PyPI before adding it.
- **One bot per token.** Never run old and new on the same token at once unless they are deliberate, non-overlapping shards of one plan.
- **Async discipline in Python.** No blocking calls on the event loop; async drivers or `asyncio.to_thread` (R10).
- **Keep runtime permission messages** for 50013/50001 identical (R11).

## 6. Pitfalls and troubleshooting

| Symptom after migration | Cause | Fix |
|---|---|---|
| Commands show "…" or new names | Python defaults from function names and docstrings | Explicit `name=`, `description=`, `@app_commands.describe`, `@app_commands.rename`; re-dump |
| Commands appear twice | Old guild copies plus new globals, or both scopes registered | Compare scopes in the dumps; clear the stray scope with the deploy script |
| "This interaction failed" on old buttons | Template does not fullmatch, view not registered at startup, or wrong component type | Test vectors per format; `add_view` / `add_dynamic_items` in `setup_hook` |
| Two replies or `40060` | Old bot (or its restarter) still running, or both a view and an `on_interaction` router handle the id | Stop and disable the old service; one handler per id |
| Reaction or delete handlers silent | Partials not ported to `on_raw_*` (or back) | Map per `equivalence-core.md` §3 |
| Members missing from cache, slow startup | `chunk_guilds_at_startup` defaults on with `members` | Set it to match the old behavior |
| `PrivilegedIntentsRequired` / close 4014 | Intent set differs from the portal | Match the old bitfield |
| Unexpected pings | `allowed_mentions` merge vs replace | Spell out every field per message |
| Ids not found in the database | int vs string ids, or JS precision loss | Convert at the boundary; keep stored type |
| A `tasks.loop` stopped silently | Unhandled exception | `@loop.error`, catch inside |
| Context menu `TypeError` on import | Decorator inside a cog class | `app_commands.ContextMenu` in `__init__` |
| `channel_types` differ in the dump | Python channel annotations add several types (`TextChannel` → text + announcement) | Match the exact list (`equivalence-interactions.md` §2) |
| Localizations missing only in the Python dump | Translator installed in `setup_hook`, dump ran with `--ext` | Add `--translator module:Class` |

## 7. Commands and agents that use this skill

`/discord-dev:migrate python|typescript` runs the `discord-migrator` agent through §3; `/discord-dev:doctor` prepares the target toolchain; `/discord-dev:review` (the `discord-code-reviewer` agent) can review the new project before cutover.

## 8. Other directions (pointers only)

- **py-cord / nextcord / disnake → discord.py.** A library port: follow `discord-py` `references/migration.md` (and its fork-conflict warning: py-cord installs the same `discord` package). `dump_commands.py` only understands discord.py, so take the old payloads from what Discord has registered (with the user's agreement and the token) and normalize them the same way.
- **Other library pairs**: same flow and parity rules; build the equivalence table for that pair from both libraries' source before porting, and never from memory.
- **Gateway bot → HTTP-only app.** An architecture change: no Gateway events or cache, Ed25519 verification (R9), different hosting. Setting an Interactions Endpoint URL moves interaction delivery for the whole application to HTTP (https://docs.discord.com/developers/interactions/overview), so that switch is the cutover. Start from `discord-interactions` and `discord-deploy-and-scale`.

## 9. References

- `references/equivalence-core.md`: client and login, full intent table with bits, partials vs raw events, event names, caching, sharding, REST, errors, scheduling, voice, env, project structure, logging, language traps. Read while porting runtime code.
- `references/equivalence-interactions.md`: slash commands, option types, choices, ranges, groups, context menus, permissions/contexts/installs, localization, autocomplete, responses, components and custom_id routing, modals, Components V2, embeds, collectors, permission checks, prefix and hybrid commands. Read while porting commands and UI.
- `references/parity-and-cutover.md`: dump normalization and diff reading, custom_id parity procedure, intents/sharding/allowed_mentions checks, env names, pre-cutover testing, cutover and rollback steps. Read before verifying and before cutover.
- `references/data-and-dependencies.md`: driver mapping, schema ownership, serialization traps, other package mappings. Read when planning the data layer.
- `references/migration-plan-template.md`: the MIGRATION_PLAN.md template. Read when writing the plan.
- `examples/js/dump-commands.ts`: normalized command payload dump for discord.js projects, run in place (`<dirs> --out <file>`); blocks login.
- `examples/py/dump_commands.py`: the same for discord.py projects (`module:attr`, `--ext`, `--setup-hook`, `--translator`, `--guild`, `--out`); blocks login and REST.

Both are run as-is from `examples/`; nothing is copied into either project.

## 10. Official docs

- Application commands: https://docs.discord.com/developers/interactions/application-commands
- Receiving and responding: https://docs.discord.com/developers/interactions/receiving-and-responding
- Component reference (custom_id rules): https://docs.discord.com/developers/components/reference
- Gateway, intents and sharding: https://docs.discord.com/developers/events/gateway
- Allowed mentions: https://docs.discord.com/developers/resources/message#allowed-mentions-object
- Permissions: https://docs.discord.com/developers/topics/permissions
- Changelog (check before cutover, R17): https://docs.discord.com/developers/change-log
- discord.js: https://discord.js.org/docs/packages/discord.js/stable · discord.py: https://discordpy.readthedocs.io/en/stable/

Append `.md` to any docs.discord.com URL for the page as markdown; https://docs.discord.com/llms.txt indexes every page. Fetch the live page whenever exact fields, limits or recent behavior matter.
