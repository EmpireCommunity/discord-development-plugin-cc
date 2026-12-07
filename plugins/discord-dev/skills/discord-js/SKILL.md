---
name: discord-js
description: Use when writing, reviewing or debugging a discord.js bot in JavaScript or TypeScript (Node.js, Bun, Deno), e.g. "make a slash command in discord.js", "command and event handler", "deploy-commands script", "upgrade v13 to v14", "prepare for v15". Covers Client setup, intents and partials in code, project layout, reply/deferReply/editReply/followUp, MessageFlags.Ephemeral, withResponse, SlashCommandBuilder/EmbedBuilder/ContainerBuilder, collectors, caching and sweepers, ShardingManager, @discordjs/rest, @discordjs/core, create-discord-bot. Also for discord.js errors such as DiscordAPIError[10062] Unknown interaction, DiscordAPIError[40060] Interaction has already been acknowledged, InteractionAlreadyReplied, TokenInvalid, "Used disallowed intents", messageCreate not firing for DMs, and the ready/ephemeral/fetchReply deprecation warnings. Not for library-agnostic protocol rules (see discord-interactions, discord-components, discord-gateway, discord-app-architecture) or discord.py.
---

# discord.js (v14 stable, v15 notes)

This skill is the discord.js-specific "how": packages, idioms, project layout, APIs and migrations. The protocol "what" lives in sibling skills: `discord-interactions` (commands, response types, 3 s / 15 min deadlines, HTTP endpoint), `discord-components` (buttons, selects, modals, Components V2), `discord-gateway` (intents, sharding, close codes), `discord-security-compliance`, and the development rules R1..R19 in `discord-app-architecture`. Load those for protocol facts and keep this one for library code.

## Version facts (as of 2026-12)

| Fact | Value | Source |
|---|---|---|
| Stable line | `discord.js@14.28.1` (released 2026-11-03), branch `v14` | `packages/discord.js/package.json`, `CHANGELOG.md` |
| Node engine | Declared: `discord.js` `node >=18`; `@discordjs/core@2.x` and `@discordjs/ws@2.x` `>=20`. Recommended (as of 2026-12): Node 24 or 26 LTS (22 is in maintenance until 2027-04-30; 18 and 20 are past end of life) | `package.json` `engines` |
| Bundled packages | `discord.js` re-exports `@discordjs/builders`, `@discordjs/formatters`, `@discordjs/rest`, `@discordjs/util`, `@discordjs/ws` (it depends on `@discordjs/ws ^1.2.3`, i.e. ws 1.x), `Collection`, and all of `discord-api-types/v10` | `packages/discord.js/package.json`, `src/index.js` |
| `ephemeral: true` | **Deprecated since 14.17**: still works but emits a warning. Use `flags: MessageFlags.Ephemeral` | `InteractionResponses.js` |
| `fetchReply: true` | **Deprecated since 14.17**: use `withResponse: true` (returns `InteractionCallbackResponse`) | same |
| `ready` event | **Deprecated since 14.22**: use `Events.ClientReady` (`'clientReady'`) | `WebSocketManager.js` |
| Components V2 | Available since 14.19: `ContainerBuilder`, `TextDisplayBuilder`, `SectionBuilder`, `SeparatorBuilder`, `MediaGalleryBuilder`, `FileBuilder`, `ThumbnailBuilder` + `MessageFlags.IsComponentsV2`. Modal `LabelBuilder`, `FileUploadBuilder`, checkbox/radio builders are also in v14 | `packages/builders/src/index.ts` |
| v15 | Unreleased pre-release on `main` (ESM-only, Node `>=24.17.0` at time of writing); see `references/v15-preview.md` | `reference/discord.js` |

Discord.js releases often. When an exact signature matters, check the installed version (`npm ls discord.js`) and the live docs at https://discord.js.org/docs/packages/discord.js/stable.

## 1. Mental model

