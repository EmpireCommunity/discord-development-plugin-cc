---
schema_version: "1.1"
description: "discord.js message.content is empty; Message Content privileged intent"
tags: [core, discord-gateway, discord-js]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

My discord.js v14 bot's messageCreate handler fires, but message.content is always an empty string. Other fields like author work. Why, and how do I fix it?
