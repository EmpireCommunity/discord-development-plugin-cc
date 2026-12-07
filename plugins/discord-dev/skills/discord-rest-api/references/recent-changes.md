> Verified: 2026-12-06 against discord-api-docs@0a2391b (change-log.mdx, entries from 2025-12 to 2026-11), discord.js@14.28.1 (@discordjs/rest@2.6.3).

# Recent HTTP API changes relevant to REST code (last 12 months, as of 2026-12)

Source: https://docs.discord.com/developers/change-log (filter by the "HTTP API" tag). This is a selection of the entries that affect REST clients, not every HTTP API item (link previews, OAuth2 `iss`, connection deprecations and similar live in other skills). Paraphrased; follow the linked pages for details and re-check the live changelog for anything newer than 2026-11-30.

| Date | Change | Impact on REST code |
|---|---|---|
| 2026-11-16 | **Channel obfuscation is live for all bots** (announced 2026-08-12, breaking). | `GET /guilds/{id}/channels` omits channels the bot lacks View Channel for. Over the Gateway such channels arrive with `name` `"___hidden___"` and the `CHANNEL_OBFUSCATED` flag (`1 << 17`). Interaction payloads are not obfuscated. Detect with the flag, not the name. |
| 2026-10-30 | **Permission lookup endpoints**: Get Guild Member / Role Permissions (`/guilds/{id}/permissions/member/{user_id}`, `/permissions/role/{role_id}`) and Get Channel Member / Role Permissions (`/channels/{id}/permissions/...`, `implicit=false` to skip implicit masking). | Check permissions before acting to avoid 403s (R11) without computing overwrites yourself. Not yet in `discord-api-types` 0.38.62 `Routes`; call by path. |
| 2026-10-29 | New audit log events `CHANNEL_POSITION_UPDATE` (16) and `ROLE_POSITION_UPDATE` (33); **audit log entry merging** documented. | Merged entries keep only the first request's `X-Audit-Log-Reason`. |
| 2026-10-28 | Content-scanning flags on attachments and embeds (`CONTAINS_EXPLICIT_CONTENT`, `CONTAINS_GORE_CONTENT`, `CONTAINS_SELF_HARM_CONTENT`); `content_scan_metadata` on unfurled media items. | Check before reposting media. |
| 2026-09-18 | Invite target-user endpoints (bulk add/delete target users, `target_user_ids` on Create Channel Invite). | Bodies use arrays of snowflake strings. |
| 2026-09-15 | **`shard` query param required** on Get Current User Guilds for apps using large bot sharding (breaking). | Missing `shard` returns 400; iterate `0..max_concurrency-1`. |
| 2026-09-03 | **Default upload limit raised from 10 MiB to 20 MiB** for users, bots, webhooks and interaction responses. | Use the interaction's `attachment_size_limit` when present. |
| 2026-08-27 | `PRUNE_REQUIRES_ADMIN` guild feature: prune endpoints then require Administrator. | Expect 50013 on prune in such guilds. |
| 2026-08-05 | Channel `application_id` is nullable. | Handle `null`. |
| 2026-06-24 | Attachment `description` and `is_spoiler` editable on message edit; `is_spoiler` replaces the `SPOILER_` filename prefix for new code. | Attachment request object documented separately. |
| 2026-05-07 | Application object `flags_new`: string-serialized, includes bits above 30. | Parse as BigInt; keep sending `flags` in requests. |
| 2026-05-05 | `premium_type` on the user object returns 0 unless the app has the `identify.premium` scope (partner-only). | Do not infer Nitro from it. |
| 2026-04-14 | Forwarding a message requires being able to read its content; otherwise error **160014**. | Handle the new code. |
| 2026-03-19 | **Search Guild Messages** documented (`GET /guilds/{id}/messages/search`); new error **110000** returned with HTTP **202** and `retry_after` while the guild is not indexed. | Retry after `retry_after`; do not paginate by result count. |
| 2026-02-23 (announced 2025-11-24) | Permission splits enforced: `PIN_MESSAGES` for pinning, `CREATE_GUILD_EXPRESSIONS` for creating emoji and stickers, `CREATE_EVENTS` for creating scheduled events. | Old permissions alone now give 50013 on those routes. |
| 2026-02-05 | Community invites: Get Target Users CSV has a fixed `user_id` header; Get Channel Invites returns partial roles (breaking). | Update parsers. |
| 2026-01-13 | Create Channel Invite accepts `target_users_file` (multipart CSV) and `role_ids`. | Multipart upload with a non-image file. |
| 2025-12-09 | Get Guild Role Member Counts endpoint. | Avoid listing all members to count roles. |

Library side: `@discordjs/rest` 2.6.3 (2026-07-19) lets `makeURLSearchParams` serialize arrays (repeated keys by default), matching the API's array query-string rule.
