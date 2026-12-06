---
schema_version: "1.1"
description: "discord.js bot dies when the SSH session closes; keep it running on a VPS"
tags: [discord-deploy-and-scale]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

I rented an Ubuntu VPS for my discord.js bot. I start it with `node dist/index.js` over SSH, but the bot goes offline as soon as I close the terminal. How do I keep it online 24/7 and restart it if it crashes?
