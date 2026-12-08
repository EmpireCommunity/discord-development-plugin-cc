---
name: discord-security-compliance
description: Use for Discord secrets, security and policy, such as "bot token leaked" or pushed to GitHub, a leaked webhook URL, 401 or close code 4004, "where do I store my token", "audit my bot", privileged intent review ("Message Content intent denied"), and whether something is allowed under the Developer Policy or Terms (privacy, data deletion, AI training on messages, age assurance, self-bots, mass DMs, scraping), plus dependency supply chain ("is this npm/PyPI package safe", lockfiles, install scripts) and MCP servers or LLM features that touch Discord ("Discord MCP server", "AI chatbot reading messages", prompt injection).
---

# Discord security and compliance

Use this skill to keep a Discord app's credentials safe, verify what talks to it, request the least access it needs, and stay inside Discord's Developer Policy and Developer Terms. It complements the development rules R1..R19 defined in the `discord-app-architecture` skill; cite those rule IDs in findings.

Policy, thresholds and flags change. Before quoting a number, flag or policy clause, fetch the live source:
- Append `.md` to any docs URL to get the current page as markdown, for example `https://docs.discord.com/developers/gateway/getting-started-with-privileged-intent-review.md`.
- `https://docs.discord.com/llms.txt` indexes every docs page.
- Check the changelog (`https://docs.discord.com/developers/change-log.md`) for entries newer than this skill's 2026-12-04 verification date; use the plugin's `discord` MCP docs tools when available.

Present policy material as a paraphrased summary with links, never as legal advice.

## 1. Mental model: four things to protect

| Surface | Asset or risk | Primary control | Rules |
|---|---|---|---|
| Credentials | Bot token, OAuth2 client secret, user access/refresh tokens, incoming-webhook URLs | Environment/secret store, never in code, logs or clients; reset on exposure | R1 |
| Inbound requests | Interactions endpoint, Webhook Events endpoint, OAuth2 redirect | Ed25519 signature check on every request; `state` (+ PKCE, `iss`) on OAuth2 | R9, R19 |
| Access scope | Intents, bot permissions, OAuth2 scopes, install contexts | Least privilege; runtime permission checks | R2, R3, R11, R18 |
| User data and platform | Message content, member data, presences; Discord's rules | Minimize, disclose, delete; no self-bots, spam, scraping, AI training on message content | R13, R14 |

## 2. Secrets lifecycle

