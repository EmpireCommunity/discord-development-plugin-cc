> Verified: 2026-12-07 against discord-api-docs@0a2391b, embedded-app-sdk@b5f4774 (main after the v2.5.0 tag; includes unreleased changes), npm @discord/embedded-app-sdk 2.5.0 (installed) and 2.3.1/2.4.0/2.4.1 (published `output/commands/index.mjs`).

# SDK commands, events, layout, mobile and Rich Presence

Sources: SDK `src/commands/index.ts`, `src/commands/*.ts`, `src/schema/events.ts`, `src/schema/common.ts`, `src/generated/schemas.ts`, `CHANGELOG.md`, `docs/embedded-app-sdk-v1-migration.md`; https://docs.discord.com/developers/developer-tools/embedded-app-sdk, https://docs.discord.com/developers/activities/development-guides/user-actions, .../layout, .../mobile, https://docs.discord.com/developers/rich-presence/using-with-the-embedded-app-sdk, change log 2025-07-17, 2025-08-11, 2026-10-06.

**The SDK source is the authority for names, but the reference snapshot is `main` after the v2.5.0 tag (2026-05-04), not a release.** Some names below are newer than any published package, and the docs page both omits commands and lists an event that `main` no longer has. Always check the version installed in the project (`node_modules/@discord/embedded-app-sdk/package.json`) and its `.d.ts` typings before using anything marked "main only", "not on docs page" or "docs only".

## Methods on the SDK object

`ready()`, `subscribe(event, listener, args?)`, `unsubscribe(event, listener, args?)`, `close(code, message)`. Properties: `clientId`, `instanceId`, `customId`, `referrerId`, `platform`, `guildId`, `channelId`, `locationId`, `mobileAppVersion`, `sdkVersion`, `configuration`, `commands`.

## Commands (`discordSdk.commands.*`, SDK `main` at b5f4774)

| Command | Scopes (docs) | Notes |
|---|---|---|
| `authorize(args)` | none | returns `{code}`; see `sdk-lifecycle-and-auth.md` |
| `authenticate({access_token})` | none | returns user, scopes, expiry, application |
| `getActivityInstanceConnectedParticipants()` (SDK 2.4.0+; before that `getInstanceConnectedParticipants()`) | none | `{participants: [{id, username, global_name?, discriminator, avatar?, flags, bot, nickname?, ...}]}`. See the rename section below |
| `getChannel({channel_id})` | `guilds`; group DMs also `dm_channels.read` (approval) | per the source comment, also works without OAuth for a channel in the current guild if the app's bot is installed there |
| `getChannelPermissions()` | `guilds.members.read` | bigint on web, decimal string on mobile; always none in (G)DMs. Check with `PermissionUtils.can(Permissions.X, permissions)` |
| `getEntitlements()`, `getSkus()`, `startPurchase({sku_id})` | see live docs | monetization; `startPurchase` is web only (iOS and Android unsupported per the SDK reference page); see the `discord-monetization` skill |
| `getPlatformBehaviors()` | none | `{iosKeyboardResizesView?}` |
| `getRelationships()` | `relationships.read` | Social SDK terms; see lifecycle reference |
| `getUser({id})` | not on docs page | added in SDK 2.0.0 |
| `userSettingsGetLocale()` | `identify` | `{locale}` |
| `setActivity({activity})` | `rpc.activities.write` | Rich Presence, below |
| `setConfig({use_interactive_pip})` | none | whether PIP is interactive |
| `setOrientationLockState({...})` | none | below |
| `openExternalLink({url})` | none | `url` max 8000 chars; returns `{opened: boolean or null}`; user sees a confirm modal ("Trust this Domain" skips it next time) |
| `openInviteDialog()` | none | fails in (G)DM contexts (`INVALID_CHANNEL`) and without `CREATE_INSTANT_INVITE` (`INVALID_PERMISSIONS`); check `getChannelPermissions` first |
| `openShareMomentDialog({mediaUrl})` | none, but must be authenticated | `mediaUrl` must be a Discord CDN URL (max 1024). Upload first with `POST /applications/{application.id}/attachment` (Bearer token, multipart `file`) and pass the returned `attachment.url` |
| `shareLink({message, custom_id?, link_id?})` | none | `message` max 1000, `custom_id`/`link_id` max 64. Returns `{success, didCopyLink, didSendMessage}` |
| `inviteUserEmbedded({user_id, content?})` | not on docs page | added in SDK 2.0.0 ("activity invite command"); `content` max 1024 |
| `openUserProfile({user_id})` | main only (no changelog entry) | returns `{opened}` |
| `initiateImageUpload()` | none | opens the client's upload flow; returns `{image_url}` |
| `encourageHardwareAcceleration()` | none | returns `{enabled}`; changing the setting restarts Discord, so call it right after `ready()` |
| `captureLog({level, message})` | none | forward a log line to the client |
| `getContext()`, `getGuild()`, `getGuildMember()`, `getRoles()`, `getChannels()`, `getCurrentUser()`, `getCurrentUserGuildMember()` | main only (no changelog entry up to 2.5.0) | may be unreleased; use only if the installed typings have them |
| `getQuest`, `getQuestEnrollmentStatus`, `questStartTimer` | not on docs page | Quests commands added in SDK 2.3-2.5 (2025-09 to 2026-05) |
| `requestProxyTicketRefresh()` | main only (no changelog entry) | |

