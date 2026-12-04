# Moderation: AutoMod API and content scanning flags

> Verified: 2026-12-04 against discord-api-docs@0a2391b.

Docs URLs are relative to `https://docs.discord.com/developers/` (append `.md` for markdown). Rule counts per trigger type and metadata limits change: read `resources/auto-moderation` live before quoting them.

## AutoMod API (`resources/auto-moderation`)

- **Permission**: every AutoMod resource requires `MANAGE_GUILD`.
- **Gateway intents**: `AUTO_MODERATION_CONFIGURATION` (`1 << 20`) for rule create/update/delete events; `AUTO_MODERATION_EXECUTION` (`1 << 21`) for action-execution events (`events/gateway#gateway-intents`).
- **Message Content**: the `content` and `matched_content` fields of `AUTO_MODERATION_ACTION_EXECUTION` require the `MESSAGE_CONTENT` intent (`events/gateway-events`).

| Kind | Values |
|---|---|
| Trigger types | `KEYWORD` (1), `SPAM` (3), `KEYWORD_PRESET` (4), `MENTION_SPAM` (5), `MEMBER_PROFILE` (6) |
| Keyword presets | `PROFANITY` (1), `SEXUAL_CONTENT` (2), `SLURS` (3) |
| Event types | `MESSAGE_SEND` (1), `MEMBER_UPDATE` (2) |
| Action types | `BLOCK_MESSAGE` (1), `SEND_ALERT_MESSAGE` (2), `TIMEOUT` (3), `BLOCK_MEMBER_INTERACTION` (4) |

Guidance:
- Configure AutoMod rules instead of reading every message: Discord treats duplicating AutoMod as generally not a compelling reason for the Message Content intent (`gateway/you-might-not-need-a-privileged-intent`).
- Use the execution event (alert channel or Gateway) for logging and escalation beyond what AutoMod actions do.
- Using the AutoMod API can earn the `APPLICATION_AUTO_MODERATION_RULE_CREATE_BADGE` application flag (`resources/application#application-object-application-flags`).

## Content scanning flags (changelog 2026-10-28, as of 2026-12)

| Where | Field | Flags |
|---|---|---|
| Attachments | `flags` | `CONTAINS_EXPLICIT_CONTENT` (`1 << 4`), `CONTAINS_GORE_CONTENT` (`1 << 6`), `CONTAINS_SELF_HARM_CONTENT` (`1 << 7`) |
| Embeds | `flags` | same three values |
| Unfurled media items (components) | `content_scan_metadata` | its own flags (see `components/reference`) |

- Scanning can finish after the message is sent: the flags may be missing at create time and arrive later in a Message Update. Re-check before acting on media (reposting, archiving, mirroring).
- Do not repost flagged media to other channels or outside Discord, especially into spaces that may include minors.

Sources: `resources/message#attachment-object-attachment-flags`, `resources/message#embed-object-embed-flags`, `components/reference#unfurled-media-item`.

## User reports

The Developer Policy expects apps to give users a way to report problems or violations, to review those reports and to act on them, and to make reasonable efforts at user support (Developer Policy, as of 2026-12; see `policy-summary.md`).
