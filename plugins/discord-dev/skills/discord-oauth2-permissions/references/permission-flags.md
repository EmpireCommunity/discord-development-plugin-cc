> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (with discord-api-types 0.38.62), discord.py@2.8.0a (65232c3).

# Permission flags

Sources: https://docs.discord.com/developers/topics/permissions (Bitwise Permission Flags), https://docs.discord.com/developers/topics/oauth2#two-factor-authentication-requirement, change log entries 2025-11-24 ("Permission Changes Going into Effect February 2026") and 2026-10-29 ("Voice Channel Status Permission Clarification"). Names in the library columns were checked in `discord-api-types/payloads/common.d.ts` (`PermissionFlagsBits`) and `discord/permissions.py`. New flags appear without notice: **fetch the live page** before hard-coding a full mask.

## Serialization

- A permission set is an arbitrary-size integer, **sent and received as a decimal string** in API v8+ (`"2112"`, not `2112`), in `permissions`, `allow`, `deny`, `default_member_permissions`, `app_permissions` and `install_params.permissions`.
- Bits already exceed 2^31, and JavaScript bitwise operators on `number` truncate to 32 bits (`1 << 40` is `256`), so use a big integer: `BigInt(str)` in JavaScript, `int(str)` in Python. Never `Number()` or `parseInt()`.
- Combine with OR (`|`), test with AND (`(perms & flag) === flag`), remove with AND NOT (`perms & ~flag`).
- Bit 47 is not documented; do not assign it a meaning.
- The deprecated API v6 used numbers and separate `permissions_new` / `allow_new` / `deny_new` fields; ignore them on v10.
- In the URL `permissions` query parameter and in `install_params`, the same decimal string is used.

Library types:
- discord.js: `PermissionsBitField` (holds a `bigint`; `.has(flag, checkAdmin = true)`, `.missing(flags)`, `.any(...)`, `.toArray()`, `.serialize()`, `PermissionsBitField.resolve(...)`, `PermissionsBitField.All`, `PermissionsBitField.Default`) and the `PermissionFlagsBits` constants (re-exported from discord-api-types). `ManageEmojisAndStickers` is a deprecated alias of `ManageGuildExpressions`.
- discord.py: `discord.Permissions` (an `int`-backed flag class with one boolean attribute per flag, `.value`, and presets such as `Permissions.none()`, `.all()`, `.text()`, `.voice()`, `.elevated()`, `.advanced()`), and `discord.PermissionOverwrite` (each attribute `True`/`False`/`None` for allow/deny/inherit; `.pair()` returns the `(allow, deny)` `Permissions`).

## Applies to

`T` = text-like channels (GUILD_TEXT, GUILD_ANNOUNCEMENT, GUILD_FORUM, GUILD_MEDIA), `V` = GUILD_VOICE, `S` = GUILD_STAGE_VOICE. Only flags with a channel letter take effect in **channel overwrites**; "guild only" flags are meaningful on roles only.

**2FA**: elevated permissions. In guilds with server-wide 2FA enabled, Discord requires the bot **owner's** account to have 2FA for a bot that uses them (`topics/oauth2#two-factor-authentication-requirement`).

## Table (as of 2026-12)

