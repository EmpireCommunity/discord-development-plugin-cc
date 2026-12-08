> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Bridging a game server and a Discord bot

Sources (paraphrased; pages under `https://docs.discord.com/developers/`): `resources/webhook` (Execute Webhook: `username`, `avatar_url`, `allowed_mentions`, `wait`, `thread_id`; webhook name rules on Create Webhook), `resources/message#allowed-mentions-object`, `events/gateway#message-content-intent`, `topics/oauth2` (authorization code grant, `identify`), `resources/application-role-connection-metadata` (Linked Roles), `topics/rate-limits`, `interactions/receiving-and-responding`. For the processes that share the bot token, read `discord-app-blueprints` (`references/one-token-many-processes.md`).

This covers a dedicated or community game server (survival, shooter, MMO shard, tabletop server, anything with its own process and players) talking to a Discord server: chat relay, join/leave and achievement notices, server status, account linking, and admin commands that reach the game. Rich Presence and profile stats are separate surfaces (`rich-presence.md`, `game-stats-widgets.md`).

## 1. Pick the smallest bridge

| Need | Bridge | Bot token on the game host? |
|---|---|---|
| Game events and chat **to** one channel | The game server executes a **channel webhook** (create it once in the channel's Integrations settings or with `POST /channels/{id}/webhooks`) | No: only the webhook URL, which is itself a secret |
| Status panel, notices to many channels or guilds | Game server → **your bridge API** → a REST-only bot process | No |
| Discord **to** the game (commands, whitelist, kick, chat back) | Slash command handled by the bot → bridge → the game server over a connection **the game server opens** | No |
| Rewards or roles from game data | Account linking (section 4) + Linked Roles or role updates by the bot | No |

The game host never needs the bot token. Game servers run mods and plugins from many authors, are often rented, and their files leak; a webhook URL or a bridge credential can be revoked alone, the bot token cannot be revoked without taking the bot offline (R1).

## 2. Architecture

```
game server ──(outbound WebSocket or HTTPS, authenticated)──▶ bridge API ──▶ DB (links, outbox, events)
     ▲                                                         │
     └────────── commands for the game, over the same socket ◀─┤
                                                               ▼
                                Discord ◀── REST-only sender / Gateway bot (one token, see the blueprint)
game server ──(chat and notices, simple setups)──▶ channel webhook ──▶ Discord
```

- **Direction of connections.** Let the game server dial out to the bridge (a WebSocket kept open, or HTTPS polling). Then no game port is exposed for the bridge, NAT and rented hosts work, and the bridge knows which servers are online. Do not expose RCON or admin consoles to the internet to make the bot reach in: they are usually plaintext with a static password. If the game only offers RCON, keep it on localhost or a private network and run a small bridge agent next to the server.
- **Authentication.** One credential per game server (a random secret stored hashed on the bridge, or mutual TLS), sent on connect; sign each HTTP request (HMAC of timestamp + body) when not on a socket. Rotate per server without touching others.
- **Message format.** Versioned JSON envelopes: `{ "v": 1, "id": "<uuid>", "type": "player_join", "server_id": "...", "ts": 1765100000, "data": { … } }`. The `id` makes delivery idempotent (store seen IDs for a while; at-least-once delivery means duplicates happen). Unknown `type` → log and ignore, so old bridges survive new game versions.
- **Buffering.** When Discord or the bridge is down, the game side keeps a bounded queue and drops the oldest low-value events (chat) first; never block the game's main loop on network I/O.

## 3. Chat relay and notices

- **Game → Discord:** Execute Webhook with `username` set to the player name and `avatar_url` to their skin or avatar if public, **`allowed_mentions: { "parse": [] }`** so `@everyone` or `<@id>` typed in game never pings, and markdown escaped if you do not want formatting from players. Player names can break webhook name rules (Create Webhook rejects names containing `clyde` or `discord`; nickname rules apply): sanitize, and fall back to a fixed name on a 400. Prefix with a server tag when several servers share a channel. Use `wait=true` only when you need the message ID (to edit a status panel later).
- **Rate limits:** webhooks have their own buckets. Batch chat (one message per second or so with several lines) instead of one request per line, and honor 429 `Retry-After` (R7). A busy server relaying every line will hit limits.
- **Discord → game chat:** reading channel messages needs `GUILD_MESSAGES` plus the privileged `MESSAGE_CONTENT` intent (R2, `discord-gateway`). Alternatives without it: a `/say` slash command, or relay only messages that mention the bot (mentions and DMs still carry content). Strip or encode anything the game's chat would interpret (color codes, commands starting with `/`).
- **Status panel:** one message per server, edited on change (store its message ID), not a new message per update. Show player count, version and uptime; never IPs of players.

## 4. Linking Discord and game accounts

Two proven ways; both end with a row `links(discord_user_id TEXT, game_account_id TEXT, linked_at, UNIQUE(discord_user_id), UNIQUE(game_account_id))`.

1. **Code from the game:** the player runs `/link` in game and gets a short-lived one-time code (6-8 characters, expires in a few minutes, single use, rate-limited); they run `/link code:<code>` in Discord (ephemeral reply). The bot trusts the interaction's `user.id`; the game trusts its own session. No OAuth2 needed.
2. **OAuth2 web flow:** the game opens a URL on your site, the player signs in with Discord (`identify`), and your backend stores the link (`discord-oauth2-permissions`; add `role_connections.write` for Linked Roles).

Never ask players for their Discord token or password (Developer Policy, rule 4), and never accept a Discord user ID typed by the player as proof. Provide `/unlink` and delete links on request (R14). Use the link for roles: either the bot assigns roles from game data (needs `MANAGE_ROLES` and the role hierarchy), or **Linked Roles** metadata lets admins set thresholds themselves.

## 5. Commands from Discord into the game

- Authorize twice: Discord-side with `default_member_permissions` and a runtime check (R11), and game-side against an allowlist of Discord user IDs or roles stored in the bridge, because server admins change roles.
- Pass the **acting Discord user ID** in every command envelope and log it in the game's audit log.
- Defer the interaction (R5), send the command, wait for the game's reply with a timeout, then edit the response; if the server is offline, say so instead of timing out.
- Allowlist operations (`whitelist_add`, `kick`, `broadcast`), never a raw console string from Discord.

## 6. Versioning and the game's auto-update

Game clients and servers update on their own schedule; the bot and bridge must not break when they do.

- Put `v` in every envelope and a handshake on connect: the server announces its game version and bridge protocol version; the bridge answers with what it supports and refuses unknown majors with a clear error shown in the game console.
- Support the current and previous protocol versions during a rollout; add fields, do not rename them; remove fields one version after nothing sends them.
- Game-side updaters download only signed builds (verify the signature or the platform's update channel), over HTTPS, and roll out in stages. Bridge credentials stay in server config, never inside the build; nothing Discord-related that is secret (bot token, client secret, webhook URL for privileged channels) belongs in a client build, because players can extract it.
- Games that embed the **Discord Social SDK** update it with the game: read the changelog before each upgrade (Social SDK releases change platform minimums and behavior; `discord-social-sdk`, `/discord-dev:changelog`), and test linking and presence on every supported platform before shipping.
- Keep the Discord side free of game-version assumptions: slash command options that list maps or modes come from autocomplete fed by the bridge, not from hard-coded choices that need a command redeploy (R6) after each game update.

## 7. Pitfalls

- Bot token copied into the game server's plugin config "for convenience": anyone with file access controls the bot.
- Relaying player chat without `allowed_mentions` `parse: []`: one player pings the whole server.
- One message per chat line: webhook 429s, then dropped messages.
- Exposing RCON or the bridge port publicly, or authenticating game servers with one shared secret for all of them.
- Linking accounts by trusting a typed Discord name or ID.
- Commands that pass free text into the game console.
- Breaking the bridge on every game update because the protocol has no version or the bot assumes fields exist.