- `discord.js` = a **Gateway `Client`** (event emitter over `@discordjs/ws`) + **REST** (`client.rest`, an `@discordjs/rest` `REST` with rate-limit queues) + **caches** (`client.guilds.cache`, `guild.members.cache`, ...: `Collection` maps filled from Gateway events) + **structures** (`Message`, `GuildMember`, `ChatInputCommandInteraction`, ...) with convenience methods.
- Managers expose `cache` (synchronous, may be incomplete) and `fetch()` (async, hits the API unless cached). Never assume something is cached just because it exists on Discord.
- Enums and API types come from `discord-api-types` (`GatewayIntentBits`, `MessageFlags`, `ChannelType`, `Routes`, `RESTJSONErrorCodes`) and are re-exported from `discord.js`. Never install mismatched versions of `discord-api-types`, `@discordjs/builders` or `@discordjs/rest` next to v14: duplicate copies break `instanceof` checks and types. If you add `@discordjs/core`, keep its `@discordjs/rest` / `discord-api-types` ranges compatible with discord.js so npm dedupes them (core 2.x also pulls in `@discordjs/ws` 2.x).
- `@discordjs/core` is the "no cache, no structures" alternative: a typed REST wrapper (`API`) plus an optional thin Gateway `Client`. Its `@discordjs/core/http-only` entry has no Gateway dependency at all.

## 2. Decision guide

