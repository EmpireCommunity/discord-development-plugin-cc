---
schema_version: "1.1"
description: "Designs a real-time multiplayer Activity with server-authoritative state keyed by instanceId"
tags: [blueprints, discord-app-blueprints, discord-activities]
runs: 2
max_turns: 14
allowed_tools: [Read, Glob, Grep, Skill]
---

I want to make a fast-paced multiplayer mini-game that friends play together inside a Discord voice call, as an Activity. Everyone moves at the same time. How should I architect it: where does the game state live, how do the players connect to each other, how do I stop cheating, and what happens when two groups launch the game in the same channel? I don't need code yet, just the architecture.
