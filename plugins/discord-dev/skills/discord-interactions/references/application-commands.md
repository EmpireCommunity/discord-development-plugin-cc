> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Application commands: structure, options, limits

Source unless noted: https://docs.discord.com/developers/interactions/application-commands. Limits are **as of 2026-12**; fetch the live page (append `.md`) before relying on an exact number.

## Command types

| Name | Value | Where it appears | Options | Description |
|---|---|---|---|---|
| `CHAT_INPUT` | 1 | Typing `/` | yes | required, 1-100 chars |
| `USER` | 2 | User context menu, under Apps | no | not allowed on create (returned as `""`) |
| `MESSAGE` | 3 | Message context menu, under Apps | no | not allowed on create (returned as `""`) |
| `PRIMARY_ENTRY_POINT` | 4 | App Launcher, launches an Activity | no | required |

Entry Point commands are for Activities (`handler`: 1 `APP_HANDLER`, 2 `DISCORD_LAUNCH_ACTIVITY`); see the `discord-activities` skill (planned) or https://docs.discord.com/developers/activities/overview.

## Command fields (paraphrased)

| Field | Notes |
|---|---|
| `name` | 1-32 chars. For `CHAT_INPUT` names and all option names: must match the docs' unicode regex (letters, digits, `-`, `_`, some scripts), and must use the lowercase form of any cased letter. `USER`/`MESSAGE` names may be mixed case and contain spaces. |
| `name_localizations`, `description_localizations` | Locale-keyed dictionaries; same constraints as the base field. |
| `description` | 1-100 chars for `CHAT_INPUT` and `PRIMARY_ENTRY_POINT`. |
| `options` | `CHAT_INPUT` only, max 25. |
| `default_member_permissions` | Permission bitfield as a **string**. `"0"` = nobody but admins (unless overridden). `null` = everyone. |
| `contexts` | List of interaction context types (0 `GUILD`, 1 `BOT_DM`, 2 `PRIVATE_CHANNEL`). Global commands only. |
| `integration_types` | List of installation contexts (0 `GUILD_INSTALL`, 1 `USER_INSTALL`). Global commands only. Defaults to the app's configured contexts. |
| `nsfw` | Age-restricted command. Apps with discovery enabled cannot have age-restricted commands. |
| `dm_permission` | **Deprecated**; use `contexts`. |
| `default_permission` | Slated for deprecation; use `default_member_permissions` and `contexts`. |
| `version` | Auto-incremented by Discord. |

## Option types

| Name | Value | Notes |
|---|---|---|
| `SUB_COMMAND` | 1 | Holds parameter options |
| `SUB_COMMAND_GROUP` | 2 | Holds subcommands |
| `STRING` | 3 | `min_length`/`max_length` (0-6000 / 1-6000); `choices`; `autocomplete` |
| `INTEGER` | 4 | Range -2^53+1 to 2^53-1; `min_value`/`max_value`; `choices`; `autocomplete` |
| `BOOLEAN` | 5 | |
| `USER` | 6 | Resolved user (and member in guilds) |
| `CHANNEL` | 7 | All channel types and categories; restrict with `channel_types` |
| `ROLE` | 8 | |
| `MENTIONABLE` | 9 | Users and roles |
| `NUMBER` | 10 | Double between -2^53 and 2^53; `min_value`/`max_value`; `choices`; `autocomplete` |
| `ATTACHMENT` | 11 | `file_types`: up to 10 of `image`, `video`, `audio` or dot-prefixed extensions (added in the 2026-08-05 changelog; extension match only, not content inspection) |

Option rules:
- `name` 1-32 chars, unique within its array; `description` 1-100 chars.
- **Required options must come before optional ones.**
- `choices`: max 25; choice `name` 1-100 chars; string `value` up to 100 chars. With choices, users can only pick listed values.
- `autocomplete` cannot be set together with `choices`, and autocomplete values are **not** restricted to the suggestions.
- Subcommands and groups: nesting is command → group → subcommand at most. A command that has subcommands cannot be invoked by its base name. Subcommands count toward the 25-option limit of their parent.
- `STRING` options accept multiline input as of the 2026-09-11 changelog entry.

## Size and count limits

| Limit | Value | Source |
|---|---|---|
| Global `CHAT_INPUT` commands | 100 | application-commands, "Registering a Command" |
| Global `USER` commands | 15 (raised from 5 on 2026-03-03) | same, plus change-log 2026-03-03 |
| Global `MESSAGE` commands | 15 (raised from 5 on 2026-03-03) | same |
| Global `PRIMARY_ENTRY_POINT` | 1 (no guild Entry Point commands) | same |
| Guild commands per type | Same counts per guild (except Entry Point) | same |
| Command creates | **200 per day per guild** | same (Danger callout) |
| Combined chars per slash command | 8000 (name, description and values of the command, options and choices; only the longest localization of each field counts) | "Slash Commands" warning |
| Options per command or subcommand | 25 | command and option structure |
| Choices per option, autocomplete results | 25 | option structure; receiving-and-responding autocomplete |
| Command permission overwrites | 100 per command per guild | "Edit Application Command Permissions" |

Name uniqueness: per application, per command type, per scope. You may have a global and a guild `CHAT_INPUT` command with the same name (users then see both), and a `CHAT_INPUT` and a `USER` command with the same name.

## Permissions model

1. **`default_member_permissions`** on the command sets who can use it by default. It is a bitfield string (for example `String(PermissionFlagsBits.ManageGuild)` in discord.js, `@app_commands.default_permissions(manage_guild=True)` in discord.py).
2. **Server admins** can override per user, role or channel in Server Settings → Integrations. These overwrites apply to threads through their parent channel. Users without access do not see the command; Administrator can use every command.
3. **Apps editing overwrites** must use `PUT .../commands/{command.id}/permissions` with an OAuth2 **Bearer** token that has `applications.commands.permissions.update`, acting for a user who has Manage Guild and Manage Roles and can run the command. Bot tokens are rejected. The batch permissions endpoint is disabled.
4. `contexts` and `integration_types` do not affect these permissions; they control where a command is offered.
5. Deleting or renaming a command permanently deletes its permission overwrites.

Always re-check permissions at runtime (`interaction.memberPermissions` in discord.js, `interaction.permissions` in discord.py, `app_permissions` for the bot) because defaults can be overridden.

## Localization

- Localize command, subcommand, option and choice names and descriptions via `*_localizations` dictionaries keyed by locale (see https://docs.discord.com/developers/reference#locales).
- Partial localization is fine; missing locales show the default. Values identical to the default are ignored.
- Localized option names must not collide with any default option name or other names in that locale on the same command.
- Interactions always carry the **default** names. Use `interaction.locale` to localize the response.
- Built-in fallbacks: `en-US` ↔ `en-GB`, `es-419` → `es-ES`. Put your default text under its own locale key too, or users may see the fallback.
- `GET` on all commands returns `name_localized`/`description_localized` for the requester's locale unless `?with_localizations=true`.
- discord.js: `setNameLocalizations`, `setDescriptionLocalizations`, or `setNameLocalization(locale, value)`. discord.py: wrap strings in `app_commands.locale_str` and register an `app_commands.Translator` with `await tree.set_translator(...)` before syncing.
