> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Interaction responses

Source: https://docs.discord.com/developers/interactions/receiving-and-responding (sections "Responding to an Interaction", "Interaction Callback", "Followup Messages"). Paraphrased; fetch the live page for exact wording.

## Timing

- **Initial response within 3 seconds** of receiving the interaction, or the token is invalidated.
- **Token valid for 15 minutes**, during which you can edit the original response and send follow-ups.
- Interaction webhook endpoints share normal webhook rate limits and are not bound to the global rate limit.

## Callback types

| Name | Value | Use | Valid for |
|---|---|---|---|
| `PONG` | 1 | Acknowledge a PING | PING (HTTP only) |
| `CHANNEL_MESSAGE_WITH_SOURCE` | 4 | Reply with a message | commands, components, modal submits |
| `DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE` | 5 | Acknowledge now, show a loading state, edit later | commands, components, modal submits |
| `DEFERRED_UPDATE_MESSAGE` | 6 | Acknowledge, no loading state, edit the component's message later | components and modal submits only |
| `UPDATE_MESSAGE` | 7 | Edit the message the component is attached to | components and modal submits only |
| `APPLICATION_COMMAND_AUTOCOMPLETE_RESULT` | 8 | Return suggestions, max 25 choices | autocomplete |
| `MODAL` | 9 | Open a modal | commands and components; the docs exclude MODAL_SUBMIT and PING |
| `PREMIUM_REQUIRED` | 10 | **Deprecated.** Use a premium button instead (see the monetization docs) | none for new code |
| `LAUNCH_ACTIVITY` | 12 | Launch the app's Activity | apps with Activities enabled |

## Message response data (types 4 and 7, and edits)

`content`, `embeds` (up to 10), `allowed_mentions`, `flags`, `components`, `attachments`, `poll`, `tts`. Only `SUPPRESS_EMBEDS`, `EPHEMERAL` (`1 << 6` = 64), `IS_COMPONENTS_V2` (`1 << 15` = 32768), `IS_VOICE_MESSAGE` and `SUPPRESS_NOTIFICATIONS` can be set.

- For type 5, the **only** allowed flag is `EPHEMERAL`. To produce a Components V2 message after a defer, set `IS_COMPONENTS_V2` when you **edit the original response**.
- Ephemerality is fixed by the first response or defer and cannot be changed later.
- Echoing user text? Set `allowed_mentions` (for example `{ "parse": [] }`).
- Files: send `multipart/form-data` as with webhooks (see https://docs.discord.com/developers/reference#uploading-files). As of the 2026-09-03 changelog the default upload limit is 20 MiB; prefer the interaction's `attachment_size_limit`.

## Modal response data (type 9)

`custom_id` (1-100 chars), `title` (max 45 chars), `components` (the docs state 1 to 5). Modal contents are covered by the `discord-components` skill.

## Endpoints

| Action | Method and path |
|---|---|
| Initial response | `POST /interactions/{interaction.id}/{interaction.token}/callback` (returns `204`; with `?with_response=true` returns `200` and an interaction callback response with the created message or activity instance) |
| Get original | `GET /webhooks/{application.id}/{interaction.token}/messages/@original` |
| Edit original | `PATCH /webhooks/{application.id}/{interaction.token}/messages/@original` |
| Delete original | `DELETE /webhooks/{application.id}/{interaction.token}/messages/@original` (`204`) |
| Create follow-up | `POST /webhooks/{application.id}/{interaction.token}` (works like Execute Webhook with `wait` always true; `thread_id`, `avatar_url`, `username` unsupported) |
| Get, edit, delete follow-up | `GET`, `PATCH`, `DELETE /webhooks/{application.id}/{interaction.token}/messages/{message.id}` |

Notes:
- Follow-ups can be ephemeral (flag 64) and can be Components V2 messages (flag 32768).
- **Deprecated quirk:** a follow-up sent right after a type 5 defer edits the loading message instead of creating a new one and ignores the ephemeral flag. Use Edit Original instead.
- **User-installed apps:** max 5 follow-ups per interaction when `authorizing_integration_owners` contains only `USER_INSTALL`.
- **HTTP delivery:** you may return the response object as the body of the incoming POST (status 200). If you call the callback endpoint yourself instead, answer the incoming request with `202` and no body.

## Library mapping

| Callback | discord.js 14.28 | discord.py 2.x |
|---|---|---|
| 4 | `interaction.reply({ content, flags })` | `await interaction.response.send_message(content, ephemeral=...)` |
| 5 | `interaction.deferReply({ flags: MessageFlags.Ephemeral })` | `await interaction.response.defer(ephemeral=..., thinking=True)` (commands always get type 5) |
| 6 | `interaction.deferUpdate()` | `await interaction.response.defer()` on a component interaction |
| 7 | `interaction.update({...})` | `await interaction.response.edit_message(...)` |
| 8 | `interaction.respond(choices)` | `await interaction.response.autocomplete(choices)` or an `@app_commands.autocomplete` callback |
| 9 | `interaction.showModal(modal)` | `await interaction.response.send_modal(modal)` |
| 12 | `interaction.launchActivity()` | `await interaction.response.launch_activity()` |
| Edit original | `interaction.editReply({...})` | `await interaction.edit_original_response(...)` |
| Follow-up | `interaction.followUp({...})` | `await interaction.followup.send(...)` |
| Callback resource | `withResponse: true` returns an `InteractionCallbackResponse` (`fetchReply` is deprecated) | response methods return `InteractionCallbackResponse` |

In discord.js 14.28 the `ephemeral` option is deprecated (it logs a deprecation warning); use `flags: MessageFlags.Ephemeral`.
