---
name: discord-gateway
description: Use when a Discord bot uses the Gateway (WebSocket) with discord.js v14 or discord.py 2.x and the user is choosing intents, debugging events that never arrive, fixing disconnects or scaling with shards. Triggers include "which intents do I need", privileged intents (Message Content, Guild Members, Presences), "message.content is empty", "bot doesn't receive messages", "Used disallowed intents", PrivilegedIntentsRequired, close codes 4004 / 4010 / 4011 / 4013 / 4014, guildMemberAdd or on_member_join never fires, presenceUpdate missing, partials, "heartbeat blocked", "Zombie connection", bot keeps reconnecting or its token was reset, ShardingManager / AutoShardedBot and the 2,500-guild limit, setting bot status, GatewayRateLimitError and member chunking, "___hidden___" channels. Not for slash commands and interaction responses (use discord-interactions) or privileged-intent review policy (use discord-security-compliance).
---

# Discord Gateway

The Gateway is the persistent WebSocket that delivers real-time events (messages, members, reactions, voice, guild changes) to a bot. Use this skill for anything about that connection: which intents to request, why an event never arrives, how to survive disconnects, and when and how to shard.

## Mental model

1. **Connect.** Fetch the WSS URL from `GET /gateway/bot` (it also returns the recommended shard count and the session start limit), then open the socket with `v=10&encoding=json`.
2. **Hello (op 10).** Discord sends `heartbeat_interval` in milliseconds.
3. **Heartbeat (op 1).** Wait `interval * random(0..1)` for the first one, then send one every interval with the last sequence number `s`. Discord answers each with **Heartbeat ACK (op 11)**. No ACK between two heartbeats means a zombied connection: close with a code other than 1000/1001 and resume.
4. **Identify (op 2)** with token, `intents` bitfield and optional `shard` and `presence`. Or **Resume (op 6)** with `session_id` and `seq` after a drop.
5. **Ready** (a Dispatch, op 0) gives `session_id` and `resume_gateway_url`. Guilds arrive as unavailable stubs and are then filled in by one **GUILD_CREATE** each.
6. **Dispatch (op 0)** events flow. Only events covered by the intents you sent are delivered, apart from a few events that have no intent (for example `INTERACTION_CREATE`, `READY`, `USER_UPDATE`, entitlement events).
7. **Disconnects are normal.** Reconnect (op 7), Invalid Session (op 9) or a close code decide whether you resume or re-identify. Some close codes are fatal: stop and fix the config.

