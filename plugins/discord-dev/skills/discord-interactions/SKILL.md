---
name: discord-interactions
description: Use when the user is building or debugging Discord application commands and the interaction request-response cycle in discord.js, discord.py or raw HTTP, covering slash commands, subcommands, options, user and message context menus, autocomplete, registering or deploying commands (guild vs global, "slash command not showing up", duplicate commands, 30034 daily create limit), deferReply or defer, followUp or followup, editing the original response, ephemeral replies, "The application did not respond", "This interaction failed", "Unknown interaction" (10062), "Interaction has already been acknowledged" (40060), the Interactions Endpoint URL, serverless HTTP-only bots (Cloudflare Workers), Ed25519 signature verification and PING/PONG, user-installable apps, integration_types and contexts, default_member_permissions, and localization. Not for buttons, selects, modal contents or Components V2 layouts (use discord-components), Gateway intents (use discord-gateway), or library setup (use discord-js or discord-py).
---

# Discord interactions and application commands

## Mental model

An **interaction** is a payload Discord sends your app when a user invokes a command, clicks a component, submits a modal or types into an autocomplete option. Every interaction carries an `id` and a `token`, and the app must **acknowledge it once** with an *interaction response* (a callback type plus optional data).

- **Delivery is either Gateway or HTTP, never both.** By default interactions arrive as the `INTERACTION_CREATE` Gateway event. Setting an **Interactions Endpoint URL** in the Developer Portal switches delivery to signed HTTP POSTs and stops Gateway delivery of interactions.
- **Responses always go over HTTP.** A Gateway bot calls `POST /interactions/{id}/{token}/callback`. An HTTP app may instead return the response JSON as the body of the incoming request (or call the callback endpoint and answer the incoming request with `202` and no body).
- **Two clocks.** The initial response must happen **within 3 seconds** or the token is invalidated. After a valid initial response, the token stays usable for **15 minutes** for edits and follow-ups (`interactions/receiving-and-responding`).
- After the initial response, everything else goes through webhook-style endpoints keyed by the token: `PATCH/DELETE /webhooks/{application_id}/{token}/messages/@original` and `POST /webhooks/{application_id}/{token}` for follow-ups. These endpoints are not bound to the global rate limit.

Libraries hide the HTTP calls but not the rules: discord.js `reply/deferReply/editReply/followUp/update/deferUpdate/showModal/respond`, discord.py `interaction.response.*` (one call only), then `interaction.followup` and `interaction.edit_original_response`.

## Decision guide

**Which initial response?** Full table with numeric values in `references/response-types.md`.

| Situation | Respond with |
|---|---|
| Answer is ready in well under 3 s | `CHANNEL_MESSAGE_WITH_SOURCE` (4) |
| Work may take longer (DB, external API, AI, uploads) | `DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE` (5) immediately, then edit `@original` |
| Component click that should change the clicked message | `UPDATE_MESSAGE` (7), or `DEFERRED_UPDATE_MESSAGE` (6) then edit |
| Need form input | `MODAL` (9); must be the *first* response, never after a defer |
| Autocomplete interaction | `APPLICATION_COMMAND_AUTOCOMPLETE_RESULT` (8), up to 25 choices |
| HTTP endpoint receives `type: 1` | `PONG` (`{"type": 1}`) |

**Gateway or HTTP endpoint?**
- Choose **Gateway** (discord.js `Client`, discord.py `Client`/`Bot`) when the app also needs events (messages, members, voice, reactions) or stateful collectors and views. See `discord-gateway`.
- Choose an **HTTP endpoint** for command-only apps, serverless hosting (Cloudflare Workers, Lambda-style functions) and apps that should scale to zero. You must verify signatures yourself and you get no Gateway events. Read `references/http-endpoint.md`.

**Guild or global commands?** Register to a **test guild** during development (they update immediately) and **globally** for production. Use `contexts` and `integration_types` only on global commands. See `references/registration.md`.

**Server install, user install or both?** Read `references/user-installable-apps.md` before choosing `integration_types` and `contexts`.

## Workflow

### 1. Define commands as data
Keep every command definition in code (discord.js `SlashCommandBuilder` / `ContextMenuCommandBuilder`, discord.py `@app_commands.command` / `@tree.context_menu`) and treat the deployed set as a build artifact. Check the limits in `references/application-commands.md`: names 1-32 chars (lowercase for slash commands), descriptions 1-100, max 25 options and 25 choices, required options before optional ones, and 8000 combined characters per slash command.

### 2. Deploy from a script, not on every boot
Use **bulk overwrite** (`PUT /applications/{app_id}/commands` or `.../guilds/{guild_id}/commands`) from a deploy script or CI step. It replaces *all* command types in that scope. Commands that did not exist before count toward the **200 creates per day per guild** limit, so syncing on every restart can exhaust it (R6).

