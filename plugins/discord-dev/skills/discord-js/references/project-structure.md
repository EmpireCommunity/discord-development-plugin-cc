> Verified: 2026-12-07 against discord.js@14.28.1 (incl. create-discord-bot@0.3.1 templates), the Node release schedule (github.com/nodejs/Release schedule.json), the TypeScript 6.0 announcement and tsconfig reference, npm dist-tags for typescript.

# Project structure for discord.js bots

## 1. Scaffolding with create-discord-bot

The official scaffolder lives in `packages/create-discord-bot` of the discord.js repository. Run it through your package manager's `create` command, as its README shows for npm, pnpm, yarn and bun: https://github.com/discordjs/discord.js/tree/main/packages/create-discord-bot

CLI options (from `bin/index.ts`): `[directory]`, `--typescript`, `--javascript`, `--no-install`, `--package-manager <npm|pnpm|yarn|bun|deno>`. Without a directory it prompts (default name `my-bot`). Choosing `deno` copies the Deno template; `bun` swaps in the Bun `package.json`/`tsconfig.json`.

### Template layout (TypeScript, Node)

```
my-bot/
├── .env                     DISCORD_TOKEN= / APPLICATION_ID= (empty)
├── package.json             "type": "module"; scripts build / deploy / start / lint / format
├── tsconfig.json            module + moduleResolution NodeNext, target ESNext, outDir dist
└── src/
    ├── index.ts             new Client({ intents: [Guilds] }), loadEvents, loadCommands, registerEvents, login
    ├── commands/
    │   ├── index.ts         Command type { data: RESTPostAPIApplicationCommandsJSONBody; execute(interaction) } + zod predicate
    │   └── ping.ts          export default { data: { name, description }, execute } satisfies Command
    ├── events/
    │   ├── index.ts         Event<T extends keyof ClientEvents> type { name, once?, execute(...args) } + zod predicate
    │   └── ready.ts         name: Events.ClientReady, once: true
    └── util/
        ├── loaders.ts       loadStructures(dir, predicate): readdir + dynamic import(), skips index files
        ├── registerEvents.ts adds an InteractionCreate dispatcher, then client.on/once for each event
        └── deploy.ts        API(new REST().setToken(...)).applicationCommands.bulkOverwriteGlobalCommands(APPLICATION_ID, data)
```

Scripts in the Node TypeScript template: `"build": "tsc"`, `"deploy": "node --require dotenv/config dist/util/deploy.js"`, `"start": "node --require dotenv/config dist/index.js"`. The JavaScript template has the same tree with `.js` files. The Deno template runs `deno run --allow-read --allow-env --allow-net src/index.ts` (and the same flags for `src/util/deploy.ts`). The Bun template runs `bun run src/index.ts`.

### Things to adjust after scaffolding

- **Versions.** The template pins `discord.js ^14.16.0` and `@discordjs/core ^1.2.0`. Bump `discord.js` to the current 14.x; if you keep `@discordjs/core`, use the current major (2.x declares Node >=20).
- **Global deploy.** `deploy.ts` overwrites **global** commands. Add a guild route for development (rule R6), as in `examples/js/deploy-commands.ts`.
- **`isCommand()`.** The dispatcher uses `interaction.isCommand()`, which also matches context-menu commands, and its `Command.execute` takes `CommandInteraction`. If you only have slash commands, narrow with `isChatInputCommand()` so `interaction.options.getString()` etc. are typed.
- **Unhandled errors.** The generated dispatcher throws when a command is missing and does not catch errors from `execute`, so failures show "The application did not respond". Add try/catch and an ephemeral error reply.
- **Env names.** The template reads `APPLICATION_ID`; this plugin standardizes on `DISCORD_APPLICATION_ID`, `DISCORD_DEV_GUILD_ID` and `DISCORD_PUBLIC_KEY` (plus `DISCORD_TOKEN`), so rename it.
- **Env loading.** On Node 20.6+ `node --env-file=.env dist/index.js` replaces `--require dotenv/config`.

## 2. Recommended layout (used by this plugin's examples)

```
my-bot/
├── .env.example             DISCORD_TOKEN= / DISCORD_APPLICATION_ID= / DISCORD_DEV_GUILD_ID=
├── .gitignore               node_modules, dist, .env
├── package.json             "type": "module", engines.node, scripts
├── tsconfig.json
└── src/
    ├── index.ts             Client bootstrap: intents, partials, caches; load + register; login
    ├── structures.ts        Command / Event types, loaders, command registry
    ├── deploy-commands.ts   PUT commands (DISCORD_DEV_GUILD_ID guild by default, global only with --global)
    ├── config.ts            read + validate env once; export typed config (optional)
    ├── commands/            one slash/context command per file: { data, execute, autocomplete? }
    ├── events/              one listener per file: { name, once?, execute }
    ├── components/          button/select/modal handlers keyed by custom_id prefix (optional)
    └── services/            database, caches, external APIs; no discord.js imports if avoidable
```

