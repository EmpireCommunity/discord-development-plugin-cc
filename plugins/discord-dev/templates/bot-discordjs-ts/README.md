# discord-bot (discord.js v14, TypeScript)

A Gateway bot with slash commands, a user context menu command, a modal form and a button that keeps working after restarts. Node 24 or 26 LTS (24.11+), ESM, `discord.js` ^14.28.

| Command | What it does |
|---|---|
| `/ping` | Ephemeral reply with the gateway heartbeat. |
| `/counter` | Posts a button only its owner can press. The count lives in the button's `custom_id` (`counter:v1:<ownerId>:<count>`), so old buttons work after a restart. |
| `/feedback` | Opens a modal form (a Label with a paragraph text input). The submit is routed by the modal's `custom_id` prefix (`feedback:v1`) and answered ephemerally. |
| **Account age** (right-click a user > Apps) | User context menu command: shows when the account was created, read from the user ID itself. |

## Setup

1. Create an application in the [Developer Portal](https://discord.com/developers/applications) (or run `/discord-dev:setup` with the discord-dev plugin, which also applies `discord.app.json`).
2. `cp .env.example .env` and fill in `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID` and `DISCORD_DEV_GUILD_ID` (a private test server). Never commit `.env`. Instead of `DISCORD_TOKEN` you can set `DISCORD_TOKEN_FILE` to the path of a file that holds the token (Docker or Kubernetes secrets, systemd credentials); see [Secrets](#secrets).
3. Invite the bot to the test server with the `bot` and `applications.commands` scopes (`/discord-dev:invite` builds the link).
4. Install and register the commands in the test server:

```sh
npm install
npm run deploy             # guild commands in DISCORD_DEV_GUILD_ID, visible at once
npm run dev                # runs src/ directly and restarts on changes
```

The scripts only call `node` and `tsc`, so any package manager works: `pnpm install` / `pnpm run deploy`, `yarn` / `yarn deploy`, or `bun install` / `bun run deploy`. Keep one lockfile and use the same tool in CI and production.

## Scripts

| Script | Does |
|---|---|
| `npm run dev` | Runs `src/index.ts` with Node's type stripping, restarting on changes. |
| `npm run build` / `npm start` | Compiles to `dist/` and runs it (production). |
| `npm run deploy` | Registers commands in the dev guild. `-- --global` registers them globally (production); `-- --dry-run` prints the payloads. Run it only when commands change, never on every start. |
| `npm test` | Handler and routing tests with fake interactions, payload checks, and the optional payload snapshot (`node:test`; no token, no network). |
| `npm run typecheck` | `tsc` over `src/` and `test/`. |

The payload snapshot (`test/command-snapshot.test.ts`) compares the commands with `commands.global` in `discord.app.json`, the list `/discord-dev:sync` uses. After changing a command, run `UPDATE_SNAPSHOTS=1 npm test` (PowerShell: `$env:UPDATE_SNAPSHOTS=1; npm test`), review the diff, and commit it. If your team does not use snapshot tests, delete that file: `test/command-payloads.test.ts` still checks names, install contexts and duplicates, `npm run deploy -- --dry-run` prints the payloads for review, and you keep `discord.app.json` up to date by hand (or drop its `commands` block and skip `/discord-dev:sync`). Don't register the same commands both globally and in your test server, or they show up twice there.

## Layout

```
src/index.ts                 Client (Guilds intent only), loaders, fatal-error exit 78, shutdown
src/config.ts                .env loading (process.loadEnvFile), checks, secrets from <NAME>_FILE
src/structures.ts            Command / ContextMenu / Component / Modal / Event types, loaders, registries, custom_id routing
src/commands/*.ts            one slash command per file: { data, execute }
src/context-menus/*.ts       one user or message command per file: { data, execute }
src/components/*.ts          one button/select handler per custom_id prefix: { prefix, execute }
src/modals/*.ts              one modal submit handler per custom_id prefix: { prefix, execute }
src/events/*.ts              one listener per file; interaction-create.ts dispatches everything
src/deploy-commands.ts       guild or global registration of slash and context menu commands
test/                        handler, routing, payload and config tests; the optional snapshot
discord.app.json             app settings for the discord-dev plugin (/discord-dev:setup, /discord-dev:sync)
```

To add a slash command, create `src/commands/<name>.ts` that exports `{ data, execute } satisfies Command`; for a user or message command, `src/context-menus/<name>.ts` with `ContextMenuCommandBuilder` and `satisfies ContextMenu`. Add a test, update the snapshot and run `npm run deploy`. For a form, build the modal with a `<namespace>:v1` custom_id, open it with `showModal` as the **first** response (never after `deferReply`), and handle the submit in `src/modals/<name>.ts` (`satisfies Modal`). Defer (`deferReply`) before any slow work: Discord needs an answer within 3 seconds, and a modal submit is a new interaction with its own 3 seconds.

## Secrets

`DISCORD_TOKEN` comes from the environment or `.env`. To keep it out of the environment, set `DISCORD_TOKEN_FILE` to a file that holds only the token: a Docker or Compose secret (`/run/secrets/discord_token`), a Kubernetes secret volume, or a systemd credential (`LoadCredential=discord_token:/etc/discord-bot/token` and `Environment=DISCORD_TOKEN_FILE=%d/discord_token`). Setting both is an error. Use `requireSecret()` from `src/config.ts` for any other secret you add.

## Production

The template ships without a lockfile: commit the one your package manager creates (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` or `bun.lock`). Build with `npm run build`, install runtime dependencies with `npm ci --omit=dev` (or `pnpm install --prod --frozen-lockfile`), and run `node dist/index.js` under a supervisor (systemd, pm2, Docker) that does not restart on exit code 78. Register global commands with `npm run deploy -- --global` when they change. See the discord-dev plugin's `discord-deploy-and-scale` skill.

Structure inspired by discord.js's `create-discord-bot` template (Apache-2.0) and [cc-discord-framework](https://github.com/CHACCHAN/cc-discord-framework) (MIT); no code copied.
