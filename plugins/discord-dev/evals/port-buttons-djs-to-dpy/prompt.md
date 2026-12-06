---
schema_version: "1.1"
description: "Porting a discord.js poll bot to discord.py without breaking buttons on old messages"
tags: [discord-stack-migration]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

I'm rewriting my discord.js v14 bot in Python with discord.py. It has a /poll command that posts messages with vote buttons whose custom_id is `poll:v1:vote:<index>`, and my client uses `GatewayIntentBits.Guilds` and `GatewayIntentBits.GuildMembers`. Thousands of old poll messages are still in servers. How do I write the Python side so the buttons on those old messages keep working after I switch, and what else must match so users don't notice the switch?
