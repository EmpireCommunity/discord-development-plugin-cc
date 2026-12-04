# Security review checklist for Discord apps

> Verified: 2026-12-04 against discord-api-docs@0a2391b.

Run this over code, config and deployment. For each failed item report: file:line, severity (critical / high / medium / low), rule ID (R1..R19, defined in the `discord-app-architecture` skill), the fix, and the source URL. Backticked paths such as `topics/teams` are relative to `https://docs.discord.com/developers/`. Mark items "n/a" when the app type does not use the surface.

## 1. Secrets (R1)

- [ ] No token-shaped strings, client secrets or webhook URLs (`discord.com/api/webhooks/...`) in tracked files, tests, fixtures, notebooks or docs. Grep for `DISCORD_TOKEN=` with a value, `Bot ` followed by a long string, `api/webhooks/`, `client_secret`. (critical)
- [ ] `.env` and `.env.*` are git-ignored; only `.env.example` with empty values is committed; check git history too (`git log -p -S` on suspect strings). (critical)
- [ ] Secrets come from env vars or a secret manager in every environment; Dockerfiles do not bake them in. (high)
- [ ] No logging of tokens, `Authorization` headers, env dumps or client option objects. (high)
- [ ] No bot token or client secret in browser, Activity or game-client code; OAuth2 code exchange happens on a backend. (critical)
- [ ] Separate dev and prod applications/tokens; Team roles limit who can reset tokens or read the client secret (`topics/teams`). (medium)
- [ ] Startup fails fast with a clear error if a secret is missing (no fallback literal). (low)

## 2. Inbound verification (R9, R19)

- [ ] Every HTTP interactions request is verified with Ed25519 (`X-Signature-Ed25519`, `X-Signature-Timestamp`, raw body, app public key) before any processing; failures return 401. (critical)
- [ ] Webhook Events endpoint does the same and answers PING with 204 (`events/webhook-events`). (critical)
- [ ] Verification uses the raw request bytes, not re-serialized JSON; body-parsing middleware does not run first. (high)
- [ ] Public key comes from config, matches the app, and is not confused across dev/prod. (medium)
- [ ] OAuth2 flows generate a per-request `state`, store it server-side or in a same-site cookie, and reject mismatches; PKCE (S256) where supported; no implicit grant in production; `redirect_uri` values are exact; apps with several OAuth2 providers reject redirects whose `iss` is not `https://discord.com` before exchanging the code (`topics/oauth2#issuer-identification`, changelog 2026-10-14). (high)
- [ ] User-controlled inputs (options, modal fields, `custom_id` payloads, attachment URLs and types) are validated before use in queries, shell commands, file paths or URLs. (high)

## 3. Least privilege (R2, R3, R11, R16, R18)

- [ ] Intents in code are the minimum; each privileged intent maps to a documented feature; portal toggles match. (high)
- [ ] Install link permissions are minimal; no `ADMINISTRATOR`; scopes limited to `applications.commands` (+ `bot` only if a bot member is needed); OAuth2 user scopes minimal. (high)
- [ ] Commands declare `integration_types` and `contexts`; destructive commands set `default_member_permissions` and are not available in contexts where they make no sense. (medium)
- [ ] Runtime permission checks before privileged actions; 50013/50001 handled with a helpful message; no retry loops on 403. (medium)
- [ ] Admin-only or owner-only commands check identity/permissions server-side, not by hiding UI. (high)
- [ ] No hard-coded guild, channel, role or user IDs; they come from config or per-guild settings; JS keeps snowflakes as strings (R16). (medium)
- [ ] Code does not depend on seeing channels the bot cannot view; obfuscated channels (`CHANNEL_OBFUSCATED` flag) are handled (`resources/channel#channel-object-obfuscated-channels`). (low)
- [ ] Role hierarchy respected for moderation actions (bot cannot act on higher roles; do not let users escalate through the bot). (high)

## 4. Abuse resistance (R7, R8)

- [ ] `allowed_mentions` restricts mentions on any message containing user or external text (including LLM output and webhook relays). (high)
- [ ] Per-user cooldowns or rate limiting on expensive or message-producing commands. (medium)
- [ ] No polling loops against the REST API; library rate limiter not bypassed; webhooks returning 404 are dropped. (medium)
- [ ] Bot ignores its own messages and other bots where loops are possible. (medium)
- [ ] Embeds or messages built from user input are length-checked against limits (check live limits in `resources/message`). (low)
- [ ] Media reposted elsewhere checks content scanning flags (`CONTAINS_EXPLICIT_CONTENT`, `CONTAINS_GORE_CONTENT`, `CONTAINS_SELF_HARM_CONTENT`) and handles late flags from Message Update. (medium)

## 5. Data handling and policy (R13, R14)

- [ ] No user-account automation, self-bot code or credential collection. (critical)
- [ ] Data stored is limited to what features need; retention periods defined; deletion path exists (command, dashboard or support process). (high)
- [ ] Privacy policy exists, is linked in the portal (`privacy_policy_url`) and reachable from the app; it describes collection, use, sharing and deletion requests. (high)
- [ ] No message content used to train AI/ML models; LLM features process data only for the user's request and the privacy policy says so. (high)
- [ ] No sharing with ad networks or data brokers; no unsolicited or promotional DMs; no member-count inflation. (high)
- [ ] Sensitive data encrypted at rest; database credentials are secrets too; backups covered by deletion. (medium)
- [ ] Incident process: who resets tokens, who notifies Discord and users on unauthorized access. (medium)
- [ ] Minors and mature content: no targeting under-13 users; mature features gated and labeled; Activities that are age-restricted handle blocked launches. (medium)

## 6. Resilience and operations (R5, R10, R15, R17)

- [ ] Every interaction path acknowledges within 3 s (defer before slow work); errors still produce a response. (medium)
- [ ] Gateway handlers never block; reconnect/resume left to the library; no identify loops (1000 `IDENTIFY` calls in 24 h resets the token, `events/gateway#identifying`); sharding plan before 2500 guilds. (medium)
- [ ] Raw HTTP clients pin `/api/v10` and send a `DiscordBot (...)` User-Agent. (low)
- [ ] Dependencies are current and from the official packages (`discord.js`, `discord.py`); no mixing of discord.py with forks that also install a `discord` module. (medium)
- [ ] Recent breaking changes reviewed in the changelog (for example channel obfuscation, privileged intent thresholds, large-bot sharding `shard` parameter). (medium)

## Report template

```
[severity] path/to/file.ts:42 — R1 Secrets
Finding: bot token literal committed in config.
Fix: reset the token in the Developer Portal now, load from DISCORD_TOKEN, purge history.
Source: https://docs.discord.com/developers/quick-start/getting-started
```
