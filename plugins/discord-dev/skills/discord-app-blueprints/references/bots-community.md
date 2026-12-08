> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord-examples (pronoun-bot@37cfe95 MIT, linked-roles-sample@c077b2e no license, airhornbot@2424119 no license), discord.js@14.28.1, discord.py@2.8.0a (65232c3), Redis docs (redis.io, read 2026-12-07).

# Blueprints: community bots (moderation, tickets, roles, leveling)

Docs paths are relative to `https://docs.discord.com/developers/` (append `.md` for markdown). "R#" are the rules in the `discord-app-architecture` skill (`references/rules.md`). Limits marked "as of 2026-12" are volatile: re-check the live page (R17). Example repos are described, not copied.

## Moderation and AutoMod

### When to use

A server wants rules enforced, consistent mod actions, a case history and appeals. **Configure native AutoMod first** (it runs inside Discord, blocks before the message posts, needs no message reading); the bot adds what AutoMod cannot: case numbers, escalation (strikes → timeout → ban), timed bans, reports and appeals.

### App type and install

Guild install only: commands with `integration_types [GUILD_INSTALL]`, `contexts [GUILD]` and `default_member_permissions` (for example `MODERATE_MEMBERS` on `/timeout`) so only mods see them (`discord-oauth2-permissions`, command permissions). **Gateway bot**, because logging depends on events. An HTTP-only app can run the commands but sees no audit-log or AutoMod events.

### Intents

- `GUILDS`; `GUILD_MODERATION` (delivers `GUILD_AUDIT_LOG_ENTRY_CREATE`, `GUILD_BAN_ADD/REMOVE`); `AUTO_MODERATION_EXECUTION` (rule hits). `AUTO_MODERATION_CONFIGURATION` only to mirror rule edits.
- **Privileged, avoid:** `MESSAGE_CONTENT` is needed only for the `content`/`matched_content` fields of AutoMod execution events; use the `SEND_ALERT_MESSAGE` action to a mod channel instead. `GUILD_MEMBERS` only for join/leave logs. Duplicating AutoMod is not a strong case for Message Content (R2, R4).

### Permissions and scopes

`bot` + `applications.commands`. `MANAGE_GUILD` (all AutoMod endpoints), `MODERATE_MEMBERS` (timeouts, and AutoMod `TIMEOUT` actions), `KICK_MEMBERS`, `BAN_MEMBERS` (Bulk Guild Ban also needs `MANAGE_GUILD`), `VIEW_AUDIT_LOG` (the audit-log event is sent only to bots with it), `MANAGE_MESSAGES` for purge, `SEND_MESSAGES`/`EMBED_LINKS` in the log channel. Never `ADMINISTRATOR` (R3). Kick, ban, manage-guild and similar starred permissions require the app owner's account to use 2FA in servers with server-wide 2FA.

### Architecture

```
mod ─/ban─▶ handler ─▶ checks (invoker perms, app_permissions, hierarchy) ─▶ REST + X-Audit-Log-Reason
any actor (client, other bots, you) ─▶ audit log ─GUILD_AUDIT_LOG_ENTRY_CREATE─▶ case logger ─▶ DB ─▶ #mod-log
AutoMod (native rules) ─AUTO_MODERATION_ACTION_EXECUTION─▶ strike counter ─▶ escalation
scheduler (single leader) ─▶ due timed bans ─▶ REST unban
```
- **Log from the audit-log event, not from your command handler**, so actions taken in the client or by other bots are recorded too. Entries carry the actor (`user_id`) and `reason`; for your own actions the actor is your app, so keep the human moderator in your case row (and in the reason, 1-512 chars).
- Audit entries are kept only 45 days: your `cases` table is the long-term history (bounded by your retention policy, R14).
- Library hooks: discord.js `Events.GuildAuditLogEntryCreate`, `Events.AutoModerationActionExecution`, `guild.autoModerationRules.create()`, `member.timeout(ms, reason)`, `guild.members.ban(user, { reason, deleteMessageSeconds })`; discord.py `on_audit_log_entry_create`, `on_automod_action`, `guild.create_automod_rule()`, `member.timeout(until, reason=)`, `guild.ban(user, reason=, delete_message_seconds=)`.

### Data model

