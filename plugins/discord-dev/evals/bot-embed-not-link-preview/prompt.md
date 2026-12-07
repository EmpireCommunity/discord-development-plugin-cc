---
schema_version: "1.1"
description: "A bot sending its own embed must not load the link-previews skill"
tags: [negative, discord-messages]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

In my discord.js v14 bot, how do I reply to a slash command with an embed that has a title, a color, two inline fields and a thumbnail?
