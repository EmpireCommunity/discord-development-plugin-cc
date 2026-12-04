---
schema_version: "1.1"
description: "discord.py slash command that takes 10 s needs defer plus follow-up"
tags: [core, discord-interactions, discord-py]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

In my discord.py bot, a /report slash command runs a database query that takes about 10 seconds and then sends the result. Users see "The application did not respond". How do I fix this properly?
