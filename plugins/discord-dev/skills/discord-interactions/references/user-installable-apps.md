> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# User-installable apps: installation and interaction contexts

Sources: https://docs.discord.com/developers/resources/application (sections "Installation Context", "Install Links"), https://docs.discord.com/developers/interactions/application-commands#contexts, https://docs.discord.com/developers/tutorials/developing-a-user-installable-app, https://docs.discord.com/developers/interactions/receiving-and-responding. Paraphrased.

## Two independent axes

| Axis | Field | Values | Question it answers |
|---|---|---|---|
| Installation context | `integration_types` (on the command); "Installation Contexts" (on the app) | `GUILD_INSTALL` = 0, `USER_INSTALL` = 1 | *Who installed the app* for this command to exist? |
| Interaction context | `contexts` (on the command); `context` (on the interaction) | `GUILD` = 0, `BOT_DM` = 1, `PRIVATE_CHANNEL` = 2 | *Where* can it be used? |

- Both fields apply **only to global commands**. Guild commands do not support `BOT_DM`.
- `PRIVATE_CHANNEL` (group DMs and DMs with other people) only makes sense when `integration_types` includes `USER_INSTALL`.
- A command's `integration_types` may only include contexts the app supports. `integration_types` defaults to the app's configured contexts.
- Contexts do not change command permissions (`default_member_permissions` and server overwrites).

## App-level setup (Developer Portal → Installation)

1. **Installation Contexts:** tick *User Install* and/or *Guild Install*. New apps support guild install only.
2. **Install Link:** "Discord Provided Link" (recommended; limited to the `applications.commands` and `bot` scopes) or a custom URL.
3. **Default Install Settings:** for user install, the `applications.commands` scope; for guild install, `applications.commands` plus `bot` and the minimal bot permissions.
4. After enabling a new installation context, **update existing commands** (`integration_types`, `contexts`) and redeploy, or they stay unavailable there.

The application object exposes this as `integration_types_config` (per-context `oauth2_install_params`).

## Behavior of user-installed apps

- Visible only to the user who installed them, but across all their servers, DMs and group DMs.
- They act with the **invoking user's** permissions in that place. If the user cannot send messages there, the app can only answer ephemerally.
- Apps installed only to a user cannot take actions in a server: there is no bot member there, so plan on working from the interaction payload (`app_permissions`, resolved data) rather than bot-token API calls against that guild.
- **Follow-up limit:** max 5 follow-ups per interaction when `authorizing_integration_owners` has only `USER_INSTALL`.
- Messages sent by the app can be seen and clicked by people who did not install it. In component handlers, compare `interaction.user` (clicker) with `authorizing_integration_owners["1"]` (installer) and with the message's `interaction_metadata` (original invoker).

## Choosing values (patterns from the tutorial)

| Command purpose | `integration_types` | `contexts` |
|---|---|---|
| Server feature (leaderboard, moderation) | `[GUILD_INSTALL]` | `[GUILD]` |
| Utility usable anywhere (lookup, wiki) | `[GUILD_INSTALL, USER_INSTALL]` | `[GUILD, BOT_DM, PRIVATE_CHANNEL]` |
| Personal data (profile) | `[USER_INSTALL]` | `[GUILD, BOT_DM, PRIVATE_CHANNEL]` |
| Account linking (sensitive) | `[USER_INSTALL]` | `[BOT_DM]` |

Respond **ephemerally** when the context is not `BOT_DM` and the content is personal; offer a "share" button if the user wants it public.

## Library syntax

**discord.js 14.28** (builders; enums from `discord-api-types`, re-exported by `discord.js`):
```ts
new SlashCommandBuilder()
  .setName('profile').setDescription('Show your profile')
  .setIntegrationTypes(ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel);
```
Interaction side: `interaction.context`, `interaction.authorizingIntegrationOwners`.

**discord.py 2.x** decorators:
```py
@app_commands.command()
@app_commands.allowed_installs(guilds=False, users=True)
@app_commands.allowed_contexts(guilds=True, dms=True, private_channels=True)
async def profile(interaction: discord.Interaction): ...
```
Shortcuts: `@app_commands.user_install`, `@app_commands.guild_install`, `@app_commands.guild_only`, `@app_commands.dm_only`, `@app_commands.private_channel_only`. Interaction side: `interaction.context`, `interaction.is_user_integration()`, `interaction.is_guild_integration()`. Per the discord.py docstrings, these decorators are ignored on subcommands (a Discord limitation): `guild_only`, `dm_only`, `private_channel_only`, `allowed_contexts`, `allowed_installs`, `guild_install`, `user_install` and `default_permissions`. Set them on the group or top-level command.

## Troubleshooting

- *Command missing in DMs with other users:* `contexts` lacks `PRIVATE_CHANNEL` or `integration_types` lacks `USER_INSTALL`, or the user did not install the app to their account ("Add to my apps").
- *Command missing in a server the user is in:* the app is user-installable but the command is `[GUILD_INSTALL]` only, or the server's admins restricted it.
- *Non-ephemeral reply fails in someone else's server:* the invoking user lacks Send Messages there; reply ephemerally.
