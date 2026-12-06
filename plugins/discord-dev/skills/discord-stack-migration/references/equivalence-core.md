> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (incl. discord-api-types@0.38.62, @discordjs/rest, @discordjs/voice@0.17.0), discord.py@2.8.0a (commit 65232c3).

# Equivalence tables: runtime (discord.js v14 ↔ discord.py 2.x)

Read the table left to right for JS → Python and right to left for Python → JS. **No 1:1** marks a row with no direct counterpart, followed by what to do instead. For interactions, commands, components, embeds and permissions see `equivalence-interactions.md`.

Contents: 1 Client and login · 2 Intents · 3 Partials vs raw events · 4 Events · 5 Caching · 6 Sharding · 7 REST access · 8 Errors · 9 Scheduling · 10 Voice · 11 Environment · 12 Project structure · 12b Other everyday APIs · 13 Logging · 14 Language-level traps

## 1. Client setup and login

| discord.js v14 | discord.py 2.x | Notes |
|---|---|---|
| `new Client({ intents, partials, allowedMentions, makeCache, sweepers })` | `discord.Client(intents=..., allowed_mentions=..., max_messages=..., member_cache_flags=...)` or `commands.Bot(command_prefix=..., intents=...)` | Use `commands.Bot` when the JS bot has prefix commands or you want cogs; otherwise `Client` + `app_commands.CommandTree(client)` |
| `await client.login()` (reads `process.env.DISCORD_TOKEN` when no argument) | `bot.run(os.environ["DISCORD_TOKEN"])`, or `async with bot: await bot.start(token)` inside `asyncio.run(main())` | discord.py never reads the token from the environment by itself |
| One-time startup code before `login()` (load commands, open DB) | `async def setup_hook(self)` on the Bot/Client subclass | `setup_hook` runs after login and before the Gateway connects; never wait for ready inside it |
| `client.once(Events.ClientReady, c => ...)` | `async def on_ready(self)` | `on_ready` can fire again after reconnects: keep one-time work in `setup_hook` |
| `client.destroy()` | `await bot.close()` | `close()` on a `commands.Bot` also unloads extensions and cogs |
| `Client<true>` / `client.isReady()` | `bot.is_ready()`, `await bot.wait_until_ready()` | |
| `client.user`, `client.application` | `bot.user`, `bot.application_id`, `await bot.application_info()` | |

## 2. Intents (exact mapping, checked bit by bit)

discord.js has no default set: list every intent. `discord.Intents.default()` enables everything **except** `members`, `presences` and `message_content`, so translate the JS list explicitly with `Intents.none()` plus flags, or `default()` minus the extras, and compare the resulting value (`intents.value` in Python, `new IntentsBitField(list).bitfield` in JS).

| `GatewayIntentBits.` | `discord.Intents.` | Bit | Privileged |
|---|---|---|---|
| `Guilds` | `guilds` | 0 | |
| `GuildMembers` | `members` | 1 | yes |
| `GuildModeration` (old alias `GuildBans`) | `moderation` (alias `bans`) | 2 | |
| `GuildExpressions` (old alias `GuildEmojisAndStickers`) | `expressions` (aliases `emojis`, `emojis_and_stickers`) | 3 | |
| `GuildIntegrations` | `integrations` | 4 | |
| `GuildWebhooks` | `webhooks` | 5 | |
| `GuildInvites` | `invites` | 6 | |
| `GuildVoiceStates` | `voice_states` | 7 | |
| `GuildPresences` | `presences` | 8 | yes |
| `GuildMessages` | `guild_messages` | 9 | |
| `GuildMessageReactions` | `guild_reactions` | 10 | |
| `GuildMessageTyping` | `guild_typing` | 11 | |
| `DirectMessages` | `dm_messages` | 12 | |
| `DirectMessageReactions` | `dm_reactions` | 13 | |
| `DirectMessageTyping` | `dm_typing` | 14 | |
| `MessageContent` | `message_content` | 15 | yes |
| `GuildScheduledEvents` | `guild_scheduled_events` | 16 | |
| `AutoModerationConfiguration` | `auto_moderation_configuration` | 20 | |
| `AutoModerationExecution` | `auto_moderation_execution` | 21 | |
| `GuildMessagePolls` | `guild_polls` | 24 | |
| `DirectMessagePolls` | `dm_polls` | 25 | |

