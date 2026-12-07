# discord-bot (discord.js v14, TypeScript)

A Gateway bot with slash commands and a button that keeps working after restarts. Node 22.18+ (an LTS line), ESM, `discord.js` ^14.28.

| Command | What it does |
|---|---|
| `/ping` | Ephemeral reply with the gateway heartbeat. |
| `/counter` | Posts a button only its owner can press. The count lives in the button's `custom_id` (`counter:v1:<ownerId>:<count>`), so old buttons work after a restart. |

## Setup

1. Create an application in the [Developer Portal](https://discord.com/developers/applications) (or run `/discord-dev:setup` with the discord-dev plugin, which also applies `discord.app.json`).
2. `cp .env.example .env` and fill in `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID` and `DISCORD_DEV_GUILD_ID` (a private test server). Never commit `.env`.
3. Invite the bot to the test server with the `bot` and `applications.commands` scopes (`/discord-dev:invite` builds the link).
4. Install and register the commands in the test server:

```sh
npm install
npm run deploy             # guild commands in DISCORD_DEV_GUILD_ID, visible at once
npm run dev                # runs src/ directly and restarts on changes
```

## Scripts

| Script | Does |
|---|---|
| `npm run dev` | Runs `src/index.ts` with Node's type stripping, restarting on changes. |
| `npm run build` / `npm start` | Compiles to `dist/` and runs it (production). |
| `npm run deploy` | Registers commands in the dev guild. `-- --global` registers them globally (production); `-- --dry-run` prints the payloads. Run it only when commands change, never on every start. |
| `npm test` | Handler tests with fake interactions and the command payload snapshot (`node:test`; no token, no network). |
| `npm run typecheck` | `tsc` over `src/` and `test/`. |

The payload snapshot is `commands.global` in `discord.app.json`. After changing a command, run `UPDATE_SNAPSHOTS=1 npm test` (PowerShell: `$env:UPDATE_SNAPSHOTS=1; npm test`), review the diff, and commit it. Don't register the same commands both globally and in your test server, or they show up twice there.

## Layout

```
src/index.ts                 Client (Guilds intent only), loaders, fatal-error exit 78, shutdown
src/config.ts                .env loading (process.loadEnvFile) and checks
src/structures.ts            Command / Component / Event types, loaders, registries, custom_id routing
src/commands/*.ts            one slash command per file: { data, execute }
src/components/*.ts          one button/select handler per custom_id prefix: { prefix, execute }
src/events/*.ts              one listener per file; interaction-create.ts dispatches everything
src/deploy-commands.ts       guild or global registration
test/                        handler tests and the payload snapshot
discord.app.json             app settings for the discord-dev plugin (/discord-dev:setup, /discord-dev:sync)
```

To add a command, create `src/commands/<name>.ts` that exports `{ data, execute } satisfies Command`, add a test, update the snapshot and run `npm run deploy`. Defer (`deferReply`) before any slow work: Discord needs an answer within 3 seconds.

## Production

The template ships without a lockfile: commit the `package-lock.json` that `npm install` creates. Build with `npm run build`, install runtime dependencies with `npm ci --omit=dev`, and run `node dist/index.js` under a supervisor (systemd, pm2, Docker) that does not restart on exit code 78. Register global commands with `npm run deploy -- --global` when they change. See the discord-dev plugin's `discord-deploy-and-scale` skill.

Structure inspired by discord.js's `create-discord-bot` template (Apache-2.0) and [cc-discord-framework](https://github.com/CHACCHAN/cc-discord-framework) (MIT); no code copied.
