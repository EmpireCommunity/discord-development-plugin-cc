---
schema_version: "1.1"
description: "Aug 2026: ATTACHMENT command options accept file_types"
tags: [recent-change, discord-interactions]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

I have a discord.js v14 slash command `/submit` with a required attachment option called `file`. It should only accept images and PDF files, but people keep uploading .zip and .exe files. Right now I check after the fact and reply with an error. Can I stop users from picking other files in the first place, and what should my code look like?
