---
name: discord-activities
description: Use when the user is building or debugging a Discord Activity (a web app or game running in an iframe inside Discord) with the Embedded App SDK (@discord/embedded-app-sdk), covering DiscordSDK, ready(), authorize/authenticate and the backend token exchange, the discordsays.com proxy, URL Mappings and patchUrlMappings, local dev with a cloudflared tunnel, instanceId and multiplayer state, participants, layout and PIP, mobile, Entry Point commands and LAUNCH_ACTIVITY, invites and share links, setActivity Rich Presence, DiscordSDKMock. Triggers include "make a game inside Discord", "embedded app", "Activity shows a blank screen", "blocked:csp", "fetch works locally but fails in Discord", "frame_id query param is not defined", "Activity not in the App Launcher", "Attempting to send message before initialization". Not for Gateway bots (discord-gateway), website OAuth2 login (discord-oauth2-permissions), native-game Social SDK (discord-social-sdk) or SKU purchases (discord-monetization).
---

# Discord Activities (Embedded App SDK)

## Mental model

An **Activity** is a single-page web app that Discord loads in an iframe on desktop, web, iOS and Android. The page talks to the Discord client over `postMessage`, wrapped by the **Embedded App SDK** (`@discord/embedded-app-sdk`; latest tagged release 2.5.0 as of 2026-12). Four pieces always exist:

| Piece | Where | Holds |
|---|---|---|
| Client (your SPA) | `https://<application_id>.discordsays.com` | `DiscordSDK`, UI, game logic |
| Discord proxy | in front of every request from the iframe | CSP sandbox, **URL Mappings** to your hosts |
| Your backend | behind the `/` (or another) URL Mapping | client secret, code exchange, shared state, verification |
| Developer Portal | Activities → Settings, URL Mappings, Art Assets | enable Activities, platforms, orientation, mappings |

Lifecycle: `new DiscordSDK(clientId)` → `await ready()` → `commands.authorize({ client_id, scope, ... })` returns a **code** → the client POSTs it to **your backend**, which exchanges it at `https://discord.com/api/oauth2/token` with the **client secret** → the backend returns the `access_token` → `commands.authenticate({ access_token })` → use commands and events allowed by the granted scopes.

Users launch an Activity from the **App Launcher** via the app's **Entry Point command**, or the app answers an interaction with **`LAUNCH_ACTIVITY`** (callback type 12). Everyone in the same running session shares one **`instanceId`**; key all shared state by it.

## Decision guide

| Situation | Do this |
|---|---|
| New Activity | Vite + TypeScript SPA plus a tiny backend for `/api/token`; follow the Workflow and `examples/js/` |
| Need data from your API or a third-party API | Add a URL Mapping (`/my-api` → `api.example.com`) and call the relative path `/my-api/...` |
| A library hard-codes an external URL you cannot change | Add the mapping **and** call `patchUrlMappings([{ prefix, target }])` early |
| Developing locally | Tunnel (`cloudflared tunnel --url http://localhost:<port>`) + `/` mapping to the tunnel host; test through the proxy |
| Working on UI outside Discord | `DiscordSDKMock` when `frame_id` is missing from the URL |
| Real-time multiplayer | Your WebSocket server behind a mapping (`wss` works), state keyed by `instanceId`; WebRTC is not supported |
| Want Discord to post the launch message | Keep the default Entry Point handler `DISCORD_LAUNCH_ACTIVITY` (2) |
| Want to post your own message or gate launches | Entry Point handler `APP_HANDLER` (1); answer with `LAUNCH_ACTIVITY` |
| Show what the player is doing on their profile | `commands.setActivity` with the `rpc.activities.write` scope |
| Plain web login on your website | Not this skill: `discord-oauth2-permissions` |
| Native game (Unity/Unreal/C++) presence or friends | Not this skill: `discord-social-sdk` |

## Workflow

