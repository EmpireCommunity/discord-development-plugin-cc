> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Setup, platforms, limits and recent changes

Sources: https://docs.discord.com/developers/discord-social-sdk/overview, https://docs.discord.com/developers/discord-social-sdk/core-concepts/platform-compatibility, https://docs.discord.com/developers/discord-social-sdk/core-concepts/release-cadence-and-support, https://docs.discord.com/developers/discord-social-sdk/core-concepts/communication-features, https://docs.discord.com/developers/discord-social-sdk/getting-started (and using-c++, using-unity, using-unreal-engine), https://docs.discord.com/developers/discord-social-sdk/how-to/handle-rate-limits, https://docs.discord.com/developers/discord-social-sdk/how-to/debug-log, https://docs.discord.com/developers/discord-social-sdk/how-to/use-with-discord-apis, https://docs.discord.com/developers/discord-social-sdk/how-to/handle-special-characters-display-names, https://docs.discord.com/developers/change-log. Paraphrased.

## Platforms (as of SDK 1.11)

| Platform | Minimum | Status |
|---|---|---|
| Windows x64 | 10 | GA |
| Windows ARM64 | 11 | GA, C++ only |
| macOS x64 / ARM64 | 12.0 | GA, C++ and Unity |
| Linux | glibc 2.31 | Experimental |
| Android | 7.0 | GA |
| iOS | 15.1 | GA |
| Xbox Series X\|S | GDK 250400-261000 | GA |
| Xbox One | GDK 250400-261000 | Experimental |
| PlayStation 5 | OS 12.000-14.000 | GA |
| PlayStation 4 | OS 11.500-12.500 | Experimental |

- Engines: standalone C++ needs C++20 (since 1.9; C++17 remains for PS4 and for PS5 SDKs below 13.000), Unity 2021.3+, Unreal Engine 5.5+.
- Xbox GDK 250400 and PS5 12.000 support is scheduled for removal in April 2027.
- Consoles: request middleware access from Discord and hold approved-developer status with the platform holder.
- **Sony restrictions:** no account-linking entry points, no linked channels, messaging and invites only between players currently in the game, and no presence or Discord branding shown off the platform. Check the console callout on the live page before designing a PlayStation build.

Always re-check this table with `mcp__plugin_discord-dev_discord__read_doc` on `discord-social-sdk/core-concepts/platform-compatibility` before promising support.

## Release cadence and support (page added 2026-05-26)
- Three minor releases a year (April, July, November); hotfixes ship for the five most recent minors. As of 2026-12, 1.7 to 1.11 are supported and 1.6 and older are end of life.
- New console OS SDK versions arrive only in new minors, with roughly an 18-month rolling support window from 1.10 on. Plan SDK upgrades into the release schedule.

## Portal setup (manual)
1. Create a developer team; create the app and transfer it to the team.
2. OAuth2 page: add redirects (`http://127.0.0.1/callback` desktop, `discord-<APP_ID>:/authorize/callback` mobile). Leave **Public Client** off unless the game has no backend.
3. **Discord Social SDK → Getting Started**: complete and submit the form. SDK downloads then appear under **Downloads**.
4. Optional pages: **External Auth** (identity providers for provisional accounts), **Rich Presence → Art Assets**, **App Testers**, **Comms Access** (rate limit increase).
These steps cannot be done over the API; list them for the user. `mcp__plugin_discord-dev_discord__portal_checklist` covers generic app items (such as OAuth2 redirects) but none of the Social SDK pages.

## Engine setup

### C++
- Add the `include` folder, and link `discord_partner_sdk` (`.dll` + `.lib` on Windows, `libdiscord_partner_sdk.so` on Linux, `.dylib` or, since 1.10, `discord_partner_sdk.framework` on macOS).
- `discordpp.h` is a header-only wrapper over the C API: define `DISCORDPP_IMPLEMENTATION` in exactly one `.cpp` before including it.

```cpp
#define DISCORDPP_IMPLEMENTATION
#include "discordpp.h"
#include <chrono>
#include <iostream>
#include <thread>

int main() {
  auto client = std::make_shared<discordpp::Client>();
  client->AddLogCallback([](auto message, auto severity) {
    std::cout << message << std::endl;
  }, discordpp::LoggingSeverity::Info);
  client->SetStatusChangedCallback([client](discordpp::Client::Status status,
                                            discordpp::Client::Error error, int32_t errorDetail) {
    std::cout << discordpp::Client::StatusToString(status) << std::endl;
    if (status == discordpp::Client::Status::Ready) { /* features available */ }
    else if (error != discordpp::Client::Error::None) {
      std::cerr << discordpp::Client::ErrorToString(error) << " " << errorDetail << std::endl;
    }
  });
  // Authenticate here (see account-linking.md), then UpdateToken + Connect.
  while (true) {
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
    discordpp::RunCallbacks();
  }
}
```

### Unity
- Unzip the package into `Packages` or add it from disk in the Package Manager.
- `using Discord.Sdk;` then `client = new Client();`, `client.AddLogCallback(OnLog, LoggingSeverity.Error);`, `client.SetStatusChangedCallback(OnStatusChanged);`. The plugin runs callbacks itself; no `RunCallbacks` call.
- Callback threading: `NativeMethods.UseSynchronizationContext` (default true) keeps callbacks on the game thread; set it false only if the game dispatches callbacks itself, and never call Unity APIs off the main thread. `NativeMethods.UnhandledException` reports exceptions thrown inside callbacks.

