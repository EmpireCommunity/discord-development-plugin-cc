# Reading the env-check report

> Verified: 2026-12-07 against `plugins/discord-dev/scripts/env-check.mjs` (report `schema: 1`), discord.js@14.28.1, discord.py@2.8.0a (only the sources actually used).

`/discord-dev:doctor` runs the plugin's `scripts/env-check.mjs` with `--cwd <project> --mode dev|deploy [--target vps|docker|workers|paas]` (the exact command, with the plugin path, is in this skill's SKILL.md).

The script installs nothing, writes nothing, makes no network calls and never reads `.env` values. It prints one JSON object. If the script itself fails, the object is `{ "schema": 1, "error": "..." }`: report the error and stop. If `schema` is not `1`, the script changed: read `env-check.mjs` again before interpreting fields.

## Contents

1. Report shape
2. Status values
3. Check ids and what to do
4. What the report does not check

## 1. Report shape

| Field | Meaning |
|---|---|
| `schema` | Report format version (`1`). |
| `mode` | `dev` or `deploy`. Deploy-only tools (`docker`, `wrangler`, `pm2`) are probed only in `deploy` mode. |
| `os.platform`, `os.release`, `os.arch` | Node's `process.platform` (`win32`, `darwin`, `linux`, ...), kernel release, CPU architecture. |
| `os.distro` | Linux only: `id`, `idLike`, `version`, `name` from `/etc/os-release`. Use `id`/`idLike` to pick apt, dnf, pacman, apk or zypper. |
| `os.packageManagers[]` | OS package managers that answered a version probe: `winget`, `choco`, `scoop` (Windows); `brew`, `port` (macOS); `apt-get`, `dnf`, `pacman`, `apk`, `zypper` (Linux). Propose installs only through one listed here, or through an official installer. |
| `project.cwd` | The folder that was checked. |
| `project.languages` | `node`, `python`, both, or empty. |
| `project.libraries[]` | Detected Discord libraries: `label`, declared `spec`, and the manifest `where` it was found. |
| `project.pythonDistsProvidingDiscord` | Python distributions that install the top-level `discord` package (discord.py and forks such as py-cord). More than one means they overwrite each other. |
| `project.hasAppConfig` | A `discord.app.json` exists. |
| `project.node` | `enginesNode`, `packageManagerField` (`packageManager` in package.json), `lockfile`, resolved `packageManager`, `nodeModulesPresent`, `nvmrc` (from `.nvmrc` or `.node-version`), `usesTypeScript`. |
| `project.python` | `manifests`, `requiresPython` (from pyproject), `pythonVersionFile` (`.python-version`), `venv` (`.venv`, `venv` or `env`), `uvLock`, `poetryLock`. |
| `project.features` | `voice` (`@discordjs/voice`, a `voice` extra, PyNaCl or davey), `httpInteractions` (`discord-interactions`, or `@discordjs/core` without `discord.js`), `activity` (`@discord/embedded-app-sdk`). |
| `project.deployFiles` | Deploy files found, keyed `workers` (wrangler config), `docker` (Dockerfile, compose), `pm2` (ecosystem config), `paas` (Procfile, fly.toml, railway, render.yaml, app.json). |
| `project.envFiles` | `envExample` and `envPresent` booleans. Values are never read. |
| `tools.<name>` | `{ found, version }`. `tools.node` is the Node running the script. `tools.python` also has `command` (for example `py -3` or the venv interpreter). |
| `pythonPackages` | Installed versions (and `requires_python`) of `discord.py`, `py-cord`, `nextcord`, `disnake`, `PyNaCl`, `davey`, `aiohttp` in the interpreter found, or `null`. |
| `checks[]` | `{ id, status, detail }`, plus `target` on `deploy-target`. Read `detail`: it carries the versions and ranges. |

## 2. Status values

| Status | Meaning | What to do |
|---|---|---|
| `ok` | Requirement met. | Nothing. Mention only if the user asked for a full list. |
| `missing` | A required tool or package is absent. | Blocking. Propose the install for this OS (see `dev-environment.md`), after confirming the package name with a search, and only run it once the user agrees. |
| `outdated` | Installed, but below the range a library or the project declares. | Blocking. Propose an upgrade or a version manager. Say which package declared the range. |
| `mismatch` | Version is outside the project's own pin (`engines.node`). | Ask which side is wrong: the machine (upgrade or switch with a version manager) or the pin (edit `package.json`). Do not edit the pin without asking. |
| `warn` | Works today but is risky or incomplete (missing venv, `.env` not ignored, no `node_modules`). | Explain the risk in one line and offer the fix. `env-ignored` as `warn` is a security issue (R1): fix it before anything else. |
| `info` | Context, not a problem (TypeScript found, deploy target inferred, no `.env.example`). | Use it to tailor advice; usually no action. |

Order the answer as: blocking (`missing`, `outdated`, `mismatch`), then `warn`, then a one-line summary of `info`.

## 3. Check ids and what to do

