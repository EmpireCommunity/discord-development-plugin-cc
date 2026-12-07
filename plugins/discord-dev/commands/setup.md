---
description: Create and configure the Discord application for this project (token, discord.app.json, commands, install link)
argument-hint: "[what you are building]"
---

<!--
Usage: /discord-dev:setup
       /discord-dev:setup a slash-command bot for my server in discord.js
       /discord-dev:setup an Activity with a React front end
Flow: understand the app → user creates the app and sets the token → discord.app.json → apply → sync commands to a dev guild → manual checklist → install link.
Every write to Discord shows a dry run first and needs the user's yes.
-->

Set up the Discord application for the project in the current working directory. Arguments: "$ARGUMENTS".

The `discord` MCP server of this plugin does the API work. Its tools are named `mcp__plugin_discord-dev_discord__<tool>`; below they are called by the short name (`app_get`, `app_diff`, …). If those tools are not available, tell the user that the plugin's MCP server is not running (check `/mcp`, then restart Claude Code) and stop.

## Rules for the whole flow

- **Never ask the user to paste the bot token into the chat**, and never print it, write it into `discord.app.json` or read `.env` files. The token goes only into the plugin option `bot_token` (stored in the system keychain) and into the project's own `.env`, both typed by the user.
- Every write tool (`app_apply`, `bot_profile_update`, `commands_sync`, `emojis_sync`, `role_metadata_sync`) is called first **without** `confirm`. Show its dry run, ask once, and call it again with `confirm: true` only after the user says yes.
- What the API cannot set (creating the app, the token, OAuth2 redirect URIs, Activities URL mappings, privileged intents above the limit, Public Bot, SKUs) stays manual. Never automate the Developer Portal UI or a user account.

## 1. Understand what is being built

- If `discord.app.json` exists at the project root, read it: it is the source of truth.
- Otherwise use the arguments, the code (Discord libraries in `package.json`, `pyproject.toml` or `requirements*.txt`) and, if still unclear, ask one short question: Gateway bot, HTTP-only interactions app, user-installable app, or Activity, and which library.
- Load the `discord-app-architecture` skill to pick the app type, install contexts and minimal intents, and `discord-oauth2-permissions` for scopes and permissions.

## 2. Connect the application

1. Call `app_get`.
2. If it fails because no bot token is configured, guide the user, one step at a time:
   - Open https://discord.com/developers/applications, click **New Application**, name it and accept the terms.
   - Open **Bot**, click **Reset Token** and copy the token. It is shown once.
   - Store it in the plugin: run `/plugin`, open **discord-dev**, choose to configure its options and paste it into **Discord bot token**. From a terminal, `claude plugin configure discord-dev` shows the options and `--values-stdin` saves them from a JSON object read from stdin. Then restart Claude Code so the MCP server gets the new value.
   - For the bot runtime, the user also puts the token in the project's `.env` (`DISCORD_TOKEN=`), which must be listed in `.gitignore`. Check `.gitignore`, not `.env`.
   - Stop here and continue when the user says the token is set and Claude Code was restarted.
3. If `app_get` says the token is invalid, the token was reset or mistyped: ask the user to set it again.
4. Show the application name, id and bot username, and ask the user to confirm that this is the right application before writing anything.

## 2b. Set up the test server (recommended)

A private server used only for testing lets you check your work against the real API while you develop: guild commands appear there at once, and the plugin's test tools can post, read and delete test messages there.

1. `app_get` shows the plugin option `test_guild_id`. If it is set, call `test_server_status`: it confirms the bot is in the server and lists its channels. If the bot is not in it, show the install link it returns.
2. If it is not set, recommend it: the user creates a new server in Discord (no real members), installs the app there (`install_url` with `guild_id`, or after setting the option, `test_server: true`), copies the server ID (Developer Mode → right-click the server → Copy Server ID) and sets the plugin option **Test server ID** with `/plugin` → discord-dev → configure, then restarts Claude Code. The same ID goes in the project's `.env` as `DISCORD_DEV_GUILD_ID` for the deploy scripts of the templates.
3. If the user prefers not to, continue; step 5 then asks for a server ID.

## 3. Write or refresh `discord.app.json`

The config describes what the API can set. It holds no secrets and should be committed.

- Start from the existing file, or from `${CLAUDE_PLUGIN_ROOT}/mcp/discord/schema/discord.app.example.json`. The schema is `${CLAUDE_PLUGIN_ROOT}/mcp/discord/schema/discord.app.schema.json`; read it for the allowed fields.
- **Commands:** take the exact payloads from the code when possible.
  - discord.js: `node "${CLAUDE_PLUGIN_ROOT}/skills/discord-stack-migration/examples/js/dump-commands.ts" <commands folder> --out <scratch file>` (use `npx tsx` for TypeScript sources).
  - discord.py: `python "${CLAUDE_PLUGIN_ROOT}/skills/discord-stack-migration/examples/py/dump_commands.py" <module:attribute> --ext <cog> --out <scratch file>`, run from the project root in its virtual environment.
  - Both scripts block Discord login but still import project code: warn the user if modules open databases or other services at import time. If the dump cannot run, write the payloads from the code by hand and say so.
- **Install:** `integration_types_config` and `install_params` from step 1, with the minimal permissions.
- Leave out fields the project does not need. Do not invent URLs: ask for the interactions endpoint, Webhook Events URL or Linked Roles verification URL, or leave them out.

## 4. Apply the application settings

1. Call `app_diff` with `config_path` set to the absolute path of `discord.app.json`.
2. Show the changes in a short table, plus the items it reports as portal-only.
3. If there are API changes, ask once and then call `app_apply` with `confirm: true`. An interactions endpoint URL is accepted only if the endpoint is live and answers Discord's validation PING; if it fails, explain that and keep the rest.
4. If the config has a `bot` section, do the same with `bot_profile_update`. Emojis and role connection metadata go through `emojis_sync` and `role_metadata_sync`, also dry run first.

## 5. Sync commands to a development guild

- With the test server option set, `commands_sync` with `scope: "guild"` uses it by default. Otherwise ask for the ID of the user's test server (Developer Mode → right-click the server → Copy Server ID). The app must already be installed in that server (the `applications.commands` scope, which the `bot` scope includes), so do step 7 first if it is not.
- Call `commands_sync` with `scope: "guild"` (and `guild_id` when no test server is set) and the commands. A `discord.app.json` with only global commands is mirrored to the test server, without the global-only fields. Show the plan (create, update, delete), ask, then repeat with `confirm: true`.
- Global commands are for release. Sync them only if the user asks, and point them to `/discord-dev:sync`.

## 6. Manual checklist

Call `portal_checklist` with the config and the needs from step 1 (for example `activities`, `oauth2_redirects`, `privileged_intents`, `monetization`). Show the steps with the exact values to paste.

## 7. Install link

Call `install_url` with the integration type, scopes and permissions from the config (and `test_server: true`, or the dev `guild_id`, for the test server install). Show the link and list each permission with the reason it is needed.

## 8. Summary

In the user's language: what was configured, what is still manual, the install link, and the next step (run the bot, or `/discord-dev:sync` after changing commands).