| Permission | Bit | Decimal value | discord.js `PermissionFlagsBits.` | discord.py `Permissions.` | Applies to | Notes |
|---|---|---|---|---|---|---|
| `CREATE_INSTANT_INVITE` | `1 << 0` | 1 | `CreateInstantInvite` | `create_instant_invite` | T V S |  |
| `KICK_MEMBERS` | `1 << 1` | 2 | `KickMembers` | `kick_members` | guild only | 2FA |
| `BAN_MEMBERS` | `1 << 2` | 4 | `BanMembers` | `ban_members` | guild only | 2FA |
| `ADMINISTRATOR` | `1 << 3` | 8 | `Administrator` | `administrator` | guild only | 2FA; grants everything and bypasses overwrites |
| `MANAGE_CHANNELS` | `1 << 4` | 16 | `ManageChannels` | `manage_channels` | T V S | 2FA |
| `MANAGE_GUILD` | `1 << 5` | 32 | `ManageGuild` | `manage_guild` | guild only | 2FA; needed to install apps to a server |
| `ADD_REACTIONS` | `1 << 6` | 64 | `AddReactions` | `add_reactions` | T V S | new reactions only; reacting with an existing one does not need it |
| `VIEW_AUDIT_LOG` | `1 << 7` | 128 | `ViewAuditLog` | `view_audit_log` | guild only |  |
| `PRIORITY_SPEAKER` | `1 << 8` | 256 | `PrioritySpeaker` | `priority_speaker` | V |  |
| `STREAM` | `1 << 9` | 512 | `Stream` | `stream` | V S | go live |
| `VIEW_CHANNEL` | `1 << 10` | 1024 | `ViewChannel` | `view_channel` (alias `read_messages`) | T V S | read text channels, join voice; survives timeouts |
| `SEND_MESSAGES` | `1 << 11` | 2048 | `SendMessages` | `send_messages` | T V S | also creates forum posts; not valid inside threads |
| `SEND_TTS_MESSAGES` | `1 << 12` | 4096 | `SendTTSMessages` | `send_tts_messages` | T V S |  |
| `MANAGE_MESSAGES` | `1 << 13` | 8192 | `ManageMessages` | `manage_messages` | T V S | 2FA; delete others' messages; no longer pins (see PIN_MESSAGES) |
| `EMBED_LINKS` | `1 << 14` | 16384 | `EmbedLinks` | `embed_links` | T V S |  |
| `ATTACH_FILES` | `1 << 15` | 32768 | `AttachFiles` | `attach_files` | T V S |  |
| `READ_MESSAGE_HISTORY` | `1 << 16` | 65536 | `ReadMessageHistory` | `read_message_history` | T V S | survives timeouts |
| `MENTION_EVERYONE` | `1 << 17` | 131072 | `MentionEveryone` | `mention_everyone` | T V S | @everyone and @here |
| `USE_EXTERNAL_EMOJIS` | `1 << 18` | 262144 | `UseExternalEmojis` | `use_external_emojis` (alias `external_emojis`) | T V S |  |
| `VIEW_GUILD_INSIGHTS` | `1 << 19` | 524288 | `ViewGuildInsights` | `view_guild_insights` | guild only |  |
| `CONNECT` | `1 << 20` | 1048576 | `Connect` | `connect` | V S |  |
| `SPEAK` | `1 << 21` | 2097152 | `Speak` | `speak` | V |  |
| `MUTE_MEMBERS` | `1 << 22` | 4194304 | `MuteMembers` | `mute_members` | V S |  |
| `DEAFEN_MEMBERS` | `1 << 23` | 8388608 | `DeafenMembers` | `deafen_members` | V |  |
| `MOVE_MEMBERS` | `1 << 24` | 16777216 | `MoveMembers` | `move_members` | V S |  |
| `USE_VAD` | `1 << 25` | 33554432 | `UseVAD` | `use_voice_activation` | V | "Use Voice Activity" in the client |
| `CHANGE_NICKNAME` | `1 << 26` | 67108864 | `ChangeNickname` | `change_nickname` | guild only |  |
| `MANAGE_NICKNAMES` | `1 << 27` | 134217728 | `ManageNicknames` | `manage_nicknames` | guild only |  |
| `MANAGE_ROLES` | `1 << 28` | 268435456 | `ManageRoles` | `manage_roles` (alias `manage_permissions`) | T V S | 2FA; "Manage Permissions" on a channel |
| `MANAGE_WEBHOOKS` | `1 << 29` | 536870912 | `ManageWebhooks` | `manage_webhooks` | T V S | 2FA |
| `MANAGE_GUILD_EXPRESSIONS` | `1 << 30` | 1073741824 | `ManageGuildExpressions` | `manage_expressions` | guild only | 2FA; edit/delete emojis, stickers, sounds by anyone |
| `USE_APPLICATION_COMMANDS` | `1 << 31` | 2147483648 | `UseApplicationCommands` | `use_application_commands` | T V S |  |
| `REQUEST_TO_SPEAK` | `1 << 32` | 4294967296 | `RequestToSpeak` | `request_to_speak` | S |  |
| `MANAGE_EVENTS` | `1 << 33` | 8589934592 | `ManageEvents` | `manage_events` | V S | edit/delete events by anyone |
| `MANAGE_THREADS` | `1 << 34` | 17179869184 | `ManageThreads` | `manage_threads` | T | 2FA; also sees all private threads |
| `CREATE_PUBLIC_THREADS` | `1 << 35` | 34359738368 | `CreatePublicThreads` | `create_public_threads` | T | public and announcement threads |
| `CREATE_PRIVATE_THREADS` | `1 << 36` | 68719476736 | `CreatePrivateThreads` | `create_private_threads` | T |  |
| `USE_EXTERNAL_STICKERS` | `1 << 37` | 137438953472 | `UseExternalStickers` | `use_external_stickers` (alias `external_stickers`) | T V S |  |
| `SEND_MESSAGES_IN_THREADS` | `1 << 38` | 274877906944 | `SendMessagesInThreads` | `send_messages_in_threads` | T |  |
| `USE_EMBEDDED_ACTIVITIES` | `1 << 39` | 549755813888 | `UseEmbeddedActivities` | `use_embedded_activities` | T V | Activities |
| `MODERATE_MEMBERS` | `1 << 40` | 1099511627776 | `ModerateMembers` | `moderate_members` | guild only | timeouts (see computing-permissions.md); "Timeout Members" in the client |
| `VIEW_CREATOR_MONETIZATION_ANALYTICS` | `1 << 41` | 2199023255552 | `ViewCreatorMonetizationAnalytics` | `view_creator_monetization_analytics` | guild only | 2FA |
| `USE_SOUNDBOARD` | `1 << 42` | 4398046511104 | `UseSoundboard` | `use_soundboard` | V |  |
| `CREATE_GUILD_EXPRESSIONS` | `1 << 43` | 8796093022208 | `CreateGuildExpressions` | `create_expressions` | guild only | create; edit/delete own |
| `CREATE_EVENTS` | `1 << 44` | 17592186044416 | `CreateEvents` | `create_events` | V S | create; edit/delete own |
| `USE_EXTERNAL_SOUNDS` | `1 << 45` | 35184372088832 | `UseExternalSounds` | `use_external_sounds` | V |  |
| `SEND_VOICE_MESSAGES` | `1 << 46` | 70368744177664 | `SendVoiceMessages` | `send_voice_messages` | T V S |  |
| `SET_VOICE_CHANNEL_STATUS` | `1 << 48` | 281474976710656 | `SetVoiceChannelStatus` | `set_voice_channel_status` | V |  |
| `SEND_POLLS` | `1 << 49` | 562949953421312 | `SendPolls` | `send_polls` (alias `create_polls`) | T V S |  |
| `USE_EXTERNAL_APPS` | `1 << 50` | 1125899906842624 | `UseExternalApps` | `use_external_apps` | T V S | public responses from user-installed apps |
| `PIN_MESSAGES` | `1 << 51` | 2251799813685248 | `PinMessages` | `pin_messages` | T | required to pin since 2026-02-23 |
| `BYPASS_SLOWMODE` | `1 << 52` | 4503599627370496 | `BypassSlowmode` | `bypass_slowmode` | T V S | required to skip slowmode since 2026-02-23 |

