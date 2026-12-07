> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Threads, forum and media channels

Sources: https://docs.discord.com/developers/topics/threads, https://docs.discord.com/developers/resources/channel (thread endpoints, thread metadata, channel flags), https://docs.discord.com/developers/topics/permissions, https://docs.discord.com/developers/topics/opcodes-and-status-codes. Paraphrased; values **as of 2026-12**.

## Types

| Type | ID | Created in | How |
|---|---|---|---|
| `ANNOUNCEMENT_THREAD` | 10 | `GUILD_ANNOUNCEMENT` (5) | from a message |
| `PUBLIC_THREAD` | 11 | `GUILD_TEXT` (0), `GUILD_FORUM` (15), `GUILD_MEDIA` (16) | from a message, without a message, or as a forum/media post |
| `PRIVATE_THREAD` | 12 | `GUILD_TEXT` only | without a message; members must be invited (or have `MANAGE_THREADS`) |

Threads are channel objects. Repurposed fields: `owner_id` = creator, `parent_id` = parent channel. Extra: `thread_metadata { archived, auto_archive_duration, archive_timestamp, locked, invitable?, create_timestamp? }`, `message_count`, `total_message_sent`, `member_count` (approximate, stops at 50).

## Creating

| Endpoint | Notes |
|---|---|
| Start Thread from Message `POST /channels/{channel.id}/messages/{message.id}/threads` | Text → public, announcement → announcement thread. The thread **shares the message's ID**, so one thread per message (`160004` if one exists). Not for forum/media. Params: `name` (1-100), `auto_archive_duration`, `rate_limit_per_user` (0-21600). Fires `THREAD_CREATE` and `MESSAGE_UPDATE` |
| Start Thread without Message `POST /channels/{channel.id}/threads` | Params add `type` and `invitable`. **`type` defaults to `PRIVATE_THREAD`** in the API |
| Start Thread in Forum or Media Channel `POST /channels/{channel.id}/threads` | Creates a public thread **and its first message** in one call: `name`, `auto_archive_duration`, `rate_limit_per_user`, `applied_tags`, and `message { content, embeds, allowed_mentions, components, sticker_ids, attachments, flags }` plus `files[n]`. Needs only `SEND_MESSAGES` (`CREATE_PUBLIC_THREADS` is ignored). The first message has the thread's ID |

`auto_archive_duration` accepts **60, 1440, 4320, 10080** minutes. It now controls how long an inactive thread stays in the channel list; Discord may archive earlier in very busy servers.

Forum/media specifics: messages cannot be posted directly in the parent; `available_tags` on the parent and `applied_tags` (snowflakes) on the thread; the `REQUIRE_TAG` channel flag (`1 << 4`) makes a tag mandatory; the `PINNED` flag (`1 << 1`) pins a post (pinned posts do not auto-archive); `default_thread_rate_limit_per_user` is copied to new threads; the first message and the topic may use headings and lists. `GUILD_MEDIA` is documented as beta.

## Permissions

- Threads inherit permissions from the parent, **except** sending: `SEND_MESSAGES` has no effect in threads; `SEND_MESSAGES_IN_THREADS` is required.
- `CREATE_PUBLIC_THREADS` for public and announcement threads, `CREATE_PRIVATE_THREADS` for private threads.
- `MANAGE_THREADS` for deleting threads, changing `locked` or `rate_limit_per_user`, unarchiving locked threads, removing members from public threads, and acting in locked threads. The creator can change `name`, `archived` and `auto_archive_duration`.

## Archive, lock and activity

- Archived threads are read-only: no edits, reactions, commands or joins. Sending a message unarchives a thread unless it is locked. Error `50083` means you acted on an archived thread.
- Locked threads: without `MANAGE_THREADS`, nobody can send or edit messages or change the title or tags (`160005`).
- Guilds have a cap on active threads (`160006`, and `160007` for announcement threads); archive finished threads.
- Archive or lock with Modify Channel (`PATCH /channels/{thread.id}`) using `archived`, `locked`, `auto_archive_duration`, `applied_tags`, `flags`.

