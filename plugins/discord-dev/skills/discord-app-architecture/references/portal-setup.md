# Developer Portal setup checklists

> Verified: 2026-12-07 against discord-api-docs@0a2391b.

Portal: https://discord.com/developers/applications. Page names below are the left-sidebar entries in an app's settings (General Information, Installation, OAuth2, Bot, Webhooks, Activities, Discord Social SDK, App Verification). Portal layout changes; if a label is missing, fetch the linked docs page (append `.md`) for the current wording.

Legend: **[M]** manual in the portal only. **[A]** also settable through the public API with the app's bot token (and through the plugin's `discord` MCP server: `/discord-dev:setup` and `/discord-dev:sync`). Never automate **[M]** steps with a user token or by scripting the portal UI (rule R13).

## 0. Every app

1. **[M]** Create the application (New Application). If several people will maintain it, create a **Team** first and create or transfer the app under it.
2. Copy from **General Information**: Application ID and Public Key into `.env` (`DISCORD_APPLICATION_ID=`, `DISCORD_PUBLIC_KEY=`).
3. **[A]** Description, icon, cover image, up to 5 tags.
4. **[M]** Terms of Service URL and Privacy Policy URL (`terms_of_service_url`, `privacy_policy_url` on the application; not settable through `PATCH /applications/@me`). The Developer Terms require an accessible privacy policy linked in the portal (see `discord-security-compliance`).
5. **[M]** Enable two-factor authentication on the owner account. It is required to create or join a Team (`topics/teams`) and is enforced for bots with elevated permissions added to guilds that require server-wide 2FA (`topics/oauth2#two-factor-authentication-requirement`).

## 1. Gateway bot

1. **[M]** **Bot** page → Reset Token → paste into `.env` as `DISCORD_TOKEN=` immediately (shown once).
2. **[M]** **Bot** page → Public Bot toggle: off while developing if nobody else should install it (`bot_public` false means only the owner can add it).
3. **[M]** **Bot** page → Privileged Gateway Intents: enable only what the code requests. **[A]** apps below the review threshold can also set the `GATEWAY_*_LIMITED` flags through `PATCH /applications/@me` `flags`. At the threshold (10,000 unique users, as of 2026-12) the toggles lock and you apply through the portal. Note that the flags table in `resources/application` still describes the non-limited flags with a "100 or more servers" rule, while the 2026-06-10 changelog moved review to the user count; confirm live.
4. **[A]** **Installation** page → Installation Contexts: Guild Install (and User Install if wanted).
5. **[A]** **Installation** page → Install Link: Discord Provided Link (recommended) or Custom URL; Default Install Settings: Guild Install scopes `applications.commands` + `bot` with minimal permissions; User Install scope `applications.commands`.
6. Install to a private dev guild with the install link; enable Developer Mode in the Discord client to copy IDs; store `DISCORD_DEV_GUILD_ID=`.
7. **[A]** Register commands to the dev guild from a deploy script (rule R6).
8. **[A]** Bot username, avatar and banner: `PATCH /users/@me` with the bot token.

Docs: `quick-start/getting-started`, `resources/application#installation-context`, `resources/application#install-links`, `events/gateway#privileged-intents`.

## 2. HTTP-only interactions app

1. Do steps 0 and, if the app calls REST as the bot, step 1.1 (token). No intents are needed.
2. Deploy the endpoint first: it must answer PING (`type: 1` → `{"type":1}` with a JSON `Content-Type`) and verify `X-Signature-Ed25519` / `X-Signature-Timestamp` with the Public Key, returning 401 on failure.
3. **[A]** **General Information** → Interactions Endpoint URL. Discord sends a PING and test signatures on save and re-checks the URL periodically; via the API the URL must pass the same validation.
4. **[A]** Installation contexts and install link as in 1.4-1.5.
5. Store the bot token in the host's secret store (for example `wrangler secret put DISCORD_TOKEN` on Cloudflare Workers). The public key and application ID are public and can be plain configuration (Workers `vars`).

Docs: `interactions/overview#setting-up-an-endpoint`, `tutorials/hosting-on-cloudflare-workers`.

## 3. User-installable app

1. **[A]** **Installation** → Installation Contexts: enable User Install (keep Guild Install if useful).
2. **[A]** Default Install Settings → User Install: scope `applications.commands`.
3. Update each command's `integration_types` and `contexts`; existing commands do not pick up the new context automatically.
4. Install to your own account ("Add to my apps") and test in a DM and in a server where the app is not a member.

Docs: `resources/application#setting-supported-installation-contexts`, `tutorials/developing-a-user-installable-app`.

## 4. Activity (Embedded App SDK)

1. **[M]** **OAuth2** → Redirects: add a redirect URI (a placeholder such as `https://127.0.0.1` works because the SDK handles the redirect).
2. **[M]** **OAuth2** → copy Client ID (the application ID, `DISCORD_APPLICATION_ID=`) and Client Secret (`DISCORD_CLIENT_SECRET=`); the secret stays on your backend.
3. **[M]** **Activities → URL Mappings**: map the root (`/`) to your public host (a tunnel such as `cloudflared` during development); add mappings for any external hosts the Activity calls.
4. **[M]** **Activities → Settings**: Enable Activities. This creates a default Entry Point command named "Launch".
5. **[M]** Optional age gate / content classification in Activity settings (age-restricted Activities may require users to confirm their age group).
6. Enable Developer Mode in the client to run in-development Activities.