### Unreal Engine
- Copy the plugin to `Plugins/DiscordPartnerSDK` and add `"DiscordPartnerSDK"` to `PrivateDependencyModuleNames` in the module's `Build.cs`.
- `UDiscordLocalPlayerSubsystem` owns the client and runs callbacks: `ULocalPlayer::GetSubsystem<UDiscordLocalPlayerSubsystem>(LocalPlayer)`, then use `Discord->Client`.
- Types are prefixed: `UDiscordAuthorizationArgs`, `UDiscordAuthorizationCodeVerifier`, `UDiscordClientResult`, `UDiscordActivity`, enums `EDiscordClientStatus`, `EDiscordClientError`, `EDiscordLoggingSeverity`, `EDiscordAuthorizationTokenType`; delegates such as `FDiscordClientAuthorizationCallback`, `FDiscordClientTokenExchangeCallback`, `FDiscordClientUpdateTokenCallback`, `FDiscordClientUpdateRichPresenceCallback`, `FDiscordClientLogCallback`.

## Rate limits and Comms Access
Before approval, communication features have **per-application** limits:

| Operation | Limit |
|---|---|
| Lobby create/join | 100 per 2 hours |
| Lobby update (members, metadata, linked-channel invites) | 100 per 2 hours |
| Linking or unlinking channels | 20 per 2 hours |
| Lobby messages | 100 per 2 hours |
| Direct messages | 100 per 2 hours |

Handle limits in code: on failure, check `ClientResult::Retryable()` and wait `ClientResult::RetryAfter()` seconds.

To lift them, apply under **Discord Social SDK → Comms Access**. As summarized from the requirements (clarified 2026-07-07): account linking offered in game and easy to reach, Rich Presence with game invites and Ask to Join, a unified friends list with full Discord friends access, end-to-end flows that handle denial and failure, an unlisted video URL of the integration plus a development timeline, and age-appropriate protections. Discord may approve or deny. Never copy or persist the Discord friends list.

## Debugging
- `Client::SetLogDir` writes SDK logs; `AddLogCallback` streams them. Use Info or Verbose during development and Warning or Error in release builds.
- Since 1.8.14437 / 1.7.14433 / 1.6.14448 (2026-03-05), bearer tokens are filtered from logs, release builds log only errors and warnings, and debug builds print a warning.
- Debug symbols are published at `https://storage.googleapis.com/discord-public-symbols`.
- Display names with characters the game font lacks: use a Unicode-capable font, transliterate, or fall back to the username.
- The OpenAPI spec (github.com/discord/discord-api-spec) covers the HTTP side used by backends (`discord-rest-api`).

## Recent SDK and API changes (last 12 months, as of 2026-12)

| Date | Version / item | Change |
|---|---|---|
| 2026-11-19 | API (breaking) | Permanently revoking a game removes its game relationships; only transferable ones move to the provisional account |
| 2026-11-17 | 1.11.24259 | Xbox GDK 261000 (min 250400), PS5 14.000 (min 12.000), macOS min 12.0, Krisp on Xbox Series; `SetApplicationId` refreshes desktop presence; platform-only presence updates applied |
| 2026-10 | Docs | Overlay authorization behavior, `SetGameWindowPid`, `OpenAuthorizeDeviceScreen` takes the client ID, join callback hold of 180 s, invites for provisional users on desktop |
| 2026-09-22 | API | Age assurance may route more DMs to Message Requests |
| 2026-09-17 | Docs | Unlinking guide: always revoke tokens |
| 2026-09-01 | 1.10.19337 | `GetVoiceSettings` and `SetVoiceSettingsUpdatedCallback` |
| 2026-08-26 | Docs/portal | Account linking on web; Connection Entrypoint URL open to all apps |
| 2026-08-13 | 1.10.18687 | iOS ASWebAuthenticationSession fix |
| 2026-07-28 | 1.10.18247 | Rich Presence over RPC on Android, Xbox reads presence, WebRTC M130, `MessageHandle::AdditionalName`; C# bool marshaling hotfixes followed on 1.10/1.9/1.8 |
| 2026-07-22 | Docs | Provisional account guides split per method; bot token endpoint recommended |
| 2026-07-07, 2026-08-14 | API | Riot and Battle.net connections no longer returned by `GET /users/@me/connections` |
| 2026-06-25 | 1.9.17228 | AUTHORIZE_REQUEST resubscribe fix; Krisp bundled in Unity and Unreal packages |
| 2026-06-03 | API | New lobby HTTP endpoints |
| 2026-05-26 | Docs | Release cadence and support page |
| 2026-05-12 | 1.9.15780 | Krisp noise cancellation integration |
| 2026-04 | Docs | OIDC requirements, OIDC `refresh_token` grant deprecated, proximity voice and blocked-player muting guides |
| 2026-03-27 | 1.8.14856 | Debug plugins on iOS; party privacy fix (1.8.14587 on 2026-03-15 added debug libraries) |
| 2026-03-05 | 1.8.14437 and backports | Token filtering in logs; release builds log only warnings and errors |
| 2026-02-20 | Docs | Moderation guide |
| 2026-02-18 | Docs | Publisher-level account linking |
| 2026-02-12 | 1.8.13870 | PS5 OS 12.000; iOS code stripping |
| 2026-01-21 | API | `relationships.read` for Activities under the Social SDK terms (see `discord-activities`) |
| 2025-12-17 | 1.8.13395 | Moderation metadata on messages |
| 2025-12-16 | 1.6+ | Account linking from Discord entry points |

Older notable fixes: 1.7.13357 / 1.6.13305 Steam Deck `RegisterLaunchCommand` crash fix, 1.7 Apple and PSN identity providers and DAVE end-to-end encryption fixes. Pull exact notes with `mcp__plugin_discord-dev_discord__changelog`.