```
guild_settings(guild_id PK, log_channel_id, appeal_channel_id, strike_policy JSON)
cases(guild_id, case_no, action, target_id, moderator_id, reason, created_at, expires_at NULL,
      audit_entry_id UNIQUE NULL, status)              PK(guild_id, case_no)
scheduled_actions(id, guild_id, kind 'unban'|'untimeout-note', target_id, run_at)  INDEX(run_at)
```

### Interaction design

- `/warn`, `/timeout user duration reason`, `/kick`, `/ban user reason [delete_messages] [duration]`, `/case view|reason`, `/automod setup` (creates native rules from a preset; edits instead of duplicating).
- Message command **Report message** → modal (reason) → mod queue post with `mod:v1:act:<caseId>:<timeout|dismiss>`. The target message's content is included for message commands even without Message Content.
- Destructive actions: ephemeral confirm button `mod:v1:confirm:<action>:<targetId>`; defer before REST (R5).
- Appeals: a separate appeal server or a "Sign in with Discord" form (banned users cannot use your commands in the server they are banned from); review buttons `appeal:v1:review:<appealId>:<accept|deny>`.

### Scaling path

One process + SQLite → Postgres when several shards/processes write → scheduler as **one** process (or one leader shard) so timed unbans do not run twice; make case creation idempotent on `audit_entry_id`. Sharding and caches: `discord-deploy-and-scale`, `discord-gateway`.

### Pitfalls

- Hierarchy: a bot can only kick, ban or change nicknames of members whose highest role is below its own; enforce the **invoker's** hierarchy yourself (mods must not ban someone above them). Catch 50013 (R11).
- Timeouts: max 28 days ahead; returns 403 for admins and the owner. AutoMod `TIMEOUT` max 2,419,200 s and only on `KEYWORD`/`MENTION_SPAM` rules. Ban message deletion max 604,800 s. Bulk ban max 200 users.
- AutoMod caps per guild (as of 2026-12: `KEYWORD` 6, other trigger types 1); `exempt_roles` max 20, `exempt_channels` max 50; regex is Rust flavor. List existing rules before creating.
- Discord has no timed bans: persist `run_at` and resume the scheduler after restarts.
- Channel obfuscation (live for all bots since 2026-11-16): a log channel the bot cannot view arrives named `___hidden___`; detect the `CHANNEL_OBFUSCATED` flag and tell admins to grant access.

### Policy and safety risks

Cases are personal data: document retention and deletion (R14). Cross-server "global ban lists" share user data between servers and can amount to profiling (Developer Policy): treat as high risk. Age assurance (2026-09-22) hides custom status behind private profiles, so status-based rules miss users. Media checks: use the content-scanning flags (`discord-security-compliance`, moderation reference). Offer a report path (Developer Policy).

### Start from

`bot-discordjs-ts` or `bot-discordpy`.

### Sources

`resources/auto-moderation`, `resources/audit-log`, `events/gateway#list-of-intents`, `events/gateway-events` (Guild Audit Log Entry Create, Auto Moderation Action Execution), `resources/guild` (Modify Guild Member, Create Guild Ban, Bulk Guild Ban), `topics/permissions#permission-hierarchy`, `topics/oauth2#two-factor-authentication-requirement`, `change-log` (2026-09-22 age assurance, 2026-11-16 channel obfuscation).

## Tickets and support

### When to use

Members open private conversations with staff (support, reports, applications) from a panel, with intake questions, claim/close, and optional transcripts.

### App type and install

Guild install, `contexts [GUILD]`. Everything is button-driven, so an **HTTP-only app** works, transcripts included: it can read the thread over REST with the bot token at close time (Message Content must be enabled, because privileged intents also gate the HTTP API). Use a **Gateway bot** when you need thread events or inactivity auto-close.

### Intents

`GUILDS` (delivers `THREAD_CREATE/UPDATE/DELETE` and channel events). **Privileged:** `MESSAGE_CONTENT` only for transcripts, because without it message `content`, `embeds` and `attachments` come back empty over REST too (except messages that mention the app). No transcripts → no privileged intents.

### Permissions and scopes

Private threads (recommended): `VIEW_CHANNEL`, `SEND_MESSAGES` (panel), `CREATE_PRIVATE_THREADS`, `SEND_MESSAGES_IN_THREADS` (plain `SEND_MESSAGES` has no effect in threads), `MANAGE_THREADS` (lock/archive; also lets its holders see every private thread; 2FA-gated like other starred permissions), `READ_MESSAGE_HISTORY` and `ATTACH_FILES` for transcripts. Channel-per-ticket adds `MANAGE_CHANNELS` + `MANAGE_ROLES` (elevated, 2FA-gated): avoid unless needed.

