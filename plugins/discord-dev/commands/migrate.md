---
description: Migrate a Discord bot to another stack (discord.js ↔ discord.py) or library version
argument-hint: "<python|typescript|discord.js-v14|discord.js-v15-prep|discord.py-2|discord.py> [destination folder]"
---

<!--
Usage: /discord-dev:migrate python                  port a discord.js bot to discord.py
       /discord-dev:migrate typescript ../bot-ts    port a discord.py bot to discord.js (TypeScript)
       /discord-dev:migrate discord.js-v14          upgrade discord.js v13 → v14 in place
       /discord-dev:migrate discord.py              move from a fork (py-cord, nextcord…) to discord.py
Flow: inventory → plan (user approves) → build → verify → user-run cutover.
-->

Coordinate the migration of the Discord project in the current working directory. Arguments: "$ARGUMENTS".

The inventory script is at `${CLAUDE_PLUGIN_ROOT}/scripts/inventory.mjs`. Pass that absolute path to the agent in every phase.

## 1. Understand the request

- Normalize the first argument:
  - `py` and `discord.py` (when the project uses discord.js) become `python`;
  - `ts`, `js`, `node` and `discord.js` (when the project uses discord.py) become `typescript`.
- With no argument, ask which target the user wants and stop.
- Detect the current stack from the session-start note, or run the inventory script with `--cwd` and read `stack.libraries`.
- **Stack port** (python or typescript): the new project goes to a **separate destination folder**, and the original stays untouched and keeps running.
  - Default destination: a sibling folder named `<project folder>-python` or `<project folder>-ts`.
  - Use the second argument if given.
  - Confirm the destination with the user before creating it.
- **Library upgrade** (discord.js-v14, discord.js-v15-prep, discord.py-2, discord.py): the work happens in place.
  - Ask the user to commit or create a git branch first. Check `git status`, and do not run git commands that change anything yourself.
- If the source and target are the same, or the project has no Discord library, explain and stop.

## 2. Phase plan

Launch the `discord-migrator` agent with this information:
- phase `plan`;
- the absolute project root;
- the target;
- the destination folder;
- the inventory script path.

When it returns, show the user a short summary in their language:
- what was found (commands, events, components and custom_ids, tasks, data stores);
- what has no direct equivalent and the proposed solution;
- the open questions;
- the path to `MIGRATION_PLAN.md`.

Ask the user to review the plan and approve it, edit it, or stop. **Do not continue without an explicit approval.**

## 3. Prepare the target environment

For a stack port, run the environment check before building, to find what the target stack needs:
- Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/env-check.mjs" --cwd "<destination>" --expect python` (or `--expect node`).
- Check whether the target runtime (Python, or Node with a package manager) is present in `tools`.
- If it is missing, offer to run `/discord-dev:doctor` after the dependency manifest exists, or to show the install command now.
- Install nothing without confirmation.

## 4. Phase execute

Launch `discord-migrator` again with phase `execute`, the same paths, and the note that the user approved the plan.

When it returns:
- report what was ported and what is blocked;
- list the commands the user must run to install dependencies. Run them only if the user asks, showing each command first.

## 5. Phase verify

Once dependencies are installed, launch `discord-migrator` with phase `verify`. Show:
- the command parity diff, which should be empty or have each difference justified;
- the custom_id coverage;
- the intents and sharding comparison;
- the cutover checklist from `MIGRATION_PLAN.md`.

## 6. Cutover (the user does it)

Never stop, start or deploy any bot, and never push. Explain the cutover steps:
1. Stop the old bot. Never run both on the same token.
2. Re-register commands from the new deploy script only if the parity diff is not empty.
3. Start the new bot and watch the logs.
4. Roll back by stopping the new bot and starting the old one.

Offer `/discord-dev:doctor deploy` to check the new stack's hosting needs.
