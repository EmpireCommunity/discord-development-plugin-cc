---
description: Summarize recent Discord API changes and check which ones affect this project
argument-hint: "[since: YYYY-MM-DD | 30d | 6m] [breaking]"
---

<!--
Usage: /discord-dev:changelog                 changes from the last 90 days
       /discord-dev:changelog 2026-06-01
       /discord-dev:changelog 6m breaking     only breaking changes from the last six months
Read-only: it reports and suggests; it changes no code unless the user asks afterwards.
-->

Report the Discord API changes that matter for the project in the current working directory. Arguments: "$ARGUMENTS".

## 1. Read the arguments

- `since`: a date (`YYYY-MM-DD`) or a span (`30d`, `6m`). Default: the last 90 days. Convert a span to a date from today's date.
- `breaking`: list only breaking changes.

## 2. Get the change log

- Use the `changelog` tool of this plugin's `discord` MCP server (`mcp__plugin_discord-dev_discord__changelog`) with the date and the breaking filter. When the result says **[Incomplete: …]**, call it again with the `offset` it gives until it no longer does: never report a partial list as the whole period. Use `read_doc` from the same server to open the pages an entry links to when the summary is not enough.
- If the MCP tools are not available, fetch https://docs.discord.com/developers/change-log.md instead and filter it yourself.

## 3. Profile the project

- Stack and versions: Discord libraries in `package.json` or the Python manifests, and the lockfile versions when present.
- What the code uses: Gateway or HTTP-only interactions, intents, commands and option types, components (v1 or V2), modals, embeds and attachments, OAuth2, webhooks and Webhook Events, Activities, monetization, voice, sharding. Search the code; do not guess.

## 4. Match changes to the project

For each change log entry decide: **affects**, **may affect** or **does not affect** this project. An entry affects the project when it changes something the code uses. Find the place with a search and cite `file:line`. Remember that library releases often lag the API: check whether the installed library version already supports a new field before suggesting it, using the library skills (`discord-js`, `discord-py`) or the `discord-docs-researcher` agent.

## 5. Answer

In the user's language:

1. A table of the entries that affect or may affect the project: date, change (one line, paraphrased), breaking or not, where in the code, what to do.
2. One line listing the entries that do not affect it.
3. The source link for each entry (the change log anchor or the linked page).

Offer to make the changes, but change nothing yet.
