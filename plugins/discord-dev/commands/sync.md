---
description: Sync this project's discord.app.json and application commands to the live Discord app (dry run first)
argument-hint: "[guild [id]|global|all] [--dry-run]"
---

<!--
Usage: /discord-dev:sync                    app settings + every command scope listed in discord.app.json
       /discord-dev:sync guild 123456789012345678
       /discord-dev:sync global
       /discord-dev:sync --dry-run          show the plan, change nothing
Nothing is written without a dry run and the user's yes. Deleting commands needs a separate, explicit yes.
-->

Bring the live Discord application in line with this project. Arguments: "$ARGUMENTS".

The `discord` MCP server of this plugin does the API work; its tools are named `mcp__plugin_discord-dev_discord__<tool>` and are called by short name below. If they are not available, say that the plugin's MCP server is not running (check `/mcp`, restart Claude Code) and stop. If a tool reports that no bot token is configured, point the user to `/discord-dev:setup` and stop. Never ask for the token in the chat and never read `.env` files.

## 1. Read the arguments and the config

- Scope: `guild [<id>]`, `global`, or `all` (default: app settings plus every command scope in the config). `guild` without an ID means the test server from the plugin option `test_guild_id`. `--dry-run` means plan only.
- Read `discord.app.json` at the project root. If it is missing, say so and suggest `/discord-dev:setup`, then stop.

## 2. Refresh the commands from the code

The code is the source of truth for commands; the config can be stale.

- discord.js: `node "${CLAUDE_PLUGIN_ROOT}/skills/discord-stack-migration/examples/js/dump-commands.ts" <commands folder> --out <scratch file>` (`npx tsx` for TypeScript sources).
- discord.py: `python "${CLAUDE_PLUGIN_ROOT}/skills/discord-stack-migration/examples/py/dump_commands.py" <module:attribute> --ext <cog> --out <scratch file>` from the project root, in its virtual environment.
- Compare the dump with the `commands` in `discord.app.json`. If they differ, show the difference and ask whether to update the config from the code first. If the dump cannot run, use the config as it is and say so.

## 3. Build the whole plan without writing

Run every step in dry-run mode (no `confirm`):

1. `app_diff` with `config_path` set to the absolute path of `discord.app.json` (skip for `guild` or `global` scope arguments).
2. `commands_sync` once per command scope in the plan, with `commands_path` or `commands`.
3. `bot_profile_update`, `emojis_sync` and `role_metadata_sync` only when the config has those sections.

Show one combined plan: settings changes, then per scope the commands to create, update and delete. Unchanged items are not listed.

## 4. Apply after the user agrees

- With `--dry-run`, stop after the plan.
- Otherwise ask once. On yes, repeat each step with `confirm: true`, settings first, then commands.
- **Deletions:** if a scope would delete commands, list them by name and ask separately. Pass `allow_delete: true` only for that scope and only after a clear yes. A command that exists live but not in the code may belong to another deployment of the same app.
- If a call fails, stop, show the error and what was already applied. Do not retry writes in a loop; Discord limits command creates per day.

## 5. Report

In the user's language: what changed per scope, what failed, anything the tools flagged as portal-only (show `portal_checklist` for those), and any propagation notes the tools returned for global commands.
