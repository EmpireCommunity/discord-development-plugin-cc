> Verified: 2026-12-06 against discord-api-docs@0a2391b, embedded-app-sdk@b5f4774 (main after the v2.5.0 tag; includes unreleased changes).

# SDK lifecycle, authorization and the token exchange

Sources: https://docs.discord.com/developers/activities/how-activities-work, https://docs.discord.com/developers/activities/building-an-activity (steps 2, 5), https://docs.discord.com/developers/developer-tools/embedded-app-sdk (ready, authorize, authenticate, close, RPCCloseCodes), https://docs.discord.com/developers/topics/oauth2, SDK source `src/Discord.ts`, `src/commands/authorize.ts`, `src/generated/schemas.ts`, `src/mock.ts`, `src/interface.ts`. Paraphrased.

## Transport

- An Activity is a web page loaded in an iframe by the Discord client (desktop, web, iOS, Android). It talks to the client with `window.postMessage`; the SDK wraps that RPC protocol (opcodes HANDSHAKE, FRAME, CLOSE in `Discord.ts`).
- The SDK is designed for a **single-page app** (how-activities-work). A navigation to another document loses the query parameters the constructor reads and restarts the handshake; nest other frameworks or engines inside one top-level page (Discord's "nested messages" sample shows the pattern).

## Constructor and query parameters

`new DiscordSDK(clientId, configuration?)` reads the iframe URL immediately:

| Param | Exposed as | Notes |
|---|---|---|
| `frame_id` | (private) | **Required**; the constructor throws `frame_id query param is not defined` without it |
| `instance_id` | `instanceId` | **Required**; available before `ready()` |
| `platform` | `platform` | **Required**; `'desktop'` or `'mobile'`, otherwise throws |
| `guild_id`, `channel_id` | `guildId`, `channelId` | `null` in DMs (guild) |
| `location_id` | `locationId` | on the class, not on `IDiscordSDK` |
| `custom_id`, `referrer_id` | `customId`, `referrerId` | set by shared links (see `multiplayer-and-launch.md`) |
| `mobile_app_version` | `mobileAppVersion` | |

Consequence: opening the Activity URL in a normal browser tab throws. Detect `frame_id` and use `DiscordSDKMock` instead (below).

`configuration.disableConsoleLogOverride: true` stops the SDK from wrapping `console.*` after READY. By default every `log/warn/error/info/debug` is also forwarded to the Discord client (`captureLog`). The source warns that logging inside message handling can loop; set the flag if you log there.

## Lifecycle

1. Construct the SDK; it sends HANDSHAKE.
2. `await discordSdk.ready()` resolves on the READY dispatch.
3. `commands.authorize({...})` returns `{ code }`.
4. Your **backend** exchanges the code for an access token (client secret required).
5. `commands.authenticate({ access_token })` returns `{ access_token, user, scopes, expires, application }`.
6. Use commands and `subscribe(event, listener, args?)`. Commands or events outside the granted scopes fail; requesting new scopes later re-opens the consent modal.
7. Discord may send CLOSE `{code, message}` (error or restart). To end the session yourself, call `discordSdk.close(code, message)`: `RPCCloseCodes.CLOSE_NORMAL` (1000) closes silently, any other code shows `message` to the user.

## authorize()

`AuthorizeInput` in `src/commands/authorize.ts`:

| Field | Type | Notes |
|---|---|---|
| `client_id` | string | your application ID |
| `scope` | `OAuthScopes[]` | array, not a space-separated string |
| `response_type?` | `'code'` | |
| `state?` | string | docs samples pass `''`; there is no browser redirect, the SDK returns the code directly |
| `prompt?` | `'none'` | docs samples pass it |
| `code_challenge?`, `code_challenge_method?` | string, `'S256'` | PKCE fields exist in the SDK type |

How this relates to R19 (`state` and PKCE): `authorize()` involves no browser redirect, so the redirect-CSRF threat that `state` protects against does not arise, and `state: ''` is the documented pattern. PKCE is optional: if you send `code_challenge`, keep the `code_verifier`, send it to the backend with the code, and add `code_verifier` to the token POST (topics/oauth2). The client secret stays on the server either way.

- The source comment says the OAuth modal opens only if the user lacks a valid token for **all** requested scopes; otherwise the code returns without UI.
- The app still needs **a redirect URI registered** in the portal's OAuth2 page. The tutorial uses `https://127.0.0.1` as a placeholder because the SDK handles the return (building-an-activity, "Add a Redirect URI").
- Request the smallest scope set (R3). Common ones:

| Scope | Unlocks |
|---|---|
| `identify` | `authenticate().user`, `userSettingsGetLocale`, `CURRENT_USER_UPDATE` |
| `guilds` | `getChannel` for guild channels; `GET /users/@me/guilds` |
| `guilds.members.read` | `getChannelPermissions`, `CURRENT_GUILD_MEMBER_UPDATE`, `GET /users/@me/guilds/{guild.id}/member` |
| `rpc.activities.write` | `setActivity` (Rich Presence) |
| `rpc.voice.read` | `VOICE_STATE_UPDATE`, `SPEAKING_START/STOP` |
| `applications.commands` | for user-installed apps, keeps the Activity available to that user across servers, DMs and group DMs (GA change log, 2024-09-26); the tutorial requests it |
| `relationships.read` | `getRelationships`, `RELATIONSHIP_UPDATE`. As of 2026-12: since 2026-01-21 granted after accepting the Social SDK terms in the portal's Social SDK settings; no separate approval ([change log](https://docs.discord.com/developers/change-log)) |
| `dm_channels.read` | `getChannel` for group DMs; requires approval from Discord |

## Backend code exchange

POST `https://discord.com/api/oauth2/token`, `Content-Type: application/x-www-form-urlencoded`, body `client_id`, `client_secret`, `grant_type=authorization_code`, `code`. The Activity tutorial sends no `redirect_uri` for codes obtained through `authorize()`. Response: `access_token`, `token_type`, `expires_in`, `refresh_token`, `scope`.

Rules:
- The **client secret never reaches the browser** (R1, R19). With Vite, only `VITE_`-prefixed variables are bundled; name the secret `DISCORD_CLIENT_SECRET`, never `VITE_...`.
- Return only `access_token` to the client. Keep `refresh_token` server-side and encrypted if you need it (the tutorial warns to treat tokens like passwords).
- Do **not** trust identity sent by the client. Fetch `GET /users/@me` with the token on the server and key your session by that user ID (networking guide, "Trusting Client Data").
- Validate the body size and the `code` shape, answer `no-store`, and never log codes or tokens.
- Reach the backend with a **relative URL** (`/api/token`): inside Discord it resolves to `https://<client_id>.discordsays.com/api/token` and goes through your `/` URL Mapping. See `proxy-and-networking.md`.

Examples: `examples/js/server.ts` (Node http, plus optional instance check), `examples/py/token_exchange.py` (aiohttp).

## authenticate()

Input `{ access_token }`. Response (generated schema): `access_token`, `user { id, username, discriminator, avatar?, public_flags, global_name? }`, `scopes`, `expires`, `application { id, name, icon?, description, ... }`. After this call the client honors the scopes for SDK commands. Use the same token from the client for REST calls allowed by its scopes (for example `https://discord.com/api/...` is a CSP exception), or better, from your backend.

## Errors

- Commands reject with the RPC error payload `{ code, message }`. Codes (`RPCErrorCodes`): `INVALID_PAYLOAD` 4000, `INVALID_COMMAND` 4002 (the running Discord client does not support this command yet), `INVALID_GUILD` 4003, `INVALID_EVENT` 4004, `INVALID_CHANNEL` 4005, `INVALID_PERMISSIONS` 4006, `INVALID_CLIENTID` 4007, `INVALID_ORIGIN` 4008, `INVALID_TOKEN` 4009, `INVALID_USER` 4010.
- Errors not tied to a command arrive as the non-subscription `ERROR` event; the SDK re-emits them internally as an `SDKError`.
- Close codes (`RPCCloseCodes`): 1000, 1003, 1006, and 4000-4005 (`INVALID_CLIENTID`, `INVALID_ORIGIN`, `RATELIMITED`, `TOKEN_REVOKED`, `INVALID_VERSION`, `INVALID_ENCODING`).

## DiscordSDKMock

`new DiscordSDKMock(clientId, guildId, channelId, locationId)` implements `IDiscordSDK` (`src/mock.ts`):
- `ready()` resolves at once; `instanceId` is a fixed fake ID; `platform` is desktop.
- Every command returns canned data (`authorize` → `{code: 'mock_code'}`, `authenticate` → a mock user, `getActivityInstanceConnectedParticipants` → `{participants: []}`) and logs the call with `console.info`.
- Override commands with `_updateCommandMocks({ authenticate: async () => ({...}) })`; fire events with `emitEvent('EVENT_NAME', data)` or `emitReady()`.
- Skip the real token exchange in mock mode (the mock code is not valid at Discord).
- Type the shared variable as `IDiscordSDK` so both classes fit. Discord's `sdk-playground` sample (MIT) chooses between them by checking `frame_id`.

Use the mock for UI work and unit tests only; always test the real flow through the proxy before release.
