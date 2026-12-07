> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (with discord-api-types 0.38.62), discord.py@2.8.0a (65232c3).

# OAuth2 grants, tokens and scopes

Sources: https://docs.discord.com/developers/topics/oauth2 (all sections), https://docs.discord.com/developers/platform/oauth2-and-permissions, https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-on-web (redirect allowlist, `error` on callback), https://docs.discord.com/developers/resources/user (Get Current User, Get Current User Guilds, Get Current User Guild Member), change log 2026-10-14 (`iss`), 2026-05-05 (`identify.premium`), 2026-01-21 (`relationships.read`). PKCE authorize fields (`code_challenge`, `code_challenge_method=S256`) also appear in the Embedded App SDK `authorize` reference (`developer-tools/embedded-app-sdk`).

## Endpoints

| Purpose | URL |
|---|---|
| Authorize (browser) | `https://discord.com/oauth2/authorize` |
| Token (server POST) | `https://discord.com/api/oauth2/token` (the versioned `https://discord.com/api/v10/oauth2/token` also works and is what libraries use) |
| Revoke (server POST) | `https://discord.com/api/oauth2/token/revoke` |
| Authorization server metadata | `https://discord.com/.well-known/oauth-authorization-server` |
| OpenID Connect discovery | `https://discord.com/.well-known/openid-configuration` |
| Current authorization (Bearer) | `GET /oauth2/@me`: application, granted `scopes`, `expires`, and `user` if `identify` was granted |
| Current bot application (bot token) | `GET /oauth2/applications/@me` |

The token and revoke endpoints accept **only `application/x-www-form-urlencoded`**. A JSON body is rejected.

