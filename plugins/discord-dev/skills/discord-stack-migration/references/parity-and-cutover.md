> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (incl. @discordjs/builders), discord.py@2.8.0a (commit 65232c3).

# Parity rules and cutover

A stack migration is safe when users cannot tell it happened: same commands, old buttons still work, same mentions, same data, same process footprint. This file defines each parity check, how to prove it, and how to switch over and back.

Contents: 1 Command payload parity · 2 custom_id parity · 3 Intents, sharding, allowed_mentions · 4 Data parity (summary) · 5 Environment variables · 6 Pre-cutover testing · 7 Cutover · 8 Rollback

## 1. Command payload parity

**Goal.** The new bot sends exactly the payload the old bot registered: names, descriptions, options (type, name, description, required, choices, min/max, channel types, autocomplete), subcommands and groups, `default_member_permissions`, `contexts`, `integration_types`, `nsfw` and every localization. Then no re-registration is needed at cutover, nothing is deleted and recreated (which would change command ids and reset per-guild command permission overwrites), and nothing counts against the daily create limit (bulk overwrite only counts commands that did not exist before; https://docs.discord.com/developers/interactions/application-commands#bulk-overwrite-global-application-commands).

**Dump without the API.** Both libraries can build the payload offline:

| Stack | Payload source | Script |
|---|---|---|
| discord.js | Each command module's `data` (builder `.toJSON()` or plain JSON). The deploy script sends exactly this list | `examples/js/dump-commands.ts <commands-dir> --out <file>` |
| discord.py | `bot.tree.get_commands(guild=None)` returns the same list `tree.sync()` sends (global commands and context menus); each item's `to_dict(tree)` is the payload, or `await cmd.get_translated_payload(tree, translator)` when `tree.translator` is set (that is what `sync()` does) | `examples/py/dump_commands.py module:attr [--ext name ...] [--setup-hook] [--translator module:attr] --out <file>` |

Run both **in place** from the skill folder and write the output into the destination folder; never copy them into, or build, the old project. Both set `DISCORD_TOKEN` to an empty string before importing project code (an empty value also stops dotenv and python-dotenv from loading the real one back) and block `Client.login`; the Python script also blocks REST requests and connections. Project code still runs: the Python script enters `async with bot:` (which prepares the event loop objects without connecting) and loads extensions, so `cog_load`, and `setup_hook` with `--setup-hook`, execute. Before running either script, point the data-store variables from the inventory at a throwaway store (for example an empty SQLite file) or unset them. Prefer `--ext` over `--setup-hook` when `setup_hook` does I/O or calls `tree.sync()` (which fails with `MissingApplicationID` there), and pass `--translator` if `setup_hook` installs a translator, otherwise localizations disappear from the dump.

**Unusual JS layouts.** The JS script reports every module that yields no payload (class-based commands, helper files, subcommands split into their own files). When the folder convention does not fit, capture the deploy script's body instead: write a small preload module in the destination that replaces the project's `REST.prototype.put` (from its `discord.js`) with a function that writes `options.body` to a file and exits, run the old deploy script with `node --import <preload>` and a blank token, then normalize the captured list with the same rules.

**Normalization (identical in both scripts, so the outputs are byte-comparable):**

| Rule | Why |
|---|---|
| Drop `null`/missing values and empty arrays/objects, recursively | discord.js omits unset fields; discord.py sends `None` and `[]` |
| Top level: default `type` to 1; drop `nsfw: false`, `default_permission: true`; drop `dm_permission` when `contexts` is present or when it is `true` | discord.py always sends `nsfw` and `dm_permission`; `dm_permission` is deprecated in favor of `contexts` |
| `default_member_permissions` as a string | discord.py sends an integer, the API type is a string |
| Options: drop `required: false`, `autocomplete: false` | discord.js builders send `required: false` |
| Sort `contexts`, `integration_types`, `channel_types` | Sets, order is meaningless |
| Integral floats become integers (`1.0` → `1`) | `float` options in Python |
| Sort object keys; sort commands by `(type, name)`; **keep** option and choice order | Discord shows options and choices in payload order |

**Diff.** `git diff --no-index --exit-code commands.js.json commands.py.json` (works on every OS; exit code 0 = identical). Always use `--out`: the scripts then write UTF-8 with LF line endings, while shell redirection (especially Windows PowerShell) can change the encoding or line endings. Two edge cases are not normalized: names outside the Basic Multilingual Plane sort differently (UTF-16 code units in JS, code points in Python), and non-integral numbers with exponents print differently (`1e-07` vs `1e-7`). For guild-scoped commands, dump each guild scope separately (`--guild <id>` in Python; the JS scope is decided by the deploy script).

**Reading a diff.**

| Difference | Usual cause | Fix in the new code |
|---|---|---|
| `"description": "…"` on the Python side | Missing `description=` or `@app_commands.describe` | Pass the exact text |
| Command or option name differs | Python function/parameter name used as the name | `name=` / `@app_commands.rename` |
| Option order differs | Python signature order | Reorder parameters |
| `dm_permission: false` vs `contexts: [0]` | `setDMPermission(false)` vs `@app_commands.guild_only` | Use `contexts` on both sides (equivalent for users, but make the payloads equal) |
| Localizations missing on one side | No translator in Python / no `set*Localizations` in JS | Port the maps (`equivalence-interactions.md` §6) |
| `contexts`/`integration_types` only on one side | Tree-wide defaults in discord.py (`Bot(allowed_contexts=...)`) or per-command calls missing | Set them explicitly per command or tree-wide on both |
| `channel_types` differ | Python annotation expands to several types (`TextChannel` → `[0, 5]`) | Custom `app_commands.Transformer` with the exact list (`equivalence-interactions.md` §2) |
| `default_permission: false` only on the JS side | Deprecated `setDefaultPermission(false)`; discord.py never sends it | Use `default_member_permissions: "0"` and record it as an approved change |

Optional, needs the token and the network: compare with what Discord has now (`GET` the application's commands; the discord-py skill's `sync_commands.py list` does this, the discord-js `deploy-commands.ts` has no list mode, so add a `GET` with `Routes.applicationCommands` in a separate script). Strip server fields (`id`, `application_id`, `version`, `guild_id`) and the empty `description` of user/message commands, then normalize the same way. Do this only with the user's agreement.

Any remaining difference is a **user-visible change**: list it in MIGRATION_PLAN.md and get it approved, or fix it. Do not register anything until the dumps match or the diff is approved.

## 2. custom_id parity

Messages already posted carry the old `custom_id`s, and Discord sends them back verbatim. The new bot must accept **every** format the old one produced, for as long as those messages exist.

1. **Catalogue the formats.** Start from the inventory `customIds` (literal `value`s, `expression`s built by helpers, versioned `literal`s, Python `dynamicTemplate`s) and read the router code. Record each format as a pattern with named parts, for example `ticket:v1:close:<ticketId:digits>`.
2. **Classify each format.**
   - *Static id* (`roles:v1:menu`): Python → persistent `ui.View` with that exact `custom_id`, registered with `bot.add_view(...)` in `setup_hook`; JS → an exact-match entry in the router.
   - *Templated id with state* (`ticket:v1:close:123`): Python → one `ui.DynamicItem` subclass per format and component type, `template=` with named groups, registered with `bot.add_dynamic_items(...)`; JS → a regex or `split(':')` route.
   - *Older versions* (`v0`, unversioned ids from before R12 was applied): keep parsing them; emit only the newest format in new messages.
   - *Random ids* (discord.py items without an explicit `custom_id`, JS ids made with random values): collectors or short-lived views; no parity needed, they already break on restart.
3. **Translate the matcher exactly.** discord.py uses `re.fullmatch` on templates and runs every matching `DynamicItem`; discord.js routers usually use `startsWith`, `split` or `RegExp.test` (which is a search, not a full match). Write templates that accept exactly the old strings and do not overlap. Python `(?P<name>...)` ↔ JS `(?<name>...)`.
4. **Test vectors.** For every format, collect real sample ids (from the code, the database or old messages) and write a unit test that the new parser accepts each one and extracts the same values. Include ids at the 100-character limit if the format can grow (https://docs.discord.com/developers/components/reference).
5. **Register at startup.** Persistent views and dynamic items must be registered before the Gateway connects (`setup_hook`) so the first click after cutover works. In JS, the router is live as soon as the `InteractionCreate` listener is attached.
6. **Modals.** Keep modal `custom_id`s and text-input `custom_id`s; the old values arrive in modal submits that were open during cutover (discord.py only handles them if a persistent modal with that id was registered, and only once per registration; see `equivalence-interactions.md` §10).

## 3. Intents, sharding and allowed_mentions

- **Intents.** Compute the intent bitfield on both sides and compare the integers (`discord.Intents(...).value` vs `new IntentsBitField([...]).bitfield`). Use the table in `equivalence-core.md` §2. A difference means either missing events (fewer intents) or an unnecessary privileged intent (R2).
- **Sharding.** Same total shard count (or both `auto`), and the same number of processes unless the plan says otherwise. `ShardingManager` → several `AutoShardedBot(shard_ids=..., shard_count=...)` processes; `AutoShardedBot` → `shards: 'auto'` or `ShardingManager` (R10; https://docs.discord.com/developers/events/gateway#sharding).
- **allowed_mentions.** Map the client default and every per-message override.

  | discord.js | discord.py |
  |---|---|
  | `allowedMentions: { parse: [] }` | `discord.AllowedMentions.none()` (also sets `replied_user=False`) |
  | `parse: ['users', 'roles', 'everyone']` | `users=True, roles=True, everyone=True` |
  | `users: ['id']`, `roles: ['id']` | `users=[discord.Object(id=...)]`, `roles=[...]` |
  | `repliedUser: false` | `replied_user=False` (or `mention_author=False` on `reply`) |

  **Merge semantics differ.** A discord.js per-message `allowedMentions` **replaces** the client default. A discord.py per-message `AllowedMentions` is **merged** field by field with the client default (unset fields keep the default). When porting JS → Python, spell out every field of each per-message override; when porting Python → JS, write the merged result explicitly. Protocol: https://docs.discord.com/developers/resources/message#allowed-mentions-object (R8).

## 4. Data parity (summary)

Same database, same schema, same serialization; only the driver changes. Never convert formats in the same step as the stack change. Full mapping and traps: `data-and-dependencies.md`.

## 5. Environment variables

Every name stays identical, so the same `.env` or secret store serves both bots and rollback needs no config change. The plugin-wide names are `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID`, `DISCORD_DEV_GUILD_ID` and `DISCORD_PUBLIC_KEY`; keep the project's other names too (from the inventory `envVarNames`). Copy `.env.example` with empty values; never copy `.env` values into the new folder's files or the plan (R1).

## 6. Pre-cutover testing

- The user runs (or explicitly approves running) the new bot against a **separate test application** (its own token) and a test guild, with guild-scoped commands from the new deploy script (`DISCORD_DEV_GUILD_ID`). Creating that application is the user's action in the Developer Portal.
- Point it at a **copy** of the database, never the live one, while the old bot is still running.
- Exercise every row of the parity checklist: each command and subcommand, autocomplete, each component format using sample `custom_id`s (post test messages with the old bot's formats), modals, scheduled tasks, events that need privileged intents.
- Type-check or compile, run the unit tests (including the `custom_id` test vectors) and both dumps one last time.

## 7. Cutover

The user runs these steps. Write the exact commands for this host (service names, paths, process manager) into the plan's Cutover section; never stop, start or deploy a bot yourself.

1. **Freeze** the old bot: no deploys from now on; note its commit.
2. **Back up** the database (the user runs or approves this).
3. **Stop the old bot and its restarter.** Disable the pm2/systemd/Docker restart policy or the hosting panel's auto-restart first, otherwise it comes back.
4. **Never run both on the same token.** Two Gateway sessions with the same shard settings both receive every event and both answer: duplicate messages, `40060 Interaction has already been acknowledged`, double database writes. Run two processes only as deliberate, non-overlapping shards of one plan.
5. **Start the new bot** with the same environment (same application, same token).
6. **Register commands only if the dumps differed** and the diff was approved: run the new deploy script once, from the script, not on boot (R6). If the dumps were identical, register nothing.
7. **Watch the logs** for the first hour and after the first busy period: ready and shard count, close codes (4014 means an intent is not enabled), `10062`/`40060`, unhandled `custom_id`s, exceptions in tasks, permission errors (50013). Click an old persistent button and an old select menu, open an old modal, and run one command per feature.

## 8. Rollback

Rollback is restarting the old bot from its untouched folder (the user runs it, from the commands in the plan):

1. Stop the new bot and its restarter.
2. Start the old bot with the same environment.
3. Only if new commands were registered in step 7.6: run the **old** deploy script once to restore the old payloads.
4. Check data written by the new bot. With the same schema and serialization this is a no-op; anything else is a blocker found too late, which is why data formats never change during the migration.

Keep the old folder and its runtime installed until the new bot has run cleanly for an agreed period (for example a week).
