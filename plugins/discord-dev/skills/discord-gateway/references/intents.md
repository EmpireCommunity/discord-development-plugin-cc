# Gateway intents reference

> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a (only the sources actually used).

Intent lists change. For the authoritative, current list fetch https://docs.discord.com/developers/events/gateway.md (section "List of Intents"). Use this file for quick mapping and library names.

## How intents work

- `intents` is a required integer bitfield in Identify (API v8+). OR the bits together.
- An event belonging to an intent you did not send is **not delivered**. Nothing errors.
- Events not listed under any intent are always delivered (for example `READY`, `RESUMED`, `USER_UPDATE`, `INTERACTION_CREATE`, `VOICE_SERVER_UPDATE`, `APPLICATION_COMMAND_PERMISSIONS_UPDATE`, `ENTITLEMENT_*`, `SUBSCRIPTION_*`, and responses such as `GUILD_MEMBERS_CHUNK`, `SOUNDBOARD_SOUNDS`, `CHANNEL_INFO`, `RATE_LIMITED`).
- Invalid bits close the connection with **4013**; a privileged bit that is not enabled or approved closes it with **4014**.
- Privileged intents also gate some HTTP endpoints (for example List Guild Members needs `GUILD_MEMBERS` enabled for the app; Search Guild Messages needs `MESSAGE_CONTENT`). That HTTP gating depends on the app's portal settings, not on the bits sent in Identify.

## Table

Source: https://docs.discord.com/developers/events/gateway#list-of-intents. discord.js names are members of `GatewayIntentBits` (re-exported from `discord-api-types/v10`). discord.py names are attributes of `discord.Intents`.

| Bit | Intent | Privileged | Events | discord.js | discord.py |
|---|---|---|---|---|---|
| 0 | `GUILDS` | no | `GUILD_CREATE/UPDATE/DELETE`, `GUILD_ROLE_CREATE/UPDATE/DELETE`, `CHANNEL_CREATE/UPDATE/DELETE`, `CHANNEL_PINS_UPDATE`, `THREAD_CREATE/UPDATE/DELETE`, `THREAD_LIST_SYNC`, `THREAD_MEMBER_UPDATE`, `THREAD_MEMBERS_UPDATE`\*, `STAGE_INSTANCE_CREATE/UPDATE/DELETE`, `VOICE_CHANNEL_STATUS_UPDATE`, `VOICE_CHANNEL_START_TIME_UPDATE` | `Guilds` | `guilds` |
| 1 | `GUILD_MEMBERS` | **yes** | `GUILD_MEMBER_ADD/UPDATE/REMOVE`, `THREAD_MEMBERS_UPDATE`\* | `GuildMembers` | `members` |
| 2 | `GUILD_MODERATION` | no | `GUILD_AUDIT_LOG_ENTRY_CREATE` (also needs View Audit Log), `GUILD_BAN_ADD/REMOVE` | `GuildModeration` | `moderation` (alias `bans`) |
| 3 | `GUILD_EXPRESSIONS` | no | `GUILD_EMOJIS_UPDATE`, `GUILD_STICKERS_UPDATE`, `GUILD_SOUNDBOARD_SOUND_CREATE/UPDATE/DELETE`, `GUILD_SOUNDBOARD_SOUNDS_UPDATE` | `GuildExpressions` | `expressions` (aliases `emojis`, `emojis_and_stickers`) |
| 4 | `GUILD_INTEGRATIONS` | no | `GUILD_INTEGRATIONS_UPDATE`, `INTEGRATION_CREATE/UPDATE/DELETE` | `GuildIntegrations` | `integrations` |
| 5 | `GUILD_WEBHOOKS` | no | `WEBHOOKS_UPDATE` | `GuildWebhooks` | `webhooks` |
| 6 | `GUILD_INVITES` | no | `INVITE_CREATE/DELETE` | `GuildInvites` | `invites` |
| 7 | `GUILD_VOICE_STATES` | no | `VOICE_CHANNEL_EFFECT_SEND`, `VOICE_STATE_UPDATE` | `GuildVoiceStates` | `voice_states` |
| 8 | `GUILD_PRESENCES` | **yes** | `PRESENCE_UPDATE` | `GuildPresences` | `presences` |
| 9 | `GUILD_MESSAGES` | no | `MESSAGE_CREATE/UPDATE/DELETE`, `MESSAGE_DELETE_BULK` (in guilds) | `GuildMessages` | `guild_messages` |
| 10 | `GUILD_MESSAGE_REACTIONS` | no | `MESSAGE_REACTION_ADD/REMOVE/REMOVE_ALL/REMOVE_EMOJI` (in guilds) | `GuildMessageReactions` | `guild_reactions` |
| 11 | `GUILD_MESSAGE_TYPING` | no | `TYPING_START` (in guilds) | `GuildMessageTyping` | `guild_typing` |
| 12 | `DIRECT_MESSAGES` | no | `MESSAGE_CREATE/UPDATE/DELETE`, `CHANNEL_PINS_UPDATE` (in DMs) | `DirectMessages` | `dm_messages` |
| 13 | `DIRECT_MESSAGE_REACTIONS` | no | reaction events in DMs | `DirectMessageReactions` | `dm_reactions` |
| 14 | `DIRECT_MESSAGE_TYPING` | no | `TYPING_START` in DMs | `DirectMessageTyping` | `dm_typing` |
| 15 | `MESSAGE_CONTENT` | **yes** | no events of its own; unlocks message content fields everywhere | `MessageContent` | `message_content` |
| 16 | `GUILD_SCHEDULED_EVENTS` | no | `GUILD_SCHEDULED_EVENT_CREATE/UPDATE/DELETE`, `GUILD_SCHEDULED_EVENT_USER_ADD/REMOVE` | `GuildScheduledEvents` | `guild_scheduled_events` |
| 20 | `AUTO_MODERATION_CONFIGURATION` | no | `AUTO_MODERATION_RULE_CREATE/UPDATE/DELETE` (needs Manage Server) | `AutoModerationConfiguration` | `auto_moderation_configuration` |
| 21 | `AUTO_MODERATION_EXECUTION` | no | `AUTO_MODERATION_ACTION_EXECUTION` (needs Manage Server; `content` and `matched_content` need `MESSAGE_CONTENT`) | `AutoModerationExecution` | `auto_moderation_execution` |
| 24 | `GUILD_MESSAGE_POLLS` | no | `MESSAGE_POLL_VOTE_ADD/REMOVE` (in guilds) | `GuildMessagePolls` | `guild_polls` |
| 25 | `DIRECT_MESSAGE_POLLS` | no | `MESSAGE_POLL_VOTE_ADD/REMOVE` (in DMs) | `DirectMessagePolls` | `dm_polls` |

