---
name: discord-social-sdk
description: Use when the user is integrating the Discord Social SDK (discordpp, C++, Unity, Unreal Engine) into a PC, mobile or console game, or moving off the archived Game SDK, covering Client setup and RunCallbacks, "Sign in with Discord" account linking with OAuth2 and PKCE (desktop, mobile, console device flow, game website), token refresh, revoke and unlinking, provisional accounts (/partner-sdk/token/bot, OIDC, Steam, EOS, merge, unmerge), Discord vs game friends and a unified friends list, SDK Rich Presence and game invites, lobbies, in-game DMs, voice chat, linked channels, moderation metadata, Comms Access and rate limits, branding guidelines, or symptoms like invalid_grant, error 530010 or 530023, status never reaching Ready, invites not launching the game, or empty invite messages. Not for bots or slash commands (discord-interactions), Activities (discord-activities), RPC-only presence, stats widgets or claiming (discord-game-integration), or website login without a game (discord-oauth2-permissions).
---

# Discord Social SDK

## Mental model

The Discord Social SDK is a native library that a game links (C++ header `discordpp.h` over the `discord_partner_sdk` binary, a Unity package, or an Unreal plugin). It gives the game **data and actions, never UI**: friends, presence, invites, lobbies, chat and voice. The game draws every screen itself and follows Discord's design guidelines.

Everything hangs off one object, `discordpp::Client`:

| Piece | What it does |
|---|---|
| `Client` | Holds the connection. Configure callbacks first, then authenticate, then `Connect()` |
| `discordpp::RunCallbacks()` | Must run every frame in C++; callbacks only fire from it. Unity and Unreal run it for the game |
| Status callback | `SetStatusChangedCallback` reports `Client::Status`; features work only once it is `Ready` |
| Tokens | A user access token (Bearer) passed with `UpdateToken`, from OAuth2 (a full Discord account) or from a **provisional account** (a Discord-side shadow account for players without Discord) |
| Scopes | `openid sdk.social_layer_presence` (linking, friends, Rich Presence) or `openid sdk.social_layer` (adds lobbies, DMs, voice, linked channels; **limited access**) |

Identity model: the game keeps its own accounts. Every player can get a provisional account keyed on the game's identity, and linking Discord later **merges** that provisional account into the Discord account. Unlinking or a ban **unmerges** it back. Design persistence around the game's identity, never around the Discord user ID alone.

The SDK talks to Discord's API like any OAuth2 client, so the same data is reachable over HTTP (lobby endpoints, moderation metadata, Webhook Events). Server-side work uses the app's bot token or client secret, which must never ship in the game client.

## Decision guide

**Is the Social SDK the right tool?**

| Goal | Use |
|---|---|
| Friends, invites, chat or voice inside an off-platform game (PC, console, mobile) | **Social SDK** (this skill) |
| Only show "Playing X" with details on the player's profile | Social SDK Rich Presence without auth (`SetApplicationId`), or RPC; see `discord-game-integration` |
| A game that runs **inside** Discord in an iframe | Embedded App SDK; see `discord-activities` |
| Stats widget on profiles, claiming the game, community invites, game shops | `discord-game-integration` |
| A bot or website login | `discord-interactions`, `discord-oauth2-permissions` |
| Game already ships the archived legacy Game SDK | It keeps working, but Discord directs new features to the Social SDK; plan a rebuild on `Client`, relationships and lobbies rather than a one-to-one port (`discord-stack-migration` for planning) |

**Which auth path?**

| Situation | Path |
|---|---|
| Game has a backend (most shipped games) | Confidential client. Client gets a code via `Client::Authorize`; backend exchanges it at `/oauth2/token` with the client secret and PKCE verifier |
| No backend (prototype, small game) | Public Client toggle in the portal, then `Client::GetToken`, `RefreshToken`, `GetProvisionalToken` on device. Discord advises most games not to ship this way |
| Console or device without a browser | Device flow: `Client::GetTokenFromDevice` (public) or `/oauth2/device/authorize` plus polling (server) |
| Website or launcher | Standard web OAuth2 with `state` and `iss` checks; see `references/account-linking.md` |
| Player has no Discord account | Provisional account, preferably through the **bot token endpoint** on the backend |

