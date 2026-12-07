> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (with discord-api-types 0.38.62), discord.py@2.8.0a (65232c3).

# Computing effective permissions

Sources: https://docs.discord.com/developers/topics/permissions (Permission Hierarchy, Permission Overwrites, Implicit Permissions, Channel Visibility, Inherited Permissions (Threads), Permission Syncing, Permissions For Timed Out Members), https://docs.discord.com/developers/resources/channel (Overwrite Structure, Edit Channel Permissions, Get Channel Member/Role Permissions), https://docs.discord.com/developers/resources/guild (Guild Member Object, Modify Guild Member, Get Guild Member/Role Permissions), https://docs.discord.com/developers/interactions/receiving-and-responding (Interaction Object), change log 2026-07-16, 2026-10-29, 2026-10-30, 2026-11-16. Library behavior from `discord.js/src/structures/{GuildChannel,ThreadChannel,GuildMember,BaseInteraction}.js` and `discord/{abc,channel,threads,member,interactions}.py`.

## 1. Base (guild-level) permissions

1. The guild **owner** has every permission. Stop.
2. Start from the `@everyone` role's `permissions` (the `@everyone` role ID equals the guild ID).
3. OR in the `permissions` of every role the member has. Role **position does not matter** here.
4. If the result has `ADMINISTRATOR`, the member has every permission and **channel overwrites are skipped**. Stop.

## 2. Channel overwrites, in this exact order

An overwrite is `{ id, type, allow, deny }` with `type` 0 = role, 1 = member; `allow` and `deny` are permission strings.

1. `@everyone` overwrite (the one whose `id` is the guild ID): `perms &= ~deny; perms |= allow`.
2. **All role overwrites for roles the member has, aggregated**: OR all their `deny` into one mask and all their `allow` into another, then `perms &= ~denyAll; perms |= allowAll`. Consequence: if any of the member's roles allows a flag in the channel, it is allowed, even if another role denies it, whatever the role positions.
3. The member-specific overwrite: `perms &= ~deny; perms |= allow`. It wins over everything above.

Reference implementation: `examples/js/effective-permissions.ts` (`computeEffectivePermissions`) and `examples/py/effective_permissions.py` (`compute_effective_permissions`).

## 3. Implicit permissions (applied after overwrites)

The API does not store these denials; it ignores the permission when the prerequisite is missing:

- No `VIEW_CHANNEL` in a channel → no other permission in that channel matters.
- No `SEND_MESSAGES` → `MENTION_EVERYONE`, `SEND_TTS_MESSAGES`, `ATTACH_FILES` and `EMBED_LINKS` are ignored.
- Voice and stage: no `CONNECT` → other channel permissions such as `MANAGE_CHANNELS` are ignored, **except** that a member already connected can still set the voice channel status with `SET_VOICE_CHANNEL_STATUS` (change log 2026-10-29, as of 2026-12).
- Discord says other implicit cases exist and follow the same "you cannot do X without the base action" logic. When exact behavior matters, ask the API (section 7).

## 4. Threads

- Threads have no overwrites of their own; they use the **parent channel's** permissions.
- `SEND_MESSAGES` is **not** inherited: posting in a thread requires `SEND_MESSAGES_IN_THREADS` on the parent. Creating threads needs `CREATE_PUBLIC_THREADS` / `CREATE_PRIVATE_THREADS`; in forum channels, creating a post needs `SEND_MESSAGES`.
- `VIEW_CHANNEL` on the parent is required to see any thread, even when the user was mentioned or added.
- `MANAGE_THREADS` lets a member delete and archive threads and see all private threads.
- Application command permissions set on a channel also apply to its threads.

## 5. Timeouts

