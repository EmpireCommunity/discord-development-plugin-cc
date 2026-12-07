# Development environment per stack and OS

> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, @discordjs/voice 0.19.2 (npm package.json), discord.py@2.8.0a, Node release schedule (github.com/nodejs/Release schedule.json), npm 11.17.0 docs (only the sources actually used).

Library facts come from `reference/discord.js-v14/packages/*/package.json` and `packages/voice/README.md`, `reference/discord.js/packages/voice/` (main branch, for newer voice notes), and `reference/discord.py/{pyproject.toml,requirements.txt,README.rst,discord/opus.py,discord/voice_client.py,discord/player.py}`. Non-Discord facts (runtime release status, OS package managers) are marked "as of 2026-12" or deferred to the live docs.

## Contents

1. Runtimes
2. Package managers
3. Voice dependencies
4. git
5. Tunnels for HTTP interactions
6. Installing per OS
7. Search terms

## 1. Runtimes

### Node.js (discord.js and @discordjs/*)

`engines.node` declared in discord.js 14.28.1's monorepo (v14 branch):

| Package | Version | `engines.node` |
|---|---|---|
| `discord.js` | 14.28.1 | `>=18` |
| `@discordjs/rest` | 2.6.3 | `>=18` |
| `@discordjs/voice` (v14 tree, pre-DAVE: do not use) | 0.17.0 | `>=18` |
| `@discordjs/voice` (npm release, the one to install) | 0.19.2 | `>=22.12.0` |
| `@discordjs/core` | 2.7.0 | `>=20` |
| `@discordjs/ws` | 2.0.4 | `>=20` |
| `@discordjs/builders` | 1.15.0 | `>=16.11.0` |

These are floors, not recommendations. **Recommend Node 24 or 26 LTS** (as of 2026-12: 26 is Active LTS since 2026-10-28, 24 and 22 are Maintenance LTS, 22 reaches end of life on 2027-04-30, 18 and 20 are past end of life). Release lines move every few months: check https://nodejs.org/en/about/previous-releases before naming a version, and prefer whatever line is "Active LTS" or "Maintenance LTS" there. Voice bots need Node **22.12+** for `@discordjs/voice` 0.19.x (the only line that can still join calls; see the `discord-voice` skill), and the `packages/voice` source on discord.js `main` already declares `>=24.17.0`; check `npm view @discordjs/voice engines` or the installed `package.json` (env-check reads the installed one, and falls back to `>=22.12.0`).

Pin the version for the project with `engines.node` in package.json and an `.nvmrc` or `.node-version` file (env-check reads both). TypeScript, `tsx` and `@types/node` belong in devDependencies, not in global installs.

### Python (discord.py)

- discord.py declares `requires-python = ">=3.8"` (pyproject on `main`, version 2.8.0a). This plugin writes code for **Python 3.10+**.
- Prefer a Python release that still gets security fixes: check https://devguide.python.org/versions/ (as of 2026-12, 3.10 has reached end of life, so recommend 3.12 or newer for new projects).
- On Python 3.13+, discord.py's requirements pull in `audioop-lts` automatically (the stdlib `audioop` module was removed); nothing extra to install.
- Pin the version with `requires-python` in pyproject and a `.python-version` file (env-check reads both).
- Avoid the OS's system Python for the bot; always use a virtual environment.

## 2. Package managers

### Node

| Manager | Lockfile | Reproducible install | Notes |
|---|---|---|---|
| npm | `package-lock.json` | `npm ci` | Ships with Node. Default when nothing else is pinned. |
| pnpm | `pnpm-lock.yaml` | `pnpm install --frozen-lockfile` | Install per https://pnpm.io/installation. |
| yarn | `yarn.lock` | `yarn install --immutable` (Yarn 2+) or `--frozen-lockfile` (Yarn 1) | Check `yarn --version` before choosing the flag. |
| bun | `bun.lock` / `bun.lockb` | `bun install --frozen-lockfile` | Install per https://bun.sh. discord.js targets Node; if the user runs the bot on Bun, test voice and native addons. |

**npm install scripts (as of 2026-12, npm 11.17).** npm now tracks which dependencies may run install scripts in an `allowScripts` field of package.json. In this release the policy is advisory: scripts still run, and the install prints the packages whose scripts nobody has reviewed (for example `esbuild` and `workerd`, which wrangler pulls in). `npm approve-scripts <pkg>` records an approval, `npm approve-scripts --allow-scripts-pending` lists the pending ones without changing anything, and the `strict-allow-scripts` setting turns unreviewed scripts into an install error. npm's docs say a future release will block unreviewed scripts by default; then packages with a postinstall step (native addons, downloaded binaries) are left broken until approved. When an install prints that list, explain it and offer `approve-scripts` for the packages the project needs, after the user agrees. `--ignore-scripts` skips them all and breaks those packages.

