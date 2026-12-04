---
schema_version: "1.1"
description: "Recommends a user-installable HTTP interactions app for a serverless /weather command"
tags: [core, discord-app-architecture]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

I want to build a Discord app with a /weather command that people can use anywhere: in DMs, in group DMs, and in servers where the app is not installed. I want to host it on a serverless platform without keeping a process running. What kind of Discord app should I build and how should I set it up?
