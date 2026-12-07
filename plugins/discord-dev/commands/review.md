---
description: Review Discord bot or app code against the plugin's development rules (R1–R19) and organization rules (O1–O12)
argument-hint: "[path] [focus: security|interactions|gateway|performance]"
---

<!--
Usage: /discord-dev:review                    review the files changed since the last commit, or the project
       /discord-dev:review src/commands        review one folder
       /discord-dev:review cogs security       review with a focus
The review is read-only. Fixes are applied only after the user picks them.
-->

Review the Discord code in this project. Arguments: "$ARGUMENTS".

## 1. Pick the scope

- If the first argument is a path, review that path.
- Otherwise, if this is a git repository, run `git status --porcelain` and `git diff --name-only HEAD` to find changed files. Keep the ones that are source files (`.js`, `.ts`, `.mjs`, `.cjs`, `.py`) or config that affects the bot (`package.json`, `pyproject.toml`, `requirements*.txt`, `.env.example`, `wrangler.toml`, Dockerfiles). If there are none, review the project root.
- A second argument, or a first argument that is not a path, is the focus.
- If the project has no Discord library and no Discord HTTP handler, say so and stop.

## 2. Run the reviewer

Launch the `discord-code-reviewer` agent with the scope (absolute paths), the focus if any, and the library and version you detected. Do not review the code yourself in parallel.

## 3. Present the result

Show the user, in their language:
- the findings table as the agent returned it, critical first;
- a one-line summary (for example "2 critical, 3 major, 1 minor");
- what was checked and found fine, in one line;
- anything that needs the user, such as Developer Portal settings to check.

Before showing a critical finding, open the file at the cited line and confirm the agent read it correctly. Drop or correct findings that do not hold up.

## 4. Offer fixes

Ask which findings to fix: all, only critical and major, specific numbers, or none. Fix only what the user picks, one finding at a time. After each fix, run the cheapest check available: `npx tsc --noEmit` when TypeScript dependencies are installed, or `python -m py_compile` on the changed Python files. Never rotate tokens, change Developer Portal settings or deploy; tell the user the steps instead.