The matching runnable code is in `examples/js/`: `index.ts`, `structures.ts`, `commands/ping.ts`, `events/client-ready.ts`, `events/interaction-create.ts`, `deploy-commands.ts`.

Guidelines:

- **One source of truth for command data.** The bot and the deploy script import the same `data` objects, so what runs always matches what is registered.
- **Commands export plain JSON** (`new SlashCommandBuilder()....toJSON()`). Plain JSON avoids builder generic types such as `SlashCommandOptionsOnlyBuilder` leaking into your `Command` type, and works with both `REST` and `@discordjs/core`.
- **Component routing by prefix.** Use `custom_id`s such as `ticket:v1:close:<id>`; the dispatcher splits on `:` and looks up a handler map. This survives restarts, unlike collectors (rule R12; formats in the `discord-components` skill).
- **Keep business logic out of handlers.** Handlers parse the interaction, call a service, and format a reply. This makes unit tests possible without a Gateway connection (see the `discord-testing` skill).
- **Validate env at startup** and fail fast with a clear message instead of `TokenInvalid` later.

Larger bots often grow into a framework-like structure (listeners, preconditions/guards, services, plugins), as in community frameworks built on discord.js. Adopt a framework only if the team wants its conventions; the plain layout above scales to hundreds of commands.

## 3. tsconfig and package.json essentials

```jsonc
// tsconfig.json
{
	"compilerOptions": {
		"module": "NodeNext",
		"moduleResolution": "NodeNext",
		"types": ["node"],
		"target": "ES2022",
		"outDir": "dist",
		"rootDir": "src",
		"strict": true,
		"skipLibCheck": true
	}
}
```

- With `NodeNext`, relative imports in `.ts` files must use the **runtime** extension: `import { commands } from './structures.js'`.
- **List `"types": ["node"]` explicitly.** Since TypeScript 6.0 the `types` default is `[]`, so `@types/node` is no longer picked up automatically (`process`, `Buffer` and `node:` imports stop type-checking). 6.0 also made `strict` default to true and `rootDir` default to the tsconfig folder; set both explicitly. As of 2026-12 npm `latest` is TypeScript 7.0.2 (the native port): pin the major you test with.
- **Alternative: run the sources directly.** Node 22.18+ strips types, so `node src/index.ts` and `node --test` on `.ts` files work without a build (the `discord-testing` examples and the plugin's `bot-discordjs-ts` template use this). Then relative imports use the **`.ts`** extension, `erasableSyntaxOnly` makes `tsc` reject syntax Node cannot strip (`enum`, parameter properties, namespaces), and either `allowImportingTsExtensions` + `noEmit` (type-check only) or `rewriteRelativeImportExtensions` (TS 5.7+, which also allows the `.ts` imports and rewrites them to `.js` when `tsc` emits `dist/`). Pick one style per project: `.js` imports with a compile step, or `.ts` imports with type stripping. Mixing them gives `ERR_MODULE_NOT_FOUND` at run time or TS5097/TS2307 in `tsc`.
- Top-level `await` (used by the examples) needs ESM output (`"type": "module"` + `module: NodeNext`) and `target` ES2022 or newer.
- `discord.js` ships both `typings/index.d.ts` (CJS) and `typings/index.d.mts` (ESM), so `import { Client } from 'discord.js'` is fully typed in ESM projects.

```jsonc
// package.json (excerpt)
{
	"type": "module",
	"engines": { "node": ">=22" },
	"scripts": {
		"build": "tsc",
		"deploy": "node --env-file=.env dist/deploy-commands.js",
		"deploy:global": "node --env-file=.env dist/deploy-commands.js --global",
		"start": "node --env-file=.env dist/index.js"
	},
	"dependencies": { "discord.js": "^14.28.1" }
}
```

## 4. Runtimes

| Runtime | Run TypeScript | Notes |
|---|---|---|
| Node.js | Compile with `tsc`, run `dist/*.js` | discord.js 14.28.1 declares `node >=18`; `@discordjs/core`/`ws` 2.x declare `>=20`. Use Node 24 or 26 LTS (as of 2026-12; 18 and 20 are past end of life) |
| Bun | `bun run src/index.ts` | Official Bun template exists; `.env` is loaded automatically by Bun |
| Deno | `deno run --allow-read --allow-env --allow-net src/index.ts` | Official Deno template exists; it imports `npm:discord.js@^14.16.0` directly (bump it) and loads `.env` with Deno std `dotenv/load.ts` |

Process managers, containers and production hosting belong to the `discord-deploy-and-scale` skill; also see https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers for serverless HTTP apps.
