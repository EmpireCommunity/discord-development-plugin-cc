> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Interaction object

Source: https://docs.discord.com/developers/interactions/receiving-and-responding (section "Interaction Object"). This is a paraphrased summary. Fetch the live page (append `.md`) for the authoritative field list.

## Key fields

| Field | Notes |
|---|---|
| `id` | Interaction snowflake. Used in the callback URL. |
| `application_id` | Your app's ID. Used in follow-up and `@original` URLs. |
| `type` | Interaction type (table below). |
| `data` | Type-specific payload. Present for every type except PING. |
| `guild_id`, `guild` (partial) | Set when invoked in a server. |
| `channel_id`, `channel` (partial) | Where it was invoked. |
| `member` | Invoker as a guild member (includes `permissions`). Sent **in guilds**. |
| `user` | Invoker as a user. Sent **in DMs**. Read the user from `member.user ?? user`. |
| `token` | Continuation token: initial response within 3 s, then valid 15 min. |
| `version` | Always `1`. |
| `message` | For component interactions (and modals opened from components), the message the component is on. |
| `app_permissions` | Bitfield string of what your app can do in this location. Use it instead of fetching permissions. |
| `locale` | Invoker's client language. Present on every type except PING. Use it to localize responses. |
| `guild_locale` | Server's preferred locale (guild only). |
| `entitlements` | Entitlements for monetized apps. |
| `authorizing_integration_owners` | Map of installation context to owner ID (see below). |
| `context` | Interaction context type where it was triggered (0, 1 or 2). |
| `attachment_size_limit` | Max attachment size in bytes for responses in this context. Added in the 2025-04-03 changelog; can exceed the default when boosts or Nitro apply. |

## Interaction types

| Name | Value | `data` shape |
|---|---|---|
| `PING` | 1 | none (HTTP endpoint only) |
| `APPLICATION_COMMAND` | 2 | application command data |
| `MESSAGE_COMPONENT` | 3 | `custom_id`, `component_type`, `values?`, `resolved?` |
| `APPLICATION_COMMAND_AUTOCOMPLETE` | 4 | application command data, possibly partial |
| `MODAL_SUBMIT` | 5 | `custom_id`, `components` (submitted values), `resolved?` |

## Interaction context types

| Name | Value | Meaning |
|---|---|---|
| `GUILD` | 0 | Inside a server |
| `BOT_DM` | 1 | DM with the app's bot user |
| `PRIVATE_CHANNEL` | 2 | Group DMs and DMs other than with the bot. Only meaningful for user-installed commands. |

discord.js: `InteractionContextType.Guild | BotDM | PrivateChannel` (from `discord-api-types`, re-exported by `discord.js`). discord.py: `@app_commands.allowed_contexts(guilds=..., dms=..., private_channels=...)`.

## `authorizing_integration_owners`

Keys are application integration types as strings: `"0"` (`GUILD_INSTALL`) and `"1"` (`USER_INSTALL`). A key appears only when the app is installed in that context, the interaction is allowed in this location for that installation, and (for commands) the command supports that installation context.

- `"0"`: the guild ID, or `"0"` when the interaction came from the DM with the bot.
- `"1"`: the ID of the user who installed the app.

This tells you **who authorized** the app, which is not necessarily the user who clicked. For example, anyone who can see a message from a user-installed app can click its button. discord.py exposes `interaction.is_guild_integration()` and `interaction.is_user_integration()`.

## Application command data (types 2 and 4)

`id`, `name`, `type` (1 chat input, 2 user, 3 message, 4 primary entry point), `options?`, `resolved?`, `guild_id?` (set if the command is guild-scoped), `target_id?` (user or message targeted by a context menu command).

Options are nested: a subcommand group option contains subcommand options, which contain parameter options. Each parameter has `name`, `type` and `value`; in autocomplete, the option being typed has `focused: true`. `value` and nested `options` never appear together.

## Resolved data

Maps of snowflake to object for `users`, `members` (partial: no `user`, `deaf`, `mute`), `roles`, `channels` (partial), `messages` (partial) and `attachments`. When a member is resolved, the matching user is too. As of the 2026-07-16 changelog, resolved channels include `app_permissions` when the bot is in the guild.

Message component and modal submit data structures are in the `discord-components` skill.

## Library mapping

| Concept | discord.js 14.28 | discord.py 2.x |
|---|---|---|
| Type guards | `isChatInputCommand()`, `isAutocomplete()`, `isUserContextMenuCommand()`, `isMessageContextMenuCommand()`, `isButton()`, `isStringSelectMenu()`, `isModalSubmit()`, `isRepliable()` | `interaction.type` (`discord.InteractionType`) or decorators that route for you |
| Invoker | `interaction.user`, `interaction.member` | `interaction.user` |
| Locale | `interaction.locale`, `interaction.guildLocale` | `interaction.locale`, `interaction.guild_locale` |
| App permissions | `interaction.appPermissions` | `interaction.app_permissions` |
| Already responded? | `interaction.deferred`, `interaction.replied` | `interaction.response.is_done()` |
| Expired? | none built in; track the 15 min window | `interaction.is_expired()` |
