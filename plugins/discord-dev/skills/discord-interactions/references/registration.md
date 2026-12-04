> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Registering and deploying commands

Source: https://docs.discord.com/developers/interactions/application-commands (sections "Registering a Command", "Updating and Deleting a Command", "Endpoints"). Paraphrased.

## Basics

- Commands are registered **only over HTTP**, never through the Gateway. Auth: bot token (`Authorization: Bot ...`) or a client-credentials Bearer token with `applications.commands.update`.
- To have commands in a server, the app must be installed there with the `applications.commands` scope. The `bot` scope includes it, and commands do not need a bot user.
- **Guild commands** apply only to that guild, are never available in DMs, and update **immediately**. Use them for development and testing.
- **Global commands** apply everywhere the app is installed (and in DMs and other contexts as configured). Discord does "read-repair": if a client uses an outdated version, Discord rejects it and triggers a reload. The API docs give **no propagation time**. The Cloudflare Workers tutorial only says global registration "can take minutes", and the discord.py example comments say "up to an hour". Do not promise a number; test with guild commands.
- `POST` is an **upsert** by name within a type and scope: creating a command with an existing name overwrites it (`200` instead of `201`).

## Endpoints

| Scope | Action | Method and path |
|---|---|---|
| Global | List | `GET /applications/{app_id}/commands` (`?with_localizations=true` for full dictionaries) |
| Global | Create (upsert) | `POST /applications/{app_id}/commands` |
| Global | Get, edit, delete one | `GET`, `PATCH`, `DELETE /applications/{app_id}/commands/{command_id}` |
| Global | **Bulk overwrite** | `PUT /applications/{app_id}/commands` |
| Guild | List | `GET /applications/{app_id}/guilds/{guild_id}/commands` |
| Guild | Create (upsert) | `POST /applications/{app_id}/guilds/{guild_id}/commands` |
| Guild | Get, edit, delete one | `GET`, `PATCH`, `DELETE /applications/{app_id}/guilds/{guild_id}/commands/{command_id}` |
| Guild | **Bulk overwrite** | `PUT /applications/{app_id}/guilds/{guild_id}/commands` |
| Guild | Permissions (all, one) | `GET .../guilds/{guild_id}/commands/permissions`, `GET .../commands/{command_id}/permissions` |
| Guild | Edit permissions | `PUT .../guilds/{guild_id}/commands/{command_id}/permissions` (Bearer token only, overwrites existing) |

`PATCH` replaces every field you send entirely; omitted fields stay unchanged.

## Bulk overwrite semantics

- The body is the **complete list** of commands for that scope. Anything not in the list is deleted, **including user and message commands**. An empty array `[]` deletes everything in that scope.
- Commands that did not already exist count toward the daily create limit: **200 application command creates per day per guild**.
- Re-sending commands that already exist does not count as new creates, which makes bulk overwrite suitable for a deploy step. Renaming a command creates a new one.

## Recommended strategy

1. One source of truth: command definitions in code (builders or decorators).
2. A **deploy script** (`npm run deploy`, `python -m bot.sync`, or a CI job) that bulk-overwrites:
   - development: `PUT` to the dev guild, which shows changes instantly;
   - production: `PUT` globally once per release.
3. Use a **separate application** (separate token) for development if dev and prod run side by side; this avoids duplicate commands and two processes answering the same interactions. (The discord.js guide suggests the same.)
4. Never bulk-overwrite on every process start (R6).
5. After removing guild-scoped test commands, `PUT []` to the guild so users do not see duplicates of the global versions.

## Library equivalents

**discord.js 14.28** (`examples/js/deploy-commands.ts`):
```ts
const rest = new REST().setToken(process.env.DISCORD_TOKEN!);
await rest.put(Routes.applicationGuildCommands(appId, guildId), { body }); // dev
await rest.put(Routes.applicationCommands(appId), { body });                 // prod
```
`client.application.commands.set(body, guildId?)` does the same from a running client; prefer the script.

**discord.py 2.x** (`examples/py/commands.py`):
```py
tree.copy_global_to(guild=DEV_GUILD)   # mirror global definitions into the dev guild
await tree.sync(guild=DEV_GUILD)        # bulk overwrite that guild
await tree.sync()                       # bulk overwrite global commands
tree.clear_commands(guild=DEV_GUILD); await tree.sync(guild=DEV_GUILD)  # remove guild copies
```
`tree.sync` performs a bulk overwrite of the scope. Call it from an owner-only command or a one-off script, not unconditionally in `setup_hook` for production.

## Verifying what is registered

- `GET` the scope and compare names, types, `contexts`, `integration_types` and `default_member_permissions`.
- If a global command is missing in one place only, check that surface against `contexts` and `integration_types` (see `user-installable-apps.md`).
- `10063 Unknown application command` means the command ID no longer exists, usually because a bulk overwrite removed or recreated it.
