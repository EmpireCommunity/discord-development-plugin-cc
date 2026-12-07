> Verified: 2026-12-07 against discord-api-docs@0a2391b (resources/voice, resources/stage-instance, resources/soundboard, resources/channel, topics/permissions, events/gateway, events/gateway-events, change-log), discord.js@14.28.1, discord.py@2.8.0a.

# Permissions, intents, limits, Stages, soundboard and voice channel status

Read this for anything voice-adjacent that is not the audio pipeline: which permission or intent a feature needs, numeric limits, Stage channels, the soundboard API, and voice channel status. Volatile values carry "as of 2026-12"; confirm them on the live pages (append `.md` to any docs URL, or use the plugin's `read_doc` tool).

## Contents
1. Permissions
2. Intents and events
3. Limits
4. Stage channels and Stage instances
5. Soundboard
6. Voice channel status and start time
7. Voice state endpoints and regions

## 1. Permissions

From https://docs.discord.com/developers/topics/permissions (as of 2026-12):

| Permission | Bit | Needed for |
|---|---|---|
| `CONNECT` | `1 << 20` | Joining a voice or Stage channel |
| `SPEAK` | `1 << 21` | Sending audio in a voice channel; also sending soundboard sounds |
| `MUTE_MEMBERS` | `1 << 22` | Server-muting; unsuppressing yourself or others on a Stage |
| `DEAFEN_MEMBERS` | `1 << 23` | Server-deafening |
| `MOVE_MEMBERS` | `1 << 24` | Moving or disconnecting members; also lets a bot join a **full** channel |
| `USE_VAD` | `1 << 25` | Voice activity detection (users; bots send audio without push-to-talk) |
| `PRIORITY_SPEAKER` | `1 << 8` | Priority speaker flag in Speaking |
| `STREAM` | `1 << 9` | Go Live (users) |
| `REQUEST_TO_SPEAK` | `1 << 32` | Requesting to speak on a Stage |
| `USE_SOUNDBOARD` | `1 << 42` | Playing soundboard sounds |
| `USE_EXTERNAL_SOUNDS` | `1 << 45` | Playing sounds from other servers |
| `SET_VOICE_CHANNEL_STATUS` | `1 << 48` | Setting a voice channel's status |
| `CREATE_GUILD_EXPRESSIONS` / `MANAGE_GUILD_EXPRESSIONS` | | Creating / managing soundboard sounds |

Implicit permissions: denying `CONNECT` on a voice or Stage channel also denies other permissions there (for example `MANAGE_CHANNELS`), except that a member already connected can still set the channel status (changelog 2026-10-29, as of 2026-12). Being connected to a voice channel also counts as being able to view it (channel visibility rules, relevant since channel obfuscation went live for all bots on 2026-11-16).

Add `Connect` and `Speak` (plus `ViewChannel`) to the bot's install link permissions; see the `discord-oauth2-permissions` skill.

## 2. Intents and events

From https://docs.discord.com/developers/events/gateway (as of 2026-12):

| Intent | Events |
|---|---|
| `GUILD_VOICE_STATES` (`1 << 7`) | `VOICE_STATE_UPDATE`, `VOICE_CHANNEL_EFFECT_SEND` |
| `GUILDS` (`1 << 0`) | `STAGE_INSTANCE_CREATE/UPDATE/DELETE`, `VOICE_CHANNEL_STATUS_UPDATE`, `VOICE_CHANNEL_START_TIME_UPDATE` |
| `GUILD_EXPRESSIONS` (`1 << 3`) | `GUILD_SOUNDBOARD_SOUND_CREATE/UPDATE/DELETE`, `GUILD_SOUNDBOARD_SOUNDS_UPDATE` |

`VOICE_SERVER_UPDATE` is not gated by an intent, but the libraries need the voice state events to connect, so **any bot that joins voice needs `GUILD_VOICE_STATES`**. Neither intent is privileged.

Library names: discord.js `GatewayIntentBits.GuildVoiceStates`, events `voiceStateUpdate (old, new)`, `voiceChannelEffectSend (effect)`, `voiceChannelStatusUpdate`, `voiceChannelStartTimeUpdate`, `stageInstanceCreate/Update/Delete`. discord.py `Intents.voice_states`, events `on_voice_state_update(member, before, after)`, `on_voice_channel_effect(effect)`, `on_stage_instance_create/update/delete`, `on_soundboard_sound_create/update/delete`.

## 3. Limits (as of 2026-12)

| What | Limit | Source |
|---|---|---|
| Voice channel bitrate | min 8000; max 96000, or 128000 / 256000 / 384000 at Boost level 1 / 2 / 3 (384000 also with the `VIP_REGIONS` feature) | resources/channel (Modify Channel) |
| Stage channel bitrate | max 64000 | resources/channel |
| `user_limit` | voice max 99, Stage max 10,000, 0 = no limit | resources/channel |
| Stage instance topic | 1-120 characters | resources/stage-instance |
| Voice channel status | up to 500 characters | resources/channel (Set Voice Channel Status) |
| Soundboard sound file | max 512 KB and 5.2 seconds; MP3 or Ogg | resources/soundboard |
| Soundboard sound name | 2-32 characters; volume 0 to 1 | resources/soundboard |
| Audio format sent to Discord | Opus, 48 kHz, 2 channels, 20 ms frames | topics/voice-connections |

Bots respect a channel's user limit like users do (no response events when full) unless they have `MOVE_MEMBERS`.

## 4. Stage channels and Stage instances

Reference: https://docs.discord.com/developers/resources/stage-instance and https://docs.discord.com/developers/resources/voice.

- A Stage channel is **live** while it has a Stage instance. Speakers are participants whose voice state is not `suppress`ed and has no `request_to_speak_timestamp`. A Stage **moderator** has `MANAGE_CHANNELS`, `MUTE_MEMBERS` and `MOVE_MEMBERS` on the channel.
- Endpoints (moderator only, all support `X-Audit-Log-Reason`): `POST /stage-instances` (`channel_id`, `topic`, optional `privacy_level` default `GUILD_ONLY` = 2, `send_start_notification` which needs `MENTION_EVERYONE`, `guild_scheduled_event_id`), `GET`/`PATCH`/`DELETE /stage-instances/{channel.id}`. `PUBLIC` (1) privacy and `discoverable_disabled` are deprecated.
- Discord deletes the instance automatically when the Stage has had no speakers for a while (minutes).
- **A bot that joins a Stage is suppressed (an audience member), so its audio is not heard.** To speak it must unsuppress itself with `PATCH /guilds/{guild.id}/voice-states/@me` `{ "suppress": false }`, which needs `MUTE_MEMBERS`; without it, it can only request to speak (`request_to_speak_timestamp`, needs `REQUEST_TO_SPEAK`) and wait for a moderator. Bot users do not get a request-to-speak timestamp when a moderator unsuppresses them.
- discord.js: `stageChannel.createStageInstance({ topic, privacyLevel, sendStartNotification, guildScheduledEvent })`, `guild.stageInstances.create/fetch/edit/delete`, `stageChannel.stageInstance`; for the bot, `guild.members.me.voice.setSuppressed(false)` or `.setRequestToSpeak(true)`.
- discord.py: `await stage_channel.create_instance(topic=..., privacy_level=..., send_start_notification=..., scheduled_event=..., reason=...)`, `stage_channel.instance`, `await stage_channel.fetch_instance()`; for the bot, `await guild.me.edit(suppress=False)` or `await guild.me.request_to_speak()`.

## 5. Soundboard

Reference: https://docs.discord.com/developers/resources/soundboard (in the API since 2024-09-20, changelog "Soundboard API").

- Soundboard sounds are **effects played by the Discord client**, not audio your bot streams. `POST /channels/{channel.id}/send-soundboard-sound` (`sound_id`, `source_guild_id` for sounds from other servers) triggers it. Requirements: `SPEAK` and `USE_SOUNDBOARD` (plus `USE_EXTERNAL_SOUNDS` for other servers' sounds), **and the bot must be connected to that voice channel** with a voice state that is not `deaf`, `self_deaf`, `mute` or `suppress`. So join with `selfDeaf: false` / `self_deaf=False`.
- Fires `VOICE_CHANNEL_EFFECT_SEND` (with `sound_id`, `sound_volume`, `emoji`, `animation_type`) to everyone connected, including other bots.
- Default sounds: `GET /soundboard-default-sounds`. Guild sounds: `GET/POST /guilds/{guild.id}/soundboard-sounds`, `GET/PATCH/DELETE .../soundboard-sounds/{sound.id}`; the `user` field appears only with `CREATE_GUILD_EXPRESSIONS` or `MANAGE_GUILD_EXPRESSIONS`. Over the Gateway, opcode 31 Request Soundboard Sounds returns `SOUNDBOARD_SOUNDS` per guild. Create needs `CREATE_GUILD_EXPRESSIONS`; edit and delete need it for your own sounds, `MANAGE_GUILD_EXPRESSIONS` for others'.
- Files: `https://cdn.discordapp.com/soundboard-sounds/{sound_id}` (MP3 or Ogg). `available: false` can mean the guild lost the Boosts the sound needed.
- discord.js: `voiceChannel.sendSoundboardSound(sound | { soundId, guildId })`, `guild.soundboardSounds.create/edit/delete/fetch`, `client.fetchDefaultSoundboardSounds()`, `client.guilds.fetchSoundboardSounds({ guildIds })`.
- discord.py (2.5+): `await voice_channel.send_sound(sound)`, `await guild.create_soundboard_sound(name=..., sound=bytes, volume=..., emoji=..., reason=...)`, `guild.soundboard_sounds`, `await guild.fetch_soundboard_sounds()`, `await client.fetch_soundboard_default_sounds()`.

## 6. Voice channel status and start time

Documented 2026-04-20; permission rule clarified 2026-10-29 (as of 2026-12).

- `PUT /channels/{channel.id}/voice-status` with `{ "status": "..." }` (up to 500 characters, null clears). Needs `SET_VOICE_CHANNEL_STATUS`, plus `MANAGE_CHANNELS` when the bot is not connected to that channel. A connected bot does not need `CONNECT`. Supports `X-Audit-Log-Reason`; audit log events `VOICE_CHANNEL_STATUS_UPDATE` (192) and `VOICE_CHANNEL_STATUS_DELETE` (193).
- Status and session start time are **not** on the channel object. Read them with Gateway opcode 43 Request Channel Info (`guild_id`, `fields: ["status", "voice_start_time"]`), answered by a `CHANNEL_INFO` dispatch; changes arrive as `VOICE_CHANNEL_STATUS_UPDATE` and `VOICE_CHANNEL_START_TIME_UPDATE` (intent `GUILDS`). `voice_start_time` is a Unix timestamp in seconds.
- discord.js 14.28: `voiceChannel.setStatus(status, reason?)`, `voiceChannel.status`, `voiceChannel.voiceStartTimestamp`, `guild.requestChannelInfo({ fields: [GatewayRequestChannelInfoField.Status, GatewayRequestChannelInfoField.VoiceStartTime] })`, events `voiceChannelStatusUpdate`, `voiceChannelStartTimeUpdate`, `channelInfo`.
- discord.py 2.8.0a: `await voice_channel.edit(status=...)` sets it (through the voice-status route). The source has no handler for opcode 43 or the status update events; use raw Gateway events or REST if you need them.

Good use: a music bot showing "Now playing: <title>" while connected. Keep user-supplied text out of it or sanitize it; it is visible to everyone who can see the channel.

## 7. Voice state endpoints and regions

- `GET /guilds/{guild.id}/voice-states/@me` and `/voice-states/{user.id}` return a voice state over REST (for the second, if the user is connected, you need permission to connect to that channel). Useful for HTTP-only apps, which cannot see voice state events and **cannot join voice at all** (voice needs a Gateway connection).
- `PATCH .../voice-states/@me` and `.../voice-states/{user.id}`: only for Stage channels, only `suppress` (and for yourself `request_to_speak_timestamp`); the user must already be in the channel.
- Moving or disconnecting members uses Modify Guild Member `channel_id` (`MOVE_MEMBERS`): discord.js `member.voice.setChannel(channel | null)`, discord.py `await member.move_to(channel | None)`.
- `GET /voice/regions` lists regions for a channel's `rtc_region` (null = automatic). Set `rtc_region` on the channel to pin a region close to your host or users; see SKILL.md hosting notes.
