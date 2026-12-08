# Developer Policy and Developer Terms: paraphrased summary

> Verified: 2026-12-04 against discord-api-docs@0a2391b.
>
> Policy texts: Discord developer help center articles linked below, read on 2026-12-04 (Developer Policy and Developer Terms both effective 2024-07-08, last revised 2024-06-06). They are not part of discord-api-docs; everything below is as of 2026-12, per those texts. Re-check live.

**Not legal advice.** This is a paraphrased orientation aid so Claude can flag obvious problems. The binding texts are the linked originals, which change. Always point the user to them and recommend their own legal review for anything commercial, data-heavy or aimed at minors.

- Developer Policy: https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy
- Developer Terms of Service: https://support-dev.discord.com/hc/en-us/articles/8562894815383-Discord-Developer-Terms-of-Service
- The docs pages `policies/developer-policy` and `policies/developer-terms-of-service` on docs.discord.com redirect to those articles.

The help center blocks some automated fetches. If you cannot read the live text, say so and summarize from this file with its date.

## Developer Policy (themes)

The Policy is part of the Developer Terms. Using the APIs after an update means accepting it.

### Protect users
- No changes to a user's account without clear disclosure and explicit permission.
- No actions started for a user or server without a clearly labeled opt-in that accurately describes what it enables.
- Do not bypass Discord's privacy, safety or security features; respect opt-outs, blocks and removal of the app.
- Never collect or ask for passwords, login tokens or other credentials.
- No unsolicited DMs, no DMs unrelated to the app's function, no unrelated ads or marketing in messages.
- Do not contact users outside Discord using API data without their explicit permission.

### Platform rules
- No dangerous or illegal uses (physical harm, scams, illegal gambling and similar).
- Monetized apps may not include content associated with gambling or gambling-adjacent activities, simulated casinos and their games included (Monetization Policy, https://support.discord.com/hc/en-us/articles/10575066024983, item 11, read 2026-12-07). Economies and bets: `discord-app-blueprints` (`references/virtual-economy.md`).
- Do not target users under 13 (or the local minimum age); show accurate content ratings before use.
- Do not violate or help others violate the Community Guidelines (illegal media, unlabeled adult content or adult content for minors, harassment). Violent or extremist content is banned, including in portal settings fields.
- No impersonation of apps, Discord staff, partners or services (clearly labeled parody and fan content excepted).
- No fake or inflated engagement: no padding member counts with bots or accounts, no automated messages to keep a server looking active.
- No evading enforcement by recreating a removed app or a near copy.
- Provide a way for users to report problems or violations, review reports and act on them; make reasonable efforts to offer support.

### Data
- Use API data only as needed for the app's stated, approved functionality; using it to improve the app is allowed only when aggregated or de-identified.
- No profiling of users or their relationships, no discrimination on protected traits, no eligibility decisions (jobs, housing, insurance and similar). Do not obtain or send data about under-age users or sensitive data (health, financial and other protected categories) unless Discord's terms explicitly allow it.
- No sharing with data brokers, ad networks or monetization services; no selling, licensing or commercializing API data or Discord services.
- No re-identification, decryption, reverse hashing or reverse engineering of API data.
- No mining or scraping of Discord services.
- No use of message content from the APIs to train machine learning or AI models (LLMs included) without Discord's express permission.
- Notify Discord and affected users of potential unauthorized access to API data.

### Monetization and limits
- Paid features (as of 2026-12, per the Policy; re-check) must follow Discord's monetization terms; in supported regions, sell them through Discord's Premium Apps offerings, at prices no higher than elsewhere (see the `discord-monetization` skill).
- Discord can set usage limits (requests, users and so on); do not circumvent them; exceeding them needs written consent.

## Developer Terms of Service (developer obligations)

Sections: acceptance and registration; use of the APIs; app content; compliance with laws; user privacy and security; monitoring and app review; IP and confidentiality; brand features; termination; liability; international transfers; general provisions; definitions.

- **Eligibility and accuracy**: be at least 13 (or the local minimum); keep registration and portal information accurate and current; describe the app truthfully; do not misrepresent identity.
- **Credentials**: use your application ID, keys, tokens and client secrets only for your own app; do not let other apps use them; keep keys and tokens encrypted where third parties could access them; do not embed credentials in open-source projects; treat them as confidential.
- **API use**: no reverse engineering, reselling or syndicating API access; no use contrary to the documentation; do not break or circumvent security measures or create vulnerabilities; do not exceed or circumvent rate or usage limits.
- **Privacy**: comply with privacy laws (the Terms name GDPR, UK GDPR, LGPD, CCPA/CPRA); maintain a privacy policy describing collection, use, sharing and deletion requests, linked in the Developer Portal and easy to reach from the app, and not contradicting the Terms.
- **Sharing**: share API data only with service providers, when legally required, or when the user directs it (be ready to prove the direction).
- **Deletion**: delete API data when no longer needed for approved functionality, when you stop operating the app, when Discord or the user asks, or when law requires; give users an easy way to modify or delete their data; report and delete data received in error.
- **Security**: commercially reasonable safeguards, including encryption at rest; on unauthorized access, notify affected users as the law requires and notify Discord promptly, start remediation and cooperate.
- **Review and audits**: Discord may monitor API use and require App Review (for certain APIs or data, usage thresholds, ownership transfers); after approval, do not materially change functionality or data collection without re-review; respond to audit requests; do not interfere with monitoring. Unused tokens or access methods may be limited after about 30 days of inactivity (as of 2026-12, per the Terms; re-check).
- **Brand**: use Discord brand features only as allowed; no implied partnership or endorsement.
- **Termination**: Discord can warn, restrict, remove apps, revoke approvals or badges, require data deletion or suspend accounts; appeals go through Discord's form. After termination, stop using the APIs and credentials and delete stored API data.

## Related platform rules in the API docs

- Self-bots: automating normal user accounts outside the OAuth2/bot API is against the terms (`topics/oauth2#bot-vs-user-accounts`).
- Privileged intents may be enabled only when the use case needs them and is consistent with the Developer Policy (`events/gateway#privileged-intents`).
- Request only needed permissions, per the Developer Policy (`platform/oauth2-and-permissions`).

## Quick "is this allowed?" triage

| Idea | Likely answer | Why |
|---|---|---|
| Bot that logs all messages to a database for search | Risky | Needs Message Content (review at scale), data minimization, retention and deletion duties, privacy policy |
| Feeding channel history to an LLM to fine-tune a model | Not without Discord's express permission | Data rules on AI/ML training |
| Answering a user's slash command with an LLM, no retention | Generally fine | Data used for the requested function; still disclose in the privacy policy |
| DM every member a welcome or promo message | No for promotions; welcome DMs only if opt-in and related to the app | Unsolicited DM rules |
| Exporting member lists to a CRM or ad platform | No | Sharing with ad networks/brokers, contact outside Discord without permission |
| Self-bot to auto-reply on your own account | No | User-account automation |
| Paid features sold through an external store only | Check monetization terms | Premium Apps requirement in supported regions |
| Bot for a 16+ community with mature content | Allowed only with proper labeling and age-gating | Community Guidelines and content rating rules |