- A timed-out member (`communication_disabled_until` in the future on the guild member) **temporarily loses every permission except `VIEW_CHANNEL` and `READ_MESSAGE_HISTORY`**. The owner and members with `ADMINISTRATOR` are exempt.
- Apply or clear a timeout with Modify Guild Member (`PATCH /guilds/{guild.id}/members/{user.id}`, field `communication_disabled_until`, an ISO8601 timestamp at most **28 days** ahead, or `null` to clear). It needs `MODERATE_MEMBERS` and returns **403** if the target is the owner or has `ADMINISTRATOR`.
- discord.js: `member.timeout(ms | null, reason)`, `member.disableCommunicationUntil(date | null, reason)`, `member.isCommunicationDisabled()`, `member.moderatable`. discord.py: `await member.timeout(timedelta | datetime | None, reason=...)`, `member.is_timed_out()`, `member.timed_out_until`.

## 6. Role hierarchy (only for acting on others)

Permission computation ignores role positions, but **actions against other members and roles** obey them. "Highest role" = the member's role with the greatest `position` (ties are ordered by ID; `@everyone` is 0). Per the docs, a bot:

- can **assign** only roles positioned below its own highest role;
- can **edit** roles below its highest role, and can grant those roles only permissions it has itself;
- can **reorder** only roles below its highest role;
- can **kick, ban and change the nickname** of a member only if that member's highest role is below the bot's highest role.

The docs list does not mention timeouts or the owner explicitly. Timeouts of the owner or an administrator return 403 (Modify Guild Member). discord.js `manageable` / `moderatable` additionally require the target's highest role to be below the bot's for timeouts and always refuse the owner; follow the same policy.

For channel overwrites (Edit Channel Permissions, `PUT /channels/{channel.id}/permissions/{overwrite.id}`, needs `MANAGE_ROLES`), the bot can only allow or deny permissions it has itself in the guild or parent channel, unless it holds a `MANAGE_ROLES` overwrite in that channel.

Library checks: discord.js `member.manageable` (role position and ownership only), `kickable`, `bannable`, `moderatable`, `role.comparePositionTo(other)`, `member.roles.highest`; discord.py `member.top_role` and comparison operators on `Role` (`guild.me.top_role > member.top_role`). These read the cache; a stale cache can still produce a 403, so catch it.

## 7. Where to get computed permissions instead of computing them

| Source | What it contains | Notes |
|---|---|---|
| Interaction `app_permissions` | The app's permissions in the channel where the interaction happened | Present on every interaction. The docs do not say whether implicit rules are applied; also require `VIEW_CHANNEL` and the right send flag. In DMs and group DMs it includes `ATTACH_FILES`, `EMBED_LINKS`, `MENTION_EVERYONE` (plus `USE_EXTERNAL_EMOJIS` in the bot's own DM). Reflects user-install limits. discord.js `interaction.appPermissions`; discord.py `interaction.app_permissions` |
| Interaction `member.permissions` | The invoking member's permissions in that channel, overwrites included | discord.js `interaction.memberPermissions`; discord.py `interaction.permissions` |
| Resolved channels in interactions | Each resolved channel carries `permissions` (invoker) and, since 2026-07-16, `app_permissions` (bot; only when the bot user is in the guild), overwrites included | **Excludes implicit permissions**: apply section 3 yourself. Good for channel options: check that both the bot and the invoker can post in the picked channel |
| `GET /channels/{channel.id}/permissions/member/{user.id}` | A member's computed permissions in a channel (roles + overwrites; threads use the parent) | New 2026-10-30. `implicit` query param (default `true`) applies implicit masking; masking covers only missing `VIEW_CHANNEL` and voice/stage `CONNECT` (not the `SEND_MESSAGES` rules or timeouts) and is **never applied when the target is a bot**, so this is not a complete check for the bot itself. The caller needs `VIEW_CHANNEL` (and `CONNECT` for voice/stage), so it cannot answer "can the bot see channel X?" |
| `GET /channels/{channel.id}/permissions/role/{role.id}` | A role together with `@everyone`, with their overwrites | New 2026-10-30. Same `implicit` param |
| `GET /guilds/{guild.id}/permissions/member/{user.id}` | Guild-level permissions (roles + `@everyone`) | New 2026-10-30 |
| `GET /guilds/{guild.id}/permissions/role/{role.id}` | A role plus `@everyone`, guild level | New 2026-10-30 |
| `GET /users/@me/guilds` (OAuth2 `guilds` scope) | `permissions` of the authorizing user per guild | Excludes overwrites and implicit permissions |

