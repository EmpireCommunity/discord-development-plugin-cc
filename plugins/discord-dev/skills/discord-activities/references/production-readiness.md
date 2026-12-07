> Verified: 2026-12-07 against discord-api-docs@0a2391b, embedded-app-sdk@b5f4774 (main after the v2.5.0 tag; includes unreleased changes), npm @discord/embedded-app-sdk 2.5.0 (installed) and 2.3.1/2.4.0/2.4.1 (published `output/commands/index.mjs`).

# Production readiness, assets, policies and recent changes

Sources: https://docs.discord.com/developers/activities/development-guides/production-readiness, .../assets-and-metadata, .../mobile, https://docs.discord.com/developers/activities/design-patterns, https://docs.discord.com/developers/change-log (2024-09-26 Activities GA, 2025-07-30, 2025-08-11, 2026-01-21, 2026-09-22, 2026-10-06), https://docs.discord.com/developers/policies/developer-policy. Paraphrased.

## Release checklist

- [ ] **Separate applications** for development, staging and production (design-patterns), each with its own URL Mappings, secrets and redirect URI.
- [ ] Production `/` mapping points to a host you own (not a tunnel); every external API, CDN and WebSocket host has a mapping, or `patchUrlMappings` covers libraries that hard-code hosts.
- [ ] **Cache busting**: the proxy strips cache headers only from `text/html` responses; every other asset keeps its `Cache-Control`. Use hashed file names (Vite and webpack do this by default) so new builds are picked up.
- [ ] **Rate limits** handled on client and server: honor `429` and `retry_after` (R7; see the `discord-rest-api` skill).
- [ ] **Static egress IP** for the backend if it runs on serverless or dynamic IPs: a recycled IP previously banned by Cloudflare blocks your API traffic for up to an hour.
- [ ] **Backward compatibility**: newer commands reject with `INVALID_COMMAND` on older Discord clients; catch it and degrade.
- [ ] Client secret and bot token only on the server; nothing secret in `VITE_*` variables or the bundle (R1).
- [ ] Session verification with Get Application Activity Instance (see `multiplayer-and-launch.md`).
- [ ] All client-supplied data treated as untrusted; usernames and channel names rendered as text.
- [ ] **Supported Platforms** (Activities → Settings) checked for every platform you tested; safe areas respected on mobile; default orientation set for phones and tablets.
- [ ] Layout modes handled: usable or paused in PIP and grid.
- [ ] Load time minimized (low WASM on iOS, small first bundle); performance tested on phones, tablets and desktops (design-patterns "Quality and Testing").
- [ ] Desktop accessibility: Tab can leave the Activity, Esc closes in-Activity modals, color-blind-safe palettes.
- [ ] Logs: no tokens or codes; `console` forwarding disabled if logs are noisy.

## Shelf metadata and art (portal)

- General Information: name, icon, description (shown in the shelf), **Max Participants** (empty means "Unlimited participants"; design-patterns calls it a suggestion, the practical limit being how many people can join the voice call). Bot username/avatar can differ from the app's.
- Activities → Art Assets (as of 2026-12, check the live page for sizes):
  - Embedded Background: 16:9, at least 1024 px wide, art at the edges (grid view overlay).
  - Cover Art: shown at 16:9 and 13:11, at least 1024 px wide.
  - App Tile: 2-up and 1-up views.
  - Video Preview: 640x360 MP4, under 10 s, under 1 MB.
- Rich Presence assets live separately under Rich Presence → Art Assets (keys become lowercase).

## Distribution and policy

- Since Activities GA (2024-09-26) apps with Activities can be verified, listed in the App Directory and monetized.
- Follow the Developer Policy and Terms (R14). The design-patterns page adds privacy guidance: anonymize usernames and avatars by default when matching users across servers, and only show Discord identifiers with user confirmation and to people who could already see them.
- Monetization (SKUs, `getSkus`, `getEntitlements`, `startPurchase`, entitlements): see the `discord-monetization` skill and https://docs.discord.com/developers/monetization/overview. Design guidance: no paywall before first play, no pay-to-win.

## Recent changes (last 12 months, as of 2026-12)

| Date | Change | Impact |
|---|---|---|
| 2026-12 (npm audit) | SDK 2.5.0 depends on `zod` ^3; `npm audit` reports advisory GHSA-mrhx-c7xc-m3w5 (high, zod below 4.6.6) through it, with no fix available | Expected on every Activity install as of 2026-12; tell the user rather than forcing zod 4 with `overrides` (outside the SDK's declared range, untested). Re-check after SDK updates |
| 2026-10-06 | `getInstanceConnectedParticipants` renamed to `getActivityInstanceConnectedParticipants`; old name to be removed in a future major | Published SDKs have the new name since 2.4.0, with the old one as an alias through 2.5.0; require 2.4.0+ and use the new name |
| 2026-09-22 | Age assurance rolling out globally | Apps keep working as is, but **age-restricted Activities may require users to confirm their age group**, and parent-set spending limits may block some purchases. Runtime behavior only; nothing to implement. Details: Discord's developer help article linked from the change log |
| 2026-05-04 | SDK 2.5.0: `getQuest` command | Quests integration (not on the docs reference page) |
| 2026-03-23 | SDK 2.4.1: README links moved to docs.discord.com | none |
| 2026-01-21 | `relationships.read` for Activities after accepting the Social SDK terms; no approval request | `getRelationships()` returns the player's relationships |

Older but still relevant: 2025-07-30 the CSP stopped requiring `/.proxy/` (both forms work); 2025-08-11 SDK 2.2 `patchUrlMappings` emits plain paths and SDK 2.1 added `state_url`, `details_url`, `large_url`, `small_url`; 2025-04-11 Custom Incentivized Links.

Always re-check https://docs.discord.com/developers/change-log (filter by the Activities and Embedded App SDK tags) and the SDK's `CHANGELOG.md` before relying on these (R17).