### 1. Portal setup (manual; the API cannot do all of it)
1. Create one application per environment (dev per developer, staging, production).
2. OAuth2 → add a redirect URI (`https://127.0.0.1` is the documented placeholder when only the SDK authorizes). Copy the client ID and client secret into the **backend** env.
3. Installation → choose User Install and/or Guild Install.
4. Activities → Settings → **Enable Activities** (creates the default Entry Point command "Launch"), tick **Supported Platforms** (web/desktop only by default), optionally set default orientation for phones and tablets.
5. Activities → **URL Mappings**: `/` → your frontend host, no `https://` prefix. Add one mapping per external host. Longer prefixes go above shorter ones.

### 2. Client
- Construct the SDK once at module load. `instanceId`, `guildId`, `channelId`, `platform`, `customId`, `referrerId` are read from the iframe URL and available before `ready()`.
- `await discordSdk.ready()`, then `authorize` with the **minimum scopes** (R3): `identify` for the user, plus `rpc.activities.write` for presence, `guilds.members.read` for `getChannelPermissions`, `rpc.voice.read` for speaking events. The consent modal appears only if the user has not granted all requested scopes yet.
- POST the code to a **relative** backend path (`/api/token`). Then `authenticate`.
- Subscribe to `ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE` and `ACTIVITY_LAYOUT_MODE_UPDATE`; fetch the initial list with `getActivityInstanceConnectedParticipants()` (SDK 2.4.0+; older releases only have `getInstanceConnectedParticipants()`). Call `subscribe()` and every command only after `await discordSdk.ready()`.
- On a fatal setup error call `discordSdk.close(RPCCloseCodes.CLOSE_ABNORMAL, 'message')`; non-normal codes show the message to the user.
- Full flow with mock fallback and `patchUrlMappings`: `examples/js/client.ts`.

### 3. Backend
- `POST /api/token`: validate `{ code }`, POST form-encoded `client_id`, `client_secret`, `grant_type=authorization_code`, `code` to `https://discord.com/api/oauth2/token`, return only `{ access_token }`.
- Resolve identity on the server (`GET /users/@me` with the token); never trust user IDs or channel data sent by the client.
- Optional but recommended: confirm the user is in the instance with `GET /applications/{app_id}/activity-instances/{instance_id}` (bot token; 404 if not active; `users` lists connected IDs).
- Examples: `examples/js/server.ts` (Node `http`), `examples/py/token_exchange.py` (aiohttp).

### 4. Run it inside Discord
Start the frontend and backend (Vite proxies `/api` to the backend and must list the tunnel host in `server.allowedHosts`), run `cloudflared tunnel --url http://localhost:5173`, set the `/` mapping to the printed host, enable Developer Mode in the client, then open the App Launcher in a server channel and pick the app (older docs describe this as the rocket button in a voice channel). Reset the mapping when the tunnel stops (someone else can claim a free tunnel host). Details: `references/proxy-and-networking.md`.

### 5. Ship it
Point `/` at a host you own, use hashed asset names, handle `429`s, use a static egress IP for the backend, test every enabled platform and layout mode, and go through `references/production-readiness.md`.

## Rules

