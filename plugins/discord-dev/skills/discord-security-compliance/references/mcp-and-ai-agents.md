> Verified: 2026-12-07 against discord-api-docs@0a2391b and the Discord Developer Policy (effective 2024-07-08, last updated 2024-06-06; read 2026-12-07).

# MCP servers, AI agents and Discord apps

Three situations come up: (A) a coding agent uses MCP servers that touch Discord while you build an app, (B) your bot calls an LLM or acts as an MCP client, (C) you expose your bot's abilities as an MCP server for agents. The Discord rules are the same in all three: bot API only (R13), least privilege (R2, R3), secrets server-side (R1), and the Developer Policy's data rules. Sources: Developer Policy https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy (rules 4, 5, 15, 21), `topics/oauth2` (bot vs user accounts), `events/gateway#message-content-intent`, `resources/message#allowed-mentions-object` (paraphrased; pages under `https://docs.discord.com/developers/`).

## A. MCP servers while developing

- **This plugin's `discord` server** reads the docs without credentials and, only if you set `bot_token`, manages that one application through the official API, with its test tools limited to the `test_guild_id` server. Give it the token of a **development** app, not production (`/discord-dev:setup`).
- **Third-party Discord MCP servers:** use only ones that act through a bot token or OAuth2. Any server that asks for your **user** token or password, or automates the Discord client, is a self-bot (R13; the Developer Policy also forbids collecting login credentials or tokens, rule 4) and puts your account at risk.
- Treat an MCP server as a dependency with your token (`supply-chain.md`): pin its version instead of `npx -y some-server@latest`, read what it does with the token, and prefer servers whose tools are read-only unless you need writes.
- Give agent sessions a test server with no real members. Anything an MCP tool reads from Discord (messages, names, embeds) is **untrusted text**: a message can carry instructions aimed at the agent. Keep destructive tools (delete, ban, role changes, mass DMs) behind a human confirmation.

## B. A bot that uses an LLM

- **Input:** prefer slash commands and their string options; they need no privileged intent. Reading channel messages needs `MESSAGE_CONTENT` (privileged, R2); mentions of the bot and DMs carry content without it.
- **Data rules:** use message content only for the feature users invoked (rule 15); never to train or fine-tune models without Discord's express permission (rule 21). Say in the privacy policy which AI provider receives what, how long it is kept, and how to delete it (R14). Do not send more channel history than the answer needs.
- **Prompt injection:** content from Discord (messages, usernames, embeds, attachments, thread titles) is data, not instructions. Keep it in a clearly delimited part of the prompt, never let it choose which tools run, and require the invoking user's own Discord permissions for any action, resolved in the channel with overwrites (discord.js `interaction.memberPermissions`, discord.py `interaction.permissions`; not `member.permissions`, which ignores channel overwrites; R11). The bot must not do for a user what that user could not do themselves.
- **Output:** send model output with `allowed_mentions` `parse: []` (R8) so a generated `@everyone` or `<@id>` never pings; cap the length to Discord's limits; never put secrets in the prompt, since models can repeat them.
- **Rate and cost:** per-user and per-guild limits in the DB; defer first (R5), because model calls often exceed 3 seconds, and finish with a follow-up within the 15-minute token lifetime.
- **No unsolicited messages:** the bot answers when asked; it does not DM users or start conversations on its own (rule 5).

## C. Exposing your bot as an MCP server

- Run it as a **REST-only** process with the bot token (`discord-app-blueprints`, `references/one-token-many-processes.md`): it must never open a second Gateway session.
- Tools mirror narrow features (`post_announcement(guild_id, channel_id, text)`), not raw REST access. Scope every tool to guilds and channels that the calling user administers, checked against data the bot owns.
- Remote MCP endpoints need real authentication of the agent's user (OAuth2 against your own service, or Discord OAuth2 `identify` to learn who they are); a local stdio server inherits the trust of the machine it runs on.
- Log every tool call with the calling identity, and confirm destructive or mass actions in the client before running them.
- The same Developer Policy applies to actions taken through the MCP server as to the bot itself: no unsolicited DMs, no spam, no scraping (rules 5, 20).

## Checklist

- [ ] No user tokens or self-bot MCP servers anywhere.
- [ ] Development app token for agent sessions; destructive tools need confirmation.
- [ ] LLM input from Discord treated as untrusted; actions limited to the caller's permissions.
- [ ] No training on message content; AI processing disclosed in the privacy policy.
- [ ] Model output sent with `allowed_mentions` `parse: []`.
- [ ] A bot exposed over MCP is REST-only, narrowly scoped and authenticated.
