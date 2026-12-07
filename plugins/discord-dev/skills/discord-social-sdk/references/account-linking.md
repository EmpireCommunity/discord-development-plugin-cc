> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Account linking with the Social SDK

Sources: https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-with-discord, https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-on-mobile, https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-on-consoles, https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-on-web, https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-from-discord, https://docs.discord.com/developers/discord-social-sdk/development-guides/unlinking-accounts, https://docs.discord.com/developers/discord-social-sdk/development-guides/publisher-level-account-linking, https://docs.discord.com/developers/discord-social-sdk/core-concepts/oauth2-scopes, https://docs.discord.com/developers/topics/oauth2, change log. Paraphrased.

## Scopes

| Helper | Scopes | Unlocks |
|---|---|---|
| `Client::GetDefaultPresenceScopes()` | `openid sdk.social_layer_presence` | Linking, friends and relationships, Rich Presence, invites |
| `Client::GetDefaultCommunicationScopes()` | `openid sdk.social_layer` | All of the above plus lobbies, DMs, voice, linked channels (limited access; apply first) |

Pass them with `AuthorizationArgs::SetScopes`. The Social SDK scopes already include `application_identities.write` (needed for Game Stats Widgets, see `discord-game-integration`); only the plain web flow below must request it explicitly.

## Confidential vs public client

- **Confidential (default, recommended):** the backend holds the client secret and performs token exchange, refresh, provisional token creation and merges.
- **Public client:** enable "Public Client" on the OAuth2 page. Unlocks on-device methods (`Client::GetToken`, `RefreshToken`, `GetTokenFromDevice`, `GetProvisionalToken`, `GetTokenFromProvisionalMerge`, `UnmergeIntoProvisionalAccount`). The getting-started guide enables it only to move fast; every public method has a server alternative, and Discord advises most games to keep a backend.

## Desktop flow (OAuth2 + PKCE)

```cpp
auto codeVerifier = client->CreateAuthorizationCodeVerifier();
discordpp::AuthorizationArgs args{};
args.SetClientId(APPLICATION_ID);
args.SetScopes(discordpp::Client::GetDefaultPresenceScopes());
args.SetCodeChallenge(codeVerifier.Challenge());
client->Authorize(args, [client, codeVerifier](discordpp::ClientResult result,
                                               std::string code, std::string redirectUri) {
  if (!result.Successful()) return;
  // Confidential: send code, redirectUri and codeVerifier.Verifier() to the backend.
  // Public client: client->GetToken(APPLICATION_ID, code, codeVerifier.Verifier(), redirectUri, ...)
});
```

After the exchange, call `client->UpdateToken(discordpp::AuthorizationTokenType::Bearer, accessToken, callback)` and then `client->Connect()` inside its callback.

Backend exchange: `POST https://discord.com/api/v10/oauth2/token`, form-encoded, HTTP Basic auth with client ID and secret, body `grant_type=authorization_code`, `code`, `redirect_uri`, `code_verifier`. Response: `access_token`, `refresh_token`, `token_type`, `expires_in` (604800, about 7 days), `scope`.

**Windows overlay:** `Authorize` hands off to the running Discord client; the consent modal appears in-game when the overlay is active, otherwise in Discord, and falls back to the browser when Discord is not running (documented 2026-10-05). If the game window belongs to another process, call `Client::SetGameWindowPid`.

## Token lifecycle

- **Store** access and refresh tokens in secure, durable storage. On the next launch (documented 2026-10-08) call `UpdateToken` + `Connect` with the stored token; do not re-run `Authorize`.
- **Expiry:** `Client::SetTokenExpirationCallback` fires before expiry while connected. It does **not** fire if the token was already expired at connect; the status callback reports that case.
- **Refresh:** `Client::RefreshToken(APPLICATION_ID, refreshToken, callback)` for public clients, or the backend posts `grant_type=refresh_token` to `/oauth2/token`. Save the tokens returned by the refresh.
- **Revoke:** `Client::RevokeToken` or backend `POST /oauth2/token/revoke` (`token`, optional `token_type_hint`, Basic auth). Revoking any one token invalidates **all** of the app's tokens for that user.

### Failure recovery
- Refresh fails only with HTTP 400 `invalid_grant`, with no reason. Possible causes: the user removed the app under Authorized Apps, tokens were revoked, or the account was banned.
- Recovery: discard the stored tokens and request a provisional token for the player. Error `530010` means the identity is still merged into a full Discord account, so send the player through OAuth2 again.
- Subscribe to the `APPLICATION_DEAUTHORIZED` Webhook Event to learn about revocations right away (see `discord-webhooks-and-events`).
- Every revocation path (your revoke call, the user removing the app, a ban) is mechanically an **unmerge** back to a provisional account, including the 2026-11-19 change to game relationships; see `provisional-accounts.md`.

