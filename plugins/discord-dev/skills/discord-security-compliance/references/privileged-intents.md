# Privileged intents: need, alternatives, review

> Verified: 2026-12-04 against discord-api-docs@0a2391b.

Docs URLs are relative to `https://docs.discord.com/developers/` (append `.md` for markdown). The review rules changed on 2026-06-10; re-check `gateway/getting-started-with-privileged-intent-review` and the changelog before quoting thresholds (as of 2026-12). This file covers whether to request an intent and how review works. Intent bits, event lists, library wiring (`GatewayIntentBits` in discord.js, `discord.Intents` in discord.py) and 4014 troubleshooting live in the `discord-gateway` skill.

## The three privileged intents, in one line each

- **`GUILD_MEMBERS`**: member join/update/remove events and full member lists (Gateway request or List Guild Members).
- **`GUILD_PRESENCES`**: presence updates (status, activities, client platform).
- **`MESSAGE_CONTENT`**: the `content`, `embeds`, `attachments`, `components` and `poll` fields of messages, across Gateway and REST.

Privileged intents also gate some HTTP endpoints, independently of what is passed when identifying (`events/gateway#http-restrictions`).

### Message content available without the intent

- Messages the app sends.
- DMs with the app.
- Messages that mention the app.
- The target message of a message context-menu command (`events/gateway#message-content-intent`).
- Replies to the app's regular (non-interaction) messages when the user keeps "ping on reply" on; not replies to slash-command responses (`gateway/you-might-not-need-a-privileged-intent`).

If a feature can work within these exceptions, do not request the intent.

## Alternatives to try first

| Instead of | Use |
|---|---|
| Prefix commands with Message Content | Slash commands (typed options, autocomplete), message context-menu commands (receive the target message with content), components, modals |
| Moderation by reading all messages | AutoMod rules via the API (see `moderation.md`); duplicating AutoMod is generally not a compelling case for the intent |
| Caching the whole member list | Get Guild Member by ID, Search Guild Members (prefix), the member object in interaction payloads, Get User |
| Presences for "user info" commands | Get User profile data; `approximate_presence_count` on the guild; the bot's own presence never needs the intent |

Source: `gateway/you-might-not-need-a-privileged-intent`.

## Thresholds and process (as of 2026-12)

- **Below 10,000 unique users** who can see the app across its servers: self-enable on the Bot page only the intents a feature needs.
- **At 10,000 unique users** with any privileged intent enabled (or when trying to enable one): a portal notice (plus system DM and/or email) starts a **90-day** window to apply. Missing it removes access; applying later is still possible.
- **Annual reapplication** for apps that were granted access, with a 90-day window after each notice.
- **During review** the app keeps the requested intents and may keep growing.
- **Verification is separate**: App Verification and intent review were split on 2026-06-10.
- **API**: only the three `GATEWAY_*_LIMITED` application flags (`GATEWAY_PRESENCE_LIMITED`, `GATEWAY_GUILD_MEMBERS_LIMITED`, `GATEWAY_MESSAGE_CONTENT_LIMITED`) can be updated through `PATCH /applications/@me` (`resources/application#edit-current-application`). Everything else about intent access is portal-only.

Stale wording in the docs (confirm live before relying on either):
- The application-flags table still describes the non-limited flags with a "100 or more servers" rule (`resources/application#application-object-application-flags`).
- The Message Content section of `events/gateway` still says to apply for the intent after the app is verified, which predates the 2026-06-10 split of verification and intent review.

Trust the review guide and the 2026-06-10 changelog entry ("Changes to Privileged Intent Access for Discord Apps").

## Writing a review submission

- One concrete use case per intent: the feature, the data, and why interactions cannot replace it ("scans messages for phishing links and known scam patterns", not "needs message content").
- Request only intents that can be justified; extra requests weaken the submission.
- Describe data handling: stored or processed in memory, retention period, security measures, deletion.
- Include evidence (screenshots or video) of the feature.
- Keep a record of use cases so annual reapplication is quick.
- If denied: re-evaluate alternatives; resubmit with specifics and evidence, or migrate the feature.

## Enabling correctly

The portal toggle and the intents requested in code must match, and changes apply only on a new Gateway connection (restart after changing the portal). A mismatch disconnects with close code 4014; diagnose it with the `discord-gateway` skill.

## Symptoms

| Symptom | Cause | Fix |
|---|---|---|
| Prefix commands stopped; `content` is empty | No Message Content intent | Slash commands, or justify and enable the intent |
| Welcome messages stopped | No Guild Members intent, or access removed after the 90-day window | Self-enable (below threshold) or apply |
| Toggle locked in the portal | App is at or above 10,000 unique users | Apply for access |
| Custom status missing in presences | Profile privacy / age assurance (changelog 2026-09-17, 2026-09-22) | Treat custom status as optional |
