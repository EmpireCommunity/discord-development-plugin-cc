# Discord HTTP interactions app on Cloudflare Workers

A Discord app with no Gateway connection and no bot process: Discord sends each interaction to this Worker as a signed HTTPS `POST`, and the Worker answers in the HTTP response.

- Ed25519 signature verification with Web Crypto (no dependencies); bad signatures get `401`.
- `PING` → `PONG`.
- `/ping` answered inline (`CHANNEL_MESSAGE_WITH_SOURCE`).
- `/echo text:` deferred (`DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE`), finished in the background with `ctx.waitUntil` by editing the original response with the interaction token.
- Commands registered by a Node script with a bulk overwrite, never from the Worker.
- Contract tests with real signatures from a generated key pair, run against the Worker's `fetch` handler (no `wrangler dev`, no network).

Based on Discord's tutorial [Hosting on Cloudflare Workers](https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers) (structure: commands file, separate register script, secrets in Wrangler). No code was copied from the tutorial or its sample app; the code follows the `discord-interactions` and `discord-testing` skills of the discord-dev plugin. The tutorial predates current Wrangler (`wrangler deploy` replaced `wrangler publish`).

## Requirements

- Node.js 24 or 26 LTS (24.11+; runs the `.ts` scripts and tests with built-in type stripping).
- A Cloudflare account for deploying (`npx wrangler login`). Local development and tests need none.
- A Discord application. Use a separate **development** application for local work.

## Layout

```
src/index.ts                 Worker entry: verify, PING, route commands
src/verify.ts                Ed25519 verification (Web Crypto)
src/handlers.ts              /ping and /echo
src/discord.ts               API constants and the @original edit
src/commands.ts              command payloads (single source of truth)
scripts/register-commands.ts bulk overwrite: dev guild or global
test/worker.test.ts          signed contract tests (node --test)
wrangler.jsonc               Worker config; public IDs as vars
discord.app.json             app config for the discord-dev plugin (/discord-dev:setup, /discord-dev:sync)
```

## Set up

1. `npm install`
2. In the [Developer Portal](https://discord.com/developers/applications), open your app:
   - **General Information**: copy the **Application ID** and **Public Key**.
   - **Installation**: enable Guild Install and User Install, Install Link "Discord Provided Link", scope `applications.commands` for both. An HTTP-only app does not need the `bot` scope.
   - **Bot**: copy (or reset) the token. Only the register script uses it.
3. Copy `.dev.vars.example` to `.dev.vars` and fill in the development app's values. `.dev.vars` is git-ignored and never uploaded.
4. Install the app in a test server (Installation page → install link), then register the commands there:

   ```sh
   npm run register             # PUT to DISCORD_DEV_GUILD_ID: visible at once
   ```

   Run it again only when `src/commands.ts` changes. Discord allows 200 new command creates per day per guild.

## Run locally

```sh
npm run dev                                   # wrangler dev on http://localhost:8787
cloudflared tunnel --url http://localhost:8787   # in a second terminal (or another HTTPS tunnel)
```

Paste the tunnel URL into **General Information → Interactions Endpoint URL** of the development app and save. Discord sends a signed `PING` and some invalid signatures when you save; the URL is saved only if the Worker answers correctly. Then run `/ping` and `/echo` in the test server. Setting an endpoint URL stops interaction delivery over the Gateway for that app.

Quick tunnel hosts change on every run: update the URL each time, and clear it when you stop.

## Deploy

1. Put the **production** app's Application ID and Public Key in `wrangler.jsonc` under `vars` (both are public), then:

   ```sh
   npx wrangler login
   npm run deploy
   ```

2. Set the production app's Interactions Endpoint URL to the Worker URL (`https://discord-interactions-worker.<your-subdomain>.workers.dev`). With the discord-dev plugin you can keep it in `discord.app.json` once the Worker is live (Discord rejects a URL that does not answer the `PING`):

   ```jsonc
   // "interactions_endpoint_url": "https://discord-interactions-worker.<your-subdomain>.workers.dev"
   ```

3. Register global commands with the production app's values (from your shell or CI secrets, not `.dev.vars`):

   ```sh
   npm run register -- --global
   ```

   Global commands can take a while to show up; guild commands are for testing.

### Secrets

The Worker needs no secret: the public key verifies requests and the interaction token authorizes the edit of `@original`. If you add handlers that call the REST API as the bot, store the token as a secret and declare it in `wrangler.jsonc` (`"secrets": { "required": ["DISCORD_TOKEN"] }`):

```sh
npx wrangler secret put DISCORD_TOKEN
```

`wrangler secret put` deploys a new version immediately. Never put the token in `wrangler.jsonc`, in `vars`, or in code.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Local Worker (`wrangler dev`), reads `.dev.vars` |
| `npm run register [-- --global]` | Bulk-overwrites commands in the dev guild or globally |
| `npm run types` | Generates `worker-configuration.d.ts` (`wrangler types`) |
| `npm run typecheck` | `types` + `tsc --noEmit` |
| `npm test` | Contract tests (`node --test`) |
| `npm run build` | Bundles without deploying (`wrangler deploy --dry-run --outdir dist`) |
| `npm run deploy` | Deploys to Cloudflare |

## Add a command

1. Add its payload to `src/commands.ts` and the same object to `commands.global` in `discord.app.json` (a test checks they match).
2. Handle it in `handleCommand` in `src/index.ts`. Answer inline when the work is quick; otherwise return type 5 and finish with `ctx.waitUntil`.
3. Add a test, then `npm run register`.

## Limits to keep in mind

- The first response must arrive within **3 seconds**; the interaction token then works for **15 minutes** ([Receiving and Responding](https://docs.discord.com/developers/interactions/receiving-and-responding)).
- `ctx.waitUntil` work has a time limit set by Cloudflare; check the [current limit](https://developers.cloudflare.com/workers/runtime-apis/context/). For longer jobs, use a Queue and edit `@original` from the consumer.
- Workers cannot fetch non-ephemeral Discord CDN attachments (`403`), per the Discord tutorial.
- Do not log the interaction token or request headers.