Client authentication on the token endpoint (`token_endpoint_auth_methods_supported` in the discovery document):
- `client_secret_basic`: HTTP Basic with client ID and secret (the docs' default).
- `client_secret_post`: `client_id` and `client_secret` in the form body.
- `none`: only `client_id` in the body. Accepted for an authorization code exchange **if the request carries an S256 PKCE `code_verifier`**; accepted for refresh only for apps configured as **Public Client** in the portal. The client credentials grant always needs real client authentication.

## Choosing a grant

| Situation | Grant |
|---|---|
| Web app / backend: sign in with Discord, read guilds, Linked Roles, `guilds.join` | **Authorization code** (+ PKCE recommended, R19) |
| Native, mobile, desktop or game client without a backend secret | Authorization code with **PKCE** and **Public Client** enabled; never ship the client secret |
| Adding a bot to a server, nothing else | **Bot authorization flow** (no redirect, no token) |
| Bot owner needs a Bearer token for its own app (for example `applications.commands.update`) | **Client credentials** |
| Quick prototype only | Implicit (discouraged by Discord; no refresh token, token in the URL fragment) |
| Embedded Activity | The Embedded App SDK `authorize` → server code exchange (see the `discord-activities` skill) |

## Authorization code grant

1. **Build the authorize URL**: `response_type=code`, `client_id`, `scope` (space-separated, URL-encoded as `%20`), `redirect_uri` (URL-encoded, must be registered), `state`, and optionally `prompt`, `integration_type`, `code_challenge` + `code_challenge_method=S256`.
2. **Redirect** the user. On approval Discord redirects to `redirect_uri?code=...&state=...&iss=https%3A%2F%2Fdiscord.com`. On denial or error the callback carries `error` instead of `code`: stop there.
3. **Validate `state`** against the value bound to this browser session. Reject on mismatch or absence. Also check `iss` equals Discord's issuer before exchanging (RFC 9207 mix-up defense, essential when the app supports several OAuth2 providers; `iss` was added to all authorization responses on 2026-10-14, as of 2026-12).
4. **Exchange** on the server: `POST` form fields `grant_type=authorization_code`, `code`, `redirect_uri` (the same value used in step 1), plus `code_verifier` when PKCE was used, authenticated with the client secret (Basic) or `none` + PKCE for public clients.
5. **Response**: `access_token`, `token_type` (`Bearer`), `expires_in` (seconds; the docs' examples show 604800 = 7 days, but read the field), `refresh_token`, `scope` (space-separated list of scopes on this token; compare it with what you requested before relying on one; `bot` never appears in it).
6. **Call the API** with `Authorization: Bearer <access_token>`, for example `GET /users/@me`.

### Parameters

| Parameter | Notes |
|---|---|
| `state` | Unguessable, per request, stored where only this user's browser session can match it (server session, or a signed `HttpOnly` `SameSite=Lax` cookie). Discord does not require it; treat it as mandatory (R19). |
| `prompt` | `consent` forces the consent screen again; `none` skips it if the user already authorized the same scopes. Passthrough scopes like `bot` and `webhook.incoming` always show it. |
| `integration_type` | `0` = `GUILD_INSTALL`, `1` = `USER_INSTALL`. Only meaningful with `applications.commands` in `scope`. The app must have that installation context enabled. |
| `redirect_uri` | Must exactly match an entry under **OAuth2 → Redirects** in the portal, trailing slash included. Send the same value to the token endpoint. |
| `code_challenge`, `code_challenge_method` | PKCE (RFC 7636). Generate a random `code_verifier`, send `BASE64URL(SHA256(verifier))` as the challenge with method `S256`, and send the verifier on exchange. Mandatory for mobile deep-link redirects; recommended everywhere. |

### PKCE for public clients

Native apps that cannot keep a secret enable **Public Client** in the portal's OAuth2 page, use PKCE, authenticate with only `client_id`, and may then also refresh with only `client_id`. The Discord Social SDK wraps this (`Client::CreateAuthorizationCodeVerifier`, `Client::GetToken`); see the `discord-social-sdk` skill (planned) when that applies.

## Refresh and revocation

- **Refresh**: `POST` token URL with `grant_type=refresh_token` and `refresh_token`, client-authenticated. The response has the same shape as the code exchange; store the **new** refresh token it returns. Implicit and client credentials grants return no refresh token.
- **Revoke**: `POST` revoke URL with `token` and optional `token_type_hint` (`access_token` or `refresh_token`), client-authenticated. Revoking either token revokes **the whole authorization** (all access and refresh tokens from it), regardless of the hint. Do this on "unlink account" and when deleting user data.

## Implicit grant (avoid)

`response_type=token`. The token arrives in the URL **fragment** (`#access_token=...&token_type=...&expires_in=...&scope=...&state=...&iss=...`), not the query string. No refresh token. Discord itself recommends it only for quick prototypes. `role_connections.write` cannot be used with it.

## Client credentials grant

`POST` token URL with `grant_type=client_credentials` and `scope`, authenticated with Basic (client ID : secret). Returns an access token **for the app owner** with no refresh token. **Team-owned apps can only get `identify` and `applications.commands.update`.** Useful mainly to manage the app's own commands with a Bearer token. Keep the secret on the server (R1).

## Bot authorization flow (adding a bot)

A redirect-less flow: `https://discord.com/oauth2/authorize?client_id=...&scope=bot%20applications.commands&permissions=<decimal>` (no `response_type`, no `redirect_uri`).

| Parameter | Meaning |
|---|---|
| `client_id` | Application ID |
| `scope` | Must include `bot` |
| `permissions` | Decimal permission string for the bot's managed role |
| `guild_id` | Preselects a guild in the picker |
| `disable_guild_select` | `true` locks the picker to `guild_id` |
| `integration_type` | Installation context (`0` guild, `1` user) |

- With only `client_id` (optionally `permissions`, `guild_id`, `disable_guild_select`), Discord uses the **Default Install Settings**; adding `scope`, `integration_type` or `redirect_uri` overrides them. See `install-links.md`.
- The installing user needs `MANAGE_GUILD` in the target guild.
- **Public Bot** off (`bot_public: false`) → only the owner (or team members) can add it.
- **Requires OAuth2 Code Grant** on (`bot_require_code_grant: true`) → the bot joins only after a full code grant.
- **Advanced bot authorization**: asking for any scope besides `bot` and `applications.commands` turns it into a full authorization code grant (needs `response_type=code`; without `redirect_uri` Discord uses the first registered redirect). The callback also has `guild_id` and `permissions` (treat `guild_id` as a hint only), and the token response contains a `guild` object for the guild the bot joined. Its `scope` field never lists `bot` (it is `""` if only `bot` was requested).
- 2FA: bots with elevated permissions (see `permission-flags.md`) need an owner with 2FA in guilds that enforce it.

## Webhook flow

`scope=webhook.incoming` with a normal code grant: the user picks a channel, and the token response includes a `webhook` object (`id`, `token`, `url`, `channel_id`, `guild_id`, ...). Store `id` and `token` securely; a new webhook is created per authorization. Executing webhooks is covered by the `discord-webhooks-and-events` skill.

## Scopes (as of 2026-12)

| Scope | Grants | Notes |
|---|---|---|
| `identify` | `GET /users/@me` without `email` | Basic sign-in |
| `email` | `email` on `/users/@me` | Ask only if needed (R14) |
| `guilds` | `GET /users/@me/guilds` (partial guilds with the user's `permissions`) | |
| `guilds.join` | Add the user to a guild with `PUT /guilds/{guild.id}/members/{user.id}` | Call with the **bot** token of the same app and pass the user's `access_token` in the body; the bot must be in the guild with `CREATE_INSTANT_INVITE` |
| `guilds.members.read` | `GET /users/@me/guilds/{guild.id}/member` (the user's member object: roles, nick, join date) | |
| `connections` | `GET /users/@me/connections` (linked third-party accounts) | |
| `role_connections.write` | Read and write the user's role connection for this app (Linked Roles) | Not with the implicit grant |
| `bot` | Adds the bot user to a guild | Passthrough; not an access-token scope |
| `applications.commands` | Lets the app create commands in the guild or user context | Included automatically with `bot`; alone, installs without a bot user |
| `applications.commands.update` | Update the app's commands with a Bearer token | Client credentials grant only |
| `applications.commands.permissions.update` | Edit per-guild command permissions with a Bearer token | See `command-permissions.md` |
| `applications.entitlements` | Read entitlements for a user's applications | |
| `applications.builds.read` | Read build data for a user's applications | |
| `applications.builds.upload` | Upload builds | Approved partners only |
| `applications.store.update` | Read and update store data (SKUs, listings, achievements) | |
| `webhook.incoming` | Creates a channel webhook returned in the token response | |
| `gdm.join` | Join users to a group DM | |
| `dm_channels.read` | Info about the user's DMs and group DMs | Approved partners only |
| `identify.premium` | Read `premium_type` (Nitro tier) | Approved partners only. Since 2026-05-05, `premium_type` is `0` without it |
| `relationships.read` | Friends, pending requests, blocks | Social SDK terms; since 2026-01-21 open to Activities after accepting the terms in the portal |
| `voice` | Connect to voice on the user's behalf | Approved partners only |
| `messages.read`, `rpc`, `rpc.activities.write`, `rpc.notifications.read`, `rpc.voice.read`, `rpc.voice.write` | Local RPC server access | Mostly approved partners only |
| `activities.read`, `activities.write` | Activity data | Not currently available for apps |

Social SDK scopes such as `openid`, `sdk.social_layer` and `sdk.social_layer_presence` are documented in the Social SDK pages (see the `discord-social-sdk` skill, planned). Requesting a partner-only scope without approval causes errors or undocumented behavior. Library constants: discord.js `OAuth2Scopes` (for example `OAuth2Scopes.RoleConnectionsWrite`, `OAuth2Scopes.ApplicationCommandsPermissionsUpdate`); discord.py has none, use strings.

## Token handling

- Treat access and refresh tokens like passwords: encrypt at rest, never log them, never put them in URLs (R1).
- Refresh shortly before `expires_in` runs out; if refresh fails (revoked or deauthorized), drop the tokens and ask the user to sign in again.
- `GET /oauth2/@me` tells you which scopes a token really has and when it expires.
- Bot tokens (`Authorization: Bot ...`) and user Bearer tokens are not interchangeable; endpoints say which they need.
