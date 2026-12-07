---
name: discord-deploy-and-scale
description: Use when the user is preparing a machine to develop a Discord bot or app, or deploying, hosting and running one in production with discord.js or discord.py. Triggers include "set up my environment", "what do I need to install", wrong Node or Python version, npm, pnpm, yarn, bun, venv, uv or poetry setup, "ffmpeg not found", opus, PyNaCl or davey voice dependencies, a tunnel (ngrok, cloudflared) to test an Interactions Endpoint URL locally, "deploy my discord bot", "host 24/7", "bot goes offline when I close the terminal", "bot keeps restarting" or crash loops, VPS, "Dockerfile for discord.py", Docker Compose, pm2, systemd, Cloudflare Workers, Railway, Fly or Render style PaaS, graceful shutdown, command deploys in CI, health checks, production logging, host memory limits, a database for bot state, scaling a growing bot, and the /discord-dev:doctor report from env-check.mjs. Not for Gateway sharding internals or close codes (use discord-gateway) or library code (use discord-js or discord-py).
---

# Discord deploy and scale

This skill covers the machine around the code: what to install to develop a Discord app on Windows, macOS or Linux, where to run it in production, how to keep it running, and what changes as it grows. It backs `/discord-dev:doctor`, which runs `scripts/env-check.mjs` and uses this skill to explain gaps and propose installs.

## Mental model

