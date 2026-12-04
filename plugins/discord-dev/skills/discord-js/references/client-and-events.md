> Verified: 2026-12-04 against discord.js@14.28.1.

# Client and events (discord.js v14)

## 1. Client options

`new Client(options)` throws `DiscordjsTypeError [ClientMissingIntents]` if `intents` is missing. Defaults come from `Options.createDefault()` (`src/util/Options.js`).

| Option | Default | Use |
|---|---|---|
| `intents` | required | `GatewayIntentBits` members (array or bitfield). Minimum set only (rule R2); mapping in the `discord-gateway` skill |
| `partials` | `[]` | `Partials.User`, `Channel`, `GuildMember`, `Message`, `Reaction`, `GuildScheduledEvent`, `ThreadMember`, `SoundboardSound`, `Poll`, `PollAnswer` |
| `makeCache` | `Options.cacheWithLimits(Options.DefaultMakeCacheSettings)` (= `MessageManager: 200`) | Per-manager cache limits (see `caching-and-partials.md`) |
| `sweepers` | `Options.DefaultSweeperSettings` (= archived threads, every 3600 s, lifetime 14400 s) | Periodic cache cleanup |
| `allowedMentions` | none | Default `allowed_mentions` for every message, e.g. `{ parse: [] }` or `{ parse: ['users'], repliedUser: false }` (rule R8) |
| `presence` | `{}` | Initial presence: `{ status, activities: [{ name, type: ActivityType.* }] }` |
| `shards` / `shardCount` | one shard | `shards: 'auto'` = internal sharding using Discord's recommended count |
| `waitGuildTimeout` | `15_000` ms | How long to wait for missing guilds before `clientReady` (with the `Guilds` intent) |
| `closeTimeout` | `5_000` ms | Wait for the WebSocket close frame |
| `failIfNotExists` | `true` | Default for `MessageReplyOptions.failIfNotExists` |
| `enforceNonce` | `false` | Default for `MessageCreateOptions.enforceNonce` |
| `rest` | `@discordjs/rest` defaults (API v10, 3 retries, 15 s timeout) | Passed to `client.rest` |
| `ws` | `{ large_threshold: 50, version: 10 }` | `buildStrategy` / `buildIdentifyThrottler` for advanced sharding with `@discordjs/ws` |

## 2. Lifecycle

1. **Construct.** Managers and caches are created; if `process.env.DISCORD_TOKEN` exists it becomes `client.token`. When spawned by a `ShardingManager`, shard ids and count come from the environment automatically.
2. **`await client.login(token?)`.** Throws `DiscordjsError [TokenInvalid]` if the token is empty or not a string. It strips a leading `Bot `/`Bearer `, fetches gateway information (a 401 here also becomes `TokenInvalid`), computes shard ids, and connects through `@discordjs/ws`. If connecting fails, the client is destroyed and the error rethrown, so always `await`/`catch` `login()`.
3. **Ready.** Each shard waits for its guilds (`GUILD_CREATE`) up to `waitGuildTimeout`, then the client emits `Events.ClientReady` (`'clientReady'`) once with a `Client<true>`. The legacy `'ready'` event is still emitted in v14; the first time it is emitted while a listener is attached, a `DeprecationWarning` is logged. It is gone in v15.
4. **Running.** Gateway dispatches update caches and emit events. Unrecoverable close codes (authentication failed, invalid shard, sharding required, invalid API version, invalid or disallowed intents) emit `Events.ShardDisconnect` and the shard does not reconnect; other closes resume or reconnect automatically (`Events.ShardReconnecting`). Connection errors from `@discordjs/ws` (e.g. "Used disallowed intents") are re-emitted as `Events.ShardError`. In 14.28.1 `Events.Error` is only emitted by `ShardClientUtil` (sharding IPC), so it is not where Gateway problems show up. Treat fatal codes as configuration errors: exit with code 78 and configure the process manager not to restart on it, as the `discord-gateway` skill examples do (rule R10).
5. **Shutdown.** `await client.destroy()` stops sweepers, closes shards and clears the token.

```ts
import process from 'node:process';
import { Client, Events, GatewayIntentBits, RESTEvents } from 'discord.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });

client.once(Events.ClientReady, (readyClient) => {
	console.log(`Logged in as ${readyClient.user.tag}`); // Client<true>: user is non-null
});
const FATAL_CLOSE_CODES = new Set([4004, 4010, 4011, 4012, 4013, 4014]);
client.on(Events.ShardError, (error, shardId) => console.error(`Shard ${shardId} error:`, error));
client.on(Events.ShardDisconnect, (event, shardId) => {
	if (!FATAL_CLOSE_CODES.has(event.code)) return;
	console.error(`Shard ${shardId} closed with fatal code ${event.code}`);
	void client.destroy().finally(() => process.exit(78)); // 78 = do not restart
});
client.on(Events.Error, (error) => console.error('Client error:', error)); // sharding IPC only in v14
client.on(Events.Warn, (message) => console.warn(message));
client.rest.on(RESTEvents.RateLimited, (info) => console.warn(`Rate limited on ${info.route}, retry in ${info.retryAfter} ms`));

process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.once(signal, () => {
		void client.destroy().finally(() => process.exit(0));
	});
}

await client.login(); // reads process.env.DISCORD_TOKEN
```