| Option | Pros | Cons |
|---|---|---|
| Private thread (type 12) under one `GUILD_TEXT` channel | No channel limit (threads do not count), cheap, staff see all via `MANAGE_THREADS` on that channel | Guild cap on **active** threads; private threads only in `GUILD_TEXT` parents |
| Channel per ticket with overwrites | Full per-ticket permissions, survives archiving | Counts toward the guild channel limit, needs elevated permissions |

### Architecture

```
panel button ─▶ MODAL (initial response) ─▶ submit: defer ephemeral
  ─▶ Start Thread without Message (type 12, invitable:false) ─▶ PUT thread-members/<opener>
  ─▶ post intake summary + [Claim][Close] (allowed_mentions: staff role only, R8)
close ─▶ confirm ─▶ lock + archive ─▶ (transcript job ─▶ log channel / storage) ─▶ delete_after timer
```
Staff access: give the staff role `MANAGE_THREADS` on the tickets channel only, or add on-duty staff with `PUT /channels/{thread}/thread-members/{user}` (one call each; rate limits apply, R7).

### Data model

```
ticket_settings(guild_id PK, parent_channel_id, staff_role_ids, log_channel_id, topics JSON, retention_days)
tickets(id PK, guild_id, thread_id UNIQUE, opener_id, topic, status open|claimed|closed,
        claimed_by, created_at, closed_at, transcript_ref, delete_after)
partial unique index (guild_id, opener_id) WHERE status <> 'closed'   -- one open ticket per member
```

### Interaction design

`/ticket panel` (`default_member_permissions` = `MANAGE_GUILD`) posts a persistent panel. IDs (R12): `ticket:v1:open:<topicKey>`, modal `ticket:v1:intake:<topicKey>`, `ticket:v1:claim:<ticketId>`, `ticket:v1:close:<ticketId>`, `ticket:v1:close-ok:<ticketId>`. Modals hold 1-5 top-level components; Text Inputs and selects go inside a Label (Action Row text inputs are deprecated); a File Upload component exists for modals (`discord-components`). A modal must be the first response, so never defer before opening it.

### Scaling path

Write volume is tiny: one process (or one Worker + KV/D1) serves many guilds. Grow by moving transcripts to object storage and generating them in a background queue; archive closed tickets promptly to stay under the active-thread cap.

### Pitfalls

- You cannot add members to an archived thread; unarchive first. Threads auto-hide after `auto_archive_duration` (60, 1440, 4320 or 10080 minutes) and busy servers archive sooner.
- Thread `member_count` stops at 50; keep your own participant list if needed.
- Set `type` explicitly when starting a thread without a message (it defaults to private today but will become required).
- Panels die on restart if you use in-memory collectors: route by `custom_id` (R12).

### Policy and safety risks

Transcripts store other users' messages: justify Message Content in review, state retention in the privacy policy, delete on schedule and on request, restrict who can read them, never use them for AI training without Discord's permission (R14). Reports of harassment are sensitive: limit staff access.

### Start from

`http-interactions-worker`, or `bot-discordjs-ts` / `bot-discordpy` when you need thread events or inactivity auto-close.

### Sources

`topics/threads`, `resources/channel` (Start Thread without Message, Add Thread Member, channel types), `topics/permissions`, `events/gateway#message-content-intent`, `components/reference` (Label, Text Input, File Upload), `interactions/receiving-and-responding#interaction-response-object-interaction-callback-type`.

## Roles and onboarding

### When to use

Members pick roles (pronouns, regions, pings, games). Decide first whether a bot is needed: **native Onboarding** prompts assign roles and channels at join and later in "Channels & Roles" with no app at all; **Linked Roles** grant roles from verified external data (`discord-oauth2-permissions`, linked roles). Build a bot for exclusive groups, prerequisites, nickname-based display, or cross-feature logic.

### App type and install

Guild install, `contexts [GUILD]`. **HTTP-only is enough**: the interaction carries `member.roles` and computed `permissions`, and roles are changed over REST. This is how Discord's **pronoun-bot** works (MIT): a Cloudflare Worker (`src/index.ts`) with KV storage, routing components by the prefix of `custom_id` (`pronouns:<key>[:multi]`, `multi-prompt`) and commands by name.

### Intents