**discord.js and discord.py do all of this for you**: heartbeats, ACK tracking, resume, identify throttling and gateway send limits. Do not hand-roll a Gateway client unless the user is writing a library. You need to care about the protocol when you:
- choose intents (always the developer's job),
- read a fatal close code or a "privileged intents" error,
- block the event loop (missed heartbeats, then disconnect loops),
- exceed limits (Request Guild Members, presence spam, identify budget),
- shard (2,500 guilds per shard is a hard cap),
- restart in a crash loop (each Identify uses the daily session-start budget).

Full opcode and resume detail: `references/lifecycle.md`.

## Intents decision guide

Intents are a bitfield sent in Identify. Missing intent means the events are **silently not sent**; there is no error. Start from the features, not from "enable everything".

| The bot needs to... | Intent (bit) | discord.js `GatewayIntentBits.` | discord.py `Intents.` |
|---|---|---|---|
| Only slash commands, buttons, modals | none needed for `INTERACTION_CREATE`; add `GUILDS` (0) so guild/channel caches work | `Guilds` | `guilds` |
| See guild messages (events) | `GUILD_MESSAGES` (9) | `GuildMessages` | `guild_messages` |
| Read message text, embeds, attachments | `MESSAGE_CONTENT` (15) **privileged** | `MessageContent` | `message_content` |
| Receive DMs | `DIRECT_MESSAGES` (12) | `DirectMessages` (+ `Partials.Channel`) | `dm_messages` |
| Reactions | `GUILD_MESSAGE_REACTIONS` (10) / `DIRECT_MESSAGE_REACTIONS` (13) | `GuildMessageReactions` / `DirectMessageReactions` | `guild_reactions` / `dm_reactions` |
| Member join / leave / update, full member lists | `GUILD_MEMBERS` (1) **privileged** | `GuildMembers` | `members` |
| Online status and activities of users | `GUILD_PRESENCES` (8) **privileged** | `GuildPresences` | `presences` |
| Voice state (music, voice logging; joining voice itself: `discord-voice` skill) | `GUILD_VOICE_STATES` (7) | `GuildVoiceStates` | `voice_states` |
| Bans, audit log entry events | `GUILD_MODERATION` (2) | `GuildModeration` | `moderation` |
| Emoji, sticker, soundboard changes | `GUILD_EXPRESSIONS` (3) | `GuildExpressions` | `expressions` |
| Poll votes | `GUILD_MESSAGE_POLLS` (24) / `DIRECT_MESSAGE_POLLS` (25) | `GuildMessagePolls` / `DirectMessagePolls` | `guild_polls` / `dm_polls` |

The full table (all intents, every event, permission caveats, alias names) is in `references/intents.md`. Fetch https://docs.discord.com/developers/events/gateway.md#list-of-intents when exactness matters; the list changes.

Decision rules:
- **Prefer interactions over Message Content.** Slash commands, message context menu commands, components and modals deliver user input without the privileged intent. Prefix commands need `GUILD_MESSAGES` + `MESSAGE_CONTENT`. Follow R2 (minimal intents) and R4 (interactions over prefix commands) in the development rules in `discord-app-architecture`.
- **Without `MESSAGE_CONTENT`** the app still gets content for: messages it sent, DMs with it, messages that mention it, the target of a message context menu command, and (per the privileged-intent guide) replies to its regular messages when the reply pings it. Everything else arrives with empty `content`, `embeds`, `attachments`, `components` and `poll`.
- **Without `GUILD_MEMBERS`**, use Get Guild Member, Search Guild Members, or the member object included in interaction payloads. **Without `GUILD_PRESENCES`**, use `approximate_presence_count` on the guild. Setting the bot's *own* presence needs no intent.
- **Privileged intents need two switches:** the toggle on the app's **Bot** page in the Developer Portal, *and* the bit in code. Code without the toggle gives close code **4014**. Toggle without code means the events just don't arrive.
- **Review threshold (as of 2026-12, changed 2026-06-10):** apps whose servers expose them to fewer than 10,000 unique users toggle privileged intents themselves; once an app reaches 10,000 it must apply, keeps working and growing during review, and reapplies yearly. Some docs passages and library docstrings predate this. For the approval process and valid use cases, see the `discord-security-compliance` skill.
- **Check what is actually enabled** via the `GATEWAY_*` / `GATEWAY_*_LIMITED` bits in `GET /applications/@me` or `Ready.application.flags`; only the `_LIMITED` ones are settable over the API (bits and caveats in `references/intents.md`).
- Some events also need a **permission**: `GUILD_AUDIT_LOG_ENTRY_CREATE` needs View Audit Log, all Auto Moderation events need Manage Server.

## Implementing a client

- discord.js: pass only the needed `intents` and `partials` to `new Client(...)`; see `examples/js/intents-and-client.ts`.
- discord.py: build `discord.Intents.none()` or `Intents.default()` and flip flags explicitly; `default()` already excludes the three privileged ones. See `examples/py/intents_client.py`.
- Read the token from the environment; never hard-code it (R1).
- Never block the event loop: synchronous I/O, `time.sleep`, CPU-heavy work or long `await`-less loops delay heartbeats. discord.py logs "heartbeat blocked for more than N seconds" or "Can't keep up"; discord.js shards are destroyed as "Zombie connection" and resumed.

## Caching and partials

- Gateway events keep the library cache current; the cache only contains what your intents deliver. Without `GUILD_PRESENCES` (or in guilds over 75k members), `GUILD_CREATE` lists only the bot and members in voice; without `GUILD_MEMBERS` no member events arrive to fill the cache. Do not "fix" missing members by enabling intents you have no use for; fetch the specific member over REST instead.
- **discord.js partials** let events fire for objects not in cache (old messages, uncached DM channels, reactions on old messages). Add only the partials you handle, check `.partial` and call `.fetch()` before using fields. `Partials.Channel` is required to receive DMs. Reaction events on uncached messages need `Partials.Message`, `Partials.Channel` and `Partials.Reaction`.
- Bound caches on big bots: discord.js `makeCache: Options.cacheWithLimits({...})` and `sweepers` (the default cache already caps `MessageManager` at 200 messages per channel); discord.py `max_messages`, `member_cache_flags`, `chunk_guilds_at_startup=False`.
- discord.py `on_raw_*` events (for example `on_raw_reaction_add`) fire even when the message is not cached; prefer them for reaction roles.

## Request Guild Members (op 8)

- Requesting the **entire** member list (`query=""`, `limit=0`) needs `GUILD_MEMBERS`; `presences=true` needs `GUILD_PRESENCES`. One guild per request; query or `user_ids` lookups return at most 100 members.
- **Rate limit (since 2025-08-14):** all-member requests are limited to 1 per guild per bot every 30 seconds. Excess requests get a `RATE_LIMITED` dispatch with `retry_after`. discord.js rejects `guild.members.fetch()` with `GatewayRateLimitError`.
- Prefer keeping the cache in sync from `GUILD_MEMBER_ADD/UPDATE/REMOVE` over repeated full fetches. Do not chunk every guild at startup unless you truly need all members (discord.py `chunk_guilds_at_startup` defaults to on when `members` is enabled).

## Presence

- Set the initial presence at Identify (discord.js `presence` client option; discord.py `activity=` and `status=` constructor args), then change it with op 3: `client.user.setPresence()` / `setActivity()` / `setStatus()` in discord.js, `await bot.change_presence(activity=..., status=...)` in discord.py.
- Bots can only set `name`, `state`, `type` and `url` on an activity. Types: Playing 0, Streaming 1 (Twitch or YouTube URL only), Listening 2, Watching 3, Custom 4 (text in `state`), Competing 5. Statuses: `online`, `dnd`, `idle`, `invisible`.
- Presence updates count toward the per-connection send limit; never rotate status on a tight timer.
- Receiving other users' presence needs `GUILD_PRESENCES`. Since 2026-09-17, a user's custom status (type 4) can be omitted from `PRESENCE_UPDATE` because of their profile privacy settings; never assume it is present.

## Sharding

- Each shard serves at most **2,500 guilds**; at 2,500+ guilds sharding is mandatory, otherwise Identify fails with **4011**. Plan it before you get there (R10).
- Shard count: use `shards` from `GET /gateway/bot` (both libraries do this when set to auto). Events for a guild go to shard `(guild_id >> 22) % num_shards`; DMs and other guild-less events (entitlements, subscriptions) go to shard 0 only.
- Start shards respecting `max_concurrency` (identifies allowed per 5 seconds, bucketed by `shard_id % max_concurrency`). Libraries throttle this.
- discord.js: `ShardingManager` (one process per shard, `totalShards: 'auto'`) or the client option `shards: 'auto'` (all shards in one process). Cross-shard data needs `client.shard.fetchClientValues()` / `broadcastEval()`. See `examples/js/sharding.ts`.
- discord.py: `AutoShardedClient` / `commands.AutoShardedBot` run all shards in one process; pass `shard_ids` and `shard_count` to split across processes. See `examples/py/sharded_bot.py`.
- **Large bot sharding** (near 150,000 guilds): Discord assigns a shard multiple; any other count closes with **4010**. Since 2026-09-15 such apps must pass `shard` to Get Current User Guilds. Details: `references/sharding.md`.

## Gateway rate limits

- **120 events sent per connection per 60 seconds** (libraries stay below it to leave room for heartbeats). Over the limit you are disconnected (close **4008**); repeat offenders lose API access.
- **Identify budget:** 1,000 identifies per 24 h by default across all shards; read `session_start_limit` from Get Gateway Bot (resumes don't count). Hitting it terminates sessions **and resets the bot token**. A crash-restart loop is the usual cause: add backoff in the process manager and make sure fatal close codes stop the process instead of looping.
- Payloads you send must stay under 4,096 bytes (else **4002**).
- HTTP rate limits are separate; see the `discord-rest-api` skill if it is installed, or https://docs.discord.com/developers/topics/rate-limits.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `message.content` empty (embeds/attachments too) | No Message Content intent | Prefer slash commands. Otherwise enable it on the Bot page **and** add `GatewayIntentBits.MessageContent` / `intents.message_content = True`. |
| `messageCreate` / `on_message` never fires | Missing `GUILD_MESSAGES` (or `DIRECT_MESSAGES` for DMs; discord.js DMs also need `Partials.Channel`) | Add the intent; check the bot can view the channel. |
| `Error: Used disallowed intents` (discord.js) / `PrivilegedIntentsRequired` (discord.py) / close 4014 | Privileged intent in code but not enabled or not approved | Toggle it on the Bot page, or remove it from code. Past the review threshold, apply for access (see `discord-security-compliance`). |
| Close 4013 | Invalid intent bits | Use the library enum instead of hand-computed numbers. |
| Close 4004 / `TokenInvalid` | Wrong or reset token, wrong env var, stray quotes or whitespace | Reset it on the Bot page and put it in the env var the code actually reads. |
| Close 4011 | 2,500+ guilds on one shard | Shard (see above). |
| Close 4010 | Wrong `[shard_id, num_shards]` or not the assigned large-bot multiple | Use the count from Get Gateway Bot. |
| `guildMemberAdd` / `on_member_join` never fires, member cache nearly empty | No `GUILD_MEMBERS` | Enable it only if the feature needs it; else fetch members on demand. |
| `presenceUpdate` silent, statuses all offline | No `GUILD_PRESENCES` | Enable it, or use `approximate_presence_count`. |
| Reaction events missing for old messages (discord.js) | Uncached message | Add `Partials.Message`, `Partials.Channel`, `Partials.Reaction`; fetch partials. |
| Frequent disconnects, "heartbeat blocked", "Zombie connection" | Blocked event loop or bad network | Move blocking work off the loop; check host CPU. |
| Token suddenly reset, sessions killed | Identify limit (1,000/day) hit by a restart loop | Back off restarts; stop on fatal close codes. |
| Channels named `___hidden___`, missing from `GET /guilds/{id}/channels` | Channel obfuscation (live for all bots since 2026-11-16) | Check channel flag `CHANNEL_OBFUSCATED` (1<<17), never the name; neither library names it yet. discord.js: `channel.flags.has(1 << 17)`. discord.py exposes `flags` only on forum channels and threads (`(channel.flags.value & (1 << 17)) != 0`); for other channels use `not channel.permissions_for(guild.me).view_channel`. Caches still contain these channels: filter when iterating. Only `id`, `type`, `position`, `parent_id` are reliable. |
| `guild.members.fetch()` rejects with `GatewayRateLimitError` | All-members request limit | Cache from member events; at most one full fetch per guild per 30 s. |

All gateway close codes with resume/reconnect guidance: `references/close-codes.md`.

## Recent changes

Gateway-relevant changelog entries from 2025–2026 (channel obfuscation, privileged-intent threshold, large-bot `shard` param, custom status privacy, member-request rate limit) are in `references/recent-changes.md`, a snapshot as of 2026-12-04. Per R17, check https://docs.discord.com/developers/change-log (or the `discord` MCP `changelog` tool when it is available) for anything newer before relying on recent behavior.

## Rules

These apply the development rules in `discord-app-architecture` to the Gateway.

- **R2:** request the minimum intents; never `Intents.all()` or every bit "just in case". Justify each privileged intent by a feature.
- **R4:** prefer application commands to Message Content prefix commands.
- **R10:** treat 4004, 4010, 4011, 4012, 4013 and 4014 as fatal: log, exit with a code the process manager will not restart on (the examples use 78), and never reconnect in a loop. Restart other crashes with exponential backoff, not instantly.
- **R10:** never block the event loop or send gateway payloads in tight loops; plan sharding before 2,500 guilds and use the recommended shard count.
- **R1:** read the token from the environment only. If it leaks, or Discord resets it after the identify limit, put the new token in the env var; never in code.
- **R17:** do not depend on fields of obfuscated channels or on custom status being present; check the changelog for newer behavior.

## References

- `references/intents.md`: every intent with its bit, events, privileged flag and library names. Read when choosing or auditing intents.
- `references/close-codes.md`: every gateway close code, op 7/op 9 handling, and what discord.js and discord.py do with each.
- `references/sharding.md`: shard math, `max_concurrency` buckets, ShardingManager vs internal sharding, large bot sharding.
- `references/lifecycle.md`: opcodes, payload shape, Identify/Resume fields, heartbeat and resume algorithm, compression. Read when writing or debugging a custom Gateway client.
- `references/recent-changes.md`: 2025–2026 gateway-relevant changelog entries with links.
- `examples/js/intents-and-client.ts`, `examples/js/sharding.ts`, `examples/py/intents_client.py`, `examples/py/sharded_bot.py`.

## Official docs

Append `.md` to any docs URL for the current page as markdown; https://docs.discord.com/llms.txt indexes every page. Fetch the live page whenever exact lists, limits or recent features matter.

- https://docs.discord.com/developers/events/gateway
- https://docs.discord.com/developers/events/gateway-events
- https://docs.discord.com/developers/topics/opcodes-and-status-codes
- https://docs.discord.com/developers/gateway/you-might-not-need-a-privileged-intent
- https://docs.discord.com/developers/gateway/getting-started-with-privileged-intent-review
- https://docs.discord.com/developers/resources/application (application flags)
- https://docs.discord.com/developers/resources/channel (obfuscated channels)
- https://docs.discord.com/developers/change-log
