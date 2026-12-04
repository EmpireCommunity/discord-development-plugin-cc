---
schema_version: "1.1"
description: "discord.py button fails after restart; persistent view with add_view"
tags: [core, discord-components, discord-py]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

I made a "Create ticket" button with discord.py. It works, but after the bot restarts, clicking the old button says "This interaction failed". How do I make the button keep working across restarts?