None for HTTP. A Gateway variant needs only `GUILDS`. **Privileged:** auto-role on join needs `GUILD_MEMBERS`; a required Onboarding prompt whose options carry `role_ids` assigns roles at join with no bot at all.

### Permissions and scopes

`MANAGE_ROLES` (Add/Remove Guild Member Role), `MANAGE_NICKNAMES` only for a nickname mode, `SEND_MESSAGES` for panels. pronoun-bot's README admits it asks for `ADMINISTRATOR` and should not: do not copy that (R3). `PUT /guilds/{id}/onboarding` (if you manage Onboarding) needs `MANAGE_GUILD` + `MANAGE_ROLES`.

### Architecture

```
/roles panel ─▶ message with buttons or a string select (options = configured roles)
click ─▶ verify ─▶ load guild config ─▶ diff wanted vs member.roles ─▶ PUT/DELETE member role (reason)
                                                                   └▶ ephemeral "updated" reply
```
pronoun-bot patterns worth reusing: defer + `ctx.waitUntil` for slow setup work (`src/commands/prompt.ts`); roles created on demand and stored per guild (`src/role-store.ts`, KV keys `roles:<guild>:<key>`); a config object with defaults (`src/guild-config-store.ts`: roles vs nicknames, owner-only config); a per-user rate limit in KV (`src/index.ts`, about 8 calls per 15 s); a 5-minute per-member role cache (`src/user-role-cache.ts`) consulted before the payload's roles, which keeps rapid consecutive clicks consistent; a clear message when role hierarchy blocks assignment (`src/setters.ts`).

### Data model

```
role_menus(guild_id, menu_id, channel_id, message_id, mode single|multi, max_choices)
role_options(guild_id, menu_id, key, role_id, label, emoji, requires_role_id NULL)  PK(guild_id, menu_id, key)
```

### Interaction design

Buttons for ≤ 5-10 toggles; a **string select** (max 25 options, `min_values`/`max_values` up to 25) for larger sets. IDs: `roles:v1:toggle:<menuId>:<key>`, `roles:v1:select:<menuId>`. Never use a **role select** for self-assignment: it lets users pick any role in the server. Re-check at click time that each role still exists, is below the bot's top role and is not managed.

Emoji **reaction roles** (react to a message to get a role) still work but cost more: a Gateway bot with the `GUILD_MESSAGE_REACTIONS` intent (not privileged, `events/gateway#list-of-intents`), handlers for both reaction add and remove, and handling of messages that are not cached after a restart (discord.js `Partials.Message` and `Partials.Reaction`; discord.py `on_raw_reaction_add` / `on_raw_reaction_remove`, which fire regardless of the message cache). There is no ephemeral confirmation and no feedback when the grant fails. When migrating such a bot, keep the reaction listener for old panels and post new panels with buttons or a select.

### Scaling path

Stateless HTTP scales on its own; store config in KV/D1 or Postgres. Mass role changes (backfills) go through a queue to respect per-route limits (R7).

### Pitfalls

The bot can only grant roles below its highest role (hierarchy); a role select exposes every role; stale panels after a role is deleted (validate and say so); payload `member.roles` reflects the moment of the click.

### Policy and safety risks

Pronoun, identity or region roles are sensitive: do not export or profile them (R14). Do not let self-roles grant permissions (only cosmetic/ping roles).

### Start from

`http-interactions-worker`; `bot-discordjs-ts` / `bot-discordpy` if you also need events. Linked Roles: none, start from `discord-oauth2-permissions` and Discord's linked-roles-sample structure (no license: study only).

### Sources

`resources/guild` (Guild Onboarding Object, Modify Guild Onboarding, Add Guild Member Role), `topics/permissions#permission-hierarchy`, `components/reference#string-select`, `resources/application-role-connection-metadata`, `tutorials/configuring-app-metadata-for-linked-roles`; pronoun-bot `src/**`.

## Leveling and economy

### When to use

XP for activity, level roles, leaderboards, virtual currency for games inside the server.

### App type and install

Guild install, **Gateway bot** (message XP needs `MESSAGE_CREATE`). Declare every command with `contexts [GUILD]`; leave `/rank` and `/leaderboard` without `default_member_permissions` so every member can use them, and restrict the admin commands.

### Intents

