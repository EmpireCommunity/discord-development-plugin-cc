> Verified: 2026-12-08 against discord-api-docs@0a2391b (`topics/voice-connections`, `events/gateway-events`, `topics/opcodes-and-status-codes`), discord.js@14.28.1 (`Guild#shard`, `Events.Raw`), discord.py@2.8.0a (`VoiceProtocol`, `Guild.change_voice_state`). External, read 2026-12-08: lavalink.dev (`api/`, `api/rest`, `api/websocket`, `configuration/config/file`, `clients`, `changelog/v4`; MIT per the site footer) and https://github.com/lavalink-devs/Lavalink/releases. Lavalink changes faster than Discord's voice protocol: re-check its changelog before stating versions.

# Lavalink-based bots

Read this when the bot plays audio through a **Lavalink node** instead of opening the voice connection itself. Architecture and scaling (when to move to Lavalink, queues across processes): `discord-app-blueprints`, `references/bots-media-and-web.md`.

Contents:
1. Who owns what
2. Versions and DAVE
3. Forwarding voice state from the bot
4. Sessions, restarts and failures
5. Close codes seen through the node
6. Serving your own audio to the node
7. Reviewing a Lavalink bot
8. Pitfalls

## 1. Who owns what

| Piece | Owner |
|---|---|
| Main Gateway session, `GUILD_VOICE_STATES` intent, opcode 4 (Update Voice State) | The bot |
| `VOICE_STATE_UPDATE` / `VOICE_SERVER_UPDATE` for the bot's own user | Received by the bot, **forwarded** to the node |
| Voice WebSocket, UDP, transport encryption, **DAVE**, Opus encoding, track decoding | The Lavalink node |
| Queue, permissions checks (R11), deferring interactions (R5), which URLs may be played | The bot |

The bot must **not** also open the voice connection with its own library (`joinVoiceChannel`, `channel.connect()` with the default `VoiceClient`): Lavalink's guidelines list this as a common mistake, and two owners of one guild's voice connection fight each other. One playback owner per guild.

## 2. Versions and DAVE

Discord requires DAVE end-to-end encryption on voice since 2026-03-01; a client without it is closed with **4017** (see `SKILL.md`). With Lavalink, DAVE runs **on the node**, so the requirement moves there:

- **Node: Lavalink 4.2.0 or later.** 4.2.0 is its first release with DAVE support; 4.2.1 and 4.2.2 updated `libdave`. As of 2026-12 the latest release is 4.2.2. Avoid 4.1.0, which its release page marks as broken.
- **Client library: a version with DAVE support.** Lavalink's 4.2.0 notes say clients must be updated too. lavalink.dev's Clients page has a DAVE support column; the clients it marks without DAVE are also marked unmaintained. Pin a client release from after early 2026 and check its changelog.
- **`channelId` is required.** Since 4.2.0 the voice state sent to the node must include the channel ID (the REST docs mark it non-nullable when updating a player). Old clients that send only token, endpoint and session ID fail to connect.
- **Detect an old node at startup.** `GET /v4/info` returns `version.semver`, `major`, `minor`, `patch` (plus `sourceManagers`, `plugins`, `filters`). There is no DAVE flag, so compare the version: refuse to route players to a node below 4.2.0 and log which node it is. Lavalink's configuration docs show no option to disable DAVE; there is nothing for the bot to forward for DAVE beyond the four voice-state values below.
- The bot process needs **no** voice libraries: no `@discordjs/voice`, `@discordjs/opus`, FFmpeg, `davey` or PyNaCl, unless it also plays audio itself somewhere (it should not, see §1).

## 3. Forwarding voice state from the bot

Discord's flow: the client sends opcode 4 with `guild_id`, `channel_id`, `self_mute`, `self_deaf`; Discord answers with **two** events, `VOICE_STATE_UPDATE` (gives `session_id`) and `VOICE_SERVER_UPDATE` (gives `token` and `endpoint`), and the client must wait for both before connecting. With Lavalink, "connecting" means sending them to the node: `PATCH /v4/sessions/{lavalinkSessionId}/players/{guildId}` with `voice: { token, endpoint, sessionId, channelId }`. Most client libraries do this for you once you wire the two events in.

