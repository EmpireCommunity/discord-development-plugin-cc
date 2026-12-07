> Verified: 2026-12-07 against discord-api-docs@0a2391b, embedded-app-sdk@b5f4774 (main after the v2.5.0 tag; includes unreleased changes), vite 8.4.1 (installed, `server.allowedHosts` typings).

# Discord proxy, URL Mappings, CSP and local development

Sources: https://docs.discord.com/developers/activities/development-guides/networking, https://docs.discord.com/developers/activities/development-guides/local-development, https://docs.discord.com/developers/activities/building-an-activity (step 4), change log entries 2025-07-30 and 2025-08-11 (https://docs.discord.com/developers/change-log), SDK `src/utils/patchUrlMappings.ts`, `src/utils/url.ts`, `patch-url-mappings.md`. Paraphrased; fetch the live pages for the current exception list.

## How the proxy works

- Inside Discord the Activity is served from `https://<application_id>.discordsays.com`. Every request the page makes goes through Discord's proxy (Cloudflare Workers), which hides user and server IPs and blocks known-malicious hosts.
- A **Content Security Policy** only lets the page reach its own `https://<application_id>.discordsays.com/*` plus a short list of Discord exceptions. A request to any other host fails in the console with **`blocked:csp`**.
- **URL Mappings** (Developer Portal → Activities → URL Mappings) tell the proxy where a path prefix goes. The `/` mapping is the Activity's root: the host that serves your `index.html`.

| PREFIX | TARGET | Effect |
|---|---|---|
| `/` | `my-activity.example.com` | page and same-origin calls such as `/api/token` |
| `/example-api` | `api.example.com` | `fetch('/example-api/v1/x')` → `https://api.example.com/v1/x` |
| `/img/{subdomain}` | `{subdomain}.images.example.com` | parameter matching for many subdomains |

Formatting rules (local-development guide):
- **No protocol in TARGET** (`example.com`, not `https://example.com`); mappings work for any protocol, including `wss`.
- TARGET must be a directory, not a file such as `example.com/index.html`.
- Order matters: put the **longer prefix first** (`/foo/bar` above `/foo`), or the shorter one captures everything.

## `/.proxy/` paths (history)

- Until 2025-07-30 the CSP only allowed `https://<app_id>.discordsays.com/.proxy/*`, so code and docs used `/.proxy/api/...`.
- Since that change the CSP allows the whole origin; `/.proxy/api/x` and `/api/x` behave identically, and Discord says `/.proxy/` stays supported indefinitely.
- SDK 2.2.0 (2025-08-11 change log) made `patchUrlMappings` generate URLs **without** `.proxy/`.
- Older samples (including the how-activities-work page sample) still show `/.proxy/api/token`. Both forms work; prefer plain paths in new code and do not "fix" working `/.proxy/` code without reason.

## CSP exceptions (reachable without a mapping)

As listed in the local-development guide (as of 2026-12): `https://discord.com/api/`, `https://canary.discord.com/api/`, `https://ptb.discord.com/api/`, and `cdn.discordapp.com` / `media.discordapp.net` under `/attachments/`, `/avatars/`, `/icons/`. User avatars (`/avatars/`) therefore load directly; other CDN paths (for example `/guilds/.../avatars/` or `/embed/avatars/` default avatars) are not on the printed list, so add a mapping or test them in the client before relying on them. Fetch the live page; the list may change.

## Third-party libraries: `patchUrlMappings`

When a dependency calls an absolute external URL you cannot change, either fork it, patch it (patch-package), or call:

```ts
import { patchUrlMappings } from '@discord/embedded-app-sdk';
patchUrlMappings([{ prefix: '/example-api', target: 'api.example.com' }]);
```

- It monkey-patches `window.fetch`, `window.WebSocket` and `XMLHttpRequest.prototype.open` (each on by default) and, with `patchSrcAttributes: true` (off by default; a MutationObserver, potentially expensive), rewrites `src` attributes, recreating `<script>` tags.
- It rewrites a URL whose host matches a mapping's TARGET to `window.location.host` + PREFIX + the original path. It does **not** create the proxy rule: add the same pair in the portal.
- Call it once, early, before the library's first request. The networking guide's sample calls it only in production builds (inside the proxy), so a build loaded directly keeps the original URLs. It does nothing outside a browser.
- Side effects are possible because globals change; use it only when needed.