Use the manager the project already uses (lockfile or the `packageManager` field). Switching managers rewrites the lockfile; do it only when asked. For production, install without devDependencies after building (`npm ci --omit=dev`, `pnpm install --prod`).

### Python

| Tool | Create env | Install deps | Notes |
|---|---|---|---|
| venv + pip | `python -m venv .venv` | `python -m pip install -r requirements.txt` | Activate: `.venv\Scripts\activate` (Windows), `source .venv/bin/activate` (macOS/Linux). |
| uv | `uv venv` | `uv sync` (pyproject + `uv.lock`) or `uv pip install -r requirements.txt` | Can also install Python itself (`uv python install <version>`). See https://docs.astral.sh/uv/. |
| poetry | managed by poetry | `poetry install` | Uses `poetry.lock`. See https://python-poetry.org/docs/. |

Install the library as `discord.py` (or `discord.py[voice]`). Never install a fork (py-cord, nextcord, disnake) into the same environment: py-cord also provides the top-level `discord` package and overwrites discord.py (env-check flags this as `python-discord-conflict`).

On Debian and Ubuntu, `venv` and `pip` for the system Python are separate packages (confirm names with `apt-cache search python3-venv`); a "ensurepip is not available" error means the venv package is missing.

## 3. Voice dependencies

Voice (playing audio) is the one feature that needs native pieces outside the language package manager.

