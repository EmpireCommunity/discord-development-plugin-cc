> Verified: 2026-12-07 against discord-api-docs@0a2391b, embedded-app-sdk@b5f4774 (main after the v2.5.0 tag; includes unreleased changes), npm @discord/embedded-app-sdk 2.5.0 (installed) and 2.3.1/2.4.0/2.4.1 (published `output/commands/index.mjs`), discord.js@14.28.1, discord.py@2.8.0a.

# Launching, instances, multiplayer state and growth links

Sources: https://docs.discord.com/developers/activities/how-activities-work, https://docs.discord.com/developers/activities/development-guides/user-actions (Entry Point section), https://docs.discord.com/developers/interactions/application-commands (Entry Point commands, handler types, limits), https://docs.discord.com/developers/interactions/receiving-and-responding (LAUNCH_ACTIVITY, callback response), https://docs.discord.com/developers/activities/development-guides/multiplayer-experience, https://docs.discord.com/developers/resources/application (Get Application Activity Instance), https://docs.discord.com/developers/activities/development-guides/growth-and-referrals, https://docs.discord.com/developers/activities/design-patterns. discord.js `InteractionResponses.launchActivity`, `PrimaryEntryPointCommandInteraction`; discord.py `InteractionResponse.launch_activity`.

## Two ways to launch

1. **Entry Point command** in the App Launcher (the main path).
2. **`LAUNCH_ACTIVITY` interaction response** (callback type `12`) to an `APPLICATION_COMMAND`, `MESSAGE_COMPONENT` or `MODAL_SUBMIT` interaction, for example a "Play" button or a slash command. Only for apps with Activities enabled.

### Entry Point commands

- Command type `PRIMARY_ENTRY_POINT` = **4**. Enabling Activities auto-creates a default one named **"Launch"** with handler `DISCORD_LAUNCH_ACTIVITY` (**2**): Discord opens the Activity and posts a message in the channel itself.
- Handler `APP_HANDLER` (**1**): your app receives the interaction and must respond, typically with `LAUNCH_ACTIVITY` (or any other valid response). Use it when you want to post your own message or gate the launch.
- `handler` can only be set on `PRIMARY_ENTRY_POINT` commands of apps with the `EMBEDDED` flag.
- **One** global Entry Point command per app; **no** guild-scoped Entry Point commands. It takes no options.
- Edit it with Edit Global Application Command (find its ID with Get Global Application Commands). To make another option-less command the entry point, set its `type` to 4 after deleting or retyping the current one.
- Payload sketch: `{ name: 'launch', description: '...', type: 4, handler: 2, integration_types: [0, 1], contexts: [0, 1, 2] }`. `integration_types` defaults to the app's supported installation contexts if omitted. See the `discord-interactions` skill for registration scripts and contexts.

### LAUNCH_ACTIVITY in libraries

| Library | Call |
|---|---|
| discord.js 14.28 | `await interaction.launchActivity({ withResponse: true })` on command, component and modal-submit interactions; Entry Point invocations arrive as `PrimaryEntryPointCommandInteraction` (`interaction.isPrimaryEntryPointCommand()`) |
| discord.py 2.6+ | `await interaction.response.launch_activity()` returns an `InteractionCallbackResponse` |
| Raw HTTP | respond `{ "type": 12 }`; with `?with_response=true` the callback response includes `resource.activity_instance.id` |

Like any interaction response, it must be sent within 3 seconds and only once (R5).

## Instances and `instanceId`

- An **instance** is one running session of your Activity in a channel or DM. Everyone who joins it gets the same `discordSdk.instanceId`, readable right after construction (no `ready()` needed).
- When the last participant leaves, the instance ends and its ID is never reused; the next launch in the same place gets a new ID.
- **Key all shared state by `instanceId`** (lobby, board, playlist) on your server, not by channel or guild, and expire it when the instance ends.
- Expect drop-in/drop-out: users join mid-session or leave without notice (design-patterns). Give late joiners a spectate or catch-up path.

### Participants

- `commands.getActivityInstanceConnectedParticipants()` (SDK 2.4.0+; older releases only have `getInstanceConnectedParticipants()`, see `sdk-commands-and-events.md`) returns current users; subscribe to `ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE` for changes. No scopes needed.
- Display names: prefer `nickname`, then `global_name`, then `username`. Guild-specific avatars and nicknames need `guilds.members.read` and only cover the current user, so share them through your server for others.
- For real-time sync use your own WebSocket server behind a URL Mapping (`wss` works through the proxy; WebRTC does not).

## Securing sessions

The Activity site is publicly reachable at `<application_id>.discordsays.com`, and a malicious client could fake the RPC protocol. Before granting anything meaningful:

1. Exchange the code on the server and get the user ID from `GET /users/@me` with that token (never trust IDs sent by the client).
2. Call **Get Application Activity Instance**: `GET /applications/{application.id}/activity-instances/{instance_id}` with the app's **bot token**. It returns `404` if the instance is not active, otherwise `{application_id, instance_id, launch_id, location {id, kind ('gc' guild channel or 'pc' private channel), channel_id, guild_id?}, users: [user IDs]}`.
3. Allow the session only if the user ID is in `users`.
4. Optionally validate proxy signature headers (see `proxy-and-networking.md`).

`examples/js/server.ts` implements step 1 always and steps 2-3 whenever `DISCORD_TOKEN` (the bot token) is set (then `instance_id` is mandatory).

## Invites and sharing

- `openInviteDialog()`: Discord's channel-invite UI, no extra scope; not in DMs, needs `CREATE_INSTANT_INVITE`.
- `shareLink({ message, custom_id?, link_id? })`: share modal for a link to your Activity. The response says whether the user sent a message or copied the link.
- `openShareMomentDialog({ mediaUrl })`: share an image or clip; upload it first to get a Discord CDN URL.
- Design guidance: prompt invites at meaningful moments (not enough players, someone left), not only on the start screen.

## Referral and deep links

- Link form: `https://discord.com/activities/<application_id>?custom_id=...&referrer_id=...` (or `?link_id=...` for portal-made custom links). On launch the SDK exposes `discordSdk.customId` and `discordSdk.referrerId`; `commands.getContext()` (on SDK `main` only; check the installed typings) also returns `launch {custom_id, referrer_id, interaction_id}`.
- `referrer_id` is set by Discord to the sharer's user ID when shared on Discord; do not try to set it yourself.
- **Treat both as untrusted**: generate unguessable `custom_id`s, validate them server-side, block self-referrals, rate-limit rewards.
- **Custom Incentivized Links** (Activities → Custom Links in the portal, added 2025-04): image (43:24), title, description, optional `custom_id`. An explicit `custom_id` query parameter on the link overrides the stored one. Deleting is immediate and irreversible.
- Links generated in-app: `POST /applications/{application.id}/quick-links/` with the user's Bearer token and `{custom_id, title, description, image}` returns `{link_id}` for `shareLink({ link_id })`. They expire after 30 days and do not appear in the portal.