Docs: `activities/building-an-activity`, `activities/development-guides/local-development`.

## 5. Social SDK (games)

1. **[M]** Create a developer Team, then create the app and assign it to the team.
2. **[M]** **OAuth2** → Redirects: desktop `http://127.0.0.1/callback`; mobile `discord-<APP_ID>:/authorize/callback`.
3. **[M]** **OAuth2** → Public Client toggle: only for quick start; review before shipping (most games should not ship as public clients). Mobile needs PKCE.
4. **[M]** **Discord Social SDK → Getting Started**: submit the form to enable the SDK; binaries then appear under Downloads.

Docs: `discord-social-sdk/getting-started`, `discord-social-sdk/core-concepts/oauth2-scopes`.

## 6. Incoming webhook only

1. In the Discord client, create a webhook in the channel's or server's Integrations settings, or create one with a bot via `POST /channels/{channel.id}/webhooks` (requires `MANAGE_WEBHOOKS`).
2. Store the full webhook URL as a secret (`DISCORD_WEBHOOK_URL=`); it contains the token.
3. No application is required.

Docs: `platform/webhooks`, `resources/webhook`.

## 7. Webhook Events

1. Deploy an endpoint that answers PING (`type: 0`) with 204 and an empty body, and verifies Ed25519 signatures (401 on failure).
2. **[A]** **Webhooks** page → Endpoint URL, enable events, select event types (`event_webhooks_url`, `event_webhooks_status`, `event_webhooks_types`).

Docs: `events/webhook-events`.

## 8. OAuth2 web app and Linked Roles

1. **[M]** **OAuth2** → Redirects: add every exact callback URL (dev and prod).
2. **[M]** **OAuth2** → copy Client ID and Client Secret into server-side secrets.
3. **[A]** **General Information** → Linked Roles Verification URL (`role_connections_verification_url`).
4. **[A]** Register role connection metadata: `PUT /applications/{application.id}/role-connections/metadata`.
5. Request `role_connections.write` (plus `identify`) in the authorization code flow, with `state`.

Docs: `topics/oauth2`, `tutorials/configuring-app-metadata-for-linked-roles`, `resources/application-role-connection-metadata`.

## 9. Growth and compliance (later)

- **[M]** **App Verification**: needed to grow past 100 servers; the team owner verifies identity through Stripe (per the Help Center, not in the API docs; re-check live): https://support-dev.discord.com/hc/en-us/articles/23926564536471
- **[M]** Privileged intent review once the app reaches 10,000 unique users (separate from verification since 2026-06-10).
- **[M]** Monetization: SKUs, payouts and store settings are portal-only (see the `discord-monetization` skill). Listing SKUs and test entitlements are API-accessible.
- **[M]** App Directory / Discovery listing.

## Settings editable through `PATCH /applications/@me`

Authenticated as the app's own bot; all fields optional; only passed fields change. Source: `resources/application#edit-current-application`.

| Field | Notes |
|---|---|
| `description` | |
| `icon`, `cover_image` | image data (data URI) |
| `tags` | max 5, max 20 characters each |
| `install_params` | default in-app authorization link: `scopes`, `permissions` |
| `integration_types_config` | per install context (`0` guild, `1` user): `oauth2_install_params` |
| `custom_install_url` | when using a custom install link |
| `interactions_endpoint_url` | must pass Discord's PING/signature validation |
| `role_connections_verification_url` | Linked Roles |
| `event_webhooks_url`, `event_webhooks_status` (`1` disable, `2` enable), `event_webhooks_types` | Webhook Events |
| `flags` | only `GATEWAY_PRESENCE_LIMITED`, `GATEWAY_GUILD_MEMBERS_LIMITED`, `GATEWAY_MESSAGE_CONTENT_LIMITED` |

Related API-editable items outside that endpoint: bot `username`/`avatar`/`banner` (`PATCH /users/@me`), application commands (global and guild CRUD and bulk overwrite), application emojis (`/applications/{application.id}/emojis`), role connection metadata, test entitlements.

Read-only through `GET /applications/@me`: `id`, `verify_key`, `bot_public`, `bot_require_code_grant`, `redirect_uris`, `flags`/`flags_new`, approximate guild and user-install counts, team, owner.

## Portal-only (no public API)

Creating the app; viewing or resetting the bot token; client secret; OAuth2 redirect URIs; Public Bot and Requires OAuth2 Code Grant toggles; Public Client toggle; privileged intent toggles above the limited tier and intent review; team creation and ownership transfer; App Verification; Terms/Privacy URLs; enabling Activities, URL mappings and Activity settings; enabling the Social SDK; creating SKUs and enabling monetization; App Directory listing.
