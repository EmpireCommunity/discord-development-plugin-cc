> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (with discord-api-types 0.38.62), discord.py@2.8.0a (65232c3).

# Who can use a command: `default_member_permissions` and per-guild command permissions

Sources: https://docs.discord.com/developers/interactions/application-commands (Application Command Object, Permissions, Syncing and Unsyncing Permissions, Application Command Permissions Object, Using Default Permissions, Get/Edit Application Command Permissions, Batch Edit Application Command Permissions), https://docs.discord.com/developers/topics/oauth2#shared-resources-oauth2-scopes. Library names from `@discordjs/builders` (`SharedSlashCommand`), `discord.js/src/managers/ApplicationCommandPermissionsManager.js`, `discord/app_commands/{commands,checks,models}.py`.

Command registration itself (guild vs global, bulk overwrite, contexts, integration types) belongs to the `discord-interactions` skill. This file covers only **access control**.

## Two layers

| Layer | Set by | Auth | Scope |
|---|---|---|---|
| `default_member_permissions` on the command | The app, at registration | Bot token (normal registration) | Default for every guild |
| Command permission overwrites (users, roles, channels) | Server admins in **Server Settings → Integrations → app → Manage**, or the app via API | **Bearer token only** | One guild |

Discord evaluates both before showing a command; a command the user may not use **does not appear** in the picker. Members with `ADMINISTRATOR` can use every command.

## `default_member_permissions`

- A permission bitfield as a **string**: the user must have all of those permissions to use the command by default. Leave it unset to require nothing; `"0"` = nobody except admins (and whoever an overwrite enables).
- Set it at creation or edit; no Bearer token needed.
- discord.js: `new SlashCommandBuilder().setDefaultMemberPermissions(PermissionFlagsBits.BanMembers | PermissionFlagsBits.KickMembers)`; `ContextMenuCommandBuilder` has the same method.
- discord.py: `@app_commands.default_permissions(ban_members=True)` on a command or group (`app_commands.Group(default_permissions=discord.Permissions(...))`). The decorator is ignored on subcommands (a Discord limitation); set it on the top-level group.
- Deprecated: `default_permission` (boolean) and `dm_permission`. Use `default_member_permissions` and `contexts` (`BOT_DM` = 1 controls DMs with the bot; guild commands cannot use it).
- It is a **default**, not enforcement: admins can override it per guild. For sensitive actions, still check the invoking member's permissions at runtime (`interaction.memberPermissions.has(...)` / `@app_commands.checks.has_permissions(...)` or `interaction.permissions`), and check the bot's own (R11).

## Per-guild command permissions API

| Method | Route | Notes |
|---|---|---|
| GET | `/applications/{application.id}/guilds/{guild.id}/commands/permissions` | All commands' permissions in the guild |
| GET | `/applications/{application.id}/guilds/{guild.id}/commands/{command.id}/permissions` | One command (discord.js also documents passing the application ID as the command to read the app-level entry) |
| PUT | `/applications/{application.id}/guilds/{guild.id}/commands/{command.id}/permissions` | **Replaces** all overwrites for that command in that guild; body `{ "permissions": [...] }`, at most **100** entries; fires `APPLICATION_COMMAND_PERMISSIONS_UPDATE` |
| PUT | `/applications/{application.id}/guilds/{guild.id}/commands/permissions` | Batch edit: **disabled** since Permissions v2; edit commands one by one and mind rate limits |

GET works with the bot token. **PUT requires a Bearer token**; a bot token returns an error. The token must:
- carry the `applications.commands.permissions.update` scope, obtained with an **authorization code grant from a guild admin** (the docs list the client credentials grant as a Bearer source, but the permission checks below are on the authenticating user);
- belong to a user who, in that guild, has **`MANAGE_GUILD` and `MANAGE_ROLES`**, can run the command being edited, and can manage the affected roles, users or channels.

Permission entry: `{ "id": "<snowflake>", "type": 1 | 2 | 3, "permission": true | false }`, with type `ROLE` = 1, `USER` = 2, `CHANNEL` = 3. Constants for `id`: the **guild ID** means `@everyone`; **guild ID minus 1** means "all channels".

Behavior notes:
- An entry whose `id` is the application ID (in the GET response) holds the app-level defaults that apply to commands without their own overwrites ("synced" in the client). Per-command overwrites show "Not Synced" in the client.
- Channel overwrites also apply to threads in that channel.
- **Deleting or renaming a command permanently deletes its permission overwrites.** Keep command names stable.

Library support:
- discord.js: `guild.commands.permissions.fetch({ command })`, `.set({ command, token, permissions })`, `.add(...)`, `.remove({ command, token, users, roles, channels })`; types `ApplicationCommandPermissionType.Role | User | Channel`; event `Events.ApplicationCommandPermissionsUpdate`. The `token` is the admin's Bearer token.
- discord.py: `await app_command.fetch_permissions(guild)` (returns `GuildAppCommandPermissions`) and the `on_raw_app_command_permissions_update` event. There is no public method to edit them; call the REST route with the Bearer token yourself.

## Precedence (Permissions v2)

From the change log entry announcing Permissions v2 (2022-11-17): app-level overwrites (the entry keyed by the application ID) are the **base** and work **together with** `default_member_permissions`, so granting a role access to the app does not bypass a command's default permissions. **Command-level** overwrites override both the app level and `default_member_permissions` for that command. Without a command-level entry for the context, the app-level entry applies.

## Typical designs

- **Moderation command**: `default_member_permissions` = the permission the action needs (for example `MODERATE_MEMBERS` for `/timeout`), plus a runtime check of both the member and the bot, plus role hierarchy checks (`computing-permissions.md`).
- **Admin-only setup command**: `default_member_permissions = "0"`, and let server admins grant it to a role in Integrations.
- **"Let admins configure who can use my commands from my dashboard"**: run an authorization code grant with `applications.commands.permissions.update` for the admin, then PUT. Store nothing longer than needed; the token belongs to the admin (R14).