| id | Statuses | Meaning and action |
|---|---|---|
| `stack` | info | No Node or Python project in `--cwd`. Re-run with the project folder, or ask which stack the user plans (`/discord-dev:new` scaffolds one from the plugin's templates). |
| `node-for-<package>` (for example `node-for-discord.js`, `node-for-@discordjs/core`) | ok, outdated | Compares the running Node with that package's `engines.node`: the installed copy's package.json, or built-in fallbacks (discord.js 14.28.1: `discord.js`, `@discordjs/rest` `>=18`, `@discordjs/core`, `@discordjs/ws` `>=20`; `@discordjs/voice` `>=22.12.0` from its 0.19.2 npm release, because the v14 tree's 0.17.0 predates DAVE). `outdated` means upgrade Node. Even when `ok`, recommend Node 24 or 26 LTS (as of 2026-12; check https://nodejs.org/en/about/previous-releases) if the machine runs an end-of-life line. An unparseable range is reported as `ok`, so read `detail`. |
| `node-engines` | ok, mismatch, info | The project's own `engines.node`. `info` means the range could not be parsed: read it yourself. |
| `package-manager` | ok, missing | Only emitted when the project uses pnpm, yarn or bun (from `packageManager` or the lockfile). Install that manager rather than switching the project to npm; mixing managers rewrites lockfiles. |
| `node-install` | warn | `node_modules` missing. Offer the project's install command (`npm ci`, `pnpm install`, `yarn install`, `bun install`). This writes only inside the project but still confirm first. |
| `typescript` | info | `tsconfig.json` exists; TypeScript and `@types/node` come from devDependencies. Nothing to install globally. |
| `python` | missing | No interpreter on PATH (`py -3`/`python` on Windows, `python3`/`python` elsewhere). Propose an install (`dev-environment.md`). |
| `python-version` | ok, outdated | Range from pyproject `requires-python`, else the installed discord.py metadata, else `>=3.8` (discord.py main). The plugin's baseline is 3.10+: if the version is below 3.10, recommend an upgrade even when the check says `ok`. |
| `python-venv` | warn | No `.venv`/`venv`/`env` folder. Offer `python -m venv .venv` (or `uv venv`) and explain activation for the OS. |
| `python-deps` | warn | No Discord library in the interpreter that was found. Usually the venv was not activated or requirements were not installed. |
| `python-discord-conflict` | warn | discord.py and py-cord are both installed and overwrite the same `discord` package. Ask which one the project uses; uninstall the other only after the user agrees. |
| `ffmpeg` | ok, missing | Voice detected and FFmpeg is not on PATH. Install it for the OS, or (discord.js) the `ffmpeg-static` npm package. On Windows, a new terminal is needed before PATH changes are visible. |
| `python-voice-deps` | ok, missing | discord.py voice needs the `voice` extra (PyNaCl and davey). Fix with `pip install -U "discord.py[voice]"` inside the venv. Recent discord.py raises an error when voice is used without davey. |
| `git` | warn | Only emitted when git is missing. Propose the install. |
| `env-ignored` | ok, warn, info | `warn`: `.env` exists and git does not ignore it. Add `.env` to `.gitignore` now and check `git log` for an already committed token; if one was committed, follow the `discord-security-compliance` skill (reset the token). `info`: not a git repository (or no git); remind the user before the first commit. On Windows, a missing git can also surface here as `warn`, because the probe runs through cmd.exe: if a `git` warn is also present, install git first and re-run before treating `.env` as unignored. |
| `env-example` | info | Offer a `.env.example` with empty values for the variables the code reads (`DISCORD_TOKEN=`, `DISCORD_APPLICATION_ID=`, `DISCORD_DEV_GUILD_ID=`, `DISCORD_PUBLIC_KEY=` for HTTP apps). |
| `deploy-target` | info, warn | `target` is the `--target` value or the first of `workers`, `docker`, `pm2`, `paas` inferred from `deployFiles`. `warn` means none: ask the user (VPS, Docker, Workers, PaaS) and re-run with `--target`. If the inferred target contradicts the app type (for example `workers` for a Gateway bot), say so: see `deploy-targets.md`. |
| `wrangler` | ok, missing | Workers target. Recommend wrangler as a project devDependency (`npm i -D wrangler`) over a global install. Check that the app is HTTP-only first. |
| `docker` | ok, missing | Docker target. `--version` succeeding does not prove the daemon is running; if a build fails to connect, start Docker Desktop or the service. |
| `process-manager` | ok, info | VPS or pm2 target. Only pm2 is probed; `info` does not mean "broken", since systemd (Linux) or Docker can supervise the bot instead. Ask which one the user wants. |

The `paas` target (given or inferred) emits no tool check, and `--target` accepts any value without validation: for `paas` or an unknown value, cover the target's needs yourself from `deploy-targets.md`.

## 4. What the report does not check

Cover these yourself when they matter for the user's goal:

- **Node or Python end-of-life status.** The checks compare against declared ranges only.
- **libopus** for discord.py voice on Linux and macOS (loaded with `ctypes.util.find_library('opus')`; discord.py ships the DLL for Windows).
- **A tunnel** (cloudflared, ngrok) for HTTP interactions development.
- **systemd** availability, Docker daemon status, `wrangler login` state, PaaS CLIs.
- **The Discord application** itself (token validity, intents toggles, Interactions Endpoint URL). That belongs to the `/discord-dev:setup` command and the `discord-app-architecture` skill.
- **Subfolder projects.** If `project.languages` includes `node` but `project.node` is `null`, the library was found only in a subfolder, so no `node-for-*`, `node-engines` or `node-install` checks ran. The same applies to Python when `project.python.manifests` is empty.
- **Monorepos.** Detection scans a limited number of folders; if the bot lives in a subfolder, re-run with `--cwd` pointing at it.
