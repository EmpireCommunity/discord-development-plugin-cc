---
schema_version: "1.1"
description: "Mar 2026: DAVE E2EE mandatory for voice; old @discordjs/voice fails with close code 4017"
tags: [recent-change, discord-voice]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

My discord.js music bot worked last year. Now when it tries to join a voice channel the connection goes to Disconnected right away and the debug log shows the voice websocket closing with code 4017. My package.json has "@discordjs/voice": "0.16.1" and I run Node 20. What changed and how do I fix it?