Every command the running Discord client does not know yet rejects with `RPCErrorCodes.INVALID_COMMAND` (4002). Wrap newer commands in `try/catch` and degrade (production-readiness guide, "Backward Compatibility").

## Events (`subscribe` / `unsubscribe`)

| Event | Scopes | Payload / notes |
|---|---|---|
| `READY` | none | non-subscription; awaited by `ready()` |
| `ERROR` | none | non-subscription; command errors reject the command's promise |
| `ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE` | none | `{participants}` (same shape as the command) |
| `ACTIVITY_LAYOUT_MODE_UPDATE` | none | `{layout_mode}`: `FOCUSED` 0, `PIP` 1, `GRID` 2 (`Common.LayoutModeTypeObject`) |
| `THERMAL_STATE_UPDATE` | none | `{thermal_state}`: `NOMINAL` 0, `FAIR` 1, `SERIOUS` 2, `CRITICAL` 3; Android 10+ only on Android |
| `VOICE_STATE_UPDATE` | `rpc.voice.read` | subscribe args `{channel_id}` |
| `SPEAKING_START`, `SPEAKING_STOP` | `rpc.voice.read` | subscribe args `{channel_id}` (or `lobby_id`); payload has `user_id` |
| `CURRENT_USER_UPDATE` | `identify` | user object |
| `CURRENT_GUILD_MEMBER_UPDATE` | `identify`, `guilds.members.read` | subscribe args `{guild_id}` |
| `RELATIONSHIP_UPDATE` | `relationships.read` | |
| `ENTITLEMENT_CREATE` | see live docs | `{entitlement}`; the docs page still marks it "coming soon". Treat it only as a hint to refresh, and verify entitlements on the backend (see the `discord-monetization` skill) |
| `ACTIVITY_JOIN` | not on docs page | re-added in SDK 2.2.0; payload `{applicationId, secret}` |
| `QUEST_ENROLLMENT_STATUS_UPDATE` | not on docs page | added with the Quests commands (SDK 2.3.0) |

Type listeners with `EventPayloadData<'EVENT_NAME'>`. Discord publishes the current thermal state on subscription (mobile guide).

**Docs vs source mismatches (as of 2026-12):**
- The docs list an `ORIENTATION_UPDATE` event and `Common.OrientationTypeObject`. Discord's sample app on SDK 2.4.0 still uses both, but neither exists on `main` at b5f4774 (`Events` enum, `schema/common.ts`), so they are probably being removed. Use them only if the installed typings include them; otherwise use CSS media queries or `window.matchMedia('(orientation: portrait)')`.
- The layout guide still shows `subscribeToLayoutModeUpdatesCompat` / `unsubscribeFromLayoutModeUpdatesCompat` and `ACTIVITY_PIP_MODE_UPDATE`. Those were **removed in SDK 1.0**; subscribe to `ACTIVITY_LAYOUT_MODE_UPDATE` instead (SDK v1 migration doc).

