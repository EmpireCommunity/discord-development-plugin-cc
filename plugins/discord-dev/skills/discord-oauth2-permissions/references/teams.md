> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a (65232c3).

# Developer Teams and team member roles

Sources: https://docs.discord.com/developers/topics/teams, https://docs.discord.com/developers/resources/application (`team`, `owner`, `bot_public`), https://docs.discord.com/developers/topics/oauth2#client-credentials-grant. Library names from `discord.js/src/structures/{Team,TeamMember,ClientApplication}.js` and `discord/team.py`, `discord/appinfo.py`.

## Facts

- Creating or joining a team requires **2FA** on the Discord account.
- A team can own at most **75** apps (as of 2026-12). Transferring an app to a team is **irreversible**.
- Only the owner and admins invite or remove members. Anyone on the team can reach every team-owned app, so add members carefully.
- Roles, each inheriting the access of those below:

| Role | `role` value | Can |
|---|---|---|
| Owner | none (use `team.owner_user_id`) | Everything, including destructive actions such as deleting apps or the team. One per team |
| Admin | `admin` | Like the owner, minus destructive actions on the team or its apps |
| Developer | `developer` | Read secrets (client secret, public key), configure things like the interactions endpoint, **reset the bot token**; cannot manage the team or destroy apps |
| Read-only | `read_only` | Read team and app info (IDs, payout exports); invite the bot of a **private** team-owned app |

- Team object: `id`, `name`, `icon`, `owner_user_id`, `members[]`. Team member: `user`, `team_id`, `role`, `membership_state` (`INVITED` = 1, `ACCEPTED` = 2).
- On the application object, `team` is set for team-owned apps. Fetch it with `GET /applications/@me` or `GET /oauth2/applications/@me` (bot token).
- Client credentials grant for a team-owned app: only `identify` and `applications.commands.update` scopes are available, because no single user owns the app.

## Use in code: "who is the owner?"

Owner-only bot commands must handle team apps:

- discord.js: `await client.application.fetch()`, then `client.application.owner` is a `User` or a `Team`; for a team, read `team.members` (each `TeamMember` has `.role`, `.membershipState` and `.user`) and `team.ownerId` / `team.owner`.
- discord.py: `app = await client.application_info()`; `app.team` (a `discord.Team` with `.members`, `.owner_id`) or `app.owner`. `commands.Bot.is_owner(user)` (2.4+), when `owner_id`/`owner_ids` are not set, treats team members whose role is `admin` or `developer` as owners and caches the IDs; the team owner is matched only if their member entry carries one of those roles, so set `owner_ids` explicitly when in doubt.

Decide explicitly which team roles may run privileged commands (for example only `admin` and the owner), instead of "any team member".

## Security

- Every member with Developer or above can read the client secret and reset the bot token: offboard people by removing them from the team and **rotating the token and client secret** (see the `discord-security-compliance` skill).
- Prefer a team over sharing one personal account; every person keeps their own 2FA-protected account, and access can be removed per person.
