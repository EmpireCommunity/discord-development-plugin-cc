> Verified: 2026-12-04 against discord.js@14.28.1 and discord.js `main` (commit 1b0ed99, unreleased v15 work, incl. the v15 update guide source `apps/guide/content/docs/v15/index.mdx`).

# discord.js v15: what is coming

**Status (as of 2026-12):** v15 is unreleased. The `main` branch and its guide page describe a pre-release; the package versions on `main` are not final (the `discord.js` `package.json` there still says `14.16.3`). Do not move production bots to it. Write v14 code today that avoids everything deprecated, so the upgrade is mechanical. Re-check this page against the release notes and https://discordjs.guide/v15 when v15 ships.

## 1. Platform changes (verified in `main` source)

| Area | v14.28.1 | `main` (v15 work) |
|---|---|---|
| Module format | CJS source with ESM type definitions; works with `require` and `import` | `"type": "module"`, single ESM export: `import` only |
| Node engine | `>=18` | `>=24.17.0` (also for `@discordjs/rest`, `ws`, `core`, `builders` on `main`) |
| Re-exports | `@discordjs/builders`, `@discordjs/formatters`, `@discordjs/rest`, `@discordjs/util`, `@discordjs/ws`, `discord-api-types/v10` | `@discordjs/rest`, `@discordjs/util`, `@discordjs/ws`, `discord-api-types/v10` only. Builders and formatters are **not** re-exported from the entry point: install and import `@discordjs/builders` / `@discordjs/formatters` directly |
| Builders | `@discordjs/builders` 1.x (`ButtonBuilder` with `setStyle`, shapeshift validation) | Rewritten builders (zod validation); buttons are per-style classes: `PrimaryButtonBuilder`, `SecondaryButtonBuilder`, `SuccessButtonBuilder`, `DangerButtonBuilder`, `LinkButtonBuilder`, `PremiumButtonBuilder` |
| Event emitters | Node `EventEmitter` | `AsyncEventEmitter` (`@vladfrangu/async_event_emitter`) for client, shards, sharding manager, collectors |
| Gateway | `@discordjs/ws` wrapped by a compatibility `WebSocketManager` | `@discordjs/ws` fully integrated; shard events removed |
| `WebhookClient`, `BaseClient` | Exported | No longer present in `main`'s source |
| New package | — | `@discordjs/structures` (0.1.0 on `main`) |

## 2. API removals and renames (from the v15 update guide, spot-checked in source)

Interactions:

- `ephemeral` option removed → `flags: MessageFlags.Ephemeral`.
- `fetchReply` option removed → `withResponse: true` (`response.resource.message`). The `fetchReply()` **method** stays.
- `InteractionResponse` class removed (collectors: use the message from `withResponse`).
- `sendPremiumRequired()` removed → premium button.
- `isAnySelectMenu()` removed; `isSelectMenu()` now matches **all** select menu types.
- `CommandInteractionOptionResolver#getFocused()` takes no parameter and always returns the full focused option.
- `SelectMenuBuilder`, `SelectMenuOptionBuilder` and `SelectMenuComponent` removed → `StringSelectMenu*`. `SelectMenuInteraction` is repurposed as a type alias for the union of all select-menu interactions (string, user, role, mentionable, channel), matching the new `isSelectMenu()`.

Client and events:

- `'ready'` removed → `Events.ClientReady` (`'clientReady'`); `'webhookUpdate'` removed → `Events.WebhooksUpdate` (`'webhooksUpdate'`).
- `shardDisconnect`, `shardError`, `shardReady`, `shardReconnecting`, `shardResume` events and `Events.Shard*` members removed.
- `ClientOptions.shards` / `shardCount` removed → `ws: { shardIds, shardCount }`.
- `client.ws.ping` → `client.ping` (`null` until the first heartbeat ack).
- `client.emojis` removed (use the `resolveGuildEmoji()` helper); `fetchPremiumStickerPacks()` → `fetchStickerPacks()`.
- `ClientEvents` type → `ClientEventTypes`.
- `ClientUser#setPresence()` / `ClientPresence#set()` return promises.
- `ShardClientUtil#ids` / `count` → `client.ws.getShardIds()` / `getShardCount()`.

Structures and managers (selection):

- `Formatters` class removed → top-level functions.
- `NewsChannel` → `AnnouncementChannel`; `addFollower()` returns `FollowedChannelData`.
- `Message#interaction` → `Message#interactionMetadata`.
- `GuildBanManager#create()` drops `deleteMessageDays` → `deleteMessageSeconds`.
- `ApplicationCommandManager#fetch()` / `GuildApplicationCommandManager#fetch()` take a single options argument (snowflake or `{ id, ... }`).
- `ApplicationCommand#dmPermission` / `setDMPermission()` removed → contexts.
- `RoleManager#fetch(id)` and `ThreadChannel#fetchOwner()` throw instead of returning `null`.
- `TextBasedChannel#bulkDelete()` returns an array of deleted snowflakes.
- `Emoji#url` removed → `emoji.imageURL()` (picks the extension automatically).
- `User#avatarDecoration`, `fetchFlags()` removed; `TeamMember#permissions` removed.
- Many `DiscordjsErrorCodes` removed because `@discordjs/ws` or `@discordjs/builders` now own those checks (e.g. `WSNotOpen`, `ShardingRequired`, `InvalidIntents`, `DisallowedIntents`, `ButtonLabel`, `InteractionEphemeralReplied`).

The full list is long; always read the official update guide at release time.

## 3. What to do today in v14 code

1. Use `flags: MessageFlags.Ephemeral`, `withResponse`, `Events.ClientReady`, `Events.WebhooksUpdate`.
2. Use `isStringSelectMenu()` (or the specific select guards), `StringSelectMenuBuilder`, `setContexts()`.
3. Import formatters as functions (`userMention`, `time`, ...), never through `Formatters`.
4. Avoid shard events and `ClientOptions.shards` in new code where possible; isolate sharding setup in one file.
5. Keep collectors on `Message` objects (from `withResponse`) rather than `InteractionResponse`.
6. Write ESM (`"type": "module"`, `import`), and plan a Node upgrade to satisfy `>=24.17.0`.
7. Keep builder usage in a few modules (commands' `data`, UI factories) so the builders rewrite touches little code.
8. Run with `node --trace-warnings` and fix every discord.js deprecation warning (the `ephemeral`/`fetchReply` ones are plain `Warning`s, not `DeprecationWarning`s).