These examples stay protocol-focused. For where the deploy script lives in a full project, see the project-structure guidance in the `discord-js` and `discord-py` skills.
- discord.js: `examples/js/deploy-commands.ts` (`REST` + `Routes.applicationGuildCommands` / `Routes.applicationCommands`).
- discord.py: `await tree.sync(guild=...)` in a guarded code path or an owner-only command; `tree.copy_global_to(guild=...)` mirrors global commands into a dev guild. See `examples/py/commands.py`.

### 3. Handle each interaction exactly once
1. Route by interaction type (command, autocomplete, component, modal submit), then by command name or `custom_id`.
2. If work can exceed roughly 2 s, **defer first**, before any slow call. discord.js: `await interaction.deferReply()`; discord.py: `await interaction.response.defer(thinking=True)`.
3. Finish with `editReply` / `edit_original_response`, then use `followUp` / `followup.send` for additional messages.
4. For ephemeral output, set the `EPHEMERAL` flag (`1 << 6`) on the *first* response or defer. You cannot change ephemerality later. In discord.js use `flags: MessageFlags.Ephemeral` (the `ephemeral: true` option is deprecated in v14.28); in discord.py use `ephemeral=True`.
5. Wrap handlers in error handling that still responds: if already deferred or replied, edit or follow up with an error message; otherwise reply ephemerally.

Example: `examples/js/command-handler.ts` (defer + editReply + followUp, autocomplete, context menu).

### 4. Autocomplete
- Set `autocomplete: true` on a STRING, INTEGER or NUMBER option. It cannot be combined with `choices`.
- The payload holds the options typed so far. The one being typed has `focused: true`, values can be partial, and required options may be missing.
- Respond with at most 25 choices, quickly. Discord has no deferred response for autocomplete: the only callback for it is type 8, so precompute or cache the candidates.
- Users can submit any value, not just a suggested one. **Validate the final value in the command handler.**

### 5. Modals
Open a modal with callback type 9 from a command or component interaction (not from a modal submit, not after a defer). The modal needs a `custom_id` (1-100 chars) and a `title` (max 45 chars). What may go *inside* a modal (Label, Text Input, selects, File Upload, Radio/Checkbox) is covered by the `discord-components` skill.

### 6. HTTP endpoint (if not using the Gateway)
1. Read the raw request body as bytes or text **before** parsing JSON.
2. Verify the Ed25519 signature: the message is `X-Signature-Timestamp + rawBody`, the signature is the hex `X-Signature-Ed25519`, and the key is the hex application **Public Key**. On failure return `401`.
3. If `type === 1` (PING), return `200` with `{"type":1}` and `Content-Type: application/json`.
4. Otherwise return an interaction response JSON within 3 s. For long work, return type 5 and finish in the background by PATCHing `@original` (Workers: `ctx.waitUntil`, whose time limit is set by Cloudflare; see `references/http-endpoint.md`).
5. Save the URL in the portal. Discord validates it on save and keeps probing it, including with deliberately invalid signatures. An endpoint that fails is removed and the owner is notified.

Template: `examples/js/http-interactions-worker.ts` (WebCrypto, no dependencies) and `examples/py/http_interactions.py` (PyNaCl).

## Rules

- **Respond or defer within 3 s; finish within 15 min (R5).** Long jobs that outlive the token must post to a channel with the bot token instead.
- **One initial response per interaction.** Never call `reply` after `deferReply`; use `editReply`. Never run two processes that both answer the same interactions.
- **Edit `@original` after a type 5 defer.** Do not rely on the first follow-up silently editing the deferred message; the docs mark that behavior deprecated.
- **A deferred response may set only `EPHEMERAL`.** To send a Components V2 message (`IS_COMPONENTS_V2`, `1 << 15`) after deferring, set the flag when editing the original response.
- **Bulk overwrite from a deploy script, guild-scoped in dev, global in prod (R6).** Never sync on every boot.
- **Least privilege for commands (R11).** Gate moderation commands with `default_member_permissions` (a permission bitfield as a string; `"0"` means admins only by default). Still check permissions at runtime; server admins can override command permissions.
- **Verify every HTTP request's signature (R9)**, including PINGs, and respond `401` on failure. Never skip verification "for now". Secrets handling is in `discord-security-compliance`.
- **Restrict mentions (R8)** with `allowed_mentions` whenever a response echoes user input.
- **Validate inputs server-side.** Autocomplete values and option constraints are enforced by the client, not your code.
- **Respect installation and interaction contexts (R18).** Use `contexts` instead of the deprecated `dm_permission`, and do not use `default_permission`.
- **Check the live docs for recent features (R17).** Before using a feature from the changelog's last 12 months, fetch the live page; limits here are **as of 2026-12**.

