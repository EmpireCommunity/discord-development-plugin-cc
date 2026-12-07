> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Rich Presence

Sources: https://docs.discord.com/developers/rich-presence/overview, https://docs.discord.com/developers/rich-presence/best-practices, https://docs.discord.com/developers/rich-presence/using-with-the-embedded-app-sdk, https://docs.discord.com/developers/platform/rich-presence, https://docs.discord.com/developers/topics/rpc, https://docs.discord.com/developers/developer-tools/game-sdk, https://docs.discord.com/developers/events/gateway-events (Activity object), https://docs.discord.com/developers/discord-social-sdk/development-guides/setting-rich-presence, https://docs.discord.com/developers/game-development/how-to-get-your-game-seen, change log. Paraphrased.

Rich Presence is the activity shown on a user's profile and in member lists: what they play, what they are doing, party size, elapsed or remaining time, art, and Join or Ask to Join. It is public to everyone who can see the profile, so develop with a test account in a private server.

## The four ways to set it

| Path | Status (as of 2026-12) | Notes |
|---|---|---|
| **Discord Social SDK** | Recommended for games | `discordpp::Activity` + `Client::UpdateRichPresence`. Works without account linking via `Client::SetApplicationId` on desktop (and Android since SDK 1.10); with linking on all supported platforms. Adds invites. See `discord-social-sdk` |
| **Embedded App SDK** `setActivity()` | For Activities only | Needs the `rpc.activities.write` scope from `authorize()`. The app name always comes from the portal; Ask to Join is always present; the party badge renders only when `party` is sent. See `discord-activities` |
| **RPC over IPC** (`SET_ACTIVITY`) | Documented 2026-04-03; Discord points new projects to the Social SDK | Local socket to the running Discord client. Approved-tester list of up to 50 people until the app is approved |
| **Legacy Game SDK** | Archived | Existing integrations keep working; migrate to the Social SDK for new features (`discord-stack-migration` covers planning) |

The older standalone `discord-rpc` library was deprecated long ago (2019); do not recommend it.

## RPC over IPC

- Socket path: Windows `\\?\pipe\discord-ipc-{n}`; Linux and macOS `discord-ipc-{n}` under the first of `XDG_RUNTIME_DIR`, `TMPDIR`, `TMP`, `TEMP`, falling back to `/tmp`. `{n}` is an instance number; the docs do not say how to choose it.
- Framing: each message is an opcode and a byte length, each a 32-bit little-endian integer, followed by UTF-8 JSON (the doc's handshake example shows both header fields). Compute the length from the actual UTF-8 payload; do not copy the example's header bytes.
- Opcodes: `0` HANDSHAKE, `1` FRAME, `2` CLOSE, `3` PING, `4` PONG.
- Handshake payload: `{ "v": 1, "client_id": "<application id>" }`. Discord answers with a FRAME carrying `READY`; everything after uses FRAME with the standard RPC payload (`cmd`, `args`, `nonce`, `evt`).
- `SET_ACTIVITY` args: `pid` (the game's process ID) and `activity`. Allowed types here: Playing (0), Listening (2), Watching (3), Competing (5).
- The docs' example sends `timestamps` built from C `time(nullptr)`, which is Unix seconds; see the timestamp note below.
- RPC over WebSocket is deprecated and limited to old private-beta participants.
- Unapproved apps: up to 50 testers, and 10 guilds / 10 channels created; approval lifts both.

## Activity object (gateway shape)

| Field | Meaning |
|---|---|
| `name`, `type` | Display name and type: 0 Playing, 1 Streaming (`url` validated, Twitch or YouTube), 2 Listening, 3 Watching, 4 Custom (`emoji` + `state`), 5 Competing |
| `status_display_type` | Which text shows in the member list status: 0 Name, 1 State, 2 Details (added 2025-07-17) |
| `details`, `details_url` | What the player is doing; optional link |
| `state`, `state_url` | Party status (or custom status text); optional link |
| `timestamps.start` / `.end` | Start counts up, end counts down. Documented as Unix **milliseconds** for the object received over the gateway; every sending example (Social SDK, RPC, `setActivity()`) uses Unix **seconds** |
| `party.id`, `party.size` | `[current, max]`; drives the "(1 of 4)" badge and Join |
| `assets` | `large_image`, `large_text`, `large_url`, `small_image`, `small_text`, `small_url`, `invite_cover_image` (banner on game invites) |
| `secrets` | `join`, `spectate`, `match` |
| `instance`, `flags` | Instanced session; flags `INSTANCE` 1<<0, `JOIN` 1<<1, `SPECTATE` 1<<2, `JOIN_REQUEST` 1<<3, `SYNC` 1<<4, `PLAY` 1<<5, `PARTY_PRIVACY_FRIENDS` 1<<6, `PARTY_PRIVACY_VOICE_CHANNEL` 1<<7, `EMBEDDED` 1<<8 |
| `buttons` | Up to 2, `label` 1-32 and `url` 1-512 characters. Over the gateway, `buttons` arrives as an array of labels only (bots never see the URLs). The Social SDK guide notes that players do not see their own buttons |
| `application_id`, `created_at` | Set by Discord |

- Image values: send an uploaded art asset key or an external image URL. Discord proxies external images and returns them over the gateway as `mp:{image_id}`; never send `mp:` yourself. Up to 300 uploaded assets per app, PNG, JPEG or WebP only and never animated; external URLs also allow GIF, animated WebP and AVIF. This applies to the Social SDK, RPC and `setActivity()` alike.
- Bots can set only `name`, `state`, `type` and `url` on their own presence (`discord-gateway`).
- As of 2026-12 (2026-09-17), a user's **custom status** (type 4) is omitted from presence updates when their profile privacy is "Friends Only", or "Friends & Small Servers Only" in guilds over 200 members; other activity types may be controlled by the user's Activity Sharing settings. Code that reads presences must tolerate missing activities.

## Best practices (paraphrased checklist)

- **Short strings:** `details` and `state` are fragments, each on one line even in the small profile popout.
- **Actionable:** keep party size current, show the party state (in queue, in match, in menus) and the mode (ranked or casual).
- **Use every relevant field** without repeating information; put map or character names in image hover text.
- **Art:** same large image for everyone in a party, small image per player; high resolution, 1024×1024 recommended; art for every state, including the main menu.
- **Joining:** invites reflect real size and open slots, include players without Discord, work without extra setup, and the join secret disappears when the player cannot invite.

## Growth guidance

`https://docs.discord.com/developers/game-development/how-to-get-your-game-seen` walks through Rich Presence with the Social SDK end to end (basic presence, art, URL fields, buttons, invites). The other growth guides are listed in `claiming-discovery-community.md`.