Sum of every documented flag above: `8866461766385663` (for reference only; never request it, see R3).

## Recent changes (as of 2026-12)

- **The 2026-02-23 split took effect** (change log 2025-11-24): pinning needs `PIN_MESSAGES` (`MANAGE_MESSAGES` alone no longer works); bots need `CREATE_GUILD_EXPRESSIONS` to create emoji and stickers and `CREATE_EVENTS` to create scheduled events (the `MANAGE_*` versions alone no longer work); skipping slowmode needs `BYPASS_SLOWMODE` (bots are not subject to slowmode, so this mostly affects users). Re-check install links and `default_member_permissions` written before 2026.
- **2026-10-29**: a member already connected to a voice channel can set its status with `SET_VOICE_CHANNEL_STATUS` even without `CONNECT`; members not connected still also need `MANAGE_CHANNELS`.
- `USE_EXTERNAL_APPS` (bit 50) controls whether user-installed apps that are **not** also installed in the server may post public responses; when it is off for the invoking user, the app's responses become ephemeral.

## Common bundles (build them from flags, not magic numbers)

| Bot does | Request |
|---|---|
| Only answers slash commands with interaction responses | Nothing beyond `applications.commands`; add `bot` only if a bot user is needed (`interactions/application-commands#authorizing-your-application`) |
| Posts messages in channels on its own | `VIEW_CHANNEL`, `SEND_MESSAGES`, plus `EMBED_LINKS` / `ATTACH_FILES` if used; `SEND_MESSAGES_IN_THREADS` for threads |
| Reads history to act on old messages | `VIEW_CHANNEL`, `READ_MESSAGE_HISTORY` |
| Moderation (timeout, kick, ban) | `MODERATE_MEMBERS`, `KICK_MEMBERS`, `BAN_MEMBERS` as needed, and a bot role placed above the targets |
| Assigns roles | `MANAGE_ROLES`, and a bot role above every role it assigns |
| Pins messages | `PIN_MESSAGES` |
| Plays audio | `VIEW_CHANNEL`, `CONNECT`, `SPEAK` |

Derive the list from the REST calls the code makes (R3), and look up each endpoint's required permission on its docs page.
