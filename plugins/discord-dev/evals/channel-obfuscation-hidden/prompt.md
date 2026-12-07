---
schema_version: "1.1"
description: "Recent breaking change: channels a bot cannot view are obfuscated over the Gateway and omitted over HTTP"
tags: [recent-change, discord-gateway, discord-rest-api]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

Since about mid-November 2026 my discord.js v14 bot's /channels command lists a few channels with the name `___hidden___`, and my nightly sync job that calls `GET /guilds/{guild.id}/channels` with the bot token is suddenly missing some channels that still exist. Nothing changed in my code. What happened, and how should my bot detect and handle these channels?
