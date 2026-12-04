# Gateway close codes and session signals

> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a (only the sources actually used).

Source: https://docs.discord.com/developers/topics/opcodes-and-status-codes (section "Gateway Close Event Codes"). Fetch the live page if a code is not listed here. Voice connections have their own, different close codes (same page, "Voice"); do not mix them up.

## Close codes

"Reconnect" is Discord's own guidance on whether reconnecting can work. "Fatal" codes mean the configuration is wrong: stop, log, and fix; reconnecting in a loop only burns the daily identify budget.

| Code | Name | Reconnect | What it means and what to do |
|---|---|---|---|
| 4000 | Unknown error | yes | Something failed on Discord's side. Reconnect and resume. |
| 4001 | Unknown opcode | yes | You sent an invalid opcode or a bad payload for an opcode. Fix the sender. |
| 4002 | Decode error | yes | Invalid payload: bad JSON/ETF, payload over 4,096 bytes, or atom keys in ETF. |
| 4003 | Not authenticated | yes | Payload sent before Identify, or the session was invalidated. Re-identify. |
| 4004 | Authentication failed | **no (fatal)** | Bad token. Reset it on the app's Bot page and update the env var. |
| 4005 | Already authenticated | yes | More than one Identify on the same connection. |
| 4007 | Invalid `seq` | yes | Resume used a bad sequence number. Start a new session (Identify). |
| 4008 | Rate limited | yes | You exceeded the send limit (120 events per 60 s per connection). Slow down. |
| 4009 | Session timed out | yes | Start a new session. |
| 4010 | Invalid shard | **no (fatal)** | Bad `shard` array, or a shard count that is not the multiple Discord assigned under large bot sharding. Use the count from `GET /gateway/bot`. |
| 4011 | Sharding required | **no (fatal)** | The session would hold too many guilds (more than 2,500 per shard). Enable sharding. |
| 4012 | Invalid API version | **no (fatal)** | Use gateway `v=10`. |
| 4013 | Invalid intent(s) | **no (fatal)** | The `intents` value has invalid bits. Use the library enum, not hand-made numbers. |
| 4014 | Disallowed intent(s) | **no (fatal)** | A privileged intent is in the bitfield but is not enabled in the portal or not approved. Enable it on the Bot page or remove it from the code. |

WebSocket codes **1000** and **1001** sent *by you* end the session (the bot appears offline, resume is impossible). Any other close code, or just dropping the TCP connection, keeps the session resumable for a few minutes.

## Session signals that are not close codes

| Signal | Meaning | Correct handling |
|---|---|---|
| **Reconnect (op 7)** | Discord wants you to move. Can arrive at any time, even before Hello. | Close (not with 1000/1001), reconnect to `resume_gateway_url`, send Resume. |
| **Invalid Session (op 9), `d: true`** | Session may be resumable. | Reconnect and Resume. |
| **Invalid Session (op 9), `d: false`** | Session is gone, or Identify was rejected by `max_concurrency`. | Reconnect to the cached Gateway URL and Identify again (after a short wait). |
| **Missing Heartbeat ACK** | Zombied connection. | Close with a non-1000/1001 code, reconnect, Resume. |
| **No close code at all** | Network drop. | Reconnect and Resume. |
| **`RATE_LIMITED` dispatch** | A specific opcode (today: Request Guild Members, op 8) was rate limited. Not a disconnect. | Wait `retry_after` seconds before retrying that request. |

## What the libraries do

**discord.js 14.28** (`@discordjs/ws`):
- Treats 4004, 4010, 4011, 4012, 4013 and 4014 as unrecoverable. The shard emits an error (`Authentication failed`, `Invalid shard`, `Sharding is required`, `Used an invalid API version`, `Used invalid intents`, `Used disallowed intents`), and on first login `client.login()` rejects with it. `Events.ShardDisconnect` is emitted with the close code. A 401 from `GET /gateway/bot` before connecting surfaces as `TokenInvalid`.
- Resumes after 4000, 4001, 4002, 4009 and unknown codes; reconnects with a fresh Identify after 4003, 4005, 4007 and 4008.
- A missing heartbeat ACK destroys the shard with reason "Zombie connection" and resumes. Listen to `Events.Debug` to see these decisions; `Events.ShardReconnecting` and `Events.ShardResume` report recovery.

**discord.py 2.x** (`discord/gateway.py`, `client.py`, `shard.py`):
- Does not reconnect on 1000, 4004, 4010, 4011, 4012, 4013 and 4014; it raises `ConnectionClosed`.
- Code 4014 is converted to `discord.PrivilegedIntentsRequired` (with `shard_id`), naming the portal fix.
- Logs warnings such as "heartbeat blocked for more than N seconds" or "Can't keep up" when the event loop is blocked, which is the usual root cause of repeated resumes.
- `on_disconnect`, `on_resumed`, `on_shard_disconnect`, `on_shard_resumed` report connection state.

## Identify budget and crash loops

Each new session (Identify) consumes one of the app's daily session starts: 1,000 per 24 h across all shards by default (`session_start_limit.total`/`remaining`/`reset_after` in `GET /gateway/bot`; resumes do not count). Reaching zero terminates all sessions and **resets the bot token** (the owner gets an email). A process manager restarting a bot that dies on a fatal close code is the classic way to hit this. Exit with a clear message on fatal codes and add restart backoff.
