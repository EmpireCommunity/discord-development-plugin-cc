> Verified: 2026-12-07 against discord-api-docs@0a2391b (topics/opcodes-and-status-codes, change-log), discord.js@14.28.1 (packages/voice is 0.17.0 in that tree), @discordjs/voice 0.19.2 (installed from npm, dist/index.d.ts, README, CHANGELOG), discord.js main@1b0ed99 (packages/voice source and the voice guide in apps/guide/content/docs/voice; unreleased changes noted).

# `@discordjs/voice` with discord.js 14

Read this when writing or debugging discord.js voice code: install, connection lifecycle, playback, receiving, DAVE options and debugging. Runnable code: `examples/js/music-player.ts` and `examples/js/voice-receive.ts`.

## Contents
1. Versions and dependencies
2. Connecting
3. Connection states and reconnects
4. Playing audio
5. Receiving audio
6. DAVE options
7. Debugging
8. Coming changes (main branch)

## 1. Versions and dependencies

`@discordjs/voice` is a separate package with its own version line; discord.js 14 does not depend on it. **The copy in the discord.js v14 monorepo branch is 0.17.0, which predates DAVE: do not use it, and do not trust docs pages generated from it for DAVE behavior.** Install the current npm release.

| `@discordjs/voice` | Date | What changed |
|---|---|---|
| 0.18.0 | 2024-11-17 | New AEAD encryption modes, old ones removed; `tweetnacl` no longer supported |
| 0.19.0 | 2025-08-17 | **DAVE E2EE**, voice gateway v8, Node **22.12.0+** required |
| 0.19.1 | 2026-03-09 | `@snazzah/davey` is always installed "as DAVE is becoming required"; multiple simultaneous transitions handled |
| 0.19.2 | 2026-03-13 | Packet padding stripped, guards added |

As of 2026-12, 0.19.2 is the latest release (check `npm view @discordjs/voice version`). Since 2026-03-01 (DAVE required), anything older than 0.19.0 cannot join calls, and 0.19.0 only works if `@snazzah/davey` is installed separately: require **0.19.1+**.

Optional dependencies (README of 0.19.2), one from each group:

| Group | Packages (in order of preference) | Needed when |
|---|---|---|
| Encryption | `sodium-native`, `sodium`, `@stablelib/xchacha20poly1305`, `@noble/ciphers`, `libsodium-wrappers` | Only if Node's crypto lacks `aes-256-gcm` (check `require('node:crypto').getCiphers().includes('aes-256-gcm')`). Normal Node builds have it. |
| DAVE | `@snazzah/davey` | Bundled as a dependency since 0.19.1; nothing to install |
| Opus | `@discordjs/opus` (native, fastest), `opusscript` (pure JS fallback) | Whenever audio must be encoded (anything that is not already Opus) or decoded |
| FFmpeg | system `ffmpeg` on PATH, or the `ffmpeg-static` npm package | Any input that is not Ogg/WebM Opus or raw PCM, and every file path passed as a string |

`@discordjs/opus` is a native addon: it needs a prebuilt binary for the Node version and OS, or build tools. If it fails to install, use `opusscript`. `npm install --ignore-scripts` skips native builds and leaves it broken.

Intent: `GatewayIntentBits.GuildVoiceStates`. Without it the adapter never receives the voice state and server updates, and `joinVoiceChannel` hangs in Signalling.

## 2. Connecting

```ts
const connection = joinVoiceChannel({
  channelId: channel.id,
  guildId: channel.guild.id,
  adapterCreator: channel.guild.voiceAdapterCreator,
  // selfDeaf defaults to true, selfMute to false, group to 'default'
});
await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
```

- `adapterCreator` connects the voice package to the discord.js Gateway shard that owns the guild; always use `guild.voiceAdapterCreator`. Sharded bots need no extra work.
- **One connection per guild per `group`.** `getVoiceConnection(guildId)` returns it; calling `joinVoiceChannel` again for the same guild moves the existing connection. `group` exists for running several bot clients in one process.
- Check permissions first (R11): `ViewChannel` and `Connect`; `Speak` for voice channels; `channel.joinable` also covers full channels. Stage channels need extra steps (see `references/stage-soundboard-status.md`).
- `entersState(target, status, timeoutOrSignal)` resolves when the connection or player reaches a status and rejects on timeout. Always bound the wait and `destroy()` on failure; a connection left in Signalling keeps the guild "busy".
- Defer the interaction before joining: the handshake plus DAVE setup can exceed 3 s.

