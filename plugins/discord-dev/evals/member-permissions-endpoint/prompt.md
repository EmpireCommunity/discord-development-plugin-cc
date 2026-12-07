---
schema_version: "1.1"
description: "New Oct 2026 endpoints return a member's computed permissions in a channel"
tags: [recent-change, discord-oauth2-permissions]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

My Discord app is HTTP-only: no Gateway connection and no member or channel cache, just REST calls with the bot token. Before scheduling an announcement I need to know whether a specific member can send messages in a specific text channel. Computing roles plus every permission overwrite myself is error-prone. Is there a simpler, correct way to get that member's effective permissions in the channel?