The four new endpoints return `{ "permissions": "<string>" }`. Neither discord.js 14.28 nor discord.py 2.8.0a wraps them; call them through the REST client (discord.js: ``client.rest.get(`/channels/${channelId}/permissions/member/${userId}`)``; discord.py: no public helper, use an HTTP client with the bot token).

## 8. Library helpers and their gaps

| Helper | Owner / admin | Overwrites | Implicit | Timeout | Threads |
|---|---|---|---|---|---|
| discord.js `channel.permissionsFor(member)` / `member.permissionsIn(channel)` | yes (`checkAdmin` default `true`) | yes | **no** | **no** | returns the **parent's** permissions; does not swap in `SEND_MESSAGES_IN_THREADS` |
| discord.js `member.permissions` | owner yes; admin via `.has(..., checkAdmin)` | no | no | no | n/a |
| discord.py `channel.permissions_for(member)` | yes | yes | yes (text, voice, stage). Without `connect`, voice channels drop the voice set (which still includes `set_voice_channel_status`, stale against the 2026-10-29 change), `manage_channels` and `manage_roles`, but keep text permissions | yes | uses the parent, applies implicit rules with `send_messages_in_threads` |
| discord.py `member.guild_permissions` | yes | no | no | yes | n/a |
| discord.py `member.resolved_permissions` | from the API | yes | from the API | from the API | only in interactions |

discord.js also has partial convenience getters for the bot itself: `ThreadChannel#sendable` (archived/locked, private-thread membership, `SEND_MESSAGES_IN_THREADS`, timeout), `GuildChannel#viewable`, `GuildChannel#manageable`, `VoiceChannel#joinable` and `#speakable`. For anything else, after `permissionsFor`, apply the implicit and timeout rules yourself (the TS example does), or prefer `interaction.appPermissions`.

The examples' voice rule (without `CONNECT`, keep only `VIEW_CHANNEL` and `SET_VOICE_CHANNEL_STATUS`) is deliberately conservative: it also drops text chat in voice channels, which the docs do not state. Use the REST endpoint for a non-bot member when exactness matters.

## 9. Channel visibility and obfuscation (as of 2026-12)

- A member can view a channel if they have `VIEW_CHANNEL` there or are connected to it (voice). A category is visible if any child is visible.
- Since **2026-11-16** (change log "Channel Obfuscation is Now Live for All Bots"), bots get channels they cannot view over the Gateway with `name` `"___hidden___"`, the `CHANNEL_OBFUSCATED` channel flag (`1 << 17`), other sensitive fields reduced, and a single overwrite denying `VIEW_CHANNEL` to `@everyone`. `GET /guilds/{guild.id}/channels` omits them. A Channel Update with full data arrives when access is gained. Interaction payloads are not obfuscated.
- Consequence: a bot **cannot compute** other members' permissions in a channel it cannot see; the fake overwrite list is not the real one. Detect the flag (never the name) and report "I can't see that channel" instead of computing.

## 10. Category sync

A child channel whose overwrites equal its category's is "synced": later category edits propagate to it. Editing the child's own overwrites desyncs it, and category edits stop reaching it. There is no inheritance at computation time; each channel's own overwrites are what count. discord.js `channel.permissionsLocked`; discord.py `channel.permissions_synced`.

## 11. Errors

| Code | Meaning | Usual cause |
|---|---|---|
| 50013 | You lack permissions to perform that action | Lacking a flag, implicit denial, timeout, or role hierarchy (target above the bot) |
| 50001 | Missing access | The bot cannot see the channel or guild (`VIEW_CHANNEL`, or not in the guild) |

Handle both as user-facing messages (R11); retries only burn the invalid-request budget (R7).
