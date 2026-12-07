> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Social features

Sources: https://docs.discord.com/developers/discord-social-sdk/development-guides/ (managing-relationships, creating-a-unified-friends-list, setting-rich-presence, managing-game-invites, managing-lobbies, sending-direct-messages, managing-voice-chat, linked-channels), https://docs.discord.com/developers/discord-social-sdk/how-to/integrate-moderation, https://docs.discord.com/developers/discord-social-sdk/how-to/voice-muting-for-blocked-players, https://docs.discord.com/developers/resources/lobby, https://docs.discord.com/developers/game-development/how-to-add-proximity-voice-chat-to-your-game, change log. Paraphrased.

All methods below are on `discordpp::Client` unless another class is named. Most take a callback with a `discordpp::ClientResult`; check `result.Successful()`, and on failure `Retryable()` / `RetryAfter()` (seconds).

## Relationships

Each `RelationshipHandle` has two independent types: `DiscordRelationshipType()` (Discord-wide) and `GameRelationshipType()` (this game only). Values of `discordpp::RelationshipType`: `Friend`, `PendingIncoming`, `PendingOutgoing`, `Blocked` (plus none).

| Action | Discord friends | Game friends |
|---|---|---|
| Send by username / by ID | `SendDiscordFriendRequest` / `SendDiscordFriendRequestById` | `SendGameFriendRequest` / `SendGameFriendRequestById` |
| Accept / reject / cancel | `AcceptDiscordFriendRequest`, `RejectDiscordFriendRequest`, `CancelDiscordFriendRequest` | `AcceptGameFriendRequest`, `RejectGameFriendRequest`, `CancelGameFriendRequest` |
| Remove | `RemoveDiscordAndGameFriend` | `RemoveGameFriend` |
| Limit | 1,000 Discord friends | No documented cap today; a per-game limit error exists |

- Game friends work for provisional accounts and stay inside the game. Discord friends appear in the Discord client.
- `BlockUser` / `UnblockUser` are **Discord-wide**: a block removes friendships in every game and is stored as the Discord relationship type. Blocking does not mute voice by itself; see voice below.
- Only call these on an explicit player action. Errors arrive as `ErrorType::HTTPError` with `ClientResult::ErrorCode()` codes such as 80001-80012 and 30002 (Discord friend limit reached); read the guide's table for each code.

### Unified friends list
- `GetRelationshipsByGroup(discordpp::RelationshipGroupType::OnlinePlayingGame | OnlineElsewhere | Offline)` returns pre-sorted groups that match the design guideline sections. Rebuild on `SetRelationshipGroupsUpdatedCallback`.
- Lower level: `GetRelationships()`, `SetRelationshipCreatedCallback`, `SetRelationshipDeletedCallback`, `SetUserUpdatedCallback`. `UserHandle` objects update in place.
- The SDK exposes only activities for the current game, not what friends play elsewhere.

## Rich Presence through the SDK

```cpp
discordpp::Activity activity{};
activity.SetType(discordpp::ActivityTypes::Playing);
activity.SetDetails("Ranked match");
activity.SetState("In queue");
discordpp::ActivityParty party{};
party.SetId("party-1234");
party.SetCurrentSize(1);
party.SetMaxSize(4);
activity.SetParty(party);
discordpp::ActivitySecrets secrets{};
secrets.SetJoin("opaque-join-secret");
activity.SetSecrets(secrets);
activity.SetSupportedPlatforms(discordpp::ActivityGamePlatforms::Desktop);
client->UpdateRichPresence(activity, [](discordpp::ClientResult result) {});
```

- Other setters: `SetName`, `SetStateUrl`, `SetDetailsUrl`, `SetStatusDisplayType(discordpp::StatusDisplayTypes::Name | State | Details)`, `SetAssets` (`ActivityAssets`: `SetLargeImage`, `SetLargeText`, `SetLargeUrl`, `SetSmallImage`, `SetSmallText`, `SetSmallUrl`, `SetInviteCoverImage`), `SetTimestamps` (`ActivityTimestamps::SetStart` / `SetEnd`, **Unix seconds** in the SDK), `AddButton(discordpp::ActivityButton)` (up to 2, shown only to other users).
- Assets: upload up to 300 art assets under **Rich Presence → Art Assets** (1024×1024 recommended; keys are lowercased) or pass an external image URL. Field semantics and best practices: `discord-game-integration`.
- **Without authentication:** call `Client::SetApplicationId(APP_ID)` and `UpdateRichPresence`; the SDK talks to the local Discord client over RPC. Works on desktop and, since SDK 1.10, Android; not on iOS, consoles or web. As of 2026-12 (SDK 1.11.24259), `SetApplicationId` refreshes desktop presence immediately and changes to `SetSupportedPlatforms` alone are no longer ignored.