1. **Obtain**: the bot token appears once after "Reset Token" on the Bot page; the client secret is on the OAuth2 page. Paste straight into `.env` or a secret manager.
2. **Store**: `.env` (git-ignored) locally; the platform's secret store in production (Cloudflare `wrangler secret put`, cloud secret managers, CI encrypted secrets). Commit only `.env.example` with empty values (`DISCORD_TOKEN=`). Stores that mount files (Docker/Kubernetes secrets, systemd credentials) work through `DISCORD_TOKEN_FILE`, which the plugin's Node and Python bot templates read.
3. **Use**: read from the environment at startup (`process.env.DISCORD_TOKEN` in discord.js, `os.environ["DISCORD_TOKEN"]` in discord.py); fail fast if missing; never log request headers, client options or env dumps; never ship a bot token or client secret to browsers, Activities or game clients (exchange OAuth2 codes on a backend).
4. **Scope**: use separate dev and prod applications so a leaked dev token cannot touch production guilds. Limit who can read secrets or reset tokens with Team roles ([teams](https://docs.discord.com/developers/topics/teams)).
5. **Rotate**: reset in the portal on any suspicion of exposure, when someone with access leaves, and after incidents. Treat the old token as revoked from that moment and deploy the new one right away.
6. **Dependencies and agents**: every package and MCP server in the process can read the token: exact package names, frozen lockfile installs, no secrets during install (`references/supply-chain.md`); no user-token MCP servers, dev tokens for agent sessions (`references/mcp-and-ai-agents.md`).
7. **On leak**: follow the playbook in `references/secrets-and-tokens.md` (reset first, then clean history, audit damage, notify if user data was exposed). For a leaked incoming-webhook URL, delete the webhook and create a new one.

GitHub secret scanning lists Discord bot tokens (`discord_bot_token`) as a partner pattern with push protection (GitHub's supported-patterns page, as of 2026-12). Do not rely on it: assume any committed token is compromised and reset it.

## 3. Verify everything that calls the app

- **HTTP interactions and Webhook Events**: verify `X-Signature-Ed25519` over `X-Signature-Timestamp` + the raw body with the app's Public Key on every request; return 401 on failure; answer PING. Discord sends intentionally bad signatures to test endpoints and removes the URL if they are accepted ([interactions overview](https://docs.discord.com/developers/interactions/overview), [webhook events](https://docs.discord.com/developers/events/webhook-events)). Implementation: the `discord-interactions` skill.
- **OAuth2 redirects**: generate an unguessable `state` per authorization request, bind it to the user's session, reject callbacks whose `state` does not match; use the authorization code grant with PKCE; keep the client secret server-side; avoid the implicit grant outside prototypes. Redirects include `iss=https://discord.com` (changelog 2026-10-14); when the app supports more than one OAuth2 provider, reject responses whose `iss` does not match Discord's issuer before exchanging the code ([oauth2](https://docs.discord.com/developers/topics/oauth2)).
- **Payload contents**: interaction payloads are authentic only after verification (HTTP) or because they arrived on the authenticated Gateway session. Still validate option values, `custom_id` contents, modal fields and attachment types: users control them.
- **Outbound content**: set restrictive `allowed_mentions` for anything containing user text (R8).

## 4. Least privilege

- **Intents**: request only what the code uses. Message Content, Guild Members and Guild Presences are privileged. Work through `references/privileged-intents.md` before enabling any of them; wiring lives in the `discord-gateway` skill.
- **Permissions**: compute the minimal bitfield for the install link; never use `ADMINISTRATOR` as a shortcut; prefer channel overwrites over broad role permissions. Bots with elevated permissions require the owner to have 2FA when added to guilds with server-wide 2FA ([oauth2: two-factor requirement](https://docs.discord.com/developers/topics/oauth2#two-factor-authentication-requirement)).
- **Scopes**: `applications.commands` alone for user-installed apps; add `bot` only when a bot member is needed; OAuth2 web apps request only the user scopes they use.
- **Runtime**: check permissions before acting and handle 50013/50001 (R11).
- **Channel obfuscation** (live for all bots since the 2026-11-16 changelog entry, announced 2026-08-12): channels the bot cannot view still arrive over the Gateway, but with redacted fields and the `CHANNEL_OBFUSCATED` flag (`1 << 17`); only `GET /guilds/{guild.id}/channels` omits them. Do not build features that depend on seeing channels the bot lacks `VIEW_CHANNEL` for ([channel: obfuscated channels](https://docs.discord.com/developers/resources/channel#channel-object-obfuscated-channels); details in `discord-gateway`).

## 5. Data handling obligations (summary)

Paraphrased from the Developer Policy and Developer Terms of Service (both effective 2024-07-08, as of 2026-12). Full summary with links: `references/policy-summary.md`.

- Use API data only for the app's stated functionality; improvements only with aggregated or de-identified data.
- Maintain a privacy policy that says what is collected, how it is used and shared, and how users request deletion; link it in the Developer Portal and make it easy to reach from the app.
- Delete data when no longer needed, when the user or Discord asks, when the app stops operating, or when law requires; give users an easy way to modify or delete their data (GDPR-style requests included).
- Do not sell, license or share API data with data brokers or ad networks; do not profile users or infer sensitive traits; do not re-identify or reverse-engineer data.
- Do not scrape Discord; do not use message content to train AI/ML models (including LLMs) without Discord's express permission. Processing a user's own request with an LLM, without retaining data for training, is the safe pattern.
- Secure data with commercially reasonable safeguards, including encryption at rest; promptly notify Discord and affected users of unauthorized access.
- Keep credentials confidential; do not embed them in open-source projects.

## 6. Verification, review and growth thresholds (as of 2026-12)

- **App Verification**: needed for an app to grow past 100 servers; the team owner verifies identity through Stripe from the App Verification tab ([help center](https://support-dev.discord.com/hc/en-us/articles/23926564536471)).
- **Privileged intent review**: separate from verification since 2026-06-10. Below 10,000 unique users who can see the app, self-enable only the intents a feature needs. At 10,000 unique users, apply with specific use cases within 90 days of the notice; access is re-reviewed yearly; the app keeps working and growing during review. Details: `references/privileged-intents.md`.
- **App Review under the Terms**: Discord may require review for certain APIs, data or usage thresholds, and expects re-review before materially changing functionality or data collection.

## 7. Age assurance (changelog 2026-09-22, as of 2026-12)

Existing apps keep working; handle these runtime effects:
- **Bots**: custom status may be missing from presences for users with private profiles (see also changelog 2026-09-17). Treat it as optional.
- **Activities**: age-restricted Activities may ask users to confirm their age group, and launches can be blocked; handle a failed launch gracefully and read the [age assurance help-center article](https://support-dev.discord.com/hc/en-us/articles/38338398970263) for current error details.
- **Commerce**: parent-set spending limits may stop some purchases; grant entitlements only after a confirmed successful purchase.
- **Social SDK**: DMs may be filtered to Message Requests more often.

The Developer Policy also forbids targeting users under 13 (or the local minimum age) and requires labeling adult content.

## 8. Prohibited behavior: refuse and redirect

Refuse to build these, explain why briefly, and offer the compliant alternative:

| Request | Why not | Offer instead |
|---|---|---|
| Self-bot, "user token" client, automating a normal account, scripting the Developer Portal | Terms forbid automating user accounts outside the OAuth2/bot API (R13) | A bot or user-installable app; official API calls with the app's own token |
| Collecting users' passwords or tokens | Developer Policy forbids soliciting credentials | OAuth2 authorization code grant |
| Mass or unsolicited DMs, advertising DMs, auto-joiners, raid tools, fake activity or member inflation | Developer Policy bans unsolicited messages and inflated engagement | Opt-in notifications, slash commands, channel posts |
| Scraping messages/members, selling or brokering data, profiling users | Developer Policy data rules | Use only data needed for the feature, with consent |
| Training an AI model on message content | Requires Discord's express permission | Process transiently for the user's request; do not retain for training |
| Recreating an app Discord removed | Ban evasion | Appeal through Discord |
| Circumventing rate limits (token pools, IP rotation) | Terms forbid exceeding or circumventing limits | Ask Discord support about higher limits if eligible (R7) |

## 9. Moderation features

Prefer configuring Discord's AutoMod through its API over a bot that reads every message: Discord says duplicating AutoMod is generally not a compelling case for the Message Content intent. Check content scanning flags (changelog 2026-10-28) before reposting user media elsewhere; they can arrive late in a Message Update. Provide users a way to report problems with the app (Developer Policy). Trigger, event and action types, required permission, intents and flag bits: `references/moderation.md`.

## 10. Security review workflow

When asked to review or audit a Discord app, run `references/security-review-checklist.md` over code and config. Report each finding as: file and line, severity, rule ID (R1..R19 from `discord-app-architecture`), the fix, and the source URL. Start with secrets (token-shaped strings, webhook URLs, `.env` in git), then inbound verification, then privilege, then data handling.

## 11. Pitfalls

- **Token in git history** → removing the file is not enough → reset the token first, then purge history.
- **Token suddenly invalid (REST 401, Gateway close 4004) without a manual reset** → a reconnect loop hit 1000 `IDENTIFY` calls in 24 hours, so Discord terminated sessions and reset the token ([gateway: identifying](https://docs.discord.com/developers/events/gateway#identifying)) → fix the loop (resume instead of re-identify, back off), then deploy the new token. Otherwise treat it as a leak.
- **Logging client objects or request headers** → tokens land in log aggregators → redact `Authorization`, never log client options.
- **Signature verified on re-serialized JSON** → valid requests fail or forged ones pass → verify the raw body bytes.
- **Client secret in an Activity front end** → anyone can mint tokens for the app → exchange codes on the backend.
- **"Just enable all intents"** → weak, unjustifiable review submission once the app reaches 10,000 unique users → 4014 disconnects after access is denied or removed → enable only what features need.
- **Intent review denied** → vague justification or AutoMod-duplicating use case → migrate to interactions or resubmit with specifics and evidence.
- **Storing full message logs "for later"** → conflicts with minimization and deletion duties → store only what the feature needs, with retention limits.

## 12. References

- `references/secrets-and-tokens.md` — storage patterns per platform, rotation, leak response, webhook URL hygiene.
- `references/policy-summary.md` — paraphrased Developer Policy and Terms obligations with links (not legal advice); "is this allowed?" triage.
- `references/privileged-intents.md` — alternatives to each privileged intent, review thresholds and how to apply.
- `references/moderation.md` — AutoMod API types and limits pointers, content scanning flags.
- `references/security-review-checklist.md` — the checklist for a security review of a Discord app.
- `references/supply-chain.md` — choosing npm/PyPI packages (typosquats that steal tokens), lockfiles and frozen installs, install scripts, update delays, containing a malicious dependency.
- `references/mcp-and-ai-agents.md` — MCP servers while developing (no user tokens, dev app only), bots that call an LLM (prompt injection, no training on message content, no pings), and exposing a bot as an MCP server.

## 13. Official docs

- Developer Policy: https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy
- Developer Terms of Service: https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service
- https://docs.discord.com/developers/interactions/overview (signature verification)
- https://docs.discord.com/developers/events/webhook-events
- https://docs.discord.com/developers/topics/oauth2 (state, PKCE, issuer identification, bot vs user accounts, 2FA)
- https://docs.discord.com/developers/topics/teams
- https://docs.discord.com/developers/events/gateway#privileged-intents
- https://docs.discord.com/developers/gateway/getting-started-with-privileged-intent-review
- https://docs.discord.com/developers/gateway/you-might-not-need-a-privileged-intent
- https://docs.discord.com/developers/resources/channel (obfuscated channels)
- https://docs.discord.com/developers/resources/auto-moderation
- https://docs.discord.com/developers/resources/message (attachment and embed flags, allowed mentions)
- https://docs.discord.com/developers/topics/rate-limits
- https://docs.discord.com/developers/change-log (Privileged Intent changes 2026-06-10, Channel Obfuscation 2026-08-12, Age Assurance 2026-09-22, OAuth2 `iss` 2026-10-14, Content Scanning Flags 2026-10-28)
- Age assurance for developers: https://support-dev.discord.com/hc/en-us/articles/38338398970263
- App verification: https://support-dev.discord.com/hc/en-us/articles/23926564536471
