---
name: discord-voice
description: Use for Discord voice and Stage channels with @discordjs/voice or discord.py, such as "make my bot join voice", music bots, playing files, recording audio, AudioPlayer, VoiceClient, FFmpeg and Opus, DAVE end-to-end encryption (required since March 2026, davey), close codes 4014, 4017, 4021, 4022, "joins but no sound", stuck connecting, Lavalink nodes (DAVE on the node, forwarding voice state, serving local audio to the node), the soundboard and voice channel status. Not for FFmpeg installs or hosting (discord-deploy-and-scale).
---

# Discord voice

## Mental model

A voice connection is three links stacked on top of the bot's normal Gateway session:

1. **Main Gateway**: the bot sends opcode 4 (Update Voice State) for a guild and channel; Discord answers with `VOICE_STATE_UPDATE` (session id) and `VOICE_SERVER_UPDATE` (token and endpoint). This is why voice needs the **`GUILD_VOICE_STATES` intent** and a Gateway bot: HTTP-only interaction apps cannot join voice.
2. **Voice WebSocket** (`wss://<endpoint>?v=8`): identify, heartbeat, negotiate encryption and **DAVE** end-to-end encryption (an MLS group among the call's participants).
3. **UDP**: Opus audio (48 kHz, stereo, 20 ms frames) in RTP packets, encrypted twice: per frame with DAVE keys, then per packet with the transport mode (`aead_aes256_gcm_rtpsize` or `aead_xchacha20_poly1305_rtpsize`).

The libraries hide all of this. The developer's job is the audio pipeline (source → FFmpeg/demuxer → Opus → player), connection lifecycle (join, reconnect, leave), and permissions.

**As of 2026-12, DAVE is mandatory.** Discord announced on 2025-09-02 that only E2EE calls are supported from **2026-03-01**; apps without DAVE support can no longer join (https://docs.discord.com/developers/change-log, https://docs.discord.com/developers/topics/voice-connections). Old voice libraries fail with close code **4017**. Minimum versions: `@discordjs/voice` **0.19.1+** (it bundles `@snazzah/davey`; 0.19.0 works only if `@snazzah/davey` is installed separately), discord.py **2.7+** with the `voice` extra (`davey`).

## Decision guide

| Need | Use |
|---|---|
| Play audio in voice (music, sound effects, TTS output) | Gateway bot + `@discordjs/voice` or discord.py `VoiceClient` |
| Trigger a short sound everyone hears without streaming | Soundboard API (`send-soundboard-sound`), bot still must be connected and undeafened |
| Hear users (transcription, talk-time stats, recording) | `@discordjs/voice` `VoiceReceiver`. discord.py 2.x has no receive API. Read the policy section first |
| Live event with speakers and audience | Stage channel + Stage instance |
| Show "what's happening" on a voice channel | Voice channel status (`PUT /channels/{id}/voice-status`) |
| Many concurrent streams, audio on separate hosts | A Lavalink node plays the audio; the bot only forwards voice state: `references/lavalink.md` |
| Voice inside a game | Social SDK (`discord-social-sdk` skill), not a bot |
| Only an HTTP interactions endpoint, no Gateway | No audio. Add a Gateway process; REST still covers Stage instances and voice channel status (with `MANAGE_CHANNELS` when not connected) |

Pick the cheapest pipeline:
- Input already Ogg/WebM Opus → demux only (discord.js `demuxProbe` + `StreamType.OggOpus`/`WebmOpus`; discord.py `FFmpegOpusAudio.from_probe`, which copies the codec). No re-encode, lowest CPU.
- Anything else (mp3, wav, URLs) → FFmpeg → PCM → Opus encoder. Needed for volume control (`inlineVolume` / `PCMVolumeTransformer`).

## Workflow

1. **Dependencies.** discord.js: `npm install @discordjs/voice @discordjs/opus` (or `opusscript`), FFmpeg on PATH or `ffmpeg-static`, Node 22.12+ for 0.19.x. discord.py: `pip install -U "discord.py[voice]"` (PyNaCl + davey), FFmpeg on PATH, libopus on Linux/macOS. Run `generateDependencyReport()` (discord.js) when anything fails. Per-OS installs: `discord-deploy-and-scale`.
2. **Intent and permissions.** Enable `GuildVoiceStates` / `Intents.voice_states`. Before joining, check `ViewChannel`, `Connect`, and `Speak` (voice channels) on the target channel at runtime (R11); a full channel needs `MOVE_MEMBERS`. Include them in the install link (`discord-oauth2-permissions`).
3. **Join.** Defer the interaction first (the handshake can exceed 3 s, R5). discord.js: `joinVoiceChannel({ channelId, guildId, adapterCreator: guild.voiceAdapterCreator })`, then `await entersState(connection, VoiceConnectionStatus.Ready, 20_000)` and `destroy()` on timeout. discord.py: `await channel.connect(timeout=20.0, self_deaf=True)`.
4. **On a Stage, unsuppress.** Bots join Stages as audience members: `guild.members.me.voice.setSuppressed(false)` / `await guild.me.edit(suppress=False)` (needs `MUTE_MEMBERS`), or request to speak.
5. **Play.** discord.js: one `AudioPlayer` per guild, `connection.subscribe(player)`, `player.play(createAudioResource(...))`, always handle `player.on('error')`, queue on `Idle`. discord.py: `vc.play(source, after=callback)`; the callback runs in another thread, so schedule follow-ups with `client.loop.call_soon_threadsafe`.
6. **Handle disconnects.** discord.js: on `Disconnected`, `destroy()` at once for close codes 4021/4022 (0.19.2 would otherwise rejoin), otherwise wait 5 s for `Signalling`/`Connecting` (a move) and `destroy()` if neither comes; cap `connection.rejoinAttempts`. discord.py: `reconnect=True` handles it; clean up queues in `on_voice_state_update` for the bot's own member.
7. **Leave.** On command, when the channel empties, and on shutdown: `connection.destroy()` / `await vc.disconnect()`. Do not leave connections (and their FFmpeg processes) running after the work is done.

Examples:
- `examples/js/music-player.ts`: /join, /play from an allowlisted folder (demux for Opus files, FFmpeg otherwise; replaces the current track, queue stub on `Idle`), /volume, /stop, /leave, Stage unsuppression, the reconnect recipe with 4021/4022 handling, auto-leave, SIGINT/SIGTERM cleanup.
- `examples/js/voice-receive.ts`: a consent-friendly talk-time counter that announces itself, then uses `receiver.speaking` and `receiver.subscribe` with `EndBehaviorType.AfterSilence`; stores no audio and reports totals on /unlisten.
- `examples/py/voice_bot.py`: the same player in discord.py with a race-safe queue driven by `after`, `FFmpegOpusAudio.from_probe` vs `PCMVolumeTransformer(FFmpegPCMAudio)`, Stage unsuppression, dependency errors and auto-leave.

## Rules

R-numbers refer to the development rules in the `discord-app-architecture` skill.

- **Lavalink bots** do not use the voice libraries; DAVE is the node's job (Lavalink 4.2.0+ and a DAVE-capable client). Follow `references/lavalink.md` instead of the workflow above.
- **Never disable DAVE.** Do not set `daveEncryption: false`; do not pin `@discordjs/voice` below 0.19.1 or discord.py below 2.7. When reviewing a voice bot, check these versions first (R17).
- **`GUILD_VOICE_STATES` is required** for any bot that joins voice (R2 still applies: it is not privileged, but only add it when voice or voice-state tracking is used).
- **Check permissions at runtime** before joining or speaking, and on Stages unsuppress the bot (`MUTE_MEMBERS`) or request to speak (R11).
- **Never feed user input to FFmpeg directly.** A string path/URL goes to FFmpeg, which opens local files and network protocols. Map user input to an allowlist of files or vetted URLs.
- **Always attach error handlers**: `player.on('error')` and `connection.on('error')` in discord.js; inspect the `after(error)` argument in discord.py. Unhandled player errors crash Node processes.
- **One connection per guild.** Reuse `getVoiceConnection(guildId)` / `guild.voice_client`; move instead of reconnecting.
- **Always clean up**: destroy connections on leave, empty channels and shutdown; stop FFmpeg processes with the player.
- **Do not stream from sites whose terms forbid it.** Discord's docs say nothing about YouTube and similar sources; such integrations break often and may violate those sites' terms. Do not present them as supported.
- **Policy for receiving audio**: see below; it is user data (R14).

## Recording and receiving users (policy)

Audio received from users is user data under Discord's Developer Policy and Terms. Paraphrased obligations and the full list are in the `discord-security-compliance` skill (its policy summary reference). For voice specifically:
- Tell people when the bot listens (a message in the channel, a visible status, the bot's name or status), and get **explicit consent before recording or transcribing**; let users opt out.
- Process only what the feature needs; prefer transient processing (counting, live transcription) over storing audio. If you store, document it in the privacy policy, secure it, and delete it on request and when no longer needed.
- Treat training AI models on recordings like training on message content, which the Developer Policy forbids without Discord's express permission; ask for that permission or do not do it. Do not share recordings with third parties beyond what the user asked for.
- Many jurisdictions have recording-consent laws that apply on top of Discord's rules. This is not legal advice; point the user to their own counsel for a public recording bot.

## Pitfalls and troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Join never completes (stuck in `signalling`), `asyncio.TimeoutError` | `GUILD_VOICE_STATES` intent missing; channel full; no `Connect` | Add the intent; check `channel.joinable` / permissions; `MOVE_MEMBERS` for full channels |
| Stuck in `connecting`, then disconnects; works locally, fails on the server | Outbound UDP blocked by host, container network or firewall | Allow UDP egress to Discord voice servers; see hosting notes |
| Close code **4017** | Library without DAVE, or DAVE disabled | Upgrade `@discordjs/voice` to 0.19.1+ / discord.py to 2.7+ with `[voice]`; keep DAVE on |
| Close code **4016** or "no compatible encryption mode" | Library older than the 2024-11-18 encryption mode cutoff | Upgrade the voice library |
| Close code **4014** and the bot leaves | Kicked, moved, channel deleted, or main Gateway session dropped | Expected; do not loop-reconnect. discord.js: use the Disconnected recipe. discord.py handles moves |
| Close code **4006** | Session invalid (for example Select Protocol sent twice) | Libraries start a new session; in custom clients never resend Select Protocol after a resume |
| Close codes **4021** / **4022** | Rate limited / call terminated | Do not reconnect automatically; back off |
| Connected, player `playing`, nobody hears | Bot server-muted, or suppressed on a Stage, or no `Speak` | Check `guild.members.me.voice` / `guild.me.voice`; unsuppress on Stages |
| "ffmpeg was not found." / `FFmpeg/avconv not found!` | FFmpeg not on the process PATH | Install it (or `ffmpeg-static`); restart the shell or service |
| `Could not find an Opus module!` / `OpusNotLoaded` | No Opus library | discord.js: `@discordjs/opus` or `opusscript`; discord.py on Linux/macOS: system libopus or `discord.opus.load_opus()` |
| `RuntimeError: davey library needed in order to use voice` | discord.py installed without the extra | `pip install -U "discord.py[voice]"` |
| Volume command fails on discord.py | `PCMVolumeTransformer` wrapped an Opus source | Use `FFmpegPCMAudio` for adjustable volume |
| Receiving gives nothing | Bot joined deafened (discord.js default `selfDeaf: true`) | Join with `selfDeaf: false` |
| Audio stutters or speeds up | CPU starved by many FFmpeg + encoder pipelines, blocked event loop, far-away host | Prefer Opus inputs, drop `inlineVolume`, offload blocking work, host near users |

Hosting notes: voice needs a long-running Gateway process with **outbound UDP** and stable latency; serverless platforms and hosts that block UDP cannot do voice. Each playing guild costs CPU for FFmpeg and Opus encoding, so plan capacity per concurrent stream. A channel's `rtc_region` (null = automatic) picks the voice server region. Containers, FFmpeg and libopus packages, and process managers: see the `discord-deploy-and-scale` skill. Main Gateway resume and sharding: `discord-gateway`.

## References

- `references/voice-protocol.md`: the Gateway → WebSocket → UDP flow, voice gateway versions, encryption modes and their discontinuation, DAVE opcodes and status, speaking, receiving, resume, and the full voice close-code table. Read when debugging a connection or a close code.
- `references/discordjs-voice.md`: `@discordjs/voice` versions and optional dependencies, connection states and reconnects, players, resources and `StreamType`, receiving, DAVE options, `generateDependencyReport`, and coming changes on `main`. Read for any discord.js voice code.
- `references/discordpy-voice.md`: discord.py voice extras, `connect`, audio sources, the `after` callback, reconnect behavior per close code, missing receive support, and error messages. Read for any discord.py voice code.
- `references/lavalink.md`: bots whose audio runs on a Lavalink node: who owns what, node and client versions for DAVE (4.2.0+, `channelId`), forwarding `VOICE_STATE_UPDATE`/`VOICE_SERVER_UPDATE` (discord.js raw events, discord.py `VoiceProtocol`), session resuming and node failure, close codes via `WebSocketClosedEvent`, serving local audio to the node safely, and what a review should and should not flag. Read for any Lavalink bot.
- `references/stage-soundboard-status.md`: voice permissions and intents, numeric limits, Stage instances and suppression, the soundboard API, voice channel status and start time, voice state endpoints and regions. Read for anything voice-adjacent.

Related skills: `discord-gateway` (intents, main connection), `discord-deploy-and-scale` (FFmpeg, libopus, hosting), `discord-js` and `discord-py` (client setup), `discord-interactions` (deferring slash commands), `discord-oauth2-permissions` (install permissions), `discord-security-compliance` (policy, privacy), `discord-stack-migration` (porting voice between stacks), `discord-social-sdk` (in-game voice).

## Official docs

Append `.md` to any URL for markdown; `https://docs.discord.com/llms.txt` indexes all pages. Voice changes rarely but matter a lot: **fetch the live voice page and the change log** (or use the plugin's `search_docs`, `read_doc` and `changelog` tools, for example `mcp__plugin_discord-dev_discord__read_doc`) before stating deadlines, close codes or limits.

- https://docs.discord.com/developers/topics/voice-connections
- https://docs.discord.com/developers/topics/opcodes-and-status-codes (Voice opcodes and close codes)
- https://docs.discord.com/developers/resources/voice
- https://docs.discord.com/developers/resources/stage-instance
- https://docs.discord.com/developers/resources/soundboard
- https://docs.discord.com/developers/resources/channel (bitrate, user limit, Set Voice Channel Status)
- https://docs.discord.com/developers/events/gateway-events (Update Voice State, Voice State Update, Voice Server Update, Voice Channel Effect Send)
- https://docs.discord.com/developers/change-log (Voice entries 2024-08-13, 2024-09-17, 2025-09-02; voice status 2026-04-20 and 2026-10-29)
- DAVE protocol whitepaper: https://daveprotocol.com and `libdave`: https://github.com/discord/libdave