## Game invites
1. Publish an activity with a **party** (`SetId`, sizes), a **join secret** and **supported platforms**. Without all three, Discord shows no invite or "Ask to Join" button.
2. Register how to launch the game on this machine at every startup: `RegisterLaunchCommand(APP_ID, "yourgame://")` or `RegisterLaunchSteamApplication(APP_ID, STEAM_APP_ID)`.
3. Send: `SendActivityInvite(userId, message, callback)`. Receive: `SetActivityInviteCreatedCallback` gives an `ActivityInvite`; accept with `AcceptActivityInvite(invite, callback(result, joinSecret))`.
4. Join from Discord's UI: `SetActivityJoinCallback(joinSecret)`. Register it **before** `Connect()`; on a cold launch Discord holds the join for 180 seconds (documented 2026-10-15).
5. Ask to Join: `SendActivityJoinRequest` and `SendActivityJoinRequestReply`.
- The invite message text needs the communication scopes; otherwise it arrives empty.
- Mobile: set an HTTPS deep link URL on the portal's General page; Discord appends `/_discord/join?secret=...`.
- A player on a provisional account whose full Discord account runs on the same machine (documented 2026-10-20): invites sent to the Discord account do not fire `SetActivityInviteCreatedCallback` in the game; the player accepts them in Discord, which launches the game and delivers the join secret through `SetActivityJoinCallback`.
- Testing needs two accounts; presence is public, so use a test account.

## Lobbies (communication scopes)
- Client: `CreateOrJoinLobby(secret, callback(result, lobbyId))`, `CreateOrJoinLobbyWithMetadata`, `LeaveLobby`. The secret is per app and expires after 30 days. Lobbies created over HTTP cannot be joined this way.
- Limits: 1,000 members per lobby, 100 lobbies per user per game; keep voice to about 25 participants.
- Disconnecting does not leave a lobby. A lobby nobody is connected to is shut down after its idle timeout: 5 minutes by default, settable over HTTP with `idle_timeout_seconds` (5 to 604800).
- Callbacks: `SetLobbyCreatedCallback`, `SetLobbyDeletedCallback`, `SetLobbyUpdatedCallback`, `SetLobbyMemberAddedCallback`, `SetLobbyMemberRemovedCallback`, `SetLobbyMemberUpdatedCallback`; read state with `GetLobbyHandle`.
- Messages: `SendLobbyMessage`, `SetMessageCreatedCallback` + `GetMessageHandle`, history with `GetLobbyMessagesWithLimit` (up to 200 messages from the last 72 hours). A `MessageHandle::DisclosureType` marks the legal disclosure message the SDK injects.
- HTTP (bot token): `POST /lobbies`, `GET/PATCH/DELETE /lobbies/{lobby.id}`, `PUT/DELETE /lobbies/{lobby.id}/members/{user.id}`, `POST .../members/bulk`, `DELETE .../members/@me`, `PATCH .../channel-linking`, lobby messages, and invite endpoints (new endpoints added 2026-06-03). Metadata maps are limited to 1,000 characters in total. Member flag `CanLinkLobby` (`1 << 0`) allows linking a channel. As of 2026-12, create/modify/bulk calls with more than 25 members are rejected with 400 (documented 2026-11-16). A member `additional_name` (1-80 characters) can be set only over HTTP and read with `MessageHandle::AdditionalName` (SDK 1.10). Confirm fields with `mcp__plugin_discord-dev_discord__get_object`.