`GUILDS` + `GUILD_MESSAGES` (delivers `MESSAGE_CREATE`; not privileged). **Counting messages does not need `MESSAGE_CONTENT`**: the event still carries `author`, `member`, `channel_id`, `guild_id` and `webhook_id`; only `content`, `embeds`, `attachments`, `components` and `poll` are emptied. XP rules based on text (length, words) would need the privileged intent: avoid them. Voice XP adds `GUILD_VOICE_STATES`.

### Permissions and scopes

`bot` + `applications.commands`; `MANAGE_ROLES` only for level roles (hierarchy applies).

### Architecture

```
MESSAGE_CREATE ─▶ skip bots/webhooks/DMs ─▶ atomic "award if cooldown passed" ─▶ level up? ─▶ role + notice
/leaderboard ─▶ read top N from the SQL index ─▶ render mentions with allowed_mentions parse: [] (R8)
```
Atomic award in one statement, for example `INSERT … ON CONFLICT (guild_id,user_id) DO UPDATE SET xp = xp + :n, last_award = now() WHERE levels.last_award < now() - interval '60 seconds'`. airhornbot does the same kind of counter with upsert-increment, serialized through a single-concurrency in-process queue (`bot/src/utils/QueueHandler.ts`).

### Data model

```
levels(guild_id, user_id, xp BIGINT, level INT, last_award TIMESTAMP)  PK(guild_id,user_id)
       INDEX(guild_id, xp DESC)
level_roles(guild_id, level, role_id)        wallets(guild_id, user_id, balance BIGINT CHECK (balance >= 0))
ledger(id, guild_id, user_id, delta, reason, created_at)    -- economy: append-only, transfer = one DB transaction
```

### Interaction design

`/rank [user]`, `/leaderboard [page]` with `lb:v1:page:<n>` buttons, `/levels config` (`MANAGE_GUILD`). Level-up notices in a configured channel or none; never DM by default. Optional: expose the level as a **Linked Roles** metadata field so admins set role thresholds natively; that requires each user to connect once and you to store and refresh their OAuth2 tokens (linked-roles-sample keeps them in an in-memory map: demo only).

### Scaling path

The database is enough at every stage; no cache server is required.
1. SQLite (one process) → Postgres when you add processes or need concurrent writers.
2. High message rates: a guild's events always reach one shard, so the process that owns the guild is the only writer for its members. Buffer awards in memory per `(guild_id, user_id)` (the cooldown check stays in memory too) and flush them every few seconds in one batched upsert (`INSERT … VALUES (…), (…) ON CONFLICT … DO UPDATE SET xp = levels.xp + EXCLUDED.xp`). A crash loses at most one flush window of XP, which is acceptable for XP but not for currency.
3. Leaderboards: the `(guild_id, xp DESC)` index answers top N directly; cache each page for a minute instead of recomputing it per click.
4. Only if a profiler shows the database is the bottleneck after batching, add an in-memory store shared by the processes (for example a sorted set with `ZINCRBY` in Redis or a compatible server; check its license, Redis Open Source 8+ is RSALv2, SSPLv1 or AGPLv3 per redis.io/legal/licenses) and keep SQL as the source of truth.

Economy balances never go through a buffer or a cache: every change is one SQL transaction (debit, credit, ledger row). Shard events and keep one writer per key (`discord-deploy-and-scale`, scaling reference).

### Pitfalls

Read-modify-write races lose XP; use atomic updates. Leaderboards with display names need member data: store only IDs and render mentions. Purge a guild's rows when the bot is removed (`GUILD_DELETE` **without** `unavailable: true`; with it, the event only means an outage) and on user deletion requests.

### Policy and safety risks

Selling currency, boosts or perks: use Premium Apps (consumable or subscription SKUs) per the Developer Policy's monetization terms (`discord-monetization`). The docs' `policies/*` pages only redirect to the Help Center: read the live Developer Policy (it forbids illegal gambling) and the Monetization Terms (https://support.discord.com/hc/articles/5330075836311) before any real-money value, cash-out, or chance-based paid items; recommend legal review. Betting, casino-style games and loot boxes with virtual currency: see `virtual-economy.md`. No fake engagement: XP must not reward spam bots.

### Start from

`bot-discordjs-ts` or `bot-discordpy`.

### Sources

`events/gateway#list-of-intents`, `events/gateway#message-content-intent`, `events/gateway-events#message-create`, `resources/application-role-connection-metadata`, `monetization/implementing-one-time-purchases`, `resources/sku`; airhornbot `bot/src/utils/QueueHandler.ts`; https://redis.io/docs/latest/commands/zincrby/.
