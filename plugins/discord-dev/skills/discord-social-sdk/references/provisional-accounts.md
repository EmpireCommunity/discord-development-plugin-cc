> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Provisional accounts

Sources: https://docs.discord.com/developers/discord-social-sdk/development-guides/provisional-accounts/overview, .../provisional-accounts/bot-token-endpoint, .../provisional-accounts/external-credentials-exchange, .../provisional-accounts/public-client, .../provisional-accounts/identity-providers, .../provisional-accounts/managing-accounts, .../provisional-accounts/merging-accounts, .../provisional-accounts/unmerging-accounts (all under https://docs.discord.com/developers/discord-social-sdk/development-guides/), change log. Paraphrased.

A provisional account is a Discord-side account Discord creates for a player who has no linked Discord account. It can have game friends, join lobbies, send DMs and use voice with other players; when the player links Discord later, it is merged into their real account. The guides were restructured into one page per method on 2026-07-22.

## Creating one: three methods

| Method | Who calls it | Request | Token lifetime | Notes |
|---|---|---|---|---|
| **Bot Token Endpoint** (recommended) | Backend | `POST /partner-sdk/token/bot`, header `Authorization: Bot <token>`, JSON `{ "external_user_id", "preferred_global_name"? }` | 7 days (`expires_in` 604800) | No identity provider setup; `external_user_id` is the game's own stable account ID. Never ship the bot token |
| **External Credentials Exchange** | Backend | `POST /partner-sdk/token`, JSON `{ client_id, client_secret, external_auth_type, external_auth_token }` | 7 days | Needs an identity provider configured under **External Auth** in the portal |
| **Public client** | Game | `Client::GetProvisionalToken(appId, discordpp::AuthenticationExternalAuthType::OIDC, token, callback)` | **1 hour** | Requires the Public Client toggle; refresh via `SetTokenExpirationCallback` |

All return an access token (Bearer). On the client call `Client::SetApplicationId`, pass the token to `Client::UpdateToken`, and call `Connect()` in its callback. If the identity is already merged into a full Discord account, the request fails with `530010`; switch to OAuth2 for that player.

### External auth types
`OIDC`, `STEAM_SESSION_TICKET`, `EPIC_ONLINE_SERVICES_ACCESS_TOKEN`, `EPIC_ONLINE_SERVICES_ID_TOKEN`, `UNITY_SERVICES_ID_TOKEN`, `APPLE_ID_TOKEN`, `PLAYSTATION_NETWORK_ID_TOKEN` (Apple and PSN added in SDK 1.7), and `DISCORD_BOT_ISSUED_ACCESS_TOKEN` (an access token from the bot endpoint, used when merging or unmerging).

### OIDC provider requirements (documented 2026-04-22)
- Issuer is an HTTPS URL on a public hostname: no query, fragment, credentials, IP address or private TLD.
- The discovery document is served without redirects.
- ID tokens are signed with an asymmetric algorithm (RS, ES or PS with 256/384/512; HS256 is rejected) and carry a `kid`.
- Required claims: `iss`, `sub`, `aud`, `exp`; `iat` must be within 7 days. Optional `preferred_username` (1-32 characters) becomes the display name.
- As of 2026-12, the `refresh_token` grant for OIDC-issued provisional tokens is deprecated (2026-04-16): re-authenticate with the provider and call `UpdateToken` with a fresh token.

## Managing tokens and names
- Discord suggests requesting a new provisional token on every launch and when the current one nears expiry rather than storing it. If stored, keep it separate from full Discord account tokens.
- When a token expires, inbound updates (lobby messages, voice) keep flowing, but new actions such as sending a message fail until `UpdateToken` gets a fresh token.
- Set or change the display name with `Client::UpdateProvisionalAccountDisplayName`. EOS Connect ID tokens carry no name, so set one explicitly.

## Identity rules
- One provisional account per external identity, and one merged provisional account per Discord account per app (`530023`).
- Unmerging creates a **new** provisional account with a **new user ID**. Key game data on the external identity, not on the Discord or provisional user ID.

## Merging (linking Discord)
Run the normal OAuth2 flow (see `account-linking.md`), but add the provisional identity to the token exchange so Discord merges it:

| Grant | Extra form fields on `POST /oauth2/token` |
|---|---|
| `authorization_code` (desktop, mobile) | `code`, `redirect_uri`, `code_verifier`, `external_auth_type`, `external_auth_token` |
| `urn:ietf:params:oauth:grant-type:device_code` (console) | `device_code`, `external_auth_type`, `external_auth_token` |

For bot-issued accounts use `external_auth_type=DISCORD_BOT_ISSUED_ACCESS_TOKEN` and the **provisional access token** as `external_auth_token` (not the `external_user_id`). Public clients use `Client::GetTokenFromProvisionalMerge` or `GetTokenFromDeviceProvisionalMerge`.

What happens: Discord migrates friends, lobby memberships, DMs and blocks asynchronously, then deletes the provisional account. On conflicting relationships, the Discord account's state wins. Merges have a strict per-user rate limit, so add QA accounts to **App Testers**. Linking a Discord account before any provisional account exists is an edge case covered in the guide (updated 2026-10-05).

| Error | HTTP | Meaning |
|---|---|---|
| `50025` | 403 | `external_auth_token` invalid |
| `530014` | 400 | Source is not provisional, or the identity is linked to another Discord account |
| `530016` | 400 | Destination is itself provisional |
| `530017` | 400 | Provisional account is banned |
| `530023` | 400 | This Discord account already has an identity for the app |
| none | 423 | Resource locked; transient, retry later |

## Unmerging (unlinking, revocation, bans)

| Caller | Request |
|---|---|
| Backend, bot-issued accounts | `POST /partner-sdk/provisional-accounts/unmerge/bot` with `Authorization: Bot <token>`, JSON `{ "external_user_id" }` |
| Backend, external credentials | `POST /partner-sdk/provisional-accounts/unmerge` with JSON `{ client_id, client_secret, external_auth_type, external_auth_token }` |
| Public client | `Client::UnmergeIntoProvisionalAccount`, then `Client::GetProvisionalToken` |

Unmerging invalidates all tokens for the user. It carries over the username, in-game friends (only those still authorized with the SDK scopes), Discord friends who also use the game, blocks and blockers, and lobby memberships. DM history and Discord friends who do not play the game are **not** carried over. Errors: `50229` (the user is already provisional), 404 (no identity for that external ID).

Every revocation path (backend revoke, `Client::RevokeToken`, the user removing the app, a Discord ban) unmerges. A **ban-driven** unmerge creates a restricted provisional account that cannot merge again (`530017`) until the ban ends; there is no API to look up bans. As of 2026-12 (breaking change, 2026-11-19), permanently revoking the game removes all of its game relationships from the player’s Discord account: game friends and pending game requests move to the new provisional account only if the other player is still authorized with an SDK scope, and the rest are deleted. Ordinary Discord friendships are untouched, and temporary bans keep the old behavior. Confirm with `mcp__plugin_discord-dev_discord__changelog` before relying on it.

Backend code for all of these calls: `examples/js/provisional-token-broker.ts` and `examples/py/provisional_token_broker.py`.