## The participants command rename (2026-10-06)

The change log of 2026-10-06 renamed `getInstanceConnectedParticipants` to **`getActivityInstanceConnectedParticipants`** and says the old name will be removed in a future major version. The published packages had the new name earlier than that entry: npm releases 2.4.0, 2.4.1 and 2.5.0 (latest as of 2026-12) expose `getActivityInstanceConnectedParticipants` and keep `getInstanceConnectedParticipants` as a backward-compatibility alias (also in `DiscordSDKMock`); 2.3.1 and earlier have only the old name. SDK `main` (b5f4774) has already dropped the alias. So require SDK 2.4.0+ and call the new name, as `examples/js/client.ts` does. `getActivityInstanceConnectedParticipants is not a function` (or a TypeScript "property does not exist") means an SDK older than 2.4.0; `getInstanceConnectedParticipants is not a function` means an SDK without the alias. Discord's samples (on 2.4.0) still call the old name. The response type is `GetActivityInstanceConnectedParticipantsResponse` (`Types` export), and the matching event is `ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE`.

## Layout and orientation

- Three layout modes: focused, picture-in-picture (PIP), grid. React to `ACTIVITY_LAYOUT_MODE_UPDATE`: hide secondary UI and pause heavy rendering in PIP/grid.
- `setConfig({use_interactive_pip: true})` lets users interact with the PIP view.
- `setOrientationLockState({lock_state, picture_in_picture_lock_state?, grid_lock_state?})` with `Common.OrientationLockStateTypeObject` values `UNLOCKED` 1, `PORTRAIT` 2, `LANDSCAPE` 3:
  - `lock_state` applies when focused. PIP falls back to `lock_state`; grid falls back to the PIP value, then `lock_state`.
  - Omitting (`undefined`) a PIP or grid value leaves it unchanged; `null` clears it so the fallback applies.
- Set a **default orientation in the portal** (separately for phones and tablets) so the Activity opens in the right orientation before the SDK loads.

## Mobile

- Supported platforms are opt-in per platform in Activities → Settings (web/desktop by default).
- Respect safe areas with Discord's CSS variables, falling back to `env()`:
  `--discord-safe-area-inset-top|bottom|left|right` (for example `padding-top: var(--discord-safe-area-inset-top, env(safe-area-inset-top))`).
- Watch `THERMAL_STATE_UPDATE` and reduce work at `SERIOUS`/`CRITICAL`.
- `getPlatformBehaviors()` tells whether the iOS keyboard resizes the view.
- `discordSdk.platform` is `'mobile'` or `'desktop'` (from the URL, available before `ready()`).
- The design-patterns page warns that heavy WASM stutters on older iOS devices during the first minutes; keep time-to-first-interaction low.

## Rich Presence from the SDK (`setActivity`)

- Needs `rpc.activities.write` in `authorize`. By default a connected user shows only the app icon (and "Ask to Join" for viewers who can join).
- `activity` is a partial activity object; fields allowed by the SDK: `type`, `state`, `state_url`, `details`, `details_url`, `timestamps {start, end}`, `assets {large_image, large_text, large_url, small_image, small_text, small_url}`, `party {id, size: [current, max]}`, `secrets {join, match}`, `instance`. All optional and nullable.
- The app name cannot be changed from presence. The `(x of y)` badge only renders when `party.size` is set.
- `*_url` fields (clickable state/details/images) arrived 2025-07-17 and are in SDK 2.1+.
- Asset keys uploaded under Rich Presence → Art Assets become lowercase; reference them in lowercase. External image URLs are allowed in `large_image`/`small_image` and are not subject to the proxy (uploaded assets: PNG, JPEG, WebP; external URLs also GIF, animated WebP, AVIF).
- Field details and limits: fetch https://docs.discord.com/developers/rich-presence/using-with-the-embedded-app-sdk.md.