## Direct messages (communication scopes)
- `SendUserMessage(userId, text, callback)`; `SetMessageCreatedCallback`, `SetMessageUpdatedCallback`, `SetMessageDeletedCallback`. The SDK caches 25 messages per channel.
- History: `GetUserMessageSummaries`, `GetUserMessagesWithLimit` (up to 200 messages from the last 72 hours, newest first; both users must have played the game).
- `MessageHandle::AdditionalContent` describes attachments the game cannot render; offer `CanOpenMessageInDiscord` / `OpenMessageInDiscord`. `OpenConnectedGamesSettingsInDiscord` opens the player's settings. Call `SetShowingChat(true)` while chat is on screen so Discord can suppress duplicate notifications.
- Provisional recipients get messages only while in game. One-to-one chats with at least one full Discord user, and linked lobbies, sync to the Discord client.
- As of 2026-12, age assurance changes (2026-09-22) may route more DMs to Message Requests.

## Voice (communication scopes)
- Start in a lobby: `StartCall(lobbyId)` or `StartCallWithAudioCallbacks` (raw PCM per user via `Client::UserAudioReceivedCallback`, with `outShouldMuteData` to silence playback). End with `EndCall` / `EndCalls`; get one with `GetCall`.
- Global (override per-call): `SetSelfMuteAll`, `SetSelfDeafAll`, `SetInputVolume`, `SetOutputVolume`. Per call (`discordpp::Call`): `SetSelfMute`, `SetSelfDeaf`, `SetParticipantVolume`, `SetLocalMute`, `SetVADThreshold`, `SetParticipantChangedCallback`. State via `LobbyHandle::GetCallInfoHandle` and `VoiceStateHandle::SelfMute` / `SelfDeaf`.
- Processing: `SetNoiseSuppression`, `SetEchoCancellation`, `SetAutomaticGainControl` (on by default); Krisp via `SetNoiseCancellation` (off by default, replaces suppression; bundled in Unity and Unreal packages since 1.9.17228). Missing-mic detection: `SetNoAudioInputThreshold` (default -100, disabled) + `SetNoAudioInputCallback`.
- Read device and processing state with `GetVoiceSettings` and `SetVoiceSettingsUpdatedCallback` (read-only `discordpp::VoiceSettings`, SDK 1.10.19337, 2026-09-01).
- Logs: `SetVoiceLogDir` right after creating the client, `AddVoiceLogCallback`, `SetAecDump` for echo issues.
- Blocked players: store a per-member `mute_list` in lobby member metadata and mute locally (guide 2026-04-24). Proximity chat: see the proximity voice guide (2026-04-23). Discord-side voice for bots is a different topic: `discord-voice`.

## Linked channels (limited access, communication scopes)
- A lobby can mirror a Discord text channel. Requirements: a text channel that is not age-restricted and not already linked; the user has Manage Channels, View Channel and Send Messages; the lobby member has `CanLinkLobby`; the lobby was created over HTTP (client-secret lobbies cannot link).
- Flow: `GetUserGuilds` → `GetGuildChannels(guildId)` (each `GuildChannel` carries `isLinkable` and `isViewableAndWriteableByAllMembers`) → `LinkChannelToLobby` / `UnlinkChannelFromLobby`. `JoinLinkedLobbyGuild` sends players a one-time server invite (linked accounts only; consoles display the URL).
- Warn the user that linking a private channel makes its messages visible to everyone in the lobby.

## Moderation
As of 2026-12 (guide 2026-02-20, SDK 1.8.13395):
- Subscribe to Webhook Events `LOBBY_MESSAGE_CREATE`/`UPDATE` and `GAME_DIRECT_MESSAGE_CREATE`/`UPDATE` (see `discord-webhooks-and-events`).
- Attach verdicts with `PUT /lobbies/{lobby.id}/messages/{message.id}/moderation-metadata` or `PUT /partner-sdk/dms/{user_id_1}/{user_id_2}/messages/{message.id}/moderation-metadata` (204; up to 5 keys, key 1,024 and value 2,000 characters).
- The game reads `MessageHandle::ModerationMetadata()` in `SetMessageUpdatedCallback` and hides or annotates. Editing a message clears its metadata; metadata-only updates do not fire webhooks.
- Voice moderation hooks into `StartCallWithAudioCallbacks`.