1. **The app type decides the host.** A Gateway bot holds a persistent WebSocket and must run as a long-lived process. An HTTP-only interactions app receives POST requests at its Interactions Endpoint URL and needs no persistent connection (https://docs.discord.com/developers/platform/bots, https://docs.discord.com/developers/platform/interactions). So serverless and edge platforms (Cloudflare Workers, Lambda-style functions) fit **HTTP-only apps only**. An Activity is a static frontend plus a small backend.
2. **"Running" means supervised.** A bot started from a terminal dies with the terminal, a crash, or a reboot. Production needs a supervisor (systemd, pm2, Docker's restart policy, or a PaaS) that starts it at boot and restarts it after crashes, with backoff.
3. **Some failures must not restart.** A bad token or disallowed intents (close codes 4004, 4010-4014) cannot be fixed by restarting, and every restart spends one of the 1,000 daily Identifies; running out resets the token (https://docs.discord.com/developers/events/gateway). The `discord-gateway` skill's examples exit with code **78** for these; every supervisor config here refuses to restart on 78, or (Docker, which cannot filter exit codes) caps the retries.
4. **Configuration comes from the environment.** Same image or build for dev and prod; the token and IDs come from env vars or the platform's secret store at run time (R1). Variable names are fixed plugin-wide: `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID`, `DISCORD_DEV_GUILD_ID`, `DISCORD_PUBLIC_KEY`.
5. **Deploying code and deploying commands are separate steps.** Commands are registered from a script or CI job when they change, never on boot (R6).
6. **Scale a Gateway bot with shards, not replicas.** Two copies of the same unsharded bot both receive and answer every event.

## Running /discord-dev:doctor

The command runs:

```
node ${CLAUDE_PLUGIN_ROOT}/scripts/env-check.mjs --cwd <project> --mode dev|deploy [--target vps|docker|workers|paas]
```

It prints a JSON report and changes nothing. Then:

1. **Parse the report.** If it has `error`, show it and stop. Note `os.platform`, `os.distro`, `os.packageManagers`, `project.languages`, `project.features` and `checks[]`.
2. **Triage `checks[]` by status.** `missing`, `outdated` and `mismatch` block work; `warn` is a risk to fix; `info` is context. An `env-ignored` warning is a secret-leak risk (R1): handle it first. The meaning of every status and check id, and what the report does not cover, is in `references/env-check-report.md`; read it before explaining a report.
3. **Add what the script cannot judge.** It compares versions with declared ranges only. Also flag an end-of-life Node or Python, missing libopus for discord.py voice on Linux or macOS, a missing tunnel for HTTP-interactions development, and a deploy target that does not fit the app type.
4. **Propose fixes, one per gap,** following "Installing tools safely" below. Prefer fixes inside the project (dependencies, venv) over machine-wide installs.
5. **Re-run env-check** after changes and report what is now `ok`.

In `deploy` mode, if `deploy-target` is `warn`, ask which target the user wants (VPS, Docker, Workers, PaaS) and re-run with `--target`. Deploy mode never deploys; it only checks the tools that target needs.

## Development environment at a glance

| Stack | Runtime | Package manager | Voice extras | Notes |
|---|---|---|---|---|
| discord.js 14 | Node: discord.js declares `>=18`, `@discordjs/core` and `@discordjs/ws` `>=20`. Recommend **Node 24 or 26 LTS** (as of 2026-12: 26 is Active LTS, 24 and 22 are in maintenance; check https://nodejs.org/en/about/previous-releases). `@discordjs/voice` 0.19.x needs Node 22.12+ | npm, pnpm, yarn or bun: whichever the lockfile says | current `@discordjs/voice` (DAVE support), an opus library, FFmpeg, maybe an encryption library: follow the installed version's README | TypeScript, `tsx`, `@types/node` as devDependencies |
| discord.py 2.x | Python: package declares `>=3.8`; this plugin targets **3.10+**; prefer a release with security support (https://devguide.python.org/versions/) | venv + pip, uv or poetry | `discord.py[voice]` (PyNaCl and davey), FFmpeg, system libopus on Linux/macOS | Never mix discord.py with forks in one environment |
| Any HTTP-only app | as above | as above | n/a | A tunnel for local testing of the Interactions Endpoint URL |

Voice matters more than it looks: since 2026-03-01 Discord accepts only DAVE end-to-end encrypted calls, so outdated voice packages can no longer join (changelog 2025-09-02, https://docs.discord.com/developers/change-log). Always install git. Full detail, per-OS notes and search terms: `references/dev-environment.md`.

**Tunnels.** Any HTTPS tunnel works (Discord's guides show ngrok and cloudflared). Start the server first, because Discord sends a `PING` and checks signature validation when the Interactions Endpoint URL is saved (R9). Setting that URL moves interaction delivery off the Gateway for that application, so use a separate development application and remove the URL when done (https://docs.discord.com/developers/interactions/overview).

## Installing tools safely

Never install anything or change the machine's configuration without the user's explicit yes. For each gap:

1. **Pick the channel** from `os.packageManagers`: winget on Windows, Homebrew on macOS, apt, dnf, pacman, apk or zypper on Linux, or the official installer. Use choco or scoop only if the user already does. For runtimes, a version manager (nvm, fnm, Volta; uv or pyenv) is often better than the OS package, because distro Node and Python can be older than what the libraries need.
2. **Confirm the package name live** before proposing it, because IDs and formula names change: `winget search <term>` / `winget show --id <Id>`, `brew search <term>` / `brew info <formula>`, `apt-cache search <term>` / `apt-cache policy <pkg>`, `dnf search` / `dnf info`, `pacman -Ss`. Do not write a package ID from memory.
3. **Show the exact command,** say whether it needs admin rights (sudo, an elevated terminal, a UAC prompt), and wait for confirmation. Run one install at a time and show its output.
4. **Verify:** re-run env-check. On Windows a new terminal (or a restarted session) is needed before PATH changes show up.

Global installs (`npm install -g pm2`, `wrangler` globally) also need a yes; suggest the project-local form when one exists (`npm i -D wrangler`).

## Choosing a deploy target

| The app is... | Good targets | Avoid |
|---|---|---|
| Gateway bot (events, prefix commands, voice, presence) | Linux VPS + systemd; VPS + pm2; Docker/Compose on a VPS; PaaS **worker** on an always-on plan | Workers and other function serverless; free tiers that sleep; a home PC for 24/7 |
| HTTP-only interactions app | Cloudflare Workers; other serverless; PaaS web service; any VPS behind TLS | Hosts whose cold start can exceed the 3-second deadline (R5) unless you defer immediately |
| Both (Gateway + HTTP endpoint) | VPS or Docker; PaaS service that is both always-on and web-exposed | Serverless |
| Activity | Static hosting for the client plus a small backend for the OAuth2 code exchange (`discord-activities` skill) | Exposing the client secret to the browser (R19) |

Per-target steps, directive names and caveats are in `references/deploy-targets.md`. Highlights:

- **VPS + systemd** (Linux): `Restart=on-failure`, `RestartSec=`, `RestartPreventExitStatus=78`, `StartLimitBurst=`; secrets in a root-only `EnvironmentFile=`; logs in `journalctl`. Example: `examples/deploy/discord-bot.service`.
- **VPS + pm2:** `stop_exit_codes: [78]`, `exp_backoff_restart_delay`, `max_restarts` with `min_uptime`; one instance in fork mode; `pm2 startup` plus `pm2 save` for boot. Example: `examples/deploy/ecosystem.config.cjs`.
- **Docker:** slim official image, non-root user, exec-form `CMD`, no secrets in `ENV` or `ARG`, `--env-file` at run time. Docker cannot skip one exit code, so use `on-failure:5` (never `always`) to stop a fatal-config loop. Examples: `examples/deploy/node.dockerfile`, `python.dockerfile`, `compose.yaml`, `dockerignore`.
- **Cloudflare Workers:** HTTP-only. Public key and application ID as `vars` in `wrangler.jsonc`; only the bot token (if handlers call the API as the bot) via `wrangler secret put`, which deploys immediately; non-ephemeral Discord CDN media cannot be fetched from Workers (https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers). The tutorial predates current wrangler (it says `wrangler publish` and Node 16); check Cloudflare's docs for commands and plan limits. Worker code lives in the `discord-interactions` skill.
- **PaaS:** run a Gateway bot as a single always-on worker with a stop-then-start deploy (rolling deploys briefly run two sessions); run an HTTP app as a web service on the platform's port.

## Production rules

These apply the development rules in `discord-app-architecture` to hosting.

- **R1:** secrets only from env vars or a secret store at run time. Keep `.env` in `.gitignore` and `.dockerignore`; never put a token in a Dockerfile, unit file, pm2 file, CI log or image layer. If one leaks, follow the `discord-security-compliance` skill.
- **R6:** register commands from a deploy script or a CI step that runs when command definitions change; global in production, `DISCORD_DEV_GUILD_ID` in development. Never on boot or per shard (200 creates per day per guild, https://docs.discord.com/developers/interactions/application-commands).
- **R10, fatal codes:** exit 78 on 4004, 4010-4014 and configure the supervisor not to restart on it; restart other crashes with a growing delay. Code for this: the `discord-gateway` skill's examples.
- **Graceful shutdown:** on SIGTERM or SIGINT stop new work, close the Gateway (`client.destroy()` / `await client.close()`, code 1000, so the bot goes offline at once), close databases, exit 0. discord.py's `client.run()` handles Ctrl+C but not SIGTERM; add a handler or send SIGINT. Examples: `examples/js/graceful-shutdown.ts`, `examples/py/graceful_shutdown.py`.
- **One instance** of an unsharded Gateway bot. More capacity means shards.
- **Build before deploying;** install production dependencies only; pin the runtime major in the image or unit.
- **R5:** an HTTP app must answer within 3 seconds even on a cold start; defer first when work is slow.
- **R7:** health checks and monitors must not poll the Discord API.

## Scaling, briefly

Read `references/scaling.md` when the bot grows or the user asks about performance:

- **Sharding** is mandatory from 2,500 guilds per shard; topology goes from internal sharding, to one process per shard, to multiple hosts. Mechanics and code live in the `discord-gateway` skill.
- **Memory:** caches dominate. Use minimal intents (R2) and the library cache limits (`discord-js`, `discord-py` skills); set a memory limit at the supervisor.
- **State:** move anything that must survive restarts or be shared between shards into a database (SQLite for one process, a server database or Redis beyond). Snowflakes as strings or 64-bit ints (R16).
- **Observability:** logs to stdout with shard and guild IDs, never tokens; track Gateway latency, 429s and 10062 errors; alert on exit 78 and crash loops.
- **Health checks:** ready + finite latency for Gateway bots; a separate `GET /healthz` for HTTP apps, never the signed interactions route.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Bot goes offline when the terminal closes or the PC sleeps | Not supervised | Run it under systemd, pm2, Docker or a PaaS worker on an always-on host. |
| Restarts forever after "Authentication failed" or "Used disallowed intents"; token later reset | Supervisor restarts on fatal codes and burns Identifies | Exit 78 on fatal codes; `RestartPreventExitStatus=78`, `stop_exit_codes: [78]`, Docker `on-failure:5`. Fix the token or intents. |
| Two replies to every command, or 40060 "already acknowledged" | Two processes on the same token (old instance, rolling deploy, pm2 cluster, second replica) | Run one instance; stop-then-start deploys; shard instead of replicating. |
| `ffmpeg was not found.` (discord.py) or an FFmpeg error from discord.js voice | FFmpeg not on PATH for the bot's process | Install it for the OS (or `ffmpeg-static` for discord.js); in Docker, install it in the image; restart the terminal or service so PATH updates. |
| `OpusNotLoaded` (discord.py, Linux/macOS) | System libopus missing | Install the OS opus package or call `discord.opus.load_opus()` with its path. |
| `RuntimeError` mentioning davey, or voice never connects | Voice extras missing or an outdated voice package without DAVE | `pip install -U "discord.py[voice]"`; update `@discordjs/voice` and check `generateDependencyReport()`. |
| Engine warnings or syntax errors on install or start | Node older than `engines.node` | Install Node 24 or 26 LTS (as of 2026-12) or switch with a version manager. |
| npm install lists packages whose install scripts are not reviewed (`esbuild`, `workerd`), or such a package later fails at run time | npm 11's `allowScripts` policy (advisory as of 2026-12; strict mode or a future default blocks the scripts) | Explain it; with the user's yes run `npm approve-scripts <pkg>`; never "fix" it with `--ignore-scripts`. See `references/dev-environment.md`. |
| Works locally, crashes on the server with a missing token | Env vars not passed to the supervised process | `EnvironmentFile=`, `--env-file`, Compose `env_file`, the PaaS dashboard; check the variable names. |
| Interactions Endpoint URL will not save | Server or tunnel not running, or PING/signature check fails | Start both first; verify signatures (R9); see the `discord-interactions` skill. |
| Gateway bot stopped receiving slash commands after testing an HTTP endpoint | An Interactions Endpoint URL is set on that application | Remove the URL, or use a separate dev application for HTTP tests. |
| HTTP app on a sleeping tier fails the first command ("The application did not respond") | Cold start exceeds the 3-second deadline | Keep an instance warm, defer immediately, or move to an edge or always-on host. |
| Container ignores `docker stop` for 10 s, then is killed | No SIGTERM handling, shell-form `CMD`, or Node as PID 1 | Exec-form `CMD`, handle SIGTERM, `--init` / `init: true`. |
| Memory grows until the host kills the bot | Unbounded caches or leaks | Cache limits and sweepers, minimal intents, a memory limit; see `references/scaling.md`. |

## References

- `references/env-check-report.md`: report fields, the six statuses, every check id with its fix, and what the report does not check. Read before explaining a `/discord-dev:doctor` result.
- `references/dev-environment.md`: runtime requirements from the library sources, package managers, voice dependencies for both libraries, tunnels, per-OS install workflow and search terms.
- `references/deploy-targets.md`: target selection, systemd, pm2, Docker and Compose, Cloudflare Workers, generic PaaS, command registration in CI, graceful shutdown.
- `references/scaling.md`: production sharding topology, caching and memory, databases, logging and metrics, health checks.

## Examples

- `examples/deploy/node.dockerfile`: multi-stage discord.js (TypeScript) image, non-root, no secrets.
- `examples/deploy/python.dockerfile`: discord.py image with a venv, non-root, `STOPSIGNAL SIGINT`.
- `examples/deploy/dockerignore`: copy as `.dockerignore`; keeps `.env` out of the build context.
- `examples/deploy/compose.yaml`: one bot service with `env_file`, `restart: on-failure:5`, `init: true`.
- `examples/deploy/discord-bot.service`: systemd unit with `RestartPreventExitStatus=78` and sandboxing.
- `examples/deploy/ecosystem.config.cjs`: pm2 config with `stop_exit_codes: [78]` and exponential backoff.
- `examples/js/graceful-shutdown.ts`, `examples/py/graceful_shutdown.py`: signal handling, clean Gateway close, optional `/healthz`.

## Official docs

Append `.md` to any docs URL for the current page as markdown; https://docs.discord.com/llms.txt indexes every page. Fetch the live page when exact limits or recent changes matter (R17).

- https://docs.discord.com/developers/platform/bots
- https://docs.discord.com/developers/platform/interactions
- https://docs.discord.com/developers/interactions/overview
- https://docs.discord.com/developers/events/gateway
- https://docs.discord.com/developers/interactions/application-commands
- https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers
- https://docs.discord.com/developers/topics/voice-connections
- https://docs.discord.com/developers/activities/development-guides/local-development
- https://docs.discord.com/developers/change-log

Non-Discord (as of 2026-12; open the live page before relying on a flag or limit): https://nodejs.org/en/about/previous-releases, https://devguide.python.org/versions/, https://www.freedesktop.org/software/systemd/man/, https://pm2.keymetrics.io/docs/usage/restart-strategies/, https://docs.docker.com/engine/containers/start-containers-automatically/, https://developers.cloudflare.com/workers/platform/limits/.