\* `THREAD_MEMBERS_UPDATE` with only `GUILDS` reports just the bot being added to or removed from a thread; with `GUILD_MEMBERS` it covers other users too.

discord.py combined aliases: `messages` = `guild_messages | dm_messages`, `reactions` = guild + DM reactions, `typing` = guild + DM typing, `auto_moderation` = configuration + execution, `polls` = guild + DM polls. `Intents.default()` enables everything except `members`, `presences` and `message_content`; `Intents.none()` enables nothing; `Intents.all()` enables everything (do not use it in production).

## Caveats

- `GUILD_MEMBER_UPDATE` for the bot's own member is sent even without `GUILD_MEMBERS`.
- Ephemeral messages are tied to `DIRECT_MESSAGES` and arrive without `guild_id` or `member`.
- `GUILD_CREATE` and Request Guild Members depend on intents: without `GUILD_PRESENCES`, or in guilds above 75k members, `GUILD_CREATE` member and presence lists contain only the bot and members in voice channels.
- `GUILD_PRESENCES` and `GUILD_MEMBERS` events are off by default on every API version.

## Message Content: what is gated

Fields `content`, `embeds`, `attachments`, `components` and `poll` of message objects, in Gateway events **and** REST responses. Without the intent they are empty, except for:
- messages the app sent,
- DMs with the app,
- messages that mention the app,
- the message targeted by a message context menu command,
- replies to the app's regular (non-interaction) messages when the reply pings the app (stated in the "You Might Not Need a Privileged Intent" guide).

Since 2026-04-14, forwarding a message the app cannot read fails with error `160014`.

## Privileged intent access (technical summary, as of 2026-12)

- Enable the toggle on the app's **Bot** page (**Privileged Gateway Intents**) and send the bit in Identify.
- Since 2026-06-10, apps reaching fewer than 10,000 unique users self-serve the toggle. At 10,000 users the app must apply, and approved access is re-reviewed yearly. App verification is a separate process.
- Application flags: `GATEWAY_PRESENCE` 1<<12, `GATEWAY_PRESENCE_LIMITED` 1<<13, `GATEWAY_GUILD_MEMBERS` 1<<14, `GATEWAY_GUILD_MEMBERS_LIMITED` 1<<15, `GATEWAY_MESSAGE_CONTENT` 1<<18, `GATEWAY_MESSAGE_CONTENT_LIMITED` 1<<19. Only the three `_LIMITED` flags can be updated with `PATCH /applications/@me`. The flag descriptions in the docs still use the pre-2026 "100 servers" wording; fetch https://docs.discord.com/developers/resources/application.md to confirm the current semantics.
- Review process, use-case requirements and policy: see the `discord-security-compliance` skill and https://docs.discord.com/developers/gateway/getting-started-with-privileged-intent-review.

## Alternatives to privileged intents

From https://docs.discord.com/developers/gateway/you-might-not-need-a-privileged-intent:

| Instead of | Consider |
|---|---|
| `MESSAGE_CONTENT` for commands | Slash commands, message context menu commands, components, modals |
| `MESSAGE_CONTENT` for moderation | The Auto Moderation API (re-implementing what AutoMod already does is not a strong case for access) |
| `GUILD_MEMBERS` for lookups | Get Guild Member, Search Guild Members, Get User, the member object in interaction payloads |
| `GUILD_PRESENCES` for counts | `approximate_presence_count` on Get Guild (`with_counts`) |
