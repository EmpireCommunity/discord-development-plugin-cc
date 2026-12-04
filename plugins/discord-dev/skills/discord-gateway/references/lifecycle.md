# Gateway connection lifecycle

> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a (only the sources actually used).

Sources: https://docs.discord.com/developers/events/gateway, https://docs.discord.com/developers/events/gateway-events, https://docs.discord.com/developers/topics/opcodes-and-status-codes. Read this when writing a custom Gateway client or debugging what a library does underneath. Libraries implement all of it.

## Payload shape

Every message is `{ "op": int, "d": any, "s": int|null, "t": string|null }`. `s` (sequence) and `t` (event name, `UPPER_SNAKE_CASE`) are only set on Dispatch (op 0). Track the latest non-null `s`.

## Opcodes

| Op | Name | Direction | Use |
|---|---|---|---|
| 0 | Dispatch | receive | An event (`t`) with data (`d`) and sequence (`s`). |
| 1 | Heartbeat | send / receive | Keep-alive; `d` is the last sequence or `null`. If Discord sends one, reply with a heartbeat at once. |
| 2 | Identify | send | Start a new session. |
| 3 | Presence Update | send | Change the bot's status and activity. |
| 4 | Voice State Update | send | Join, move or leave a voice channel. |
| 6 | Resume | send | Resume a dropped session. |
| 7 | Reconnect | receive | Reconnect and resume now. |
| 8 | Request Guild Members | send | Ask for members; answered with `GUILD_MEMBERS_CHUNK` events. |
| 9 | Invalid Session | receive | `d` boolean says whether the session is resumable. |
| 10 | Hello | receive | First message; carries `heartbeat_interval` (ms). |
| 11 | Heartbeat ACK | receive | Reply to each heartbeat. |
| 31 | Request Soundboard Sounds | send | Answered with `SOUNDBOARD_SOUNDS` per guild. |
| 43 | Request Channel Info | send | Ephemeral channel data (`fields`: `status`, `voice_start_time`); answered with `CHANNEL_INFO`. Documented 2026-04-20. |

## Connect

1. Call `GET /gateway/bot` (or unauthenticated `GET /gateway`) once and cache `url`. Only refetch when connecting with the cached URL fails.
2. Open `wss://<url>/?v=10&encoding=json` (optionally `&compress=zlib-stream` or `zstd-stream`). Keep version and encoding identical on resume.
3. Receive Hello (op 10).

## Heartbeat

- First heartbeat after `heartbeat_interval * jitter` (jitter random in [0, 1)), then every `heartbeat_interval` ms until the socket closes. Payload `d` = last sequence, or `null` if none yet.
- Each heartbeat should get an ACK (op 11) before the next one. If not, the connection is **zombied**: close it with any code except 1000/1001 and resume.
- Discord may also send op 1 to request an immediate heartbeat.
- Don't heartbeat early "for latency"; the interval already has tolerance. Library `ping`/`latency` values are measured from heartbeat round trips (discord.js `client.ws.ping`, discord.py `client.latency` / `latencies`).
- During an outage where the socket stays open, keep heartbeating; the Gateway will issue a session when it recovers.

## Identify (op 2)

Fields: `token`, `properties` (`os`, `browser`, `device`; the old `$`-prefixed names are deprecated), `intents` (required), optional `compress` (payload compression, boolean), `large_threshold` (50–250, default 50: above this member count, offline members are not sent in the initial member list), `shard` `[shard_id, num_shards]`, `presence` (initial presence), `capabilities` (bitfield, default 0; the docs currently list no generally available capabilities).

Constraints:
- Identify is limited by `max_concurrency` per 5 seconds, and by the daily session start limit (1,000 by default across all shards). Exceeding the daily limit terminates sessions and resets the token.
- Sending a second Identify on the same connection closes it with 4005.

## Ready

Fields: `v`, `user`, `guilds` (unavailable guild stubs, filtered by shard), `session_id`, `resume_gateway_url`, `shard`, `application` (`id`, `flags`, `flags_new`). Store `session_id` and `resume_gateway_url`.

After Ready, one `GUILD_CREATE` arrives per guild as it becomes available (libraries wait for these before their own "ready" event: discord.js `waitGuildTimeout` defaults to 15,000 ms; discord.py has `guild_ready_timeout`). Guilds unavailable because of an outage send `GUILD_DELETE` with `unavailable: true` and later a `GUILD_CREATE`.

## Disconnect and resume

Resume when:
- you receive Reconnect (op 7),
- the close code allows reconnecting (see `close-codes.md`),
- the socket drops without a close code,
- you receive Invalid Session with `d: true`.

To resume:
1. Close (not with 1000/1001, which would end the session).
2. Open a new socket to **`resume_gateway_url`** with the same query parameters. Using the original URL instead leads to more disconnects.
3. After Hello, send Resume (op 6) with `token`, `session_id`, `seq` (last sequence). Do not Identify.
4. Missed events are replayed in order, then a `RESUMED` dispatch marks live traffic.

If you get Invalid Session with `d: false` (most cases), open a new connection to the cached Gateway URL and Identify again.

## Sending limits

- 120 gateway events per connection per 60 s. Exceeding it disconnects (4008); repeat offenders lose API access.
- Max payload 4,096 bytes (else 4002).
- Request Guild Members for all members (`query: ""`, `limit: 0`): 1 per guild per bot per 30 s; overflow gets a `RATE_LIMITED` dispatch (`opcode`, `retry_after` seconds, `meta` with `guild_id` and `nonce`).

## Request Guild Members (op 8)

Fields: `guild_id` (one guild per request), `query` (username prefix, `""` for all) **or** `user_ids`, `limit` (`0` with empty query = all), `presences`, `nonce` (up to 32 bytes, echoed in the chunks). Responses: `GUILD_MEMBERS_CHUNK` events with up to 1,000 members each, plus `chunk_index`, `chunk_count`, `not_found`, `presences`, `nonce`.

Requirements: `GUILD_MEMBERS` for full lists, `GUILD_PRESENCES` for `presences: true`; prefix queries and `user_ids` return at most 100 members.

Library entry points: discord.js `guild.members.fetch()` (and `fetch({ query, limit })`, `fetch({ user: [...] })`); discord.py `await guild.chunk()`, `await guild.query_members(query=..., user_ids=...)`. Note that discord.py `guild.fetch_members()` uses the HTTP List Guild Members endpoint instead (also needs `GUILD_MEMBERS` enabled for the app).

## Encoding and compression

- `encoding=json` (recommended) or `etf`. ETF: send string keys, not atoms (atoms cause 4002); snowflakes may arrive as integers.
- Transport compression (`compress=zlib-stream` or `zstd-stream`) applies to every message. zlib-stream: one inflate context per connection; buffer until the message ends with `00 00 ff ff`, then inflate. zstd-stream: one decompression context for the connection's lifetime.
- Payload compression (`compress: true` in Identify) only works with JSON, compresses some payloads, and is disabled by transport compression.

## State tracking

Build state from Ready plus `GUILD_CREATE`, then apply each create/update/delete event. Store only what the app needs; for example `MESSAGE_CREATE` already includes a partial `member` for guild messages, so a full member cache is often unnecessary. Undocumented fields in payloads are unsupported and may change.
