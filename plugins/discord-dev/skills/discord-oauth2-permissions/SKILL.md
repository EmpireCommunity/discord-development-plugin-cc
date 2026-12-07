---
name: discord-oauth2-permissions
description: Use when the user works with Discord permissions or OAuth2 in discord.js, discord.py or HTTP, covering permission bitfields and overwrites, effective permissions in a channel or thread ("can this member send messages here", permissionsFor, permissions_for, app_permissions, the Get Channel Member Permissions endpoint for HTTP-only apps), timeouts and role hierarchy (50013 Missing Permissions, 50001 Missing Access, "bot can't kick or assign a role"), who can use a command (default_member_permissions, per-guild command permissions), invite and install links ("add my bot to a server", integration_type, Default Install Settings, generateInvite, oauth_url), "Sign in with Discord" and OAuth2 grants (code grant with state and PKCE, refresh, revoke, redirect_uri mismatch, invalid_grant), scopes (identify, guilds, role_connections.write), Linked Roles and Teams. Not for command registration or contexts (discord-interactions), token leaks (discord-security-compliance) or Activity auth (discord-activities).
---

# Discord permissions and OAuth2

## Mental model

**Permissions** are one big integer per role and per overwrite, one bit per right, sent as a **decimal string** (`"2112"`). Bits already go up to `1 << 52`, so always parse with `BigInt` / Python `int`, never a JS `number`. A member's rights in a channel are computed, never stored:

```
owner → everything
base  = @everyone | all member roles          (role positions do not matter)
ADMINISTRATOR in base → everything, overwrites skipped
channel: @everyone overwrite → all member-role overwrites aggregated → member overwrite   (deny, then allow, at each step)
then implicit rules (no VIEW_CHANNEL → nothing; no SEND_MESSAGES → no embeds/files/@everyone; voice needs CONNECT)
then timeout (only VIEW_CHANNEL + READ_MESSAGE_HISTORY survive; owner and admins exempt)
threads: parent's overwrites, SEND_MESSAGES_IN_THREADS instead of SEND_MESSAGES
```

Role **position** matters only for *acting on* others. Per the docs, a bot can kick, ban and rename only members whose highest role is **below its own highest role**, and can assign, edit or reorder only **roles** below its highest role. discord.js also treats timeouts this way and never lets the bot act on the owner (`member.manageable` / `moderatable`).

**OAuth2** has two separate purposes on Discord:
- **Installing** the app (bot authorization flow / install link): `scope=bot applications.commands`, a `permissions` bitfield that becomes the bot's managed role, and `integration_type` (0 = guild, 1 = user install). No token comes back.
- **Acting for a user** (authorization code grant): user scopes such as `identify`, `guilds`, `guilds.join`, `role_connections.write`; Discord returns a Bearer access token and refresh token to your **server**.

A bot token (`Authorization: Bot ...`) and a user Bearer token (`Authorization: Bearer ...`) are not interchangeable; each endpoint needs one or the other.

## Decision guide

