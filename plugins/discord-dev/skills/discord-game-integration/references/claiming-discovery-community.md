> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Claiming, Game Profiles, commerce, discovery and community invites

Sources: https://docs.discord.com/developers/platform/claim-your-game, https://docs.discord.com/developers/platform/game-profiles, https://docs.discord.com/developers/social-commerce/overview, https://docs.discord.com/developers/discovery/overview, https://docs.discord.com/developers/discovery/enabling-discovery, https://docs.discord.com/developers/discovery/best-practices, https://docs.discord.com/developers/communities/guides/community-invites, https://docs.discord.com/developers/tutorials/using-community-invites, https://docs.discord.com/developers/resources/channel (Create Channel Invite), https://docs.discord.com/developers/resources/invite, https://docs.discord.com/developers/game-development/how-to-create-a-community-for-your-game, change log; discord.js `GuildInviteManager`; discord.py `abc.GuildChannel.create_invite`. Paraphrased.

## Game Profiles
Discord auto-generates a profile page for every game it detects. Players reach it by clicking a game in Rich Presence, in game collection widgets on user profiles, or in the profile **Activity** tab. It has four areas: title (description, genres, platforms), visual assets (cover, icon, banner, screenshots), links (website, socials) and company (name, publisher or developer role). Claiming gives the developer control of it, and edits go live without extra review.

## Claim your game
Benefits: control of the Game Profile, a green verified checkmark on the official server (visible in Server Discovery), and access to Game Stats Widgets.

Eligibility (as of 2026-12):
- A **Steam** store page (other stores are not supported yet) showing a public Discord invite to the server.
- The app is owned by a **developer team**, and the server owner is on that team.
- Discord already has an official record of the game (detected from enough players and playtime over time). Rich Presence alone does **not** make a game claimable; detection is a separate system.
- The game is publicly released and playable (no private beta), not mobile-only, not mainly sexual content and not a mod.

Steps (portal, manual):
1. Developer Portal → **Game Identity**, pick the app (SDK partners use the app already in use).
2. Search for the game; if it is missing, Discord has no record of it yet.
3. Append the shown `proof` value to the Steam page invite (`discord.gg/<code>?proof=<value>`).
4. Enter the code Discord emails to the server owner.
5. Provide legal name and contact email (role and website optional), submit, and wait for the email result. Rejections go through Developer Support.

## Social Commerce and Game Shops
- A Game Shop lives in the game's server and surfaces items on profiles, in DMs and in voice. Players can gift items and keep wishlists; gift buyers need not play the game.
- Discord processes the payment and creates an **entitlement**; the game's backend receives a fulfillment webhook, checks the Discord account is linked to a game account, grants the item, then marks the entitlement fulfilled.
- APIs cover SKU and storefront management, entitlements and fulfillment. The model matches app monetization; see `discord-monetization` for SKUs and entitlements.
- **Status: early access** via an interest form on the overview page. Do not promise availability or invent endpoints; point the user to the page.

## Discovery (App Directory and App Launcher)
For bots and Activities (not off-platform games):
1. The **team owner** completes **App Verification** (portal → App Verification). It also unlocks monetization. As of 2026-12, App Verification and privileged intent review are separate processes (change log 2026-06-10).
2. Portal → **Discovery → Discovery Status**: meet the listed criteria and enable discovery.
3. Portal → **Discovery → Discovery Settings**: metadata and images for the listing.
4. Listings can take up to 24 hours to appear; search the App Directory to confirm.
Best-practices page covers listing copy and media. Privileged intents: `discord-gateway`.

## Community Invites
Invites that grant roles and/or can be accepted only by listed users.

### Create Channel Invite additions
`POST /channels/{channel.id}/invites` (needs `CREATE_INSTANT_INVITE`; supports `X-Audit-Log-Reason`):

| Field | Notes |
|---|---|
| `role_ids` | Roles granted on accept. Needs `MANAGE_ROLES`; cannot grant roles above the caller's permissions. Added 2026-01-13 |
| `target_users_file` | CSV with one column of user IDs, sent as `multipart/form-data` (other params as form fields or `payload_json`). Invalid IDs give a 400 listing them; duplicates are ignored. Added 2026-01-13 |
| `target_user_ids` | JSON array, up to 1,000 IDs. Mutually exclusive with the file. Added 2026-09-18 |

Behavior: roles apply even if the user is already a member, and they stay after the invite expires or is deleted. Targeted invites are API-only; role invites can also be made in the Discord UI (Edit invite link → Roles).

### Target-user endpoints (inviter or `MANAGE_GUILD`; the two GET routes also accept `VIEW_AUDIT_LOG`)

| Method and path | Purpose |
|---|---|
| `GET /invites/{code}/target-users` | CSV of allowed users |
| `PUT /invites/{code}/target-users` | Replace the whole list from an uploaded CSV (processed as a job) |
| `GET /invites/{code}/target-users/job-status` | Status of that job |
| `PUT` / `DELETE /invites/{code}/target-users/{user.id}` | Add or remove one user (2026-09-18) |
| `POST /invites/{code}/target-users/bulk-add` / `bulk-delete` | JSON `user_ids` array, at most 1,000 (2026-09-18) |

**Breaking (2026-02-05):** Get Target Users always returns a CSV whose header is `user_id`, and Get Channel Invites returns a partial role object (id, name, position, colors, icon and similar) instead of full roles.

### Library support
- **discord.js 14.28:** `guild.invites.create(channel, { roles, targetUsersFile, maxAge, maxUses, unique, reason })`. `targetUsersFile` accepts a CSV buffer or an array of users (the library builds the CSV). Also `guild.invites.updateTargetUsers(invite, ...)`, `fetchTargetUsers(invite)` (Buffer) and `fetchTargetUsersJobStatus(invite)`; the same methods exist on `Invite`. There is no `target_user_ids` option, so the array form is sent as a file.
- **discord.py 2.x:** `GuildChannel.create_invite` has no role or target-user parameters. Call the route directly with `discord.http.Route` and `client.http.request(...)` (internal but stable in practice) or with plain HTTP. See `examples/py/community_invite.py`.

## Community growth guides
`https://docs.discord.com/developers/game-development/`:
- `how-to-create-a-community-for-your-game`: server structure, roles, onboarding, AutoMod, claiming the game and community invites.
- `how-to-get-your-game-seen`: Rich Presence through the Social SDK, art, URL fields, buttons and invites.
- `how-to-keep-your-players-engaged`: a companion bot, account linking, sharing, re-engagement and player status.
- `how-to-grow-your-game`: which of these to do at pre-launch, for an existing game, and for a live game with a community.
- `how-to-add-proximity-voice-chat-to-your-game` (2026-04-23): see `discord-social-sdk`.
