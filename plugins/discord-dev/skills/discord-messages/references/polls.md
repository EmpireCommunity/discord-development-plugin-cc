> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Polls

Sources: https://docs.discord.com/developers/resources/poll, https://docs.discord.com/developers/resources/message (poll result messages), https://docs.discord.com/developers/events/gateway-events#message-poll-vote-add, https://docs.discord.com/developers/events/gateway#gateway-intents, https://docs.discord.com/developers/topics/opcodes-and-status-codes. Paraphrased; limits **as of 2026-12**.

## Create

Send a `poll` object in Create Message (also in interaction responses, follow-ups and webhook executions; see `discord-interactions` and `discord-webhooks-and-events`). Polls need the `SEND_POLLS` permission in guild channels, and cannot be combined with `IS_COMPONENTS_V2`.

| Field | Rule |
|---|---|
| `question.text` | required, up to **300** characters; the question supports text only |
| `answers` | up to **10**; each `{ poll_media: { text, emoji? } }`, text up to **55** characters |
| answer `emoji` | send only `{ id }` for a custom emoji or only `{ name }` for a Unicode emoji |
| `duration` | **hours**, default 24, up to **32 days** (768) |
| `allow_multiselect` | default `false` |
| `layout_type` | `1` (`DEFAULT`), the only value |

`answer_id` values are assigned by Discord (currently 1, 2, 3...); do not depend on the sequence. Read them from the returned message.

## Lifecycle

- **No editing**: a poll message cannot be edited after creation (error `520003`).
- **Apps cannot vote.**
- **End early**: `POST /channels/{channel.id}/polls/{message.id}/expire` ends a poll the app created (you cannot end other users' polls; `520006` on a non-poll message). It fires `MESSAGE_UPDATE` and returns the message.
- **Voters**: `GET /channels/{channel.id}/polls/{message.id}/answers/{answer_id}` lists users (`after`, `limit` 1-100, default 25).
- When a poll ends and the final tally is done, Discord posts a `POLL_RESULT` message (type 46) that replies to the poll, mentions its author and carries a `poll_result` embed with fields such as `poll_question_text`, `victor_answer_id`, `victor_answer_text`, `victor_answer_votes`, `total_votes`.

## Results

- `poll.results.answer_counts[]` has `{ id, count, me_voted }`; an answer missing from the list has zero votes.
- `results` may be **absent** in some payloads: treat that as "unknown", not "no votes".
- Counts during a poll can be slightly off; after it ends Discord recounts and sets `results.is_finalized: true`.
- `expiry` is the end time (nullable in the schema, but every poll has one today).
- Without the Message Content intent, `poll` is omitted from other users' messages (see `discord-gateway`); the app always sees polls it created.

## Vote events

| Event | Intent | Payload |
|---|---|---|
| `MESSAGE_POLL_VOTE_ADD` | `GUILD_MESSAGE_POLLS` (`1 << 24`) in guilds, `DIRECT_MESSAGE_POLLS` (`1 << 25`) in DMs | `user_id`, `channel_id`, `message_id`, `guild_id?`, `answer_id` |
| `MESSAGE_POLL_VOTE_REMOVE` | same | same |

With multiselect, one event is sent per answer. Vote events do not carry totals; refetch the message (or keep your own counts) for numbers.

## Library mapping

| Task | discord.js 14 | discord.py 2.x |
|---|---|---|
| Create | `channel.send({ poll: { question: { text }, answers: [{ text, emoji }], duration: 24, allowMultiselect: false, layoutType: PollLayoutType.Default } })` (`PollData`; `duration` in hours) | `poll = discord.Poll(question, duration=timedelta(hours=24), multiple=False)`; `poll.add_answer(text=..., emoji=...)`; `channel.send(poll=poll)` (the library sends `duration` as hours; use whole hours) |
| Read | `message.poll` (`Poll`: `question`, `answers` (`Collection<number, PollAnswer>`), `expiresTimestamp`, `allowMultiselect`, `resultsFinalized`); `PollAnswer.voteCount` | `message.poll` (`Poll`: `question`, `answers`, `expires_at`, `total_votes`, `victor_answer`, `is_finalised()`); `PollAnswer.vote_count` |
| Voters | `answer.voters.fetch({ after, limit })` (`fetchVoters` is deprecated) | `async for user in answer.voters(limit=...)` |
| End | `message.poll.end()` or `channel.messages.endPoll(messageId)` | `message.end_poll()` or `poll.end()` |
| Intent | `GatewayIntentBits.GuildMessagePolls` / `DirectMessagePolls` | `intents.polls` (both), `guild_polls`, `dm_polls` |
| Vote events | `Events.MessagePollVoteAdd` / `MessagePollVoteRemove` with `(answer, userId)`; add `Partials.Message`, `Partials.Poll`, `Partials.PollAnswer` to get events for uncached polls | `on_raw_poll_vote_add(payload)` (always fires) or `on_poll_vote_add(user, answer)` (only when message and user are cached). discord.py's docs list `message_content` for both events, but the raw event is dispatched without it |

## Pitfalls

Vote events that never arrive and `520003` (editing a poll) are in the SKILL.md pitfalls table.

| Symptom | Cause | Fix |
|---|---|---|
| 400 on send | Question over 300 or answer over 55 characters, more than 10 answers, duration over 768 h, poll together with the V2 flag | Validate before sending |
| `520002` | Poll in an unsupported channel type | Send in a text-capable channel |
| `520004` | Emoji included in the poll cannot be used by the app | Use Unicode, an application emoji, or a guild emoji the bot can use |
| `message.poll` is `null` on other users' messages | No Message Content intent | Enable it, or only track polls the bot created |
