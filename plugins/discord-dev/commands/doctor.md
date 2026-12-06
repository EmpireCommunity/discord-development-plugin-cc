---
description: Check this machine for the tools a Discord project needs (dev or deploy)
argument-hint: "[dev|deploy] [vps|docker|workers|paas]"
---

<!--
Usage: /discord-dev:doctor              check the development environment
       /discord-dev:doctor deploy       check what the deploy target needs
       /discord-dev:doctor deploy docker
The check script installs nothing. Every install below needs the user's confirmation.
-->

Diagnose the user's environment for their Discord project and help them fix the gaps. Arguments given: "$ARGUMENTS".

## 1. Read the arguments

- The first word is the mode: `dev` (default when empty) or `deploy`.
- The second word, for deploy mode only, is the target: `vps`, `docker`, `workers` or `paas`.
- Anything else: show the usage line from the comment above and stop.

## 2. Run the check

Run the bundled script from the project root (the current working directory) with the Bash tool:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/env-check.mjs" --cwd "<project root>" --mode <mode> [--target <target>]
```

It prints a JSON report:
- `os`: the platform, plus the OS package managers it found.
- `project`: the stack, Discord libraries, runtime constraints, deploy files and env files.
- `tools`: the versions found on this machine.
- `pythonPackages`: what the project's Python interpreter has installed.
- `checks`: one entry per finding, each with an `id`, a `status` and a `detail`.

The script only reads files and runs `--version` style probes. It never reads `.env` values.

If `node` itself is missing, say that this plugin needs Node.js 18 or newer on PATH and stop. If the report has an `error` field, show it and stop.

## 3. Interpret it with the skill

Load the `discord-deploy-and-scale` skill and read its `references/env-check-report.md`. Use it to explain what each check means for this project. For a Python project also consult the `discord-py` skill, and for a Node project the `discord-js` skill.

Present a short table to the user, in the user's language, with one row per check that is not `ok`: what is wrong, why it matters for a Discord bot, and the fix. Then give one line listing what is already fine.

## 4. Fix, only with confirmation

For each `missing`, `outdated` or `mismatch` item:

1. Pick the install route for `os.platform` and the package managers in `os.packageManagers`: winget on Windows, Homebrew on macOS, the distro package manager on Linux, or the official installer when none fits.
2. Before proposing a package id or formula, confirm it exists with a read-only search (for example `winget search`, `brew info`, or the distro search command). Never guess ids.
3. Show the exact commands and ask the user to confirm before running any of them. Do not run commands that need administrator or root rights without saying so first. If the user prefers to install by hand, give the commands and stop.
4. For project-level fixes, describe the change and ask before editing anything. Examples:
   - creating a virtual environment;
   - running the package install;
   - adding `.env` to `.gitignore`;
   - creating `.env.example` with empty values.

   Never write or print secret values.

After the installs, run the script again and show what changed.

## 5. Deploy mode

If no target was given or inferred (the `deploy-target` check), ask the user which one they use. Explain only what that target needs, using the skill's `references/deploy-targets.md`. Two rules apply:
- A Gateway bot needs a long-running process; serverless hosting such as Cloudflare Workers fits HTTP interaction apps only.
- Secrets belong in the platform's secret store.

Do not deploy anything. Deploying is a separate step the user starts.
