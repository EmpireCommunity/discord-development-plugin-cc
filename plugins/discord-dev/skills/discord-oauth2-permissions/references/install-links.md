> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (with discord-api-types 0.38.62), discord.py@2.8.0a (65232c3).

# Install links, installation contexts and Default Install Settings

Sources: https://docs.discord.com/developers/resources/application (Application Object, Application Integration Types, Install Params Object, Installation Context, Install Links, Edit Current Application), https://docs.discord.com/developers/topics/oauth2 (Bot Authorization Flow, `integration_type`), https://docs.discord.com/developers/interactions/application-commands (Authorizing Your Application, Contexts). Library helpers from `discord.js/src/client/Client.js` (`generateInvite`) and `discord/utils.py` (`oauth_url`).

## Installation contexts (`integration_types`)

| Context | ID | Who installs | What the app gets |
|---|---|---|---|
| `GUILD_INSTALL` | 0 | A member with `MANAGE_GUILD` | Visible to all members; scopes and bot permissions chosen at install |
| `USER_INSTALL` | 1 | Any user, for themselves | Visible only to that user, in every server, DM and group DM; **no bot permissions**, bound by the user's own permissions in each place |

- New apps support only guild install. Enable user install on the portal's **Installation** page (**Installation Contexts**).
- After enabling a new context, update each command's `integration_types` / `contexts` too (see the `discord-interactions` skill).
- A user-installed app answering in a channel where the user cannot send messages may only respond ephemerally. If the server turned off `USE_EXTERNAL_APPS` for the user, responses of apps not also installed in that server become ephemeral.

## Install link types (Installation page → Install Link)

| Type | URL | Notes |
|---|---|---|
| **Discord Provided Link** (recommended) | `https://discord.com/oauth2/authorize?client_id=<APP_ID>` | No scopes or permissions in the URL; Discord applies the **Default Install Settings** per context and lets the user pick guild or user install if both are enabled. Limited to the `applications.commands` and `bot` scopes. |
| **Custom URL** | Anything, usually a full `/oauth2/authorize` URL with `scope`, `permissions`, `integration_type` | Use when you need other scopes, a redirect, or a landing page first |
| **None** | n/a | No "Add App" button on the app profile, and the app is **not eligible for the App Directory** |

The install link is what the "Add App" button uses. It is separate from a sign-in OAuth2 flow: user scopes like `identify` or `role_connections.write` still need an authorization code grant (`oauth2.md`).

## Default Install Settings

Shown on the Installation page when the Discord Provided Link is selected. One entry per context:

```json
"integration_types_config": {
  "0": { "oauth2_install_params": { "scopes": ["applications.commands", "bot"], "permissions": "2048" } },
  "1": { "oauth2_install_params": { "scopes": ["applications.commands"], "permissions": "0" } }
}
```

- `permissions` is a decimal string (`"2048"` = `SEND_MESSAGES`). It becomes the bot's **managed role** permissions in the guild.
- User install takes only `applications.commands`; permissions there are meaningless (`"0"`).
- The older single `install_params` object (`scopes`, `permissions`) still exists on the application object for the in-app authorization link.

### Set them by API (no portal UI automation, see CLAUDE.md rule 9)

`PATCH /applications/@me` with the bot token (all fields optional). Relevant fields: `install_params`, `integration_types_config`, `custom_install_url`, `role_connections_verification_url`. Read the current state with `GET /applications/@me`.
- discord.js 14.28: `client.application.edit({ installParams, customInstallURL, roleConnectionsVerificationURL })`. It has **no** `integrationTypesConfig` option; send `integration_types_config` with `client.rest.patch(Routes.currentApplication(), { body })`.
- discord.py (2.4+): `await (await client.application_info()).edit(...)` with `install_params_scopes`, `install_params_permissions`, `guild_install_scopes`, `guild_install_permissions`, `user_install_scopes`, `user_install_permissions`, `custom_install_url`, `role_connections_verification_url`.

Edit Current Application documents no field for enabling or disabling an installation context itself; the docs describe changing contexts on the Installation page.

## Building an install URL by hand

```
https://discord.com/oauth2/authorize
  ?client_id=<APP_ID>
  &scope=bot%20applications.commands
  &permissions=<decimal string>
  &integration_type=0
  [&guild_id=<ID>&disable_guild_select=true]
```

- Guild install with a bot: `scope=bot applications.commands`, `integration_type=0`, `permissions=<minimal set>` (R3).
- Command-only app (HTTP interactions, no bot user): `scope=applications.commands`, no `permissions`.
- User install: `scope=applications.commands&integration_type=1`, no `permissions`.
- Specifying `scope`, `integration_type` or `redirect_uri` overrides the Default Install Settings.
- Adding any scope besides `bot` and `applications.commands` turns it into a full authorization code grant (`response_type=code`, `redirect_uri`, `state`), see `oauth2.md`.

## Library helpers

| | discord.js 14.28 `client.generateInvite(options)` | discord.py `discord.utils.oauth_url(client_id, ...)` |
|---|---|---|
| Scopes | `scopes: OAuth2Scopes[]`, **required**, must include `bot` or `applications.commands`; throws if `permissions` is given without `bot` | `scopes=`, default `('bot', 'applications.commands')`; pass `None` to omit `scope` |
| Permissions | `permissions: PermissionResolvable` | `permissions=discord.Permissions(...)` |
| Guild | `guild`, `disableGuildSelect` | `guild=`, `disable_guild_select=` |
| Redirect / state | not supported | `redirect_uri=` (also adds `response_type=code`), `state=` |
| `integration_type` | **not supported**: append `&integration_type=1` yourself | **not supported**: append it yourself |
| Needs | a ready client (`client.application` set) | only the application ID |

For user-install links and anything unusual, build the URL with `URLSearchParams` / `urllib.parse.urlencode`, or point users at the Discord Provided Link.
