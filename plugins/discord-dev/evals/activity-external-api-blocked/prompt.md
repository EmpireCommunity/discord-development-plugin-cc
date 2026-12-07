---
schema_version: "1.1"
description: "Activity cannot call an external API from inside Discord (proxy, URL mappings, patchUrlMappings)"
tags: [discord-activities]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

I'm building a Discord Activity with Vite and React using the Embedded App SDK. Locally in the browser everything works, but when I launch it inside Discord, my `fetch('https://api.example-weather.com/v1/today')` call fails with a Content Security Policy error in the console, and my token exchange call to my own backend also fails. What is going on, and how do I fix both calls properly?