discord.py also has group flags with no single JS name: `messages` (bits 9+12), `reactions` (10+13), `typing` (11+14), `auto_moderation` (20+21), `polls` (24+25). Expand them into the individual JS names. Privileged intents must stay enabled on the portal; the target must request **the same set**, no more (R2). Protocol: https://docs.discord.com/developers/events/gateway#gateway-intents.

## 3. Partials (JS) vs raw events (Python)

discord.js drops events about uncached objects unless the matching partial is enabled; discord.py fires the cached event only when the object is cached and **always** fires a `on_raw_*` event with the payload.

| discord.js | discord.py |
|---|---|
| `Partials.Message` + `Partials.Channel` + `Partials.Reaction` (+ `Partials.User`) for reactions on old messages | `on_raw_reaction_add` / `on_raw_reaction_remove` / `on_raw_reaction_clear` / `on_raw_reaction_clear_emoji` (`payload.message_id`, `payload.emoji`, `payload.user_id`, `payload.member`) |
| `Partials.Message` for `messageUpdate` / `messageDelete` on uncached messages | `on_raw_message_edit`, `on_raw_message_delete`, `on_raw_bulk_message_delete` |
| `Partials.GuildMember` so `guildMemberRemove` fires for uncached members | `on_raw_member_remove` |
| `Partials.Channel` + `DirectMessages` for DMs in `messageCreate` | Nothing extra: `on_message` fires for DMs with `dm_messages` |
| `Partials.ThreadMember` | `on_raw_thread_member_remove` |
| `Partials.Poll`, `Partials.PollAnswer` | `on_raw_poll_vote_add` / `on_raw_poll_vote_remove` |
| `x.partial` then `await x.fetch()` | `bot.get_channel(id)` / `channel.get_partial_message(id)` / `await channel.fetch_message(id)` |

JS → Python: every handler written for a partial becomes an `on_raw_*` listener (or both cached and raw if the JS code branched on `.partial`). Python → JS: every `on_raw_*` listener needs the partials above plus a `.partial` check.

## 4. Events

Method names in Python are `on_<name>` (on a `Client` subclass, with `@bot.event`, `@bot.listen()` or `@commands.Cog.listener()`).

| `Events.` (string) | discord.py |
|---|---|
| `ClientReady` (`clientReady`) | `on_ready` |
| `MessageCreate` | `on_message` (with `commands.Bot`, a custom `on_message` must call `await bot.process_commands(message)`) |
| `MessageUpdate` / `MessageDelete` / `MessageBulkDelete` | `on_message_edit` / `on_message_delete` / `on_bulk_message_delete` (+ raw, §3) |
| `MessageReactionAdd` / `MessageReactionRemove` / `MessageReactionRemoveAll` / `MessageReactionRemoveEmoji` | `on_reaction_add` / `on_reaction_remove` / `on_reaction_clear` / `on_reaction_clear_emoji` (+ raw) |
| `GuildMemberAdd` / `GuildMemberRemove` / `GuildMemberUpdate` | `on_member_join` / `on_member_remove` / `on_member_update` |
| `UserUpdate` / `PresenceUpdate` | `on_user_update` / `on_presence_update` |
| `GuildBanAdd` / `GuildBanRemove` | `on_member_ban` / `on_member_unban` |
| `VoiceStateUpdate` | `on_voice_state_update(member, before, after)` (JS: `(oldState, newState)`) |
| `VoiceChannelEffectSend` | `on_voice_channel_effect` |
| `InteractionCreate` | `on_interaction` exists, but app commands go through `bot.tree` and components through views (see `equivalence-interactions.md`) |
| `GuildCreate` / `GuildDelete` / `GuildUpdate` | `on_guild_join` / `on_guild_remove` / `on_guild_update` (`GuildAvailable`/`GuildUnavailable` ↔ `on_guild_available`/`on_guild_unavailable`) |
| `ChannelCreate` / `ChannelDelete` / `ChannelUpdate` / `ChannelPinsUpdate` | `on_guild_channel_create` / `_delete` / `_update` / `on_guild_channel_pins_update` (DM channels: `on_private_channel_update`, `on_private_channel_pins_update`) |
| `GuildRoleCreate` / `GuildRoleDelete` / `GuildRoleUpdate` | `on_guild_role_create` / `_delete` / `_update` |
| `ThreadCreate` / `ThreadUpdate` / `ThreadDelete` / `ThreadMembersUpdate` | `on_thread_create` / `on_thread_update` / `on_thread_delete` / `on_thread_member_join`, `on_thread_member_remove` |
| `InviteCreate` / `InviteDelete` | `on_invite_create` / `on_invite_delete` |
| `GuildScheduledEventCreate` / `Update` / `Delete` / `UserAdd` / `UserRemove` | `on_scheduled_event_create` / `_update` / `_delete` / `_user_add` / `_user_remove` |
| `AutoModerationRuleCreate` / `Update` / `Delete`, `AutoModerationActionExecution` | `on_automod_rule_create` / `_update` / `_delete`, `on_automod_action` |
| `GuildAuditLogEntryCreate` | `on_audit_log_entry_create` |
| `EntitlementCreate` / `Update` / `Delete`, `SubscriptionCreate` / `Update` / `Delete` | `on_entitlement_*`, `on_subscription_*` |
| `MessagePollVoteAdd` / `Remove` | `on_poll_vote_add` / `on_poll_vote_remove` |
| `TypingStart` | `on_typing` / `on_raw_typing` |
| `WebhooksUpdate` / `GuildIntegrationsUpdate` | `on_webhooks_update` / `on_guild_integrations_update` |
| `StageInstanceCreate` / `Update` / `Delete` | `on_stage_instance_create` / `_update` / `_delete` |
| `ShardReady` / `ShardResume` / `ShardDisconnect` | `on_shard_ready` / `on_shard_resumed` / `on_shard_disconnect` |
| `Raw` (`raw`) | **No 1:1.** `on_socket_raw_receive` only with `enable_debug_events=True` (costly). Prefer a typed event |
| `GuildMembersChunk`, `GuildMemberAvailable`, `ThreadListSync`, `CacheSweep`, `Invalidated`, `ShardReconnecting`, `VoiceChannelStatusUpdate`, `VoiceChannelStartTimeUpdate` | **No 1:1.** Chunking is `await guild.chunk()`; for the rest, drop the listener or read the raw socket event behind `enable_debug_events` |
| `Debug` / `Warn` / `Error` | The `discord` logger (§13) |