## 3. Connection states and reconnects

`VoiceConnectionStatus`: `Signalling` (asked the Gateway), `Connecting` (have both updates, doing WebSocket/UDP/DAVE), `Ready`, `Disconnected`, `Destroyed`.

Events: `stateChange (old, new)`, one event per status name, `error`, `debug`, and `transitioned (transitionId)` for DAVE transitions.

`Disconnected` states carry a `reason` (`VoiceConnectionDisconnectReason`: `WebSocketClose`, `AdapterUnavailable`, `EndpointRemoved`, `Manual`) and, for `WebSocketClose`, the `closeCode`.

What 0.19.2 does by itself (from the built source):
- Voice WebSocket closed with **4014** (kicked, moved, channel deleted): goes to `Disconnected` and **does not** rejoin. If the bot was only moved, a new voice state/server update arrives shortly and it reconnects; otherwise you must decide.
- Any other close: asks the Gateway to rejoin automatically and increments `connection.rejoinAttempts`.

Recommended handler (from the discord.js voice guide pattern, used in the example):

```ts
connection.on(VoiceConnectionStatus.Disconnected, async (_old, state) => {
  // Discord says not to reconnect on 4021/4022, but 0.19.2 rejoins on them: stop it here.
  if (state.reason === VoiceConnectionDisconnectReason.WebSocketClose && [4021, 4022].includes(state.closeCode)) {
    connection.destroy();
    return;
  }
  try {
    await Promise.race([
      entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
      entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
    ]);
    // Reconnecting to a new channel or server: let it continue.
  } catch {
    connection.destroy(); // a real disconnect
  }
});
```

Use `connection.rejoin()` with a capped `rejoinAttempts` count if you want to retry after other failures. `connection.disconnect()` leaves the channel but keeps the object for `rejoin()`; `connection.destroy()` leaves and frees it (use this for /leave and on shutdown). `connection.ping` reports `ws` and `udp` latency.

## 4. Playing audio

- `createAudioPlayer({ behaviors: { noSubscriber, maxMissedFrames } })`. `NoSubscriberBehavior.Pause` (pause while no connection is subscribed), `Play` (keep consuming the stream), `Stop`.
- `connection.subscribe(player)` returns a `PlayerSubscription`; one player can feed many connections (same audio in several guilds), each connection plays one player.
- `player.play(resource)`, `pause()`, `unpause()`, `stop(force?)`. `AudioPlayerStatus`: `Idle`, `Buffering`, `Playing`, `Paused`, `AutoPaused`. Queue the next track on `Idle`.
- **Always attach `player.on('error', ...)`**: the `AudioPlayerError` carries the failing `resource`. Unhandled, it crashes the process.
- `createAudioResource(input, { inputType, inlineVolume, metadata, silencePaddingFrames })`. `input` is a `Readable` or a string (a file path or URL handed to FFmpeg).

`StreamType` decides the pipeline:

| `inputType` | Input | Pipeline |
|---|---|---|
| `Arbitrary` (default) | Anything FFmpeg reads (mp3, wav, flac, aac, a URL) | FFmpeg to PCM, then the Opus encoder |
| `Raw` | s16le PCM, 48 kHz stereo | Opus encoder only |
| `OggOpus` / `WebmOpus` | Opus in Ogg or WebM | Demuxer only: no FFmpeg, no re-encode (cheapest) |
| `Opus` | Object-mode stream of Opus packets | Played as is |

- `demuxProbe(stream)` detects Ogg/WebM Opus and returns `{ stream, type }`; use the returned stream, not the original.
- `inlineVolume: true` adds a volume transformer (`resource.volume.setVolume(0.5)`) but forces decode and re-encode; leave it off when you never change volume.
- `resource.encoder` exposes the Opus encoder for bitrate or FEC tuning.
- Never pass user-supplied paths or URLs straight to `createAudioResource`: a string goes to FFmpeg, which reads local files and many network protocols. Map user input to an allowlist.
- Streaming from video sites is outside Discord's docs, often violates those sites' terms, and breaks frequently; do not build on it.