**Which scopes?** Start with the presence scopes. Request the communication scopes only after Discord grants access to lobbies, DMs, voice or linked channels, and only for features the game actually ships.

## Workflow

### 1. Portal and binaries (manual, done by a team member)
The Social SDK setup is portal-only; never automate the portal UI. Give the user the steps in `references/setup-limits-and-changelog.md` (team-owned app, OAuth2 redirects, the **Discord Social SDK → Getting Started** form, **Downloads**, optional External Auth, Art Assets, App Testers, Comms Access). `mcp__plugin_discord-dev_discord__portal_checklist` covers only generic app items such as redirects; list the Social SDK pages by hand.

### 2. Client setup
Pick the engine section in `references/setup-limits-and-changelog.md`. In C++: define `DISCORDPP_IMPLEMENTATION` in exactly one source file before including `discordpp.h`, create the client with `std::make_shared<discordpp::Client>()`, add a log callback and a status callback, and call `discordpp::RunCallbacks()` in the main loop. Check the platform table (as of SDK 1.11: C++20 for standalone C++, Unity 2021.3+, Unreal 5.5+) before promising a target.

### 3. Authentication
1. Decide confidential vs public client and the auth path (table above).
2. Desktop: `CreateAuthorizationCodeVerifier()`, build `AuthorizationArgs` (client ID, scopes, code challenge), call `Authorize`, exchange the code, then `UpdateToken(AuthorizationTokenType::Bearer, …)` and `Connect()`.
3. Store the access and refresh tokens securely. On later launches call `UpdateToken` + `Connect` with the stored token instead of re-authorizing; refresh before expiry (access tokens last about 7 days).
4. Handle refresh failure (`invalid_grant`), deauthorization and unlinking as described in `references/account-linking.md`.
5. For players without Discord, create a provisional account first (on the client: `SetApplicationId`, `UpdateToken`, `Connect`) and merge on link: `references/provisional-accounts.md` and `examples/`.

### 4. Features
Wire callbacks **before** `Connect()` so nothing is missed, then build features from `references/social-features.md`:
- Relationships and the unified friends list (`GetRelationshipsByGroup`).
- Rich Presence (`UpdateRichPresence`) and invites (party + join secret + `RegisterLaunchCommand`).
- Lobbies, DMs, voice and linked channels (communication scopes).
- Moderation through Webhook Events and moderation metadata (see `discord-webhooks-and-events`).

### 5. Ship
- Follow `references/design-guidelines.md` (branding, sign-in, friends list, consoles).
- Apply for **Comms Access** before launch if lobbies, DMs or linked channels exceed the development limits.
- Set production logging to warnings and errors, check the supported SDK window, and test with App Testers and a second account.

## Rules

1. **Never ship secrets in the game client.** The bot token and client secret live only on the backend; the client receives user access tokens. Load them from env (`DISCORD_TOKEN`, `DISCORD_CLIENT_SECRET`) as in `examples/`.
2. **Always use PKCE** for the SDK code flow, and always forward `code_verifier` to the exchange; mobile requires it even for confidential clients.
3. **Call `RunCallbacks()` every frame** in standalone C++; nothing completes without it.
4. **Register callbacks before `Connect()`**, especially `SetActivityJoinCallback` (a cold launch from an invite holds the join for a limited time).
5. **Key game data on the game's own identity.** Provisional IDs change after unmerge, and a Discord-only login loses data if the Discord account is banned.
6. **Revoke tokens when a player unlinks**, not just your local record; otherwise relinking conflicts appear later.
7. **Act on relationships only on explicit player action.** Never send friend requests, blocks or messages automatically, and never copy or store a player's Discord friends list.
8. **Treat lobbies, DMs, voice and linked channels as limited access** with low development rate limits; check `ClientResult::Retryable()` and `RetryAfter()`.
9. **Follow the branding rules**: unmodified Discord logo and button styles, the education and success/error states for sign-in, and console-specific flows (QR or code, no browser links).
10. **Confirm volatile facts** (platform versions, scopes, rate limits, SDK version support) with `mcp__plugin_discord-dev_discord__search_docs` / `read_doc` or the live page before stating them; see R17 (in the `discord-app-architecture` skill).

## Pitfalls