Python-only events with no JS name: `on_connect`, `on_disconnect`, `on_resumed`, `on_app_command_completion`, `on_command` / `on_command_error` (ext.commands). Map them to `ShardReady`/`ShardResume` or to your own dispatcher hooks.

## 5. Caching and sweepers

| discord.js | discord.py | Notes |
|---|---|---|
| Messages: `MessageManager` limit 200 **per channel** (default) | `max_messages=1000` **in total** (default); `None` disables | Pick a total that matches real use; cached-only events (§3) depend on it |
| `makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, GuildMemberManager: ... })` | `member_cache_flags=discord.MemberCacheFlags.from_intents(intents)` (or `.none()`, or flags `voice`, `joined`) | discord.py has no per-manager limits except members and messages |
| `sweepers: { ...Options.DefaultSweeperSettings, messages: { interval, lifetime } }` | **No 1:1.** Rely on `max_messages` (a bounded deque) | Drop time-based sweeping logic |
| `guild.members.fetch()` to load members | `chunk_guilds_at_startup` (defaults to on when `members` is on) or `await guild.chunk()` | Set `chunk_guilds_at_startup=False` if the JS bot never fetched all members, otherwise startup and memory change |
| `x.cache.get(id)` / `await x.fetch(id)` | `bot.get_x(id)` / `await bot.fetch_x(id)` (`get_channel`, `get_guild`, `get_user`, `guild.get_member`; `fetch_channel`, `fetch_user`, `guild.fetch_member`, `channel.fetch_message`) | `get_*` is cache-only and synchronous, `fetch_*` calls the API |

## 6. Sharding

| discord.js | discord.py | Notes |
|---|---|---|
| `new Client({ shards: 'auto' })` (all shards in one process) | `commands.AutoShardedBot(...)` / `discord.AutoShardedClient` | Direct equivalent |
| `new ShardingManager('./dist/bot.js', { totalShards, mode: 'process' })` (one process per shard) | **No 1:1.** Run N processes, each `AutoShardedBot(shard_ids=[...], shard_count=TOTAL)` under a process manager | Keep the same total shard count and the same shard-to-process split if memory needs it |
| `client.shard.broadcastEval(...)`, `fetchClientValues(...)` | **No 1:1.** In one process, read locally; across processes, use a shared store (Redis, the database) or an HTTP endpoint | Rewrite every broadcastEval call site |
| `ShardClientUtil.shardIdForGuildId(id, count)` | `(guild_id >> 22) % shard_count`, or `bot.get_guild(id).shard_id` | Formula: https://docs.discord.com/developers/events/gateway#sharding |