## Members

- Join / leave (self): `PUT` / `DELETE /channels/{thread.id}/thread-members/@me`. Add / remove another user: `PUT` / `DELETE .../thread-members/{user.id}` (thread must not be archived; adding needs the ability to send in the thread).
- List Thread Members requires the **Guild Members** privileged intent; `with_member=true` paginates (`after`, `limit` 1-100) and adds guild member data. A thread holds at most 1000 participants (`30033`).
- Bots are subscribed to active threads automatically on connect. They receive `THREAD_CREATE` when added to a private thread, `THREAD_MEMBERS_UPDATE` when they are added or removed, and `THREAD_LIST_SYNC` when they gain access to a channel. Archived threads are not synced; list them with the archived-thread endpoints.

## Enumerating

- Active threads in a guild: `GET /guilds/{guild.id}/threads/active`.
- Archived public: `GET /channels/{channel.id}/threads/archived/public`; archived private: `.../threads/archived/private` (needs `MANAGE_THREADS`); joined private archived: `GET /channels/{channel.id}/users/@me/threads/archived/private`.

## System messages related to threads

- `THREAD_CREATED` (18) in the parent, with a `message_reference` to the thread, in some creation cases.
- `THREAD_STARTER_MESSAGE` (21): first message of a thread started from a message; only a reference (`referenced_message`) to the source, never content. Not deletable.
- `RECIPIENT_ADD`/`RECIPIENT_REMOVE` when members are added or removed by others; `CHANNEL_NAME_CHANGE` on rename.

## Library mapping

| Task | discord.js 14 | discord.py 2.x |
|---|---|---|
| From a message | `message.startThread({ name, autoArchiveDuration: ThreadAutoArchiveDuration.OneDay })` | `message.create_thread(name=..., auto_archive_duration=1440)` |
| Without a message | `textChannel.threads.create({ name, type: ChannelType.PrivateThread, invitable: false })`. **discord.js defaults to `PublicThread`** when `type` is omitted | `text_channel.create_thread(name=..., type=discord.ChannelType.private_thread, invitable=False)`. **discord.py defaults to private** when `type` is `None` |
| From a message via the channel | `threads.create({ name, startMessage: message })` | `text_channel.create_thread(name=..., message=message)` |
| Forum/media post | `forum.threads.create({ name, message: { content, files }, appliedTags: [tagId] })` returns a `ForumThreadChannel` | `forum.create_thread(name=..., content=..., files=[...], applied_tags=[tag])` returns `ThreadWithMessage(thread, message)` |
| Archive / lock | `thread.setArchived(true)`, `thread.setLocked(true)`, `thread.edit({ ... })` | `thread.edit(archived=True, locked=True)` |
| Members | `thread.members.add(userId)`, `thread.members.remove(userId)`, `thread.join()`, `thread.leave()`, `thread.members.fetch()` | `thread.add_user(user)`, `thread.remove_user(user)`, `thread.join()`, `thread.leave()`, `thread.fetch_members()` |
| Send in a thread | `thread.send(...)` | `thread.send(...)` |
| Archived lists | `channel.threads.fetchArchived({ type: 'public' })`, `guild.channels.fetchActiveThreads()` | `channel.archived_threads(private=False)`, `guild.active_threads()` |
| Events | `Events.ThreadCreate` (`(thread, newlyCreated)`), `ThreadUpdate`, `ThreadDelete`, `ThreadMembersUpdate` | `on_thread_create`, `on_thread_join`, `on_thread_update`, `on_thread_delete`, `on_thread_member_join` |

Webhooks can post into a thread with the `thread_id` query parameter and create forum posts with `thread_name`; see `discord-webhooks-and-events`.