## Other network limits

- **WebSockets** work through the proxy (map `wss` targets like any other). **WebRTC is not supported.** WebTransport is not available yet (networking guide, as of 2026-12).
- Building a full URL: `https://<client_id>.discordsays.com/<path>`; prefer relative paths so the same build runs in dev and prod.
- Cookies: set `Domain` to `<client_id>.discordsays.com` and use `SameSite=None; Partitioned` (iframe rules); the CSP keeps other Activities from using them. Browsers also require `Secure` on `SameSite=None` and partitioned cookies (a web-platform rule the Discord page does not mention).
- **Do not trust data from the Discord client** (user, channel, Nitro status): it can be forged. Verify on the server with the user's token or your bot token. Render user strings with `textContent`, never `innerHTML`.

## Optional: verify proxied requests

Requests through the proxy can carry `X-Signature-Ed25519`, `X-Signature-Timestamp` and `X-Discord-Proxy-Payload` (base64 JSON with `created_at`, `expires_at` and user context). To use it: decode the payload, check that `created_at` equals the timestamp header and that `expires_at` is in the future, verify the Ed25519 signature over the raw payload bytes with the app's public key, and answer `401` on failure (multiplayer-experience guide, "Validating Proxy Request Headers"). Entirely optional.

## Local development

Discord recommends testing **through the proxy** with a tunnel, one development application per developer:

1. Create a dev application; enable Activities (Activities → Settings → Enable Activities). This also creates the default Entry Point command.
2. Add a redirect URI in OAuth2 (placeholder `https://127.0.0.1` is fine for SDK-only auth).
3. Start your servers. With Vite, proxy `/api` to the backend so one public origin serves both:

   ```ts
   // vite.config.ts (sketch)
   export default defineConfig({
     envDir: '../',
     server: {
       allowedHosts: ['.trycloudflare.com'], // the tunnel's host; a leading dot allows all subdomains
       proxy: { '/api': { target: 'http://localhost:3001', changeOrigin: true, ws: true } },
       hmr: { clientPort: 443 }, // HMR over the HTTPS tunnel
     },
   });
   ```
   **`server.allowedHosts` is required.** Current Vite (8.x as of 2026-12) answers only `localhost`, `*.localhost` and IP addresses by default, so requests arriving through the tunnel get "Blocked request. This host (...) is not allowed". List the tunnel domain (`.trycloudflare.com` for quick tunnels, or your named tunnel's host). Avoid `allowedHosts: true`: Vite warns it opens the dev server to DNS rebinding.
4. Run a tunnel to the **frontend** port: `cloudflared tunnel --url http://localhost:5173` (the tunnel provides HTTPS; the local server can stay HTTP).
5. Portal → Activities → URL Mappings: set `/` to the tunnel host **without** `https://` (for example `funky-jogging-bunny.trycloudflare.com`). Quick-tunnel hosts change on every run; update the mapping each time.
6. Enable Developer Mode in the Discord client (User Settings → App Settings → Advanced on desktop/web; Appearance on mobile), then launch the app from the App Launcher in a server channel (building-an-activity tutorial). The older local-development page describes the same thing as entering a voice channel and opening the Activity shelf with the rocket button. Activities only show on platforms checked under Activities → Settings → Supported Platforms (web/desktop by default).

Security warning from the guide: if you map to a host you do not own (free tunnel subdomains), someone can later claim it. **Reset the mapping when you stop using the tunnel.**

Alternative without the proxy: the **Application URL Override** loads a URL directly (HTTPS required on desktop/web, not on mobile). Traffic then skips the proxy, so mapped relative URLs break; use it only for quick checks.

## Logs

- Desktop/web: browser DevTools console (the PTB client offers View → Developer → Toggle Developer Tools).
- Mobile: with Developer Mode on, User Settings → Debug Logs; filter by `RpcApplicationLogger` or the application ID. A voice channel's expanded controls offer "Share Application Logs".
- Disable forwarding with `new DiscordSDK(id, { disableConsoleLogOverride: true })`; forward selectively with `commands.captureLog({ level, message })`.
