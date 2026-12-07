---
schema_version: "1.1"
description: "Sep 2026: default upload limit raised to 20 MiB; interactions expose attachment_size_limit"
tags: [recent-change, discord-messages, discord-rest-api]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

My discord.py bot exports reports as files. Old forum posts say the bot upload limit is 8 MB, others say 10 MB or 25 MB. What is the actual limit for a bot today, how do I know the limit for a particular server or interaction, and what error do I get if a file is too large?