- **The client secret and bot token never reach the browser (R1, R19).** With Vite only `VITE_`-prefixed variables are bundled: expose `VITE_DISCORD_CLIENT_ID` only. `authorize()` has no browser redirect, so `state: ''` is the documented pattern; PKCE (`code_challenge`, S256) is optional, see `references/sdk-lifecycle-and-auth.md`.
- **Every network request goes through the proxy.** Use relative paths plus URL Mappings; absolute external URLs fail with `blocked:csp`. Only a few Discord hosts are CSP exceptions (`discord.com/api/`, CDN `/attachments/`, `/avatars/`, `/icons/`; fetch the live list).
- **Check the installed SDK's typings before using a name**, not memory, the docs page or old samples. Example: `getActivityInstanceConnectedParticipants` is in published SDKs since 2.4.0, which keep `getInstanceConnectedParticipants` as an alias through 2.5.0 (latest as of 2026-12); the change log (2026-10-06) says the old name goes away in a future major, and SDK `main` already dropped it. Require SDK 2.4.0+ and use the new name. `subscribeToLayoutModeUpdatesCompat` and `ACTIVITY_PIP_MODE_UPDATE` were removed in SDK 1.0; the docs' `ORIENTATION_UPDATE` event is gone from SDK `main`.
- **Key shared state by `instanceId`**, and verify membership server-side before awarding anything.
- **Treat Discord client data as untrusted** (it can be spoofed) and render names with `textContent`.
- **Handle `INVALID_COMMAND` (4002)**: older Discord clients do not know newer commands.
- **Build one single-page app** (the SDK is designed for SPAs). Loading another document drops the iframe query parameters the SDK constructor needs; nest other frameworks or engines inside the one page.
- **Respond to `APP_HANDLER` Entry Point and launch interactions within 3 s (R5).**
- **Check the change log before relying on recent behavior (R17)**: as of 2026-12, age assurance (2026-09-22) may require users to confirm their age group for age-restricted Activities, and `relationships.read` became available after accepting the Social SDK terms (2026-01-21).

## Pitfalls and troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `frame_id query param is not defined` (or `instance_id` / `platform`) | Page opened outside Discord, or a redirect dropped the query string | Use `DiscordSDKMock` outside Discord; keep the original query string on the first page |
| Blank or white screen inside Discord | `/` mapping points at the wrong host or port, a script or font host is blocked by the CSP, or setup threw before rendering | Open DevTools (desktop) or Debug Logs (mobile); fix the mapping; map or bundle external assets; render a loading state before `ready()` |
| Request fails with `blocked:csp` in the console | Absolute URL to a host without a mapping | Add a URL Mapping and use the relative prefix; `patchUrlMappings` for third-party code |
| Everything 404s or shows another site through the proxy | `/` mapping wrong, contains `https://`, points at a file, or an old tunnel host | Fix the mapping (host only, directory target); update it after each quick-tunnel restart |
| `/foo/bar` requests hit the `/foo` target | Mapping order | Put longer prefixes first |
| Activity not in the App Launcher | Activities not enabled, platform not ticked, Developer Mode off, or no Entry Point command | Enable Activities, tick platforms, enable Developer Mode, check the Entry Point command exists |
| `authorize` rejects or the modal never appears | Wrong `client_id`, scope typo, no redirect URI in the portal, or user cancelled | Check `client_id` matches the app, scopes are valid, a redirect URI exists; handle the rejection |
| Token exchange returns 400/401 | Code already used or expired, wrong secret, JSON body instead of form-encoded, secret from another app | Send `application/x-www-form-urlencoded`; use the same app's secret; exchange each code once |
| `authenticate` fails | Token from another app or empty | Pass the `access_token` from your exchange, unchanged |
| `getChannelPermissions` / `getChannel` errors | Missing `guilds.members.read` / `guilds` scope | Add the scope; re-authorize |
| `openInviteDialog` fails | DM context or missing `CREATE_INSTANT_INVITE` | Check `guildId` and permissions first |
| `setActivity` rejected | Missing `rpc.activities.write` | Request the scope in `authorize` |
| Presence image missing | Asset key not lowercase (keys are lowercased on upload) | Reference keys in lowercase, or use an external image URL |
| Command works on desktop, `INVALID_COMMAND` on mobile | Older client version | Catch and degrade |
| WebSocket or library request fails only in Discord | Host not mapped, or WebRTC used | Map the `wss` host; replace WebRTC |
| Old build still served after deploy | Static file names cached | Hashed file names; only HTML loses cache headers |
| `getActivityInstanceConnectedParticipants is not a function` (or a TS "property does not exist") | Installed SDK is older than 2.4.0 | Upgrade the SDK (2.5.0 as of 2026-12) |
| `getInstanceConnectedParticipants is not a function` | Old name on an SDK built without the alias (SDK `main`, future major) | Use `getActivityInstanceConnectedParticipants` |
| `Attempting to send message before initialization` | A command or `subscribe()` ran on a `DiscordSDK` that has no parent window to talk to (constructed outside a browser: SSR, Node tests) | Construct `DiscordSDK` only in the browser inside Discord; use `DiscordSDKMock` elsewhere; call commands after `await ready()` |
| `Blocked request. This host (...) is not allowed` from Vite through the tunnel | Vite only answers localhost and IPs by default | Add the tunnel host to `server.allowedHosts` (for example `.trycloudflare.com`) |
| Logs flood the Discord console or loop | SDK forwards `console.*` after READY | `new DiscordSDK(id, { disableConsoleLogOverride: true })` |

