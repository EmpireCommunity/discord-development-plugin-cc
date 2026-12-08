# Discord Activity (React + Vite)

A minimal [Activity](https://docs.discord.com/developers/activities/overview): a single-page web app that Discord loads in an iframe, talking to the Discord client through the Embedded App SDK (`@discord/embedded-app-sdk` 2.x).

- **Client** (`client/`, Vite + React + TypeScript): `new DiscordSDK` → `ready()` → `authorize()` with the `identify` scope only → `POST /api/token` → `authenticate()`, then shows the user and the participants of the Activity instance and follows joins and leaves. Opened in a normal browser tab, it uses `DiscordSDKMock` so you can work on the UI outside Discord.
- **Server** (`server/`, Node's built-in `http`, no framework): exchanges the code for an access token with the client secret, which never reaches the browser. It validates the request body, never logs codes or tokens, returns only the `access_token`, and, when a bot token is configured, checks that the user is connected to the Activity instance. In production it also serves the built client, so one host can sit behind the `/` URL Mapping.

Based on Discord's [getting-started-activity](https://github.com/discord/getting-started-activity) (folder layout, Vite proxy and tunnel workflow; that repository has no license file, so no code was copied from it) and [embedded-app-sdk-examples/discord-activity-starter](https://github.com/discord/embedded-app-sdk-examples) (MIT, Copyright (c) 2024 Discord Inc.; the SDK setup sequence follows it). The code itself follows the `discord-activities` skill of the discord-dev plugin.

## Requirements

- Node.js 24 or 26 LTS (24.11+; the server and tests run `.ts` files with built-in type stripping).
- `cloudflared` (or another HTTPS tunnel) to test inside Discord, as in Discord's [local development guide](https://docs.discord.com/developers/activities/development-guides/local-development).
- A Discord application for development, separate from production.

## Layout

```
client/index.html          page shell and styles
client/src/main.tsx        React entry
client/src/App.tsx         UI: user, participants, compact layout
client/src/discord.ts      SDK setup, auth flow, participants, layout mode
client/vite.config.ts      React plugin, /api proxy, tunnel host, HMR over HTTPS
server/src/server.ts       http server: /api/token + static client/dist
server/src/token.ts        code exchange and optional instance check
server/src/token.test.ts   tests with a mocked fetch (node --test)
discord.app.json           app config for the discord-dev plugin (portal steps in "portal")
```

## Developer Portal setup (manual)

These settings cannot all be made through the API. `discord.app.json` lists them under `portal`, and `/discord-dev:setup` turns them into a checklist.

1. **OAuth2**: copy the **Client ID** and **Client Secret** into `.env` (below). Under **Redirects**, add `https://127.0.0.1` as a placeholder; `authorize()` returns the code to the SDK and never redirects, but the app needs a redirect URI.
2. **Installation**: enable Guild Install and User Install with the `applications.commands` scope.
3. **Activities → Settings**: turn on **Enable Activities**. This creates the default Entry Point command ("Launch") that opens the Activity from the App Launcher. Tick the **Supported Platforms** you want (web and desktop by default).
4. **Activities → URL Mappings**: set `/` to your tunnel host (development) or your own host (production), **without** `https://`, for example `funky-jogging-bunny.trycloudflare.com`.
5. In the Discord client, turn on **Developer Mode** (User Settings → Advanced).

## Run it

```sh
npm install
cp .env.example .env          # then fill in VITE_DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET
npm run dev:server            # terminal 1: token server on http://localhost:3001
npm run dev:client            # terminal 2: Vite on http://localhost:5173, proxies /api to 3001
npm run tunnel                # terminal 3: cloudflared tunnel --url http://localhost:5173
```

Copy the `*.trycloudflare.com` host that `cloudflared` prints into the `/` URL Mapping, then open the App Launcher in a server channel and start your app. Quick-tunnel hosts change on every run: update the mapping each time, and reset it when you stop, because someone else can later get the same free host. If you use another tunnel, add its host to `server.allowedHosts` in `client/vite.config.ts`.

Opening `http://localhost:5173` directly shows the mock user: useful for UI work, but always test the real flow through Discord.

## How requests reach the server

Inside Discord the page runs on `https://<client_id>.discordsays.com`, and every request goes through Discord's proxy. The client calls the **relative** path `/api/token`; the proxy forwards it through the `/` mapping to your host, where Vite (development) or `server.ts` (production) routes `/api` to the token server. Absolute URLs to other hosts fail with `blocked:csp`. To call another API, add a URL Mapping (for example `/example-api` → `api.example.com`) and call `/example-api/...`. Call `patchUrlMappings` only if a third-party library hard-codes an external URL. Details: [Networking](https://docs.discord.com/developers/activities/development-guides/networking) and [Local development](https://docs.discord.com/developers/activities/development-guides/local-development).

## Production

```sh
npm run build                 # client/dist (hashed asset names)
npm start                     # serves client/dist and /api/token on PORT
```

Host it on a server you control, point the production app's `/` URL Mapping at that host, and set the environment variables in your host's secret store (never in the image or the repository). Before release, go through Discord's [production readiness](https://docs.discord.com/developers/activities/development-guides/production-readiness) guide.

## Environment variables

| Name | Where | Notes |
|---|---|---|
| `VITE_DISCORD_CLIENT_ID` | client and server | Public application ID. Vite bundles `VITE_*` variables into the browser code. |
| `DISCORD_CLIENT_SECRET` | server only | Never add a `VITE_` prefix: it would ship to every user. |
| `DISCORD_TOKEN` | server only, optional | Enables the instance membership check. |
| `PORT` | server | Default 3001; the Vite proxy expects 3001. |

## Next steps

- **Shared state**: key everything shared by a session by `discordSdk.instanceId`, and confirm membership on the server before trusting a user (the optional check in `server/src/token.ts` shows how).
- **More scopes**: add only what you use, for example `rpc.activities.write` for `setActivity`, `guilds.members.read` for `getChannelPermissions`. Users see the consent screen again when the scopes change.
- **Commands**: a global bulk overwrite replaces every global command, the Entry Point command included. If you later add global commands to `discord.app.json`, include the Entry Point command (`type: 4`) as well.
- **SDK changes**: check the installed SDK's typings and the [change log](https://docs.discord.com/developers/change-log) before using a command from the docs; some documented commands are newer than the latest SDK release.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev:client` | Vite dev server for `client/` |
| `npm run dev:server` | Token server with `--watch`, reads `.env` |
| `npm run tunnel` | `cloudflared` quick tunnel to Vite |
| `npm run build` | Builds the client into `client/dist` |
| `npm start` | Serves `client/dist` and `/api/token` |
| `npm run typecheck` | `tsc` for client and server |
| `npm test` | Server tests (`node --test`) |