| Situation | Use |
|---|---|
| Classic bot that reacts to Gateway events (members, messages, voice) | `discord.js` `Client` |
| Only slash commands/components, serverless or edge hosting | HTTP interactions + `@discordjs/core/http-only` + `@discordjs/rest` (`examples/js/core-http-only.ts`; protocol in `discord-interactions`) |
| One-off script: register commands, post a message, bulk admin task | `REST` + `Routes` (or `API` from `@discordjs/core/http-only`); no Gateway login |
| Large bot, low memory, you want raw payloads | `@discordjs/core` `Client` + `@discordjs/ws` |
| Under ~2500 guilds, one machine | One process; internal sharding with `shards: 'auto'` if needed |
| Many shards or memory pressure per process | `ShardingManager` (`mode: 'process'` or `'worker'`) |
| New project from zero | `/discord-dev:new` (this plugin's `bot-discordjs-ts` template), or `npm create discord-bot <dir>` (official `create-discord-bot`) and adapt it to the layout below |
| Voice | `@discordjs/voice`: out of scope here, load the `discord-voice` skill |

## 3. Workflow: build a bot

1. **Install**: `npm install discord.js` (add `@discordjs/core` only if you use its `API` class). Set `"type": "module"` in `package.json`; for TypeScript use `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"types": ["node"]` (TypeScript 6+ no longer includes `@types/*` by default) and import local files with a `.js` extension, or with `.ts` when Node runs the sources directly (type stripping; see `references/project-structure.md`).
2. **Config via env** (rule R1): `.env` holds `DISCORD_TOKEN=`, `DISCORD_APPLICATION_ID=`, `DISCORD_DEV_GUILD_ID=` (plus `DISCORD_PUBLIC_KEY=` for HTTP apps; empty values in `.env.example`, `.env` in `.gitignore`). Load it with `node --env-file=.env` or `dotenv`. `client.login()` with no argument reads `process.env.DISCORD_TOKEN`.
3. **Layout**: `src/index.ts` (client bootstrap), `src/commands/*.ts` (one command per file: `data` + `execute`), `src/events/*.ts` (one listener per file: `name`, `once?`, `execute`), `src/deploy-commands.ts` (registration script), optional `src/components/` for button/select/modal handlers routed by `custom_id` prefix. Full tree and the create-discord-bot template: `references/project-structure.md`.
4. **Bootstrap**: create `new Client({ intents: [GatewayIntentBits.Guilds] })` with the **minimum intents** (R2), load commands and events dynamically, register listeners, `await client.login()`. See `examples/js/index.ts` and `examples/js/structures.ts`.
5. **Commands**: build with `SlashCommandBuilder` and export `data: builder.toJSON()`. Set `setContexts(...)` / `setIntegrationTypes(...)` explicitly (R18). See `examples/js/commands/ping.ts`.
6. **Dispatch**: one `Events.InteractionCreate` listener narrows with type guards and routes by `commandName` / `customId`; wrap each handler in try/catch with an error fallback (`editReply` after a defer, `followUp` after a reply, else `reply`). See `examples/js/events/interaction-create.ts`.
7. **Register** with a separate script (R6): guild route (`DISCORD_DEV_GUILD_ID`) by default while developing, global route only with an explicit `--global` flag for production. Never call `client.application.commands.set()` on every boot. See `examples/js/deploy-commands.ts`.
8. **Run**: `tsc && node --env-file=.env dist/index.js` (Node), `bun run src/index.ts` (Bun), `deno run --allow-read --allow-env --allow-net src/index.ts` (Deno; flags taken from the official template).

## 4. Core idioms

**Client lifecycle.** `new Client(options)` → `login()` (fetches `/gateway/bot`; a 401 becomes `DiscordjsError [TokenInvalid]`) → shards connect → `Events.ClientReady` fires once with `Client<true>` after guilds arrive (or `waitGuildTimeout`, default 15 s) → events flow → `client.destroy()` on shutdown. Gateway connection errors arrive as `Events.ShardError`; fatal close codes (4004, 4010–4014) emit `Events.ShardDisconnect` and the shard never reconnects. Exit with code 78 there and tell the process manager not to restart on 78, as the `discord-gateway` examples do. `Events.Error` in 14.28.1 is only emitted by `ShardClientUtil` (sharding IPC); still log it, with `Events.Warn` and `client.rest.on(RESTEvents.RateLimited, ...)`. Details: `references/client-and-events.md`.

**Type guards.** Narrow with `isChatInputCommand()`, `isAutocomplete()`, `isButton()`, `isStringSelectMenu()`, `isModalSubmit()`... and `inGuild()` / `inCachedGuild()` / `inRawGuild()`; full table in `references/replying-and-interactions.md`.

**Replying.** First response: `reply()`, `deferReply()`, `showModal()` (commands), or `update()` / `deferUpdate()` (components). Then `editReply()`, `followUp()`, `deleteReply()`. Ephemeral: `flags: MessageFlags.Ephemeral` (set it on `deferReply` too: the flag of the deferred reply decides visibility). Need the sent message? `const res = await interaction.reply({ ..., withResponse: true }); res.resource?.message`. Check `interaction.deferred` / `interaction.replied` before choosing a method; calling `reply()` twice throws `InteractionAlreadyReplied` locally. Defer anything that may take more than a moment (R5). Full table: `references/replying-and-interactions.md`.

**Builders vs raw JSON.** Builders (`SlashCommandBuilder`, `EmbedBuilder`, `ActionRowBuilder<ButtonBuilder>`, `ContainerBuilder`, `ModalBuilder`, `LabelBuilder`) validate at build time and are accepted anywhere discord.js takes data; raw objects using the enums (`ButtonStyle.Primary`, `ComponentType.Button`) work too. Components received from the API are read-only `Component` objects: convert with `ButtonBuilder.from(received)` before editing. Components V2 messages need `flags: MessageFlags.IsComponentsV2` and cannot use `content` or `embeds`; protocol limits are in `discord-components`.

**Collectors vs global handlers.** Use `awaitMessageComponent()` / `createMessageComponentCollector()` / `awaitModalSubmit()` only for short, single-user flows (a confirm button, a modal right after a command); always set `time` and a `filter` (e.g. `i.user.id === interaction.user.id`), and catch the timeout rejection. Anything that must survive a restart (role menus, tickets, pagination posted long ago) goes through the global `InteractionCreate` handler with parseable, versioned `custom_id`s (R12).

**Caching and partials.** Defaults: everything cached except messages (`MessageManager` limited to 200 per channel) and archived threads swept hourly. Tune with `makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, ... })` and `sweepers: { ...Options.DefaultSweeperSettings, ... }`; never limit `GuildManager`, `ChannelManager`, `GuildChannelManager`, `RoleManager` or `PermissionOverwriteManager`. Enable `partials` (`Partials.Channel`, `Partials.Message`, `Partials.Reaction`, ...) only for events on uncached data, then check `.partial` and `await x.fetch()`. DMs in `messageCreate` need `GatewayIntentBits.DirectMessages` **and** `Partials.Channel`. Details: `references/caching-and-partials.md`.

**REST-only / Gateway-less.** `new REST().setToken(token)` + `rest.put(Routes.applicationGuildCommands(appId, guildId), { body })`, or `new API(rest)` from `@discordjs/core/http-only` (`api.applicationCommands.bulkOverwriteGuildCommands(...)`, `api.interactions.editReply(...)`). Interaction callbacks and webhook follow-ups use `auth: false`, so an HTTP-only app can answer without a bot token. Details: `references/rest-and-core.md`.

**Errors.** API failures reject with `DiscordAPIError` (`code` = Discord JSON error code, `status` = HTTP status, `method`, `url`); compare `code` with `RESTJSONErrorCodes.*`. Library misuse throws `DiscordjsError` / `DiscordjsTypeError` / `DiscordjsRangeError` whose `code` is a `DiscordjsErrorCodes` key. Catch per handler; also register `process.on('unhandledRejection', ...)` as a last-resort logger. Map 50013/50001 to a friendly message (R11). Catalog: `references/errors.md`.

**Sharding.** Discord requires sharding from 2500 guilds (R10; protocol in `discord-gateway`). Internal sharding: `new Client({ shards: 'auto', intents })` runs all shards in one process. `ShardingManager('./dist/bot.js', { totalShards: 'auto', mode: 'process' })` + `manager.spawn()` forks one process (or worker) per shard and passes the token through `DISCORD_TOKEN`; inside the shard use `client.shard.broadcastEval(c => c.guilds.cache.size)` or `fetchClientValues('guilds.cache.size')` for cross-shard data, and `ShardClientUtil.shardIdForGuildId(guildId, count)` to locate a guild.

**TypeScript tips.** `Client<true>` (from `ClientReady` or after `client.isReady()`) makes `client.user` non-null. Pass `true` as the second argument of option getters (`options.getString('q', true)`) to get non-null types. Narrow `interaction.inCachedGuild()` before using `interaction.member.roles.cache`. Use `satisfies Command` / `satisfies Event<Events.InteractionCreate>` to type exported modules (the pattern of the official template). Typed event modules use `ClientEvents[Name]` for listener arguments.

## 5. Rules (discord.js-specific)

- Never hard-code the token; read `process.env.DISCORD_TOKEN` (R1). Never log `client.token` or the `Authorization` header.
- Pass only the intents your listeners need; enable privileged ones (`GuildMembers`, `GuildPresences`, `MessageContent`) in the portal first, or the shard closes with 4014 "Used disallowed intents" (R2).
- Use `flags: MessageFlags.Ephemeral`, `withResponse`, and `Events.ClientReady`; do not write new code with `ephemeral`, `fetchReply` or `'ready'`.
- Acknowledge every interaction within 3 s: `deferReply()` before any database call, API fetch or AI request (R5).
- Register commands from `deploy-commands`, not from `ClientReady` (R6). Keep command `data` as the single source of truth used by both the bot and the deploy script.
- Set `allowedMentions` (client default or per message) whenever content includes user input (R8).
- Use the built-in REST queue (`client.rest`, `REST`); never call the API with raw `fetch` in a loop (R7).
- Handle errors inside every listener; an unhandled rejection in an async listener is not caught by discord.js.
- Treat fatal close codes as configuration errors: exit with 78, never reconnect in a loop (R10; `discord-gateway`).
- Keep one copy of `discord.js` and do not pin separate `@discordjs/*` versions that it already bundles.

## 6. Pitfalls and troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `DiscordjsTypeError [ClientMissingIntents]: Valid intents must be provided for the Client.` | `intents` missing in `new Client()` | Pass `intents: [GatewayIntentBits.Guilds, ...]` |
| `DiscordjsError [TokenInvalid]: An invalid token was provided.` | Token missing/not a string (env not loaded) or rejected with 401 | Load `.env` (`--env-file`), reset the token in the portal, strip quotes/spaces |
| `shardError` "Used disallowed intents" / `shardDisconnect` code 4014 | Privileged intent requested but not enabled for the app | Enable it on the portal Bot page or drop it; exit 78 instead of restarting (`discord-gateway`) |
| `DiscordAPIError[10062]: Unknown interaction` | Responded after 3 s, or the interaction was already handled by another process | `deferReply()` first; make sure only one bot instance runs |
| `DiscordAPIError[40060]: Interaction has already been acknowledged` | Two responses (two listeners, two processes, or reply after defer) | Single dispatcher; use `editReply`/`followUp` after defer |
| `DiscordjsError [InteractionAlreadyReplied]` / `[InteractionNotReplied]` | Local state check: `reply` after `reply`/`deferReply`, or `editReply` before any response | Branch on `interaction.deferred` / `interaction.replied` |
| Error message meant to be ephemeral shows publicly | `followUp` right after a public `deferReply` edits the loading message and keeps its visibility | After a defer use `editReply`; `followUp` only once `replied` is true |
| `message.content` is empty | `MessageContent` intent missing | Prefer slash commands (R4) or enable the privileged intent |
| `messageCreate` never fires for DMs | Missing `DirectMessages` intent or `Partials.Channel` | Add both |
| Reaction events missing on old messages | Message not cached | `partials: [Partials.Message, Partials.Channel, Partials.Reaction]`, then `fetch()` |
| `interaction.guild` / `interaction.member` is null or raw | DM, or a user-installed app in a guild the bot is not in | Guard with `inGuild()` / `inCachedGuild()`; respect contexts (R18) |
| Command not visible | Not deployed, deployed globally while testing in one guild, or wrong `contexts`/`integration_types` | Run the deploy script with `DISCORD_DEV_GUILD_ID`; see `discord-interactions` |
| `ERR_MODULE_NOT_FOUND` for a local import in compiled ESM | Import without `.js` extension under NodeNext | Write `import x from './x.js'` in `.ts` files |
| Warning "Supplying \"ephemeral\" for interaction response options is deprecated" | Old option | `flags: MessageFlags.Ephemeral` |
| Warning "The ready event has been renamed to clientReady" | `client.on('ready')` | `client.once(Events.ClientReady, ...)` |
| Memory grows steadily | Unbounded caches (members, presences, messages) | `makeCache` limits + `sweepers`; drop unneeded intents |
| `DiscordAPIError[50013]: Missing Permissions` | Bot role lacks permission or is below the target in the role hierarchy | Check `interaction.appPermissions` / `channel.permissionsFor(guild.members.me)` before acting (R11) |

## 7. Migrations

- **v13 → v14** (API v10): string enums become `discord-api-types` enums (`GatewayIntentBits.Guilds`, `ButtonStyle.Primary`), `Message*` classes become `*Builder`, `message`/`interaction` events become `messageCreate`/`interactionCreate`.
  Uninstall separately installed `@discordjs/builders`, `@discordjs/rest` and `discord-api-types`; full checklist in `references/migration-v13-v14.md`.
- **Within v14** (do these now, they are removed in v15): `ephemeral` → `flags`, `fetchReply` → `withResponse`, `'ready'` → `Events.ClientReady`, `isSelectMenu()` → `isStringSelectMenu()`, `SelectMenuBuilder` → `StringSelectMenuBuilder`, `Formatters.x()` → top-level `x()`, `deleteMessageDays` → `deleteMessageSeconds`, `sendPremiumRequired()` → a premium button.
- **v15** (pre-release on `main`): ESM-only, Node `>=24.17.0`, removed `InteractionResponse`, shard events and `ClientOptions.shards`/`shardCount` (moved under `ws`), and the current entry point no longer re-exports builders/formatters. Do not ship production bots on it; see `references/v15-preview.md`.

## 8. References

- `references/project-structure.md`: read when scaffolding or reorganizing a project (create-discord-bot template, recommended tree, tsconfig, scripts, Bun/Deno).
- `references/client-and-events.md`: Client options, lifecycle, event-to-intent hints, event handler loader, shutdown, logging.
- `references/replying-and-interactions.md`: response method matrix, type guards, options, autocomplete, components routing, collectors, builders and Components V2 builders.
- `references/caching-and-partials.md`: `makeCache`, `LimitedCollection`, sweepers, partials, cache vs fetch.
- `references/rest-and-core.md`: `@discordjs/rest`, `Routes`, `@discordjs/core` `API` and `Client`, HTTP-only apps.
- `references/errors.md`: error classes, common error codes and their fixes, handling patterns.
- `references/migration-v13-v14.md`: v13 → v14 rename and behavior checklist, plus in-v14 deprecations.
- `references/v15-preview.md`: verified differences on `main`; what to change now to be ready.
- `examples/js/`: `index.ts` (bootstrap), `structures.ts` (types, loaders, registry), `commands/ping.ts`, `events/client-ready.ts`, `events/interaction-create.ts`, `deploy-commands.ts`, `core-http-only.ts` (HTTP interactions with `@discordjs/core/http-only`). ESM TypeScript, consistent with each other.

## 9. Official docs

- discord.js docs (stable): https://discord.js.org/docs/packages/discord.js/stable (also `/docs/packages/builders/stable`, `/rest/stable`, `/core/stable`, `/ws/stable`)
- discord.js guide: https://discordjs.guide (v14 pages under `/legacy/...`, e.g. https://discordjs.guide/legacy/additional-info/changes-in-v14, https://discordjs.guide/legacy/popular-topics/partials); v15 update guide under https://discordjs.guide/v15
- Source and changelog: https://github.com/discordjs/discord.js/tree/v14/packages/discord.js
- Discord API docs: https://docs.discord.com/developers/intro (append `.md` to any page for markdown; index at https://docs.discord.com/llms.txt). Fetch live pages whenever exact limits, fields or recent features matter.