Rules for the wiring:
- **Filter to the bot's own user.** `VOICE_STATE_UPDATE` fires for every member; forward only the one whose `user_id` is the bot's.
- **Wait for both events, then send once.** They can arrive in either order. Keep a per-guild pending record and send the PATCH when both halves are present. Sending a half-filled voice state is the usual cause of "player created but silent".
- **Always forward the newest values.** Discord sends a new `VOICE_SERVER_UPDATE` when the bot changes channel (new `token`, possibly the same `endpoint`; the old session cannot be reused) and when the voice server fails over. Forward each new pair; never cache the token across channel changes.
- **A null `endpoint` means the voice server went away** and Discord is reallocating one. Do not send it to the node; wait for the next `VOICE_SERVER_UPDATE` with an endpoint.
- **Leaving** is opcode 4 with `channel_id: null`, then destroy the node's player (`DELETE .../players/{guildId}`). When the bot's own `VOICE_STATE_UPDATE` shows `channel_id: null` (kicked, channel deleted), destroy the player and clear the queue.
- The voice `token` is a credential: do not log it (discord.js itself masks it in its debug event).

Library hooks:
- **discord.js:** listen to `Events.Raw` (`client.on('raw', (packet, shardId) => …)`) for `VOICE_STATE_UPDATE` and `VOICE_SERVER_UPDATE`, and send opcode 4 through the guild's shard (`guild.shard.send({ op: 4, d: { guild_id, channel_id, self_mute: false, self_deaf: true } })`). Most Lavalink clients for discord.js take exactly these two functions in their constructor. Still enable `GatewayIntentBits.GuildVoiceStates`.
- **discord.py:** subclass `discord.VoiceProtocol` (its docstring names Lavalink as the use case), implement `on_voice_state_update`, `on_voice_server_update`, `connect` (call `guild.change_voice_state(channel=…)`), `disconnect` (`change_voice_state(channel=None)`, then `cleanup()`), and connect with `await channel.connect(cls=YourPlayer)`. Wavelink-style libraries ship this class. `guild.voice_client` then returns your object, so the "one connection per guild" rule still works.

## 4. Sessions, restarts and failures

- **Node session resuming:** after the node's `ready` op, enable it with `PATCH /v4/sessions/{sessionId}` `{ resuming: true, timeout: <seconds> }` (default timeout 60). Reconnect the WebSocket with the `Session-Id` header; the response header `Session-Resumed` (or `resumed` in the `ready` op) tells you whether players survived. Playback continues while the bot is away and queued events replay on resume. Store the Lavalink session ID where the restarted process can read it.
- **The bot's Gateway shard is still the anchor.** Lavalink's docs warn that when a shard's main Gateway connection dies (resumes included), all audio connections for its guilds die too. After a Gateway resume or reconnect, check each player's state and rejoin (send opcode 4 again) where needed.
- **Node down:** Lavalink's guidelines say to send opcode 4 with `channel_id: null` for every guild on that node, so Discord does not show the bot connected with no audio. Then move the players to another node (send the voice state there) or tell users.
- **Several bot processes:** only the process owning the guild's shard receives its voice events and can send opcode 4; the queue and player state can live elsewhere (`discord-app-blueprints`, one-token-many-processes and media blueprints).

## 5. Close codes seen through the node

The node reports voice WebSocket closes as a `WebSocketClosedEvent` with `code`, `reason`, `byRemote` and `guildId`. The codes are Discord's voice close codes (`topics/opcodes-and-status-codes#voice`):