## Pitfalls and troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Client shows "The application did not respond" (commands) or "This interaction failed" (components) | No initial response within 3 s; handler threw before responding; HTTP endpoint returned an error, a non-JSON body or the wrong `Content-Type`. These strings are client UI text and are not documented in the API docs. | Defer early; add a catch-all that responds; log the handler error; return `application/json` |
| `DiscordAPIError[10062]: Unknown interaction` | Initial response sent after the 3 s window (slow startup, blocking event loop, awaited a slow call before deferring) | Defer as the first `await`; avoid blocking code |
| Edit or follow-up fails about 15 min after the interaction | The interaction token expired (the exact error code is not documented; `50027 Invalid webhook token provided` is likely) | Finish within 15 min, or post to the channel with the bot token for longer jobs (R5) |
| Gateway bot receives no interactions at all | An Interactions Endpoint URL is set in the portal, so interactions go over HTTP instead (the two delivery methods are mutually exclusive) | Clear the endpoint URL, or handle interactions over HTTP |
| `40060 Interaction has already been acknowledged` / `InteractionAlreadyReplied` / discord.py `InteractionResponded` | Two responses: `reply` after `deferReply`, `showModal` after defer, or **two bot instances running** (old process, dev and prod sharing a token) | Use `editReply`/`followUp`; check `interaction.deferred`/`replied` or `interaction.response.is_done()`; kill duplicate processes |
| Slash command not showing up | Registered in another guild or scope; app lacks the `applications.commands` scope there; `contexts`/`integration_types` exclude this surface; `default_member_permissions` hides it from this user; global update not yet visible | `GET` the commands for that scope; re-invite with `applications.commands`; check contexts; test as an admin; use guild commands in dev |
| Every command appears twice | Same name registered both globally and in the guild (allowed by Discord) | `PUT []` to the guild scope (or global) to clear one set |
| `30032 Maximum number of application commands reached` | More than the per-type limit (100 slash, 15 user, 15 message) | Consolidate into subcommands |
| `30034 Maximum number of daily application command creates has been reached (200)` | More than 200 new commands created per day per guild, usually from syncing on every boot | Deploy from a script only when definitions change (R6); wait for the daily reset |
| `50001 Missing access` on a guild `PUT` | The app is not in that guild, or was added without the `applications.commands` scope | Re-invite with `applications.commands`; check the guild ID (R11) |
| `50035 Invalid Form Body` when deploying | Uppercase or invalid slash name, description too long or empty, description on a user/message command, required option after an optional one, `choices` plus `autocomplete`, too many options | Read the error's `errors` tree; check `references/application-commands.md` |
| Base command is unusable after adding subcommands | Discord makes the parent of subcommands non-invocable | Move the base behavior to a subcommand |
| Ephemeral flag ignored on follow-up after defer | The first follow-up after a type 5 defer edits the deferred message, which keeps its original ephemerality | Defer with the ephemeral flag, or send a separate follow-up after editing `@original` |
| User-installed app: follow-ups fail after a few | Limit of 5 follow-ups when only `USER_INSTALL` authorized the interaction | Edit instead of adding messages |
| User-installed command fails in a server channel | The invoking user cannot send messages there, and user-installed apps must respect the user's permissions, so a non-ephemeral response is refused (the exact client text is not documented) | Respond ephemerally in that case (`resources/application`, User Context) |
| Endpoint URL will not save | PING not answered with `{"type":1}`, signature verified against a parsed or re-serialized body, wrong public key, tunnel not reaching the app | Verify against raw bytes; test locally with a signed fixture |
| Worker gets `403` fetching a Discord CDN attachment | Workers cannot fetch non-ephemeral CDN media | Use the attachment from the interaction payload or proxy elsewhere |

## References

- `references/interaction-object.md`: fields of the interaction payload, interaction types, contexts, `authorizing_integration_owners`, resolved data. Read when parsing raw payloads.
- `references/response-types.md`: callback types, allowed flags, follow-up and `@original` endpoints, `with_response`. Read when choosing or debugging a response.
- `references/application-commands.md`: command structure, option types, naming rules and every limit with sources. Read when designing commands or fixing 50035.
- `references/registration.md`: endpoints, bulk overwrite semantics, guild vs global, permissions endpoints, daily create limit. Read when deploying or when commands do not appear.
- `references/user-installable-apps.md`: installation contexts, `integration_types`, `contexts`, follow-up limits, metadata. Read when building apps usable in DMs and other servers.
- `references/http-endpoint.md`: signature algorithm, PING, endpoint validation, inline vs callback responses, Cloudflare Workers notes. Read when building an HTTP-only app.

## Official docs

Append `.md` to any URL to get the current page as markdown (for example `https://docs.discord.com/developers/interactions/receiving-and-responding.md`); `https://docs.discord.com/llms.txt` indexes every page. Fetch the live page whenever exact limits or recent features matter.

- https://docs.discord.com/developers/interactions/overview
- https://docs.discord.com/developers/interactions/receiving-and-responding
- https://docs.discord.com/developers/interactions/application-commands
- https://docs.discord.com/developers/resources/application (installation contexts)
- https://docs.discord.com/developers/tutorials/developing-a-user-installable-app
- https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers
- https://docs.discord.com/developers/topics/opcodes-and-status-codes (JSON error codes)
- https://docs.discord.com/developers/change-log (filter by the Interactions tag)