Keep the shard plan identical during the migration (R10). Sharding is mandatory from 2500 guilds (https://docs.discord.com/developers/events/gateway#sharding).

## 7. REST access

| discord.js | discord.py |
|---|---|
| Structure methods (`channel.send`, `member.roles.add`, `guild.bans.create`) | Model methods (`channel.send`, `member.add_roles`, `guild.ban`) |
| `client.rest.get(Routes.x(...))` / `new REST().setToken(t)` + `Routes` for raw routes | **No 1:1 public API.** Use the model method; `bot.http` and `discord.http.Route` are internal and can change between releases. If no model method exists, call the route with aiohttp yourself, with the same User-Agent and rate-limit care (R7, R15) |
| `client.rest.on(RESTEvents.RateLimited, ...)` | The library logs rate limits on the `discord.http` logger; `discord.RateLimited` is raised only when `max_ratelimit_timeout` is set |
| Partial objects without fetching: `client.channels.cache.get(id)` or a fetch | `bot.get_partial_messageable(id)`, `channel.get_partial_message(id)` |

Python → JS: model methods map to structure methods; raw `bot.http.*` calls map to `client.rest` + `Routes`.

## 8. Errors

| discord.js | discord.py |
|---|---|
| `DiscordAPIError` (`code` = JSON error code, `status`, `method`, `url`, `rawError`) | `discord.HTTPException` (`code`, `status`, `text`, `response`) |
| `status === 403` | `discord.Forbidden` (subclass of `HTTPException`) |
| `status === 404` | `discord.NotFound` |
| `status >= 500` | `discord.DiscordServerError` |
| `RESTJSONErrorCodes.MissingPermissions` (50013), `MissingAccess` (50001), `UnknownInteraction` (10062), `InteractionHasAlreadyBeenAcknowledged` (40060) | Compare `exc.code` with the numbers (discord.py has no named enum) |
| `DiscordjsError [TokenInvalid]` | `discord.LoginFailure` |
| Shard close 4014 "Used disallowed intents" | `discord.PrivilegedIntentsRequired` |
| `DiscordjsError [InteractionAlreadyReplied]` | `discord.InteractionResponded` |
| `RateLimitError` (only with `rejectOnRateLimit`) | `discord.RateLimited` (only with `max_ratelimit_timeout`) |

Error codes: https://docs.discord.com/developers/topics/opcodes-and-status-codes#json. Keep the user-facing messages for 50013/50001 the same (R11).

## 9. Scheduling

| discord.js / Node | discord.py |
|---|---|
| `setInterval(fn, ms)` started after ready | `@tasks.loop(seconds=..., minutes=..., hours=...)` + `.start()` in `setup_hook`/`cog_load`, `await bot.wait_until_ready()` in `@loop.before_loop`, `.cancel()` in `cog_unload` |
| `node-cron` / `cron` expression at fixed times | `@tasks.loop(time=datetime.time(...))` (one time or a list; times without a timezone are UTC) for daily schedules; **no 1:1** for full cron expressions: use an async scheduler library (verify it on PyPI) or compute the next run yourself |
| `setTimeout` one-shot | `asyncio.create_task(...)` with `await asyncio.sleep(...)`; keep a reference to the task |
| Errors in a timer callback are lost unless caught | An unhandled exception **stops** a `tasks.loop`: add `@loop.error` or catch inside |

Python → JS: `tasks.loop` becomes `setInterval` (or a cron library for `time=`), started in the ready handler or in `index.ts` after login, cleared on shutdown.

## 10. Voice

| `@discordjs/voice` | discord.py |
|---|---|
| `joinVoiceChannel({ channelId, guildId, adapterCreator: guild.voiceAdapterCreator })` | `vc = await voice_channel.connect()` → `VoiceClient` |
| `createAudioPlayer()` + `createAudioResource(source)` + `connection.subscribe(player)` + `player.play(resource)` | `vc.play(discord.FFmpegPCMAudio(source))` or `discord.FFmpegOpusAudio` |
| `getVoiceConnection(guildId)` | `guild.voice_client` |
| `entersState(connection, VoiceConnectionStatus.Ready, ms)` | `connect(timeout=...)` |
| `connection.destroy()` | `await vc.disconnect()` |

Both need `GuildVoiceStates` / `voice_states`, FFmpeg for most sources, and the DAVE E2EE dependency of each stack (`discord.py[voice]` brings `davey`). The player models differ (JS player is decoupled from the connection; Python plays on the `VoiceClient`), so port voice features by behavior, not line by line. Voice protocol: https://docs.discord.com/developers/topics/voice-connections. Details live in the `discord-voice` skill (planned).

## 11. Environment loading

| discord.js | discord.py |
|---|---|
| `node --env-file=.env dist/index.js` or `dotenv` | `python-dotenv` (`load_dotenv()`) or the process manager's env file; read with `os.environ["NAME"]` |
| `process.env.DISCORD_DEV_GUILD_ID` (string) | `int(os.environ["DISCORD_DEV_GUILD_ID"])` where an id object is needed |

Keep **every variable name** identical (see `parity-and-cutover.md` §5).

## 12. Project structure

| discord.js (discord-js skill layout) | discord.py (discord-py skill layout) |
|---|---|
| `src/index.ts` bootstrap | `bot.py` with a `commands.Bot` subclass |
| `src/commands/*.ts` (`data` + `execute`), loaded dynamically | `cogs/<feature>.py` with a `commands.Cog`; `@app_commands.command()` methods; module-level `async def setup(bot)` |
| `src/events/*.ts` (`name`, `once`, `execute`) | `@commands.Cog.listener()` methods in the same cog as the feature, or methods on the Bot subclass |
| Loader loop at startup | `await self.load_extension("cogs.x")` in `setup_hook` |
| `src/components/` router by `custom_id` prefix | `ui.View` / `ui.DynamicItem` subclasses next to the cog that sends them |
| `src/deploy-commands.ts` | `sync_commands.py` (the discord-py skill example) |
| `package.json` scripts | `requirements.txt` or `pyproject.toml`; a venv |

Group JS files by feature when building cogs: one cog per feature, not one per command.

## 12b. Other everyday APIs

| discord.js | discord.py |
|---|---|
| `new AttachmentBuilder(buffer, { name })` in `files: [...]` | `discord.File(fp, filename=...)` in `file=` / `files=` |
| `ClientOptions.presence`, `client.user.setPresence(...)` / `setActivity` / `setStatus` | `Client(activity=..., status=...)`, `await bot.change_presence(...)` |
| `time(date, TimestampStyles.RelativeTime)` | `discord.utils.format_dt(dt, style="R")` |
| `new WebhookClient({ url })` | `discord.Webhook.from_url(url, client=bot)` (or `session=` an aiohttp session) |
| Hand-written cooldown maps (`Collection` of timestamps) | `@app_commands.checks.cooldown(rate, per)` (raises `app_commands.CommandOnCooldown`) or keep the map |
| `process.on('SIGTERM', ...)` → `client.destroy()` | `bot.run()` closes on Ctrl+C; under systemd or Docker make sure SIGTERM leads to `await bot.close()` (see the `discord-deploy-and-scale` skill for process managers and Dockerfiles) |

## 13. Logging

| discord.js | discord.py |
|---|---|
| No built-in logger: listen to `Events.Debug`, `Events.Warn`, `Events.Error`, `Events.ShardError`; your own logger for app logs | Standard `logging`; library loggers under `discord` (`discord.client`, `discord.gateway`, `discord.http`) |
| `process.on('unhandledRejection', ...)` as a last resort | `bot.run()` installs a default handler; with `bot.start()` call `discord.utils.setup_logging()`; unhandled errors in events go to `on_error`, in app commands to `CommandTree.on_error` |

Keep log destinations, levels and the key messages that alerts or dashboards depend on. Never log the token (R1).

## 14. Language-level traps

- **Snowflakes.** discord.js uses strings, discord.py uses `int`. Never parse ids with `Number()` in JS (precision loss above 2^53). Convert at the database boundary only, and keep the stored type (R16).
- **Timestamps.** JS `Date` / ms numbers vs Python aware `datetime`. `discord.utils.utcnow()` is aware; naive datetimes compare wrongly.
- **Async errors.** A rejected promise in an un-awaited JS listener is silent; in Python an un-awaited coroutine logs "was never awaited" and never runs.
- **Blocking.** Node blocks on sync CPU work too, but Python code often uses sync libraries (`requests`, `sqlite3`, `time.sleep`) that freeze the heartbeat. Use async drivers or `asyncio.to_thread` (R10).
- **Truthiness.** `0` and `''` are falsy in both; empty arrays and objects are truthy in JS and falsy in Python. Re-check every `if (x)` that tests a collection.
