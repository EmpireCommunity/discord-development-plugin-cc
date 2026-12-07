---
description: Build the OAuth2 install link for this Discord app with minimal permissions derived from the code
argument-hint: "[guild|user] [extra scopes…]"
---

<!--
Usage: /discord-dev:invite              server install, permissions derived from the code
       /discord-dev:invite user         user install (no bot permissions)
       /discord-dev:invite guild applications.commands
The link is built locally. Nothing is written to Discord.
-->

Build the install link for the Discord app in the current working directory. Arguments: "$ARGUMENTS".

Load the `discord-oauth2-permissions` skill (install links, permission flags, least privilege). The link itself comes from the `install_url` tool of this plugin's `discord` MCP server (`mcp__plugin_discord-dev_discord__install_url`), which also works without a bot token.

## 1. Install type and scopes

- `guild` (default) installs the app in a server; `user` installs it on the user's account. If the project supports both (its `integration_types_config` in `discord.app.json`, or `integration_types` in the command payloads), build both links.
- Scopes: `applications.commands` for commands, plus `bot` when the app needs a bot user in the server (Gateway events, messages, roles, voice). An HTTP-only command app may not need `bot`; check the skill's decision guide. User installs take no bot permissions. Add the extra scopes from the arguments only if they are install scopes; user-authorization scopes (`identify`, `guilds`, …) belong to an OAuth2 login flow, so explain that instead of adding them.

## 2. Derive the minimal permissions (guild install with `bot`)

- Read the code for what the bot does in channels and servers: sending messages and embeds, attaching files, adding reactions, managing messages, roles, channels, threads, webhooks, nicknames, moderation (kick, ban, timeout), voice connect and speak, reading message history.
- Map each action to its permission flag with the skill's `references/permission-flags.md`. Never add `ADMINISTRATOR` (rule R3). If unsure whether an action needs a flag, check the docs with the plugin's docs tools or the `discord-docs-researcher` agent.
- If `discord.app.json` has `install_params.permissions`, compare: report flags the code needs that are missing and flags that seem unused.

## 3. Build the link

- Client ID: if `app_get` works (a bot token is configured), use the app's id. Otherwise ask the user for the Application ID from the Developer Portal (General Information). It is public, not a secret.
- Call `install_url` with the client ID, `integration_type` (0 guild, 1 user), the scopes and the permissions. Pass `guild_id` only if the user wants to preselect a server.

## 4. Answer

In the user's language: the link(s), then a short table of each permission with the code that needs it (`file:line`), and any flags you suggest removing from the default install settings. Mention that the default install link in the portal (or `install_params` through `/discord-dev:sync`) should use the same values, so links shared from Discord match.
