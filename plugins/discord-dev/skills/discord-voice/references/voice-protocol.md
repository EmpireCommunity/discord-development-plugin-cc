> Verified: 2026-12-07 against discord-api-docs@0a2391b (topics/voice-connections, topics/opcodes-and-status-codes, events/gateway-events, change-log).

# The voice protocol (what the libraries do for you)

Sources: https://docs.discord.com/developers/topics/voice-connections, https://docs.discord.com/developers/topics/opcodes-and-status-codes (Voice), https://docs.discord.com/developers/events/gateway-events (Update Voice State, Voice State Update, Voice Server Update), https://docs.discord.com/developers/change-log (2024-08 to 2025-09 voice entries). Paraphrased. Read this file when debugging a connection that never reaches Ready, explaining a close code, or writing a custom voice client. For normal bots, use `@discordjs/voice` or discord.py; never reimplement this without the DAVE whitepaper.

## Contents
1. Connection flow
2. Voice gateway versions
3. Transport encryption modes
4. DAVE end-to-end encryption
5. Sending audio
6. Receiving audio
7. Resume and reconnect
8. Close codes

## 1. Connection flow

Four sockets and handshakes are involved, in this order:

1. **Main Gateway, opcode 4 Update Voice State** with `guild_id`, `channel_id` (null to leave), `self_mute`, `self_deaf`.
2. Discord answers with **two dispatches**, in either order: `VOICE_STATE_UPDATE` (gives the `session_id`) and `VOICE_SERVER_UPDATE` (gives `token`, `guild_id`, `endpoint`). Wait for both. Never cache these values: voice servers move.
   - A `VOICE_SERVER_UPDATE` with `endpoint: null` means the voice server went away; disconnect and wait for a new update before reconnecting.
   - Changing channels in the same guild issues a new token even if the endpoint is unchanged; the old session cannot be reused.
   - If the channel is full (user limit), a bot gets **no** response events at all, unless it has `MOVE_MEMBERS`, which bypasses the limit. A join that silently times out on a full channel is this case.