| Symptom | Cause | Fix |
|---|---|---|
| Nothing happens after `Authorize` or `Connect` | `RunCallbacks()` not called each frame (C++) | Call `discordpp::RunCallbacks()` in the game loop |
| Status never reaches `Ready` | `Connect()` called before the `UpdateToken` callback, the token was already expired or revoked at connect, or the account is unverified (console OAuth) | Call `Connect()` inside the `UpdateToken` callback; read the `Error` and `errorDetail` in the status callback; refresh or re-link |
| `invalid_grant` on code exchange | `code_verifier` missing or not matching, or wrong `redirect_uri` | Forward the verifier from `CreateAuthorizationCodeVerifier()` and the `redirectUri` from the authorize callback |
| `invalid_grant` on refresh | Token revoked, user removed the app, or account banned (no reason is given) | Drop stored tokens; try the provisional flow; if it returns `530010`, re-run OAuth2 |
| `530010` from a provisional token request | That external identity is already merged into a full Discord account | Use OAuth2 for that player |
| `530023` | One Discord account can merge only one provisional account per app | Unmerge first or use the existing link |
| Status drops after a few days | Access token expired and was not refreshed | Use `SetTokenExpirationCallback` and refresh; the status callback catches tokens already expired at connect |
| Invite arrives with an empty message | Sender lacks the communication scopes | Request `sdk.social_layer` once granted, or do not rely on the message text |
| Invite button missing | No party, no join secret, or no supported platforms on the activity | Set `ActivityParty`, `ActivitySecrets::SetJoin` and `SetSupportedPlatforms` |
| Accepting an invite does not launch the game | Launch command not registered on that machine | Call `RegisterLaunchCommand` or `RegisterLaunchSteamApplication` at every startup |
| `CreateOrJoinLobby` fails for a lobby made over HTTP | Server-created lobbies cannot be joined with client secrets | Add members through the Lobby API |
| Lobby, DM or linked-channel calls start failing during testing | Development rate limits (for example 100 lobby joins or messages per 2 h per app) | Check `Retryable()` and `RetryAfter()`, batch tests, apply for Comms Access |
| Relinking fails with "application identity already exists" | Tokens were not revoked when the player unlinked | Revoke on unlink; clean up identities with `discord-game-integration` endpoints |
| Release build logs leak too much | Verbose severity left on | Use Warning or Error severity in production |

## References

- `references/account-linking.md`: OAuth2 with PKCE on desktop, mobile, console and web, entry points from Discord, token storage, refresh, revoke, unlinking, failure recovery, publisher-level linking. Read before writing any auth code.
- `references/provisional-accounts.md`: the three creation methods, identity providers, merge and unmerge, errors and identity rules. Read for players without Discord.
- `references/social-features.md`: relationships, unified friends list, Rich Presence and invites, lobbies, DMs, voice, linked channels, moderation. Read when building social features.
- `references/setup-limits-and-changelog.md`: platforms, release cadence, engine setup (C++, Unity, Unreal), portal steps, rate limits and Comms Access, debugging, recent SDK releases. Read first on a new integration.
- `references/design-guidelines.md`: branding, sign-in, friends list, DMs, consoles and marketing rules. Read before designing UI.
- `examples/js/provisional-token-broker.ts`, `examples/py/provisional_token_broker.py`: backend helper functions for provisional tokens, merge exchange, refresh, revoke and unmerge, plus a launch-time `tokenForPlayer` flow. Wrap them in the game's own authenticated HTTP route.

## Official docs

Append `.md` to any docs URL for markdown; `https://docs.discord.com/llms.txt` indexes every page. The class reference lives at `https://discord.com/developers/docs/social-sdk/` (Doxygen).

- https://docs.discord.com/developers/discord-social-sdk/overview
- https://docs.discord.com/developers/discord-social-sdk/core-concepts/platform-compatibility
- https://docs.discord.com/developers/discord-social-sdk/getting-started
- https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-with-discord
- https://docs.discord.com/developers/discord-social-sdk/development-guides/provisional-accounts/overview
- https://docs.discord.com/developers/discord-social-sdk/core-concepts/communication-features (rate limits, Comms Access)
- https://docs.discord.com/developers/discord-social-sdk/how-to/handle-rate-limits
- https://docs.discord.com/developers/discord-social-sdk/design-guidelines
- https://docs.discord.com/developers/change-log (filter by the Social SDK tag)
