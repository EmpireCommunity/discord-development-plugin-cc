---
description: Start a new Discord project from a tested template (discord.js bot, discord.py bot, HTTP interactions worker, Activity)
argument-hint: "[bot|http|activity] [discord.js|discord.py] [folder] — or describe your idea"
---

<!--
Usage: /discord-dev:new                              asks what you are building
       /discord-dev:new bot discord.py my-bot
       /discord-dev:new http                         HTTP-only interactions app on Cloudflare Workers
       /discord-dev:new activity party-game
       /discord-dev:new a bot that posts a daily quiz and keeps scores
The template is copied by a local script; nothing is installed or sent to Discord without the user's yes.
-->

Create a new Discord project in the current working directory. Arguments: "$ARGUMENTS".

The templates live in `${CLAUDE_PLUGIN_ROOT}/templates/`. `node "${CLAUDE_PLUGIN_ROOT}/scripts/scaffold.mjs" --list` prints them with their descriptions and requirements; the same script copies one.

## 1. Understand the request

- **Type:** `bot` (Gateway bot), `http` (HTTP-only interactions app), `activity` (Embedded App SDK). Synonyms: "slash commands only", "serverless" or "webhook-style" → `http`; "game in a voice channel", "embedded app" → `activity`.
- **Library** for bots: `discord.js`, `ts`, `js`, `node` → discord.js (TypeScript template); `discord.py`, `python`, `py` → discord.py.
- **Folder:** the remaining word, if any. Default: a short kebab-case name derived from the idea, inside the current directory.
- If the arguments describe an idea instead of naming a type, or the type is still unclear, launch the `discord-architect` agent with the idea and any constraints the user gave. Show its summary, decisions and recommended template, and ask the user to confirm the template before going on.
- If the type is clear but the library is not (for a bot), ask once: discord.js (TypeScript) or discord.py.

## 2. Pick the template

| Request | Template |
|---|---|
| Gateway bot, discord.js | `bot-discordjs-ts` |
| Gateway bot, discord.py | `bot-discordpy` |
| HTTP-only interactions app | `http-interactions-worker` (TypeScript on Cloudflare Workers) |
| Activity | `activity-react-vite` |

If nothing fits (for example an HTTP-only app in Python, or a Social SDK game integration), say so, offer the closest template or a design from `discord-architect`, and stop unless the user picks one.

## 3. Copy it

1. Check that the destination folder does not exist or is empty. Never overwrite files.
2. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/scaffold.mjs" <template> <folder> --name <project-name>`. It copies the files, renames the project in `package.json` or `pyproject.toml`, and prints the file list.
3. Read the new project's `README.md` so your next steps match it.

## 4. Fit it to the idea

If the user described features (or `discord-architect` produced a design):

- Update `discord.app.json` (install contexts, permissions, limited intents, commands, `portal` items) and the client intents in code to the design. Keep least privilege (rule R2, R3).
- Load `discord-app-blueprints` and follow the matching blueprint (data model, `custom_id` scheme, pitfalls) and the organization rules O1–O12: new features go in feature modules, handlers call services, and state that must survive a restart goes in a database (ask before adding one).
- Add the requested commands and components following the template's own pattern and the matching skills (`discord-interactions`, `discord-components`, `discord-js` or `discord-py`, `discord-activities`). Add or update tests next to the existing ones.
- Keep the changes small and explain them. Ask before building anything large.

## 5. Prepare the environment (with the user's yes)

- Check the requirements from the template's `requires` (from `--list`) against the machine, or suggest `/discord-dev:doctor`.
- Ask before installing dependencies. Then run the install, type-check and test commands from the template's README (for example `npm install`, `npm run typecheck`, `npm test`; or create a virtual environment and `pip install -e ".[dev]"`, then `pytest`). Report failures with the output.
- Never create `.env` with values and never ask for the token in the chat: tell the user to copy `.env.example` to `.env` (or `.dev.vars.example` to `.dev.vars` for Workers) and fill it in themselves.

## 6. Next steps

Tell the user, in their language:

1. Create the Discord application and set the token: `/discord-dev:setup` does this with them, sets up a private test server (recommended; the plugin uses it to test while developing) and applies `discord.app.json`.
2. How to run the project locally (from its README).
3. `/discord-dev:invite` for the install link, `/discord-dev:review` before deploying, `/discord-dev:doctor deploy` when they are ready to host it.
