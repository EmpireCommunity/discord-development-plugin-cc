> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Game Stats Widgets and the Application Identity Profile API

Sources: https://docs.discord.com/developers/social-layer/game-stats-widgets/overview, https://docs.discord.com/developers/social-layer/game-stats-widgets/widget-configuration, https://docs.discord.com/developers/social-layer/game-stats-widgets/sending-game-data, https://docs.discord.com/developers/social-layer/game-stats-widgets/best-practices, https://docs.discord.com/developers/resources/application-identity-profile, change log 2026-08-26. Paraphrased.

As of 2026-12 (launched 2026-08-26), a claimed game can show a stats widget on players' Discord profiles: rank, wins, playtime and custom stats, updated by the game's backend.

## Prerequisites
1. A Discord app with a bot token (backend only).
2. Discord Social SDK enabled for the app and its terms accepted in the portal.
3. The game **claimed** (see `claiming-discovery-community.md`). Without it, **Games → Widget** does not appear in the portal.
4. Players link Discord through OAuth2 with `application_identities.write`. The Social SDK scopes already include it; for web linking use the web linking flow in the `discord-social-sdk` skill.

## How it fits together
- Data is stored on the player's **Application Identity**: a record keyed by your app, the Discord user and an external account key (`provider_type`, optional `provider_id`, `provider_issued_user_id`).
- If no identity exists yet, the first profile write creates a profile-only identity with provider type `NONE`. If the user already has identities (for example from Social SDK linking), the `provider_issued_user_id` in the path must match one of them.
- The widget layout lives in the portal; your backend only sends values. Players add the widget to their profile themselves.

## Widget configuration (portal, manual)
- Five surfaces: **Widget Top**, **Widget Bottom**, **Add Widget Preview**, **Mini Profile** (only when the widget is the user's top widget) and **Activity Accessory** (on activity cards while playing).
- Each surface has one layout; layouts contain components; components contain fields.
- Text field presentation: **Number** (compact, `1500` → `1.5K`), **Duration** (value in **milliseconds**), **Text**.
- Value types: **User Data** (a key you send, primary or dynamic), **Custom String** (static, up to 256 characters), **Application Asset** (a portal asset key, up to 50 characters, letters, digits, `_`, `-`; the asset must be set to **Public** or it renders as a placeholder).
- User Data fields can fall back to a Custom String or Application Asset when the player has no value.
- The **Sample Data** tab previews with mock values; the editor can copy and paste the whole config as JSON.
- Team members can test a draft: enable Developer Mode, choose layouts for Top, Bottom and Add Widget Preview, then add the widget from their own profile. Refresh the client if changes do not show (configs are cached per session).
- **Publish** requires Top, Bottom and Add Widget Preview to have a layout and all required fields.

## Endpoints (bot token, `Authorization: Bot ...`)

| Method and path | Purpose |
|---|---|
| `PATCH /applications/{application.id}/users/{user.id}/identities/{provider_issued_user_id}/profile` | Write `username` and `data`; **201** on first write, **204** afterwards |
| `GET` same path | Read the stored profile (`username`, `metadata`, `data`) |
| `GET /users/{user.id}/application-identities/{application.id}` | List the user's identities for your app (no profile data) |
| `GET /applications/{application.id}/application-identities/{provider_type}/{provider_issued_user_id}` (`?provider_id=`) | Find which Discord user holds an external ID |
| `POST /users/{user.id}/application-identities/{application.id}/{provider_type}/{provider_issued_user_id}/delete` (optional JSON `provider_id`) | Delete one identity and its profile; **204**. Cannot delete the last account-linking identity; `NONE` identities can be deleted |

All require that the player authorized your app with `application_identities.write`, and a bot can only touch its own application's identities.

## Payload

```json
{
  "username": "PlayerOne",
  "data": {
    "primary": { "rank_name": "Gold", "rank_image": { "url": "https://cdn.example.com/ranks/gold.png" }, "total_wins": 120, "playtime_hours": 69.5 },
    "dynamic": [ { "type": 2, "name": "dungeons_cleared", "value": 42 } ]
  }
}
```

- **Primary fields** (all optional): `season`, `rank_name`, `rank_image`, `highest_rank`, `highest_rank_image`, `featured_played_character`, `featured_played_character_image`, `playtime_hours` (decimal allowed), `total_wins`, `current_period_wins`, `total_games`, `current_period_games`, `total_kills`, `current_period_kills`, `total_assists`, `current_period_assists`, `total_deaths`, `current_period_deaths`. Image fields are media objects `{ "url": ... }`.
- **Dynamic fields**: `{ type, name, value }` with type `1` string, `2` number, `3` media. `name` is the key referenced in the editor, not the label players see.
- `total_*` vs `current_period_*` are just keys; populate what the widget shows (both if seasons may matter later).
- Media URLs must be reachable from the public internet (Discord fetches them server-side); use a tunnel for local testing.

| Limit | Value |
|---|---|
| Serialized `data` | 10 KB |
| Dynamic fields | 30 |
| String values (for example `rank_name`) | 100 characters |
| Dynamic field `name` | 100 characters |
| `username` | 1,024 characters |
| Custom String in the widget | 256 characters |

**`data` is fully replaced on every PATCH.** Omit `data` to change only `username`; otherwise always send every field you want kept.

## Errors
- 403: the app is not enabled for game stats.
- 400 "Profile data is too large, must be less than 10KB".
- 400 "Application identity for this external account already exists for another user".
- 400 "Provider user ID ... does not match existing identity record".
- 400 with field-level validation errors.

## When to sync
- Required: right after the player links (so the profile is filled even if the game is closed) and when a session ends.
- Optional: at first login (new season), every ~10 minutes while playing, after each match.
- Do not send on every game event; watch the rate limit headers and back off on 429 (`discord-rest-api`).

## Stable IDs and conflict cleanup
- Use a stable **account-level** ID as `provider_issued_user_id`; never a display name, session ID or the currently featured character.
- When the account ID legitimately changes (migration, user picks another game account):
  1. Confirm on your server that the Discord user is linked to the current game account.
  2. List identities by user ID; delete the stale one with its `provider_type`, `provider_issued_user_id` and `provider_id`.
  3. PATCH the profile with the current ID.
- If only the stale external ID is known, look it up by external ID to get the `user_id`, then delete and rewrite.
- Verify ownership before deleting; never delete identities as part of routine refreshes. Revoking tokens on unlink (`discord-social-sdk`) prevents most conflicts.

Code: `examples/js/game-stats-sync.ts`, `examples/py/game_stats_sync.py`.