## 3. Useful events

Always use the `Events` enum (`Events.InteractionCreate` = `'interactionCreate'`, etc.) so typos fail at compile time.

| Event | Arguments | Typical intent(s) |
|---|---|---|
| `ClientReady` | `Client<true>` | — |
| `InteractionCreate` | `Interaction` (union of all interaction classes; narrow with type guards) | none needed (interactions are always delivered); `Guilds` recommended so `inCachedGuild()` works |
| `MessageCreate` | `Message` | `GuildMessages` and/or `DirectMessages` (+ `Partials.Channel` for DMs); `MessageContent` (privileged) to read content |
| `GuildMemberAdd` / `GuildMemberRemove` | `GuildMember` | `GuildMembers` (privileged) |
| `MessageReactionAdd` | `MessageReaction`, `User`, details | `GuildMessageReactions` (+ partials for uncached messages) |
| `VoiceStateUpdate` | old, new `VoiceState` | `GuildVoiceStates` |
| `PresenceUpdate` | old, new `Presence` | `GuildPresences` (privileged) |
| `GuildCreate` / `GuildDelete` | `Guild` | `Guilds` |
| `Warn`, `Debug` | message | — (`Debug` is very verbose; enable only when diagnosing) |
| `Error` | `Error` | — (v14: only from `ShardClientUtil`) |
| `ShardError` | `Error`, shard id | — Gateway connection errors, incl. fatal close messages (removed in v15) |
| `ShardDisconnect`, `ShardReconnecting`, `ShardResume` | close event / shard id | — `ShardDisconnect` = fatal close, no reconnect (removed in v15) |
| `CacheSweep` | message | — |
| `Raw` (`'raw'`) | raw dispatch packet, shard id | — Not a key of `ClientEvents`, so `client.on(Events.Raw, ...)` falls back to the untyped `any[]` overload; avoid in normal code |

Confirm the authoritative event-to-intent mapping in the `discord-gateway` skill or https://docs.discord.com/developers/events/gateway before relying on an event.

REST events live on `client.rest`: `RESTEvents.RateLimited`, `RESTEvents.Response`, `RESTEvents.InvalidRequestWarning`, `RESTEvents.Debug`. To inspect raw HTTP requests, subscribe to undici diagnostics channels (`node:diagnostics_channel`, channel `undici:request:create`), as the v14 update guide describes.

## 4. Event handler pattern

One file per listener, loaded dynamically (full code: `examples/js/structures.ts`, `examples/js/index.ts`):

```ts
import type { Client, ClientEvents } from 'discord.js';

export interface Event<Name extends keyof ClientEvents = keyof ClientEvents> {
	name: Name;
	once?: boolean;
	execute(...args: ClientEvents[Name]): Promise<void> | void;
}

export function registerEvent<Name extends keyof ClientEvents>(client: Client, event: Event<Name>): void {
	const listener = (...args: ClientEvents[Name]) => {
		// Listeners are not awaited by the emitter: catch here or the rejection is unhandled.
		// .then(async () => ...) also turns a synchronous throw into a rejection.
		Promise.resolve()
			.then(async () => event.execute(...args))
			.catch((error: unknown) => console.error(`Event ${event.name} failed:`, error));
	};
	if (event.once) client.once(event.name, listener);
	else client.on(event.name, listener);
}
```

Type a listener module with `satisfies Event<Events.MessageCreate>` so `execute`'s parameters are inferred.

Rules for listeners:

- Never block the event loop (CPU-heavy work goes to a worker or another service; rule R10).
- Do not register the same listener twice (for example in a hot-reload loop); duplicate `InteractionCreate` listeners cause `40060 Interaction has already been acknowledged`.
- `ClientEvents` is renamed `ClientEventTypes` in v15.

## 5. Ready-state helpers

- `client.isReady()` narrows to `Client<true>` (`client.user`, `client.application`, `client.readyAt` non-null).
- `client.ws.ping` is the average heartbeat latency (ms) across shards (`client.ping` in v15).
- `client.application` is the `ClientApplication`; call `await client.application.fetch()` to load owner/team data.
- `client.user.setPresence({ activities: [...], status: 'idle' })` updates presence at runtime.