Platform requirement: since 2026-03-01, Discord supports only end-to-end encrypted (DAVE) voice calls; apps without DAVE support can no longer join calls (changelog entry of 2025-09-02, https://docs.discord.com/developers/change-log, and https://docs.discord.com/developers/topics/voice-connections). Make sure the library version supports DAVE.

### discord.js (`@discordjs/voice`)

The README in the v14 tree (`@discordjs/voice` 0.17.0) asks for one library from each group:

- **Encryption:** `sodium-native`, `sodium`, `tweetnacl` or `libsodium-wrappers` (npm).
- **Opus:** `@discordjs/opus` (native, faster) or `opusscript` (pure JS). If the native one fails to build, install the other.
- **FFmpeg:** a system `ffmpeg` on PATH, or the `ffmpeg-static` npm package.

The current npm release (0.19.2 as of 2026-12) differs: it needs Node 22.12+, supports DAVE (0.19.0+), has `@snazzah/davey` as a regular dependency since 0.19.1 (nothing extra to install), and needs an extra encryption library only when Node's crypto lacks `aes-256-gcm`; `tweetnacl` is no longer supported since 0.18.0. Because of the DAVE requirement above, require 0.19.1+ and follow **its** README (`npm view @discordjs/voice version`); details in the `discord-voice` skill. `generateDependencyReport()` from `@discordjs/voice` prints which opus, encryption and FFmpeg pieces it found: ask for its output when debugging.

### discord.py

- Install the `voice` extra: `python -m pip install -U "discord.py[voice]"`. In pyproject it is `PyNaCl>=1.6.0,<1.7` and `davey>=0.1.0`.
- Without davey, discord.py logs a warning at startup and raises `RuntimeError` when connecting to voice (the `discord-py` skill notes this behavior since 2.7.1).
- **FFmpeg** must be on PATH, or passed with `executable=` to `FFmpegPCMAudio`/`FFmpegOpusAudio`. Otherwise discord.py raises `ClientException` ("ffmpeg was not found.").
- **libopus:** discord.py ships the opus DLL for Windows. On Linux and macOS it loads the system library through `ctypes.util.find_library('opus')`; if that fails, encoding raises `OpusNotLoaded`. Install the OS opus package (search term `opus` / `libopus`) or call `discord.opus.load_opus()` with the library path.
- **Building PyNaCl from source** on Linux needs libffi and Python development headers (discord.py README: `libffi-dev` or `libffi-devel`, and the Python dev package). This only matters when pip cannot use a prebuilt wheel.
- `python -m discord -v` prints the Python, discord.py, aiohttp and davey versions.

## 4. git

Needed for version control and for most deploy flows (VPS pulls, PaaS builds, CI). env-check emits `git` (`warn`) only when it is missing. After installing, make sure `.env` is in `.gitignore` before the first commit (R1).

## 5. Tunnels for HTTP interactions

An HTTP-only app (Interactions Endpoint URL) needs a public HTTPS URL that reaches the local dev server. Any HTTPS tunnel or reverse proxy works; Discord's own guides use ngrok (https://docs.discord.com/developers/quick-start/getting-started, https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers) and cloudflared (https://docs.discord.com/developers/activities/development-guides/local-development). Do not push one product; offer whichever the user already has, and note that some require an account (which the user creates, not Claude).

What matters for Discord (https://docs.discord.com/developers/interactions/overview):

- Paste the tunnel URL (plus the route path) as the **Interactions Endpoint URL** on the app's General Information page. Discord saves it only if the endpoint answers the `PING` and validates the `X-Signature-Ed25519` / `X-Signature-Timestamp` headers (R9). Start the server and the tunnel first.
- Discord also sends deliberately invalid signatures in routine checks; an endpoint that accepts them gets its URL removed.
- Gateway delivery and HTTP delivery of interactions are **mutually exclusive**: once an Interactions Endpoint URL is set, interactions stop arriving over the Gateway for that application. Use a separate development application so a tunnel never captures production traffic; Discord's Activities guide describes one development app per developer as a typical pattern.
- Free or quick tunnels often change URL on every start: update the endpoint each time. The Activities guide warns that a tunnel domain you do not own could later be claimed by someone else; remove the URL when you stop testing.

## 6. Installing per OS

Workflow for every install Claude proposes:

1. **Pick the channel** from `os.packageManagers` in the env-check report (or the official installer when none fits). Prefer project-local installs (npm devDependencies, the venv) over global ones, and version managers over system packages for runtimes.
2. **Confirm the package name** before proposing it. Package IDs and formula names change, so never rely on memory:
   - Windows: `winget search <term>`, then `winget show --id <Id>`.
   - macOS: `brew search <term>`, then `brew info <formula>`.
   - Debian/Ubuntu: `apt-cache search <term>` and `apt-cache policy <package>` (shows the candidate version).
   - Fedora/RHEL: `dnf search <term>`, `dnf info <package>`.
   - Arch: `pacman -Ss <term>`.
   - Alpine: `apk search <term>`; openSUSE: `zypper search <term>`.
3. **Show the exact command and wait for a yes.** Explain anything that needs admin rights (`sudo`, an elevated terminal, a UAC prompt) before running it. Run one install at a time.
4. **Re-run env-check** after installing. On Windows, PATH changes reach only new terminals; ask the user to open a new one (or restart the Claude Code session) if a tool still looks missing.

Per-OS notes:

- **Windows.** winget is the default (`winget install --id <Id> -e` after confirming the id). Use choco or scoop only if the user already does (env-check lists them). Python on Windows is usually run through the `py` launcher (`py -3`); for the current installer story check https://www.python.org/downloads/windows/. Docker requires Docker Desktop (or WSL 2 with Docker Engine); systemd is not available, so a Windows machine is a development box, not the 24/7 host.
- **macOS.** Homebrew (https://brew.sh) or the official installers. Versioned formulae exist for runtimes (confirm with `brew info`). Docker requires Docker Desktop or another VM-based runtime.
- **Linux.** Distro packages for git, FFmpeg and opus are fine. Distro **Node and Python packages are often older than discord.js and this plugin need**: check `apt-cache policy` (or equivalent) against the requirements, and prefer a version manager or the official binaries when they are behind.
- **Official installers:** Node https://nodejs.org/en/download, Python https://www.python.org/downloads/, FFmpeg https://ffmpeg.org/download.html, git https://git-scm.com/downloads, Docker https://docs.docker.com/get-started/get-docker/.
- **Version managers** (as of 2026-12; check each project's README for install steps): Node: nvm (macOS/Linux), nvm-windows (a separate project), fnm, Volta. Python: uv (`uv python install`), pyenv, pyenv-win.

## 7. Search terms

Use these as the `<term>` in step 2, never as package IDs.

| Need | Search term | Needed when |
|---|---|---|
| Node.js | `node`, `nodejs` | discord.js, @discordjs/*, wrangler, pm2 |
| Python | `python` | discord.py |
| FFmpeg | `ffmpeg` | voice playback (both libraries) |
| Opus library | `opus`, `libopus` | discord.py voice on Linux/macOS |
| git | `git` | always |
| uv / pnpm / yarn / bun | the tool name | only if the project uses it |
| Tunnel | `cloudflared`, `ngrok` | HTTP interactions or Activities development |
| Docker | `docker` | Docker deploy target |