## References

- `references/sdk-lifecycle-and-auth.md`: constructor params, lifecycle, `authorize` fields and scopes, token exchange rules, errors and close codes, `DiscordSDKMock`. Read when wiring auth or debugging startup.
- `references/proxy-and-networking.md`: proxy, URL Mapping rules, CSP exceptions, `/.proxy/` history, `patchUrlMappings`, cookies, proxy signature headers, tunnel setup, Vite config, logs. Read for any network or local-dev problem.
- `references/sdk-commands-and-events.md`: every command and event on SDK `main` with scopes and release status, docs-vs-source mismatches, the participants rename, layout, orientation, mobile, `setActivity`. Read before calling a command.
- `references/multiplayer-and-launch.md`: Entry Point commands, `LAUNCH_ACTIVITY` in discord.js and discord.py, instances, participants, session verification, invites, sharing, referral links. Read for launch and multiplayer design.
- `references/production-readiness.md`: release checklist, shelf metadata and art specs, policy notes, recent changes. Read before shipping.

## Examples

- `examples/js/client.ts`: Vite TypeScript client with mock fallback, `patchUrlMappings`, authorize/exchange/authenticate, participants, layout mode, `setActivity`, safe rendering.
- `examples/js/server.ts`: Node `http` backend for `/api/token` with input limits, `/users/@me` lookup and optional instance check.
- `examples/py/token_exchange.py`: the code exchange alone with aiohttp (add the `/users/@me` and instance checks from `server.ts`).

## Official docs

Append `.md` to any URL for markdown (for example `https://docs.discord.com/developers/activities/how-activities-work.md`); `https://docs.discord.com/llms.txt` indexes every page. **Fetch the live SDK reference whenever a command, scope or field matters**, and compare it with the installed SDK's typings and the SDK `CHANGELOG.md` (`@discord/embedded-app-sdk` on npm, source at https://github.com/discord/embedded-app-sdk).

- https://docs.discord.com/developers/activities/overview
- https://docs.discord.com/developers/activities/how-activities-work
- https://docs.discord.com/developers/activities/building-an-activity
- https://docs.discord.com/developers/activities/development-guides
- https://docs.discord.com/developers/activities/development-guides/local-development
- https://docs.discord.com/developers/activities/development-guides/networking
- https://docs.discord.com/developers/activities/development-guides/multiplayer-experience
- https://docs.discord.com/developers/activities/development-guides/user-actions
- https://docs.discord.com/developers/activities/development-guides/layout
- https://docs.discord.com/developers/activities/development-guides/mobile
- https://docs.discord.com/developers/activities/development-guides/production-readiness
- https://docs.discord.com/developers/activities/development-guides/growth-and-referrals
- https://docs.discord.com/developers/activities/development-guides/assets-and-metadata
- https://docs.discord.com/developers/activities/design-patterns
- https://docs.discord.com/developers/developer-tools/embedded-app-sdk
- https://docs.discord.com/developers/rich-presence/using-with-the-embedded-app-sdk
- https://docs.discord.com/developers/interactions/application-commands (Entry Point commands)
- https://docs.discord.com/developers/resources/application (Get Application Activity Instance)
- https://docs.discord.com/developers/change-log (filter by Activities and Embedded App SDK)