| Code | Meaning with Lavalink | Action |
|---|---|---|
| 4017 | The node (or the voice state it got) does not support DAVE | Upgrade the node to 4.2.0+ and the client library; check `channelId` is sent |
| 4014 | Disconnected (Discord's examples: kicked, main Gateway session dropped) | Do not loop-reconnect; if the bot was moved, new voice events arrive and you forward them |
| 4006 | Session no longer valid (Lavalink's docs name an expired voice server update as a typical cause of closes) | Request a fresh one (opcode 4 again) instead of resending the old token |
| 4021 / 4022 | Rate limited / call terminated | Back off; no automatic rejoin |

Log the code and guild ID, never the token. Alert on any 4017: after the DAVE deadline it means the node fleet is out of date.

## 6. Serving your own audio to the node

Bots sometimes produce audio themselves (a live-radio relay, TTS, generated clips) and let the node play it from an HTTP URL. Lavalink then fetches that URL with its HTTP source.

- **Bind to loopback.** If the relay and the node share a host, listen on `127.0.0.1` (not `0.0.0.0`) on a fixed port from config, and keep the port closed in the host firewall. If they are on different hosts, use a private network and TLS; never expose the relay to the internet to make it reachable.
- **Lock the node down too.** Lavalink's example config binds `server.address: 0.0.0.0` on port 2333 with the password `youshallnotpass`: change the password (it goes in the `Authorization` header of every REST and WebSocket request; store it like the bot token, R1) and bind the node to loopback or a private interface unless remote bots need it.
- **Token on the URL.** A track URL usually cannot carry your own headers, so if the relay needs auth, put a random, per-stream (or regularly rotated) token in the path or query, compare it in constant time, and expire it when the stream ends. Treat it as a secret: redact it from the bot's logs, from error messages shown to users, from track titles or embeds that echo the URL, and check whether your node's log level prints track identifiers.
- **The HTTP source can fetch anything the node can reach.** Lavalink's config comments that leaving it on without a proxy can expose the server's IP. Worse, a user who can pass a raw URL to `loadtracks` can make the node request your loopback relay or other internal services (server-side request forgery). Map user input to your own identifiers (search results, an allowlist of stations) and build the URL in the bot; never pass user-typed URLs through. Disable sources you do not use (`sources.http`, `sources.local`) in `application.yml`.
- Rights to the audio are the operator's responsibility, as in `SKILL.md` and the media blueprint.

## 7. Reviewing a Lavalink bot

The `discord-code-reviewer` agent and anyone reviewing by hand should adjust the voice checklist:

**Do not flag** (expected in a Lavalink bot): no `@discordjs/voice`, `davey`, FFmpeg or Opus dependency; no `entersState`/`VoiceConnectionStatus` handling; no `generateDependencyReport()`; DAVE "missing" from the bot's own dependencies.

**Do flag:**
- the bot also joining voice with its library for the same guilds (§1);
- a node or client version without DAVE, or voice state sent without `channelId` (§2);
- forwarding voice events of other users, sending the PATCH before both events arrived, caching the voice token, or forwarding a null endpoint (§3);
- no cleanup on node failure or on the bot's own `channel_id: null` (§4);
- the Lavalink password hard-coded or logged, the default password, the node or a relay bound to `0.0.0.0` without need, relay tokens in logs (§6, R1);
- user-supplied URLs passed to `loadtracks` with the HTTP source on (§6);
- the usual bot rules still apply: `GUILD_VOICE_STATES` intent, permission checks before joining (`Connect`, `Speak`, R11), deferring the interaction (R5).

## 8. Pitfalls

- Node upgraded, client library not: the PATCH lacks `channelId` and every join fails.
- Two processes or two libraries both sending opcode 4 for the same guild: the bot jumps between channels or drops audio.
- Treating a node WebSocket reconnect as a Gateway problem (or the reverse): node resumes keep audio; a dead shard does not.
- Restarting the bot without session resuming enabled: every player stops, though the bot still appears in voice until the Gateway session ends.
- The relay listening on all interfaces "just for testing" and staying that way in production.

Sources: https://docs.discord.com/developers/topics/voice-connections (Retrieving Voice Server Information, End-to-End Encryption), https://docs.discord.com/developers/events/gateway-events#update-voice-state, https://docs.discord.com/developers/events/gateway-events#voice-server-update, https://docs.discord.com/developers/topics/opcodes-and-status-codes#voice; https://lavalink.dev/api/, https://lavalink.dev/api/rest, https://lavalink.dev/api/websocket.html, https://lavalink.dev/configuration/config/file.html, https://lavalink.dev/clients, https://lavalink.dev/changelog/v4.html, https://github.com/lavalink-devs/Lavalink/releases.