3. **Voice WebSocket** to `wss://<endpoint>?v=8` (the endpoint has no scheme). Receive opcode 8 Hello (`heartbeat_interval`), send opcode 0 Identify (`server_id`, `user_id`, `session_id`, `token`, `max_dave_protocol_version`), receive opcode 2 Ready (`ssrc`, `ip`, `port`, `modes`). Heartbeat with opcode 3; since v8 the heartbeat carries `seq_ack`.
4. **UDP** to the Ready `ip`/`port`. Optionally run IP Discovery (a 74-byte request/response that reveals the bot's external address and port through NAT), then send opcode 1 Select Protocol (`protocol: "udp"`, own `address`, `port`, chosen `mode`) **once per session**. Receive opcode 4 Session Description (`mode`, 32-byte `secret_key`, `dave_protocol_version`).

The library-level "Ready" state means all four steps succeeded. A connection stuck in "connecting"/"signalling" usually failed at step 2 (missing `GUILD_VOICE_STATES` intent, full channel, wrong adapter) or step 4 (UDP blocked).

## 2. Voice gateway versions

Use **v8** (recommended): it adds server message buffering and re-delivery on resume. v4 to v7 are available; v1 to v3 and connecting without `?v=` were discontinued on 2024-11-18 (as of 2026-12). If you ask for a newer version than exists, the server uses the latest and reports it as `v` in Hello. `@discordjs/voice` 0.19+ and current discord.py (2.8.0a source) both connect with `?v=8` (confirmed in source).

## 3. Transport encryption modes

Transport encryption protects packets between you and Discord's media server (SFU). It is still required inside DAVE calls.

| Mode | Status (as of 2026-12) |
|---|---|
| `aead_aes256_gcm_rtpsize` | Available, preferred when offered (depends on server hardware) |
| `aead_xchacha20_poly1305_rtpsize` | Available, **always offered, must be supported** |
| `xsalsa20_poly1305_lite_rtpsize`, `aead_aes256_gcm`, `xsalsa20_poly1305`, `xsalsa20_poly1305_suffix`, `xsalsa20_poly1305_lite` | Deprecated; announced 2024-08-13, discontinued 2024-11-18 (changelog "Voice Encryption Modes") |

The Ready payload lists the modes the server accepts; pick one and send it in Select Protocol. A library that only knows the old `xsalsa20_*` modes fails with close code **4016** (unknown encryption mode) or never finds a common mode: upgrade it. `@discordjs/voice` uses native `aes-256-gcm` when Node's crypto has it, else XChaCha20 via an installed library; discord.py's `VoiceClient.supported_modes` lists `aead_xchacha20_poly1305_rtpsize` first (PyNaCl).

The `_rtpsize` modes leave the RTP header (including CSRCs and the extension preamble) unencrypted, like SRTP, and append a 32-bit incrementing nonce to the payload.

## 4. DAVE end-to-end encryption

DAVE (Discord Audio and Video End-to-End Encryption) encrypts each Opus frame so that only call participants can decrypt it. Members agree on keys through an **MLS** group (RFC 9420) in which the voice gateway is the external sender that proposes adds and removes; each sender has a per-epoch ratcheted key and frames are encrypted with AES128-GCM (8-byte truncated tag, ULEB128 nonce, `0xFAFA` magic marker at the end of the frame).

**Status and deadline (as of 2026-12):**
- 2024-09-17: protocol documented and voice opcodes 21-31 added (changelog "Voice End-to-End Encryption (DAVE Protocol)").
- 2025-09-02: Discord announced that **from 2026-03-01 only E2EE calls are supported** in DMs, group DMs, voice channels and Go Live (changelog "Deprecating Non-E2EE Voice Calls"). Clients or apps without DAVE can no longer join calls.
- So today: a bot whose voice library lacks DAVE, or that disables it, cannot join. The voice close code for this is **4017** (E2EE/DAVE protocol required).

How the negotiation looks on the wire (for diagnosing logs, not for reimplementing):

| Opcode | Name | Direction | Binary |
|---|---|---|---|
| 21 | DAVE Prepare Transition (downgrade announced) | server | |
| 22 | DAVE Execute Transition | server | |
| 23 | DAVE Transition Ready | client | |
| 24 | DAVE Prepare Epoch (version change or new group; `epoch = 1` means create a new group) | server | |
| 25 | DAVE MLS External Sender | server | yes |
| 26 | DAVE MLS Key Package | client | yes |
| 27 | DAVE MLS Proposals | server | yes |
| 28 | DAVE MLS Commit Welcome | client | yes |
| 29 | DAVE MLS Announce Commit Transition | server | yes |
| 30 | DAVE MLS Welcome | server | yes |
| 31 | DAVE MLS Invalid Commit Welcome | client | |

- Identify advertises `max_dave_protocol_version` (0 or absent means no DAVE); Session Description returns the negotiated `dave_protocol_version`. The gateway picks the lowest version shared by all participants.
- Binary messages are framed as an optional 2-byte sequence number (server to client only), a 1-byte opcode and the payload.
- When an MLS commit or welcome cannot be processed, the client sends opcode 31, resets its local group and sends a fresh key package; the gateway removes and re-adds it. `@discordjs/voice` also re-initializes its DAVE session after a configurable number of consecutive decryption failures (`decryptionFailureTolerance`).
- Each MLS member has an identity key pair that can be used for out-of-band verification. Libraries expose a **voice privacy code** derived from the current group: `VoiceConnection.voicePrivacyCode` in `@discordjs/voice` 0.19, `VoiceClient.voice_privacy_code` in discord.py 2.7+.

Implementers: follow the protocol whitepaper (https://daveprotocol.com) and Discord's `libdave` (https://github.com/discord/libdave). JavaScript libraries use `@snazzah/davey`; discord.py uses the `davey` Python package.

## 5. Sending audio

- Audio is **Opus, 48 kHz, 2 channels**, in 20 ms frames, inside an RTP header (`0x80`, payload type `0x78` = 120, big-endian sequence, timestamp, SSRC), then transport-encrypted.
- Send opcode 5 **Speaking** (`speaking` bitmask: 1 microphone, 2 soundshare, 4 priority; `delay: 0` for bots; your `ssrc`) at least once before sending audio, or you are disconnected for an invalid SSRC.
- When you stop, send **five silence frames** (`0xF8 0xFF 0xFE`) to avoid Opus interpolation glitches. `@discordjs/voice` does this by default (`silencePaddingFrames: 5`).

## 6. Receiving audio

- The server sends opcode 5 Speaking for other users with their `user_id` and `ssrc`; map SSRC to user from these. Opcode 11 Clients Connect and 13 Client Disconnect report joins and leaves.
- By default you receive every user's audio. Opcode 15 **Media Sink Wants** (v5+) maps SSRCs to 0-100 (0 = do not send; `any` sets the default); each payload replaces the previous one.
- Received packets are transport-decrypted, then (in DAVE calls) frame-decrypted, then Opus-decoded if you need PCM. Discord documents receiving only at this protocol level: `@discordjs/voice` exposes it as `VoiceReceiver`, discord.py 2.x has no receive API.

## 7. Resume and reconnect

- On a dropped voice WebSocket, open a new one and send opcode 7 Resume (`server_id`, `session_id`, `token`, and `seq_ack` on v8). Success is opcode 9 Resumed and, on v8, re-delivery of missed messages. Do **not** resend Select Protocol after a resume: the protocol survives, and a second Select Protocol closes the socket with **4006**.
- If the resume fails (close code, or the buffer no longer holds a missed message), start the full flow again from step 1.

## 8. Close codes

| Code | Meaning | Reconnect? |
|---|---|---|
| 4001 | Unknown opcode | Fix the client |
| 4002 | Failed to decode payload | Fix the client |
| 4003 | Not authenticated (payload before Identify) | Fix the client |
| 4004 | Authentication failed (bad voice token) | New session |
| 4005 | Already authenticated | Fix the client |
| 4006 | Session no longer valid (also: Select Protocol sent twice) | New session from step 1 |
| 4009 | Session timeout | New session |
| 4011 | Server not found | New session |
| 4012 | Unknown protocol | Fix Select Protocol |
| 4014 | Disconnected: kicked, moved, channel deleted, main Gateway session dropped | **No** (the docs say do not reconnect; a library may rejoin if it was a move) |
| 4015 | Voice server crashed | Resume |
| 4016 | Unknown encryption mode | Upgrade the library (deprecated mode) |
| 4017 | E2EE/DAVE protocol required | Upgrade to a DAVE-capable library; do not disable DAVE |
| 4020 | Bad request (malformed) | Fix the client |
| 4021 | Disconnected: rate limited | **No** |
| 4022 | Disconnected: call terminated (channel deleted, voice server changed) | **No** |

Fetch the live table before relying on it: https://docs.discord.com/developers/topics/opcodes-and-status-codes.md (or the plugin's `read_doc` tool).
