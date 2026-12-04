> Verified: 2026-12-04 against discord.js@14.28.1.

# Caching, sweepers and partials (discord.js v14)

## 1. How the cache works

- Every manager (`client.guilds`, `guild.members`, `channel.messages`, `guild.roles`, ...) has a `cache` (`Collection<Snowflake, T>`) filled from Gateway events and API responses, and a `fetch()` that returns the cached value or requests the API.
- What gets cached depends on **intents**: without `GuildMembers` only members seen in events/interactions are cached; without `GuildPresences` there are no presences; without `GuildMessages` no guild messages. Fewer intents = less memory.
- `cache.get(id)` can return `undefined` for things that exist. When correctness matters, use `await manager.fetch(id)` (it returns the cached copy when present unless `{ force: true }`).
- `Collection` extends `Map` with helpers such as `find`, `filter`, `map`, `first`, `random`, `sweep`, `partition`, `sort`, `merge`. `filter`/`map` on a `Collection` return new collections, not arrays.

## 2. Limiting caches with `makeCache`

Default (`Options.DefaultMakeCacheSettings`): `{ MessageManager: 200 }` (200 messages per channel); everything else is an unlimited `Collection`.

```ts
import { Client, GatewayIntentBits, Options } from 'discord.js';

const client = new Client({
	intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
	makeCache: Options.cacheWithLimits({
		...Options.DefaultMakeCacheSettings,
		ReactionManager: 0, // never cache reactions
		GuildMemberManager: {
			maxSize: 200, // per guild
			keepOverLimit: (member) => member.id === member.client.user.id, // always keep the bot's own member
		},
	}),
});
```

- Keys are manager class names (`MessageManager`, `GuildMemberManager`, `ReactionManager`, `PresenceManager`, `UserManager`, `VoiceStateManager`, `ThreadMemberManager`, ...). A number creates a `LimitedCollection({ maxSize })`; `Infinity` or a missing key means unlimited; an object is passed to `LimitedCollection` (`maxSize`, `keepOverLimit`).
- **Never customize** `GuildManager`, `ChannelManager`, `GuildChannelManager`, `RoleManager` or `PermissionOverwriteManager`: the library documents that it breaks functionality.
- `Options.cacheEverything()` disables all limits (including messages).
- `LimitedCollection` evicts the oldest inserted entry when full, except entries for which `keepOverLimit` returns true.

## 3. Sweepers

Sweepers periodically remove entries. Default (`Options.DefaultSweeperSettings`): archived threads, every 3600 s, those archived more than 14400 s ago.

```ts
const client = new Client({
	intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
	sweepers: {
		...Options.DefaultSweeperSettings,
		messages: { interval: 3_600, lifetime: 1_800 }, // hourly, drop messages older than 30 min
		users: {
			interval: 3_600,
			filter: () => (user) => user.bot && user.id !== user.client.user.id,
		},
	},
});
```

- Sweeper keys (`SweeperDefinitions`): `applicationCommands`, `autoModerationRules`, `bans`, `emojis`, `entitlements`, `invites`, `guildMembers`, `messages`, `presences`, `reactions`, `stageInstances`, `stickers`, `threadMembers`, `threads`, `users`, `voiceStates`.
- `interval` is in **seconds**. `lifetime` (seconds) is accepted only for `invites`, `messages` and `threads`; other keys need `filter`, a function **returning** the per-entry predicate (or `null` to skip that run).
- `Sweepers.filterByLifetime({ lifetime, getComparisonTimestamp, excludeFromSweep })` builds such a filter; `client.sweepers.sweepMessages(filter())` etc. run a sweep manually. Each sweep emits `Events.CacheSweep`.
- Do not sweep the bot's own `GuildMember` or `User`.

## 4. Partials

Without partials, discord.js drops events whose structures it cannot build from cache (for example a reaction on a message sent before the bot started). Partials let those events through with objects that only guarantee an `id`.

| `Partials.*` | Enables |
|---|---|
| `Channel` | DM channels that are not cached. **Required to receive DMs** in `messageCreate` (with `GatewayIntentBits.DirectMessages`) |
| `Message` | Events on uncached messages (`messageUpdate`, `messageDelete`, `messageReactionAdd`, ...) |
| `Reaction` | Reaction events on uncached messages |
| `User`, `GuildMember`, `ThreadMember` | Events about uncached users/members |
| `GuildScheduledEvent` | Scheduled-event user add/remove on uncached events |
| `SoundboardSound`, `Poll`, `PollAnswer` | Uncached soundboard sounds and poll votes |

```ts
import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';

const client = new Client({
	intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMessageReactions],
	partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

client.on(Events.MessageReactionAdd, async (reaction, user) => {
	try {
		if (reaction.partial) reaction = await reaction.fetch();
		if (reaction.message.partial) await reaction.message.fetch();
	} catch (error) {
		console.error('Could not fetch reaction data:', error);
		return;
	}
	console.log(`${user.id} reacted ${reaction.emoji.name} on ${reaction.message.id}`);
});
```

Rules:

- Partials are **global**: once enabled, any cache holding that structure may contain partial objects. Check `.partial` before reading properties other than `id`.
- `fetch()` cannot recover deleted data: `messageDelete` for an uncached message only gives you the id.
- Enable only the partials you need; missing one silently drops the event.

## 5. Practical memory checklist

1. Remove unused intents (largest effect, rule R2).
2. Limit `MessageManager` further (or to `0`) if you never read old messages.
3. Limit or sweep `GuildMemberManager`, `PresenceManager`, `UserManager` in big guilds, keeping the bot's own entries.
4. Prefer `fetch()` on demand over caching everything.
5. For very large bots consider `@discordjs/core` (no cache) or sharding across processes (`ShardingManager`).
