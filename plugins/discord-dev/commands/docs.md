---
description: Answer a Discord API, discord.js or discord.py question from the official docs, with sources
argument-hint: "<question>"
---

<!--
Usage: /discord-dev:docs how many components can a Components V2 message have?
       /discord-dev:docs did the interaction response endpoints change recently?
       /discord-dev:docs discord.py equivalent of deferUpdate
-->

Answer this Discord development question from the official, current documentation: "$ARGUMENTS".

1. If the question is empty, ask the user what they want to know and stop.
2. Launch the `discord-docs-researcher` agent with the question as written. Add context that changes the answer, such as the library and version this project uses (from `package.json` or the Python manifests) and whether the app is a Gateway bot or an HTTP-only app.
3. Show the agent's answer in the user's language. Keep its source links and confidence. Do not add claims that are not in the agent's answer.
4. If the confidence is low or the docs were silent, say so plainly and suggest where to look next, such as the Discord Developers server or the library's issue tracker.