## 5. Receiving audio

- Join with `selfDeaf: false`; a deafened bot receives nothing.
- `connection.receiver.speaking` emits `start (userId)` and `end (userId)`.
- `connection.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 } })` returns an `AudioReceiveStream` of Opus packets (20 ms each). `EndBehaviorType`: `Manual`, `AfterSilence`, `AfterInactivity`. `receiver.subscriptions` holds the open ones.
- In DAVE calls the receiver frame-decrypts with the DAVE session before pushing packets; undecryptable packets are dropped, and after `decryptionFailureTolerance` failures the session re-initializes.
- Decode to PCM with an Opus decoder (for example prism-media's `opus.Decoder` at 48000 Hz, 2 channels, frame size 960), or write Ogg with an Ogg muxer.
- Recording or transcribing people is policy-sensitive; see SKILL.md and the `discord-security-compliance` skill.

## 6. DAVE options

On `joinVoiceChannel` (type `CreateVoiceConnectionOptions`):
- `daveEncryption` (default `true`). Setting it to `false` advertises no DAVE support; since 2026-03-01 expect close code 4017. Leave it on.
- `decryptionFailureTolerance`: consecutive DAVE decryption failures before the session re-initializes (default 24 in 0.19.2; 36 on `main`).
- `debug: true` emits `debug` events with DAVE and networking detail.

On the connection: `voicePrivacyCode` (string or undefined) and `getVerificationCode(userId)` for out-of-band verification.

## 7. Debugging

1. Print `generateDependencyReport()` (import it from `@discordjs/voice`). It lists the `@discordjs/voice` and `prism-media` versions, which Opus library loaded, whether native `aes-256-gcm` exists, which encryption libraries are installed, the `@snazzah/davey` version, and FFmpeg's version and whether it has `libopus`. "not found" lines are the usual culprit.
2. Pass `debug: true` and log `connection.on('debug')`, `connection.on('stateChange')` and `player.on('stateChange')`.
3. Map the close code with `references/voice-protocol.md` section 8.

| Symptom | Cause | Fix |
|---|---|---|
| Stuck in `signalling` | Missing `GuildVoiceStates` intent, full channel, or no `Connect` | Add the intent; check `channel.joinable` and permissions |
| Stuck in `connecting`, then disconnected | UDP blocked by host or firewall, or DAVE setup failing | Allow outbound UDP; update the package; enable `debug` |
| Ready, player `playing`, nobody hears anything | Bot server-muted, suppressed on a Stage, or missing `Speak` | Check the bot's voice state and permissions |
| Player error `FFmpeg/avconv not found!`, or `buffering` then `idle` at once | FFmpeg missing or cannot open the input | Install FFmpeg or `ffmpeg-static`; check the dependency report |
| `Could not find an Opus module!` (from prism-media) | No Opus library installed, or the native addon failed to build | Install `opusscript`, or fix build tools and reinstall |
| Close code 4017 | Old `@discordjs/voice` or `daveEncryption: false` | Upgrade to 0.19.1+ and keep DAVE on |
| Close code 4016 or no common encryption mode | `@discordjs/voice` older than 0.18 | Upgrade |
| npm warns `EBADENGINE`, or odd runtime errors | Node older than 22.12 | Upgrade Node (see `discord-deploy-and-scale`) |
| Audio stutters | CPU starved (many FFmpeg + encoders), event loop blocked, or GC pauses | Prefer Opus inputs, avoid `inlineVolume`, move heavy work off the main thread |

## 8. Coming changes (main branch, unreleased as of 2026-12)

The `packages/voice` source on discord.js `main` (still versioned 0.19.2) requires Node **24.17.0+**, depends on `@snazzah/davey` ^0.2.0, raises the default `decryptionFailureTolerance` to 36, and treats close codes **4021** (rate limited) and **4022** (call terminated) like 4014: `Disconnected` with the close code and no automatic rejoin. Handle all three in your `Disconnected` handler now so code keeps working after the next release.