### Recommended account architecture
Use the game's own login as primary, create a provisional account for every player, and merge it when they link Discord. Keep the external auth token (or `external_user_id`) mapping on the backend. A Discord-only login means a ban or deauthorization can strand game data.

## Unlinking
When a player unlinks in the game, **revoke their tokens** as well as removing the local association. Skipping the revoke leaves Discord's authorization in place and later produces Application Identity conflicts ("Application identity for this external account already exists for another user") when the player relinks a different account. Guide added 2026-09-17.

## Mobile
- Redirect URI `discord-<APP_ID>:/authorize/callback`, registered in the portal and in the app.
- **PKCE is mandatory on mobile**, even for confidential clients. A common `invalid_grant` cause is a missing `code_verifier` in the exchange.
- iOS: add `discord` to `LSApplicationQueriesSchemes`, register the URL scheme, Embed & Sign `discord_partner_sdk.xcframework`. For voice in the background, enable the "Audio, AirPlay, and Picture in Picture" background mode, not VoIP.
- Android: add `discord_partner_sdk.aar` (Prefab), the `androidx.browser` dependency (1.8 or newer) and the redirect intent filter.
- SDK 1.5+ reuses the session of an installed, signed-in Discord app.
- Unreal: set the Discord Application ID in Project Settings for mobile builds.
- To shrink the binary when not using Krisp noise cancellation, the guide allows removing the Krisp model files (`.kef`, `.kw`, `*krisp*`).

## Consoles (device flow)
- Public client: build `discordpp::DeviceAuthorizationArgs`, `SetScopes(...)`, then `client->GetTokenFromDevice(args, callback)`; the SDK shows the code screen and polls.
- Backend (manual): `POST /oauth2/device/authorize` (Basic auth, scopes) returns `device_code`, `user_code`, `verification_uri` (`https://discord.com/activate`), `verification_uri_complete`, `expires_in`, `interval`. Show the code and URL or a QR code, or call `Client::OpenAuthorizeDeviceScreen(APPLICATION_ID, userCode)` (the docs fixed this signature to include the client ID on 2026-10-05). Poll `/oauth2/token` with `grant_type=urn:ietf:params:oauth:grant-type:device_code` every `interval` seconds until success or `expires_in`, then call `Client::CloseAuthorizeDeviceScreen`.
- The Discord account must be verified for OAuth2 to complete.
- Console access needs Discord middleware approval and approved-developer status with the platform holder. PlayStation has extra restrictions; see `setup-limits-and-changelog.md`.

## Web (game website or launcher)
Guide added 2026-08-26. Standard authorization code flow with the client secret and an HTTPS redirect:
1. Redirect to `https://discord.com/oauth2/authorize` with a random `state`.
2. On callback, verify `state`, check `iss` equals `https://discord.com` (the `iss` parameter is documented as of 2026-10-14), and handle `error=access_denied`.
3. Exchange the code on the server, call `GET /users/@me`, store the Discord ID ↔ game account mapping.
4. Example scopes for linking an identity: `identify application_identities.write`.
Set the **Connection Entrypoint URL** in the portal so Discord can send players to this page; as of 2026-08-26 it is no longer restricted to partners. Generic web OAuth2 details: `discord-oauth2-permissions`.

## Linking from Discord entry points
As of 2026-12 (needs SDK 1.6+, launched 2025-12-16; 1.6 is now end of life, so use 1.7 or later), Discord can show "link your account" prompts in its own client: game detection, game invites and Game Shop claims. Two flows, tried in order:
1. **Connected game flow:** the running game calls `Client::SetApplicationId` and registers `Client::RegisterAuthorizeRequestCallback`; Discord asks the game to start `Authorize`. Call `RemoveAuthorizeRequestCallback` during matches or other moments the player must not be interrupted.
2. **Web flow:** the Connection Entrypoint URL above.
If neither is available, Discord hides the entry point. Test with Settings → Advanced → Application Test Mode.

## Publisher-level account linking
Requires Discord approval (guide 2026-02-18). A parent publisher app holds the link; child game apps get tokens through `POST /partner-sdk/child-token` (parent token + child app ID, no refresh token returned). Converting is one-way and deletes the child apps' existing tokens, lobbies, application identities, provisional users and game relationships. Parent and children must share confidentiality settings, and game relationships live at publisher level. SDK 1.9.15332 fixed invite attribution between sibling apps. Read the live guide before proposing it.