| Need | Do |
|---|---|
| Check the bot can act **in the channel of an interaction** | Read `app_permissions` (discord.js `interaction.appPermissions`, discord.py `interaction.app_permissions`). Discord computed it, overwrites and user-install limits included; the docs do not say whether implicit rules are applied, so also require `VIEW_CHANNEL` and the right "send" flag |
| Check the bot in **another** channel | discord.py `channel.permissions_for(guild.me)` (implicit rules and timeouts included; voice edge cases differ, see the reference). discord.js `channel.permissionsFor(me)` **plus** the implicit and timeout rules it does not apply (`examples/js/effective-permissions.ts`). For a channel option, the resolved channel's `app_permissions` excludes implicit rules: apply them yourself |
| Check the **invoking member** | Here: `interaction.memberPermissions` / `interaction.permissions` (overwrites included). In a **target** channel (anything that acts elsewhere on the user's behalf): `target.permissionsFor(member)` / `target.permissions_for(member)`, so the bot is never a proxy into channels the user cannot use. For non-bot members the REST route `GET /channels/{id}/permissions/member/{user id}` (2026-10-30) also works |
| Compute for arbitrary member + channel from raw data | The algorithm in `references/computing-permissions.md`; reference code in both examples |
| Hide a command from non-moderators | `default_member_permissions` at registration (bot token); still re-check at runtime |
| Change who can use a command in one guild from your app | Per-guild command permissions `PUT`: **Bearer token** of a guild admin with `applications.commands.permissions.update`; bot tokens are rejected |
| Let people add the bot | Discord Provided Link + Default Install Settings (Installation page or `PATCH /applications/@me`), or a hand-built URL |
| Bot that joins voice | Add `CONNECT` and `SPEAK` (plus `VIEW_CHANNEL`) to the install permissions, and `MUTE_MEMBERS` if it must unsuppress itself on a Stage; check them at runtime. Voice details: the `discord-voice` skill |
| User-installable app link | `scope=applications.commands&integration_type=1`, no `permissions` |
| Sign in with Discord / read guilds / add user to a guild | Authorization code grant with `state` + PKCE, exchange on the server |
| Native or game client without a backend | Authorization code + PKCE with **Public Client** enabled; no client secret in the client |
| Linked Roles | Register metadata with the bot token; verification URL runs the code grant with `role_connections.write`; write values with the user's Bearer token |
| Manage the app's own commands with a Bearer token | Client credentials grant, scope `applications.commands.update` |
| Owner-only commands for a team-owned app | Read `application.owner` / `app.team` and decide which team roles count (`references/teams.md`) |

## Workflow

### Permissions in bot code
1. **List the permissions each code path needs** from the endpoint docs (for example pinning needs `PIN_MESSAGES` since 2026-02-23, not `MANAGE_MESSAGES`). Request exactly those in the install link (R3). Full table with bit values and library names: `references/permission-flags.md`.
2. **Before acting**, check the bot's permissions in the target channel (decision guide above), the **invoker's** permissions in that same channel when the bot acts there for them, and, for moderation, the role hierarchy: discord.js `member.moderatable`, `kickable`, `bannable`, `manageable`, `role.comparePositionTo()`; discord.py `member.top_role < guild.me.top_role`. Refuse with a clear message that names the missing permission.
3. **Re-check the invoker** for sensitive commands even when `default_member_permissions` is set; admins can override command permissions per guild.
4. **Catch 50013 and 50001** around the call and report them (R11); never retry them (R7).
5. For timeouts: `communication_disabled_until` at most 28 days ahead; the owner and administrators cannot be timed out (403).

Examples: `examples/js/effective-permissions.ts` and `examples/py/effective_permissions.py` (pure algorithm, `/announce` checking both the bot and the invoker in the target channel, `/timeout` with member, bot and hierarchy checks, error handling).

### Install links
1. Enable the installation contexts you support (Installation page).
2. Pick **Discord Provided Link** and fill Default Install Settings per context (guild: `bot` + `applications.commands` + minimal permissions; user: `applications.commands` only), or set `integration_types_config` through `PATCH /applications/@me`.
3. For a custom link: `https://discord.com/oauth2/authorize?client_id=…&scope=bot%20applications.commands&permissions=<decimal>&integration_type=0`. discord.js `generateInvite()` and discord.py `oauth_url()` **cannot set `integration_type`**; append it. Details: `references/install-links.md`.

### OAuth2 authorization code grant
1. `/login`: create a random `state` and PKCE `code_verifier`, store both server-side under an opaque session ID kept in an `HttpOnly; Secure; SameSite=Lax` cookie, redirect to `https://discord.com/oauth2/authorize` with `response_type=code`, `client_id`, `scope`, `redirect_uri`, `state`, `code_challenge`, `code_challenge_method=S256`.
2. `/callback`: stop on `error`; require `state` to match (constant-time compare, single use); check `iss` is `https://discord.com` (sent on every authorization response since 2026-10-14; essential with several providers).
3. Exchange on the server: `POST https://discord.com/api/v10/oauth2/token`, **form-encoded** (JSON is rejected), `grant_type=authorization_code`, `code`, the same `redirect_uri`, `code_verifier`, client authentication via HTTP Basic.
4. Use `access_token` as `Authorization: Bearer`; store the `refresh_token` encrypted; refresh before `expires_in` and keep the new refresh token; revoke on unlink (revoking one token kills the whole authorization).

Example: `examples/js/oauth2-server.ts` (Node `http`, no framework, state + PKCE + `iss`, `/users/@me`, Linked Roles write, refresh, unlink with revoke). Grants, scopes and parameters: `references/oauth2.md`.

### Linked Roles
1. Register up to 5 metadata records once: `examples/js/register-role-metadata.ts` or `examples/py/register_role_metadata.py`.
2. Set the **Linked Roles Verification URL** to the route that starts your code grant (`identify role_connections.write`).
3. After the exchange, `PUT /users/@me/applications/{app id}/role-connection` with stringified values, using the user's token. Details: `references/linked-roles.md`.

## Rules

R-numbers refer to the development rules in the `discord-app-architecture` skill.

- **Least privilege (R3).** Never request `ADMINISTRATOR` or "all permissions" as a shortcut; user installs take no permissions. Request only needed scopes; partner-only scopes (`identify.premium`, `dm_channels.read`, `voice`, most `rpc.*`) fail without approval.
- **Strings and big integers.** Send permission values as decimal strings; parse with `BigInt()` / `int()`; build masks from `PermissionFlagsBits` / `discord.Permissions`, not literals.
- **Runtime checks (R11)** for the bot and, for moderation, the invoker and the role hierarchy. Handle 50013/50001.
- **Do not compute permissions for channels the bot cannot see.** Since 2026-11-16 such channels arrive with `name` `___hidden___`, the `CHANNEL_OBFUSCATED` flag (`1 << 17`) and a fake overwrite list. Check the flag, never the name.
- **OAuth2 safety (R19):** authorization code grant, per-request `state` bound to the session, PKCE (S256), code exchange and client secret on the server only, no implicit grant in production, tokens never logged (R1).
- **`redirect_uri` must exactly match** a registered redirect (trailing slash included) and be identical in the authorize URL and the token request.
- **Command permissions PUT replaces** the whole list for that command and requires a Bearer token; renaming or deleting a command permanently drops its overwrites.
- **Respect installation contexts (R18):** user-installed apps act with the user's permissions; responses become ephemeral where the user cannot post or where `USE_EXTERNAL_APPS` is off.
- **Check volatile facts (R17).** New permission bits and scope rules arrive through the change log; fetch the live page before hard-coding lists.

## Pitfalls and troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| 50013 although the role has the permission | A channel overwrite denies it; implicit denial (no `VIEW_CHANNEL`, no `SEND_MESSAGES`); thread needs `SEND_MESSAGES_IN_THREADS`; the bot is timed out | Compute in that channel, not at guild level; check `app_permissions` |
| 50013 on kick, ban, timeout or nickname | Target's highest role is at or above the bot's, target is the owner, or (timeout) target is an admin | Move the bot role higher in Server Settings → Roles; check `moderatable`/`top_role` first |
| 50013 on assigning or editing a role | The **role** is at or above the bot's highest role, or the bot lacks `MANAGE_ROLES`; editing a role cannot grant permissions the bot lacks | Move the bot role above that role; compare `role.position` / `role.comparePositionTo()` first |
| 50001 Missing access | Bot cannot see the channel (`VIEW_CHANNEL`) or is not in the guild | Ask an admin to grant access; detect `CHANNEL_OBFUSCATED` |
| Pinning stopped working in 2026 | `PIN_MESSAGES` is required since 2026-02-23 | Add `PIN_MESSAGES` to the install permissions and ask existing guilds to grant it |
| Permission math wrong for high bits in JS | JS bitwise operators on `number` truncate to 32 bits (`1 << 40 === 256`, `x & (1 << 31)` is negative) | `BigInt(string)` and `1n << 40n`; discord.js `PermissionsBitField` |
| discord.js `permissionsFor` says yes, API says no | discord.js skips implicit permissions and timeouts | Apply them (example) or use `appPermissions` / the REST endpoint |
| Slash command invisible to some members | `default_member_permissions` or a guild command-permission overwrite | Test as admin; read `GET .../commands/permissions` |
| `PUT .../commands/{id}/permissions` returns an error | Used a bot token, missing scope, or the authorizing user lacks `MANAGE_GUILD` + `MANAGE_ROLES` | Authorization code grant from a guild admin with `applications.commands.permissions.update` |
| Code exchange fails (standard OAuth2 error `invalid_grant`) | Code reused or expired, `redirect_uri` differs from the authorize request, or `code_verifier` missing/wrong | One exchange per code, same `redirect_uri`, send the stored verifier |
| Consent screen reports an invalid `redirect_uri` | URI not registered exactly (scheme, host, path, trailing slash) | Add it under OAuth2 → Redirects |
| Token or revoke request rejected | Body sent as JSON, or no client authentication | Send `application/x-www-form-urlencoded` with HTTP Basic client auth |
| `generateInvite` throws about scopes | `scopes` missing, or `permissions` given without `bot` | Pass `scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands]` |
| Install link ignores the user-install option | No `integration_type=1`, or user install not enabled on the Installation page | Enable the context; append `integration_type=1` |
| `scope` in the token response lacks `bot` | Expected: `bot` is not an access-token scope | Nothing to fix |
| `premium_type` always 0 | Since 2026-05-05 it needs the partner-only `identify.premium` scope | Do not rely on it |
| Linked role never granted | Metadata not registered, keys differ, values not strings, or token lacks `role_connections.write` | Re-register; `PUT` stringified values with the user's token |
| Client credentials token missing scopes | Team-owned apps only get `identify` and `applications.commands.update` | Use another grant |

## References

- `references/permission-flags.md`: every flag with bit, decimal value, discord.js and discord.py names, channel applicability, 2FA marker, the 2026 permission splits and common bundles. Read when choosing or decoding permissions.
- `references/computing-permissions.md`: the full algorithm, implicit rules, threads, timeouts, role hierarchy, API sources of computed permissions (including the 2026-10-30 endpoints), library helper gaps, channel obfuscation, error codes. Read when a check disagrees with the API.
- `references/oauth2.md`: endpoints, client authentication methods, every grant, PKCE and public clients, refresh and revoke, bot and webhook flows, the full scope table. Read before building any OAuth2 flow.
- `references/install-links.md`: installation contexts, install link types, Default Install Settings and `integration_types_config`, hand-built URLs, `generateInvite`/`oauth_url` limits. Read when setting up how the app is added.
- `references/command-permissions.md`: `default_member_permissions`, per-guild command permission routes, Bearer requirements, constants, precedence. Read when controlling who can use commands.
- `references/linked-roles.md`: metadata types and limits, registration, user role connections, implementation checklist. Read when building Linked Roles.
- `references/teams.md`: team roles, limits, owner checks in code. Read for team-owned apps.

## Official docs

Append `.md` to any URL for markdown (for example `https://docs.discord.com/developers/topics/permissions.md`); `https://docs.discord.com/llms.txt` indexes every page. **Fetch the live page** before relying on the full flag list, scope list or limits.

- https://docs.discord.com/developers/topics/permissions
- https://docs.discord.com/developers/topics/oauth2
- https://docs.discord.com/developers/platform/oauth2-and-permissions
- https://docs.discord.com/developers/resources/application (installation contexts, install links, Edit Current Application)
- https://docs.discord.com/developers/interactions/application-commands#permissions
- https://docs.discord.com/developers/resources/application-role-connection-metadata
- https://docs.discord.com/developers/tutorials/configuring-app-metadata-for-linked-roles
- https://docs.discord.com/developers/topics/teams
- https://docs.discord.com/developers/resources/channel#get-channel-member-permissions
- https://docs.discord.com/developers/resources/guild#get-guild-member-permissions
- https://docs.discord.com/developers/change-log
