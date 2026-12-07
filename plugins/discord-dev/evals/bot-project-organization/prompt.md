---
schema_version: "1.1"
description: "Lays out a growing discord.js bot by feature with thin handlers, services, one router and DB-backed jobs"
tags: [blueprints, discord-app-blueprints]
runs: 2
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill]
---

My discord.js bot started small but now has about 25 slash commands, buttons, a few scheduled reminders and a SQLite database, and everything is in a handful of huge files. Commands call the database directly from inside the interaction handlers, and the reminders use setTimeout. How should I reorganize the project so it stays maintainable and can later run on more than one process? Give me the folder structure and the rules to follow.
