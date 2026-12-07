# Deploy targets

> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a, Cloudflare Workers secrets docs (only the sources actually used).

Discord sources: https://docs.discord.com/developers/platform/bots, https://docs.discord.com/developers/platform/interactions, https://docs.discord.com/developers/interactions/overview, https://docs.discord.com/developers/events/gateway, https://docs.discord.com/developers/interactions/application-commands, https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers. Library behavior: discord.js `Client#destroy()` (closes shards with code 1000), discord.py `Client.close()` / `Client.run()`. systemd, pm2, Docker and Cloudflare facts are not Discord's: each is marked "as of 2026-12" with its official page, and Claude should open that page when a flag or limit matters.

## Contents

1. Which target fits which app
2. Rules for every target
3. VPS with systemd
4. VPS with pm2
5. Docker and Compose
6. Cloudflare Workers (HTTP-only apps)
7. Generic PaaS
8. Command registration in CI
9. Graceful shutdown

## 1. Which target fits which app

Discord apps connect in two ways: a persistent Gateway WebSocket for real-time events, or an HTTP Interactions Endpoint that needs no persistent connection (https://docs.discord.com/developers/platform/bots, https://docs.discord.com/developers/platform/interactions). The Gateway is a stateful, long-lived connection (https://docs.discord.com/developers/reference), so a Gateway bot needs a process that stays up. Function-style serverless platforms run code per request and stop it afterwards, so they suit **HTTP-only interaction apps only**.

| Target | Gateway bot | HTTP-only app | Restarts and exit 78 | Secrets |
|---|---|---|---|---|
| VPS + systemd | yes (recommended on Linux) | yes, behind a reverse proxy with TLS | `Restart=on-failure` + `RestartPreventExitStatus=78` | `EnvironmentFile=` readable by root only |
| VPS + pm2 | yes | yes | `stop_exit_codes: [78]` + `exp_backoff_restart_delay` | process environment or `--env-file`, never the ecosystem file |
| Docker / Compose | yes | yes | no exit-code filter: cap retries with `on-failure:N` | `--env-file` / `env_file` at run time, or orchestrator secrets |
| Cloudflare Workers | **no** | yes | n/a (per request) | public IDs in `vars`; bot token (if any) with `wrangler secret put` |
| Other function serverless (Lambda-style) | **no** | yes, mind cold starts | n/a | platform secret store |
| PaaS | yes, as an always-on worker | yes, as a web service | platform restarts; check whether it can cap restarts | dashboard or CLI env vars |

Bots that need both (Gateway events plus HTTP interactions) run as a long-lived process and can serve the endpoint from the same host.

## 2. Rules for every target

- **R1, secrets.** The token, public key and any client secret come from the environment or the platform's secret store at run time. Never `ENV DISCORD_TOKEN=...` or a build `ARG` in a Dockerfile (both end up in the image), never a committed `.env`, never a token in the pm2 file or systemd unit. Keep `.env` out of the build context (`.dockerignore`) and the repo (`.gitignore`). Env var names are fixed plugin-wide: `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID`, `DISCORD_DEV_GUILD_ID`, `DISCORD_PUBLIC_KEY`.
- **R6, commands.** Register application commands from a deploy script or CI step, never on every boot (section 8).
- **Fatal close codes stop the process.** 4004, 4010, 4011, 4012, 4013 and 4014 cannot be fixed by restarting. The `discord-gateway` skill's examples exit with code **78** for them; configure the supervisor not to restart on 78. A restart loop spends one Identify each time, and hitting the daily limit (1,000 per 24 h by default) terminates all sessions and resets the token (https://docs.discord.com/developers/events/gateway).
- **Back off other crashes.** Restart after a delay that grows, not instantly.
- **One process per shard set.** Two copies of an unsharded Gateway bot each open a session and both handle every event (double replies, "Interaction has already been acknowledged"). Run exactly one instance, or shard (`scaling.md`).
- **Build before deploy.** Compile TypeScript in CI or the image build, not at boot. Install production dependencies only.
- **Graceful shutdown** on SIGTERM (section 9).
- **Log to stdout/stderr** and let the supervisor collect it (`scaling.md`).

## 3. VPS with systemd

Linux only. Example unit: `examples/deploy/discord-bot.service`.

1. Create a dedicated user without login rights and put the app in a fixed folder (for example `/opt/discord-bot`).
2. Install the runtime (`dev-environment.md`), then dependencies: `npm ci --omit=dev` after building, or a venv with `pip install -r requirements.txt`.
3. Put secrets in an env file such as `/etc/discord-bot/env` owned by root with mode `600`. systemd reads `EnvironmentFile=` before dropping privileges, so the bot user does not need read access to the file.
4. Copy the unit to `/etc/systemd/system/discord-bot.service`, adjust `User=`, `WorkingDirectory=` and the absolute `ExecStart=` path (`command -v node`; a node installed by nvm lives under a home folder, which `ProtectHome=yes` hides, so install a system-wide runtime or relax that line).
5. `sudo systemctl daemon-reload`, `sudo systemctl enable --now discord-bot`, then `systemctl status discord-bot` and `journalctl -u discord-bot -f` for logs.
6. Update: pull or copy the new build, install, `sudo systemctl restart discord-bot`.

Directives used (as of 2026-12; see `man systemd.service`, `man systemd.unit`, `man systemd.exec`, or https://www.freedesktop.org/software/systemd/man/):

- `Restart=on-failure` restarts after a non-zero exit or a signal; `RestartSec=` sets the delay.
- `RestartPreventExitStatus=78` never restarts on exit code 78 (the fatal-config convention).
- `StartLimitIntervalSec=` and `StartLimitBurst=` (in `[Unit]`) stop restarting after too many starts in a window. Newer systemd versions also offer growing restart delays (`RestartSteps=`, `RestartMaxDelaySec=`); check the host's `man systemd.service` before using them.
- `TimeoutStopSec=` is how long systemd waits after SIGTERM before SIGKILL; make it longer than the bot's shutdown.
- `StateDirectory=` creates a writable `/var/lib/<name>` for SQLite or other state while `ProtectSystem=strict` keeps the rest read-only.

## 4. VPS with pm2

Works on Linux, macOS and Windows for supervision; boot persistence differs per OS. Example: `examples/deploy/ecosystem.config.cjs`. Docs (as of 2026-12): https://pm2.keymetrics.io/docs/usage/application-declaration/ and https://pm2.keymetrics.io/docs/usage/restart-strategies/.

- Install with `npm install -g pm2` (a global install: confirm first).
- `pm2 start ecosystem.config.cjs`, `pm2 logs discord-bot`, `pm2 status`.
- `stop_exit_codes: [78]` stops auto-restart for the fatal-config exit code. `exp_backoff_restart_delay` grows the delay between crash restarts. `max_restarts` with `min_uptime` stops after repeated quick crashes. `kill_timeout` is the grace period between SIGINT and SIGKILL on stop.
- Boot persistence: `pm2 startup` prints a command to run with admin rights, then `pm2 save` stores the process list. On Windows check the pm2 docs; `pm2 startup` targets Unix init systems.
- Log rotation is not on by default; the `pm2-logrotate` module adds it.
- Python bots: set `script` to the entry file and `interpreter` to the venv's Python (absolute path).
- Do not use pm2 cluster mode or `instances > 1` for a Gateway bot (duplicate sessions). Sharding is done by the library (`scaling.md`).

## 5. Docker and Compose

Examples: `examples/deploy/node.dockerfile`, `examples/deploy/python.dockerfile`, `examples/deploy/dockerignore`, `examples/deploy/compose.yaml`. Docker docs (as of 2026-12): https://docs.docker.com/reference/dockerfile/, https://docs.docker.com/engine/containers/start-containers-automatically/, https://docs.docker.com/reference/compose-file/services/.

- **Image:** an official runtime image pinned to a major version, slim variant, run as a non-root user, exec-form `CMD` so signals reach the runtime. Build TypeScript in a build stage and copy only the output.
- **Secrets at run time:** `docker run --env-file .env ...` or Compose `env_file:`; in an orchestrator, its secret store. `docker inspect` shows env values, so protect the host.
- **Restart policy:** Docker cannot skip a specific exit code. Use `on-failure` with a retry cap (`--restart on-failure:5`, Compose `restart: on-failure:5`) so a fatal exit 78 stops after a few attempts instead of burning Identifies forever. `always` and `unless-stopped` loop forever on a bad token. Alert on a stopped container.
- **Signals:** `docker stop` sends SIGTERM, then SIGKILL after a grace period (10 s by default; `--stop-timeout`, Compose `stop_grace_period`). Node as PID 1 gets no default SIGTERM handling: handle it in code (`examples/js/graceful-shutdown.ts`) and/or add `--init` (Compose `init: true`). For a discord.py bot that relies on `client.run()` without a SIGTERM handler, `STOPSIGNAL SIGINT` makes Docker send the signal `run()` already treats as a clean stop.
- **HEALTHCHECK** only marks the container unhealthy; plain Docker does not restart it. Orchestrators and some PaaS act on it.
- **Voice:** install `ffmpeg` (and for discord.py on Debian-based images, the opus library) with the image's package manager in the Dockerfile; the examples have the lines commented out. Confirm package names for the base image's distro.
- **Architecture:** building on an ARM Mac for an x86 server needs `docker buildx build --platform linux/amd64`.

## 6. Cloudflare Workers (HTTP-only apps)

Discord's tutorial (https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers) hosts an HTTP interactions app on Workers. What it establishes:

- The app receives interactions at the Interactions Endpoint URL and must verify the Ed25519 signature on each request and answer `PING` (R9). The `discord-interactions` skill has a Worker example (`examples/js/http-interactions-worker.ts`) and the verification details.
- The tutorial stores every value with `wrangler secret put`. `DISCORD_PUBLIC_KEY` and `DISCORD_APPLICATION_ID` are public, so prefer plain `vars` in `wrangler.jsonc`; keep only `DISCORD_TOKEN` as a secret, and only when handlers call the REST API as the bot. `wrangler secret put` creates and deploys a new Worker version immediately (`wrangler versions secret put` for gradual deployments); declare the token under `secrets.required` so `wrangler deploy` fails without it, and run `wrangler types` to type `env` (as of 2026-12; https://developers.cloudflare.com/workers/configuration/secrets/). The tutorial names its guild variable `DISCORD_TEST_GUILD_ID`; this plugin uses `DISCORD_DEV_GUILD_ID`, which only the command deploy script needs.
- Commands are registered by a separate script run from a terminal or CI, not inside the Worker (R6).
- Workers **cannot fetch non-ephemeral Discord CDN media** (403); ephemeral CDN media works.
- Local development uses the local dev server plus a tunnel, then the endpoint is switched to the Worker URL after publishing.

The tutorial is dated: it names `wrangler publish`, a wrangler beta and Node 16. Current wrangler uses `wrangler deploy` and `wrangler dev`, with local values in a git-ignored `.dev.vars` (or `.env`, not both) file (as of 2026-12; confirm at https://developers.cloudflare.com/workers/wrangler/commands/). CPU time, request and `waitUntil` limits depend on the plan: read https://developers.cloudflare.com/workers/platform/limits/ before promising that a handler fits. Long work: respond with a deferred response, then finish via `ctx.waitUntil` or a Queue and edit `@original` within the 15-minute token window (R5; details in the `discord-interactions` skill).

Gateway libraries (a discord.js `Client`, discord.py) do not run on Workers. If the inferred target is `workers` but the project is a Gateway bot, say so and propose a long-lived target.

## 7. Generic PaaS

Platforms differ; check the platform's docs for each item.

- **Gateway bot:** deploy as a background **worker** with no public port (Procfile-style platforms use a `worker:` process type), on a plan that never sleeps. Free tiers that sleep when idle drop the Gateway connection.
- **HTTP-only app:** deploy as a web service listening on the port the platform provides (often `$PORT`). Scale-to-zero means cold starts; the interaction must still be answered within 3 seconds (R5), so defer early or keep one instance warm.
- **Instances:** exactly one for an unsharded Gateway bot. Rolling or zero-downtime deploys start the new instance before stopping the old one, which briefly runs two sessions; prefer a stop-then-start (recreate) strategy for Gateway bots.
- **Restarts:** the platform restarts crashed processes. Find out whether it can cap restarts; if not, make the bot log fatal-config errors loudly and alert on crash loops, since exit 78 alone will not stop it.
- **Secrets:** set them as environment variables in the dashboard or CLI; never commit them for the platform's build.
- **Activities:** a static frontend plus a small backend for the OAuth2 code exchange; see the `discord-activities` skill and https://docs.discord.com/developers/activities/overview.

## 8. Command registration in CI

R6 in practice (https://docs.discord.com/developers/interactions/application-commands):

- A deploy step runs the project's command deploy script (bulk overwrite) with `DISCORD_TOKEN` and `DISCORD_APPLICATION_ID` from the CI secret store. Production registers globally; a staging or dev job registers to `DISCORD_DEV_GUILD_ID`.
- Run it only when command definitions change (path filter or a manual job), after tests pass, and before or together with the code that handles the new commands.
- There is a limit of 200 command creates per day per guild; re-registering on every boot or every shard start burns it and races between processes.
- Ready-made scripts: the `discord-interactions` skill (`examples/js/deploy-commands.ts`), the `discord-js` skill (`examples/js/deploy-commands.ts`) and the `discord-py` skill (`examples/py/sync_commands.py`).

## 9. Graceful shutdown

On SIGTERM (systemd, Docker, PaaS) or SIGINT (Ctrl+C, pm2):

1. Stop taking new work (close the health or HTTP server, stop schedulers).
2. Let in-flight work finish within the supervisor's grace period.
3. Close the Gateway: discord.js `await client.destroy()`, discord.py `await client.close()`. Both close with code 1000, which invalidates the session so the bot shows offline at once (https://docs.discord.com/developers/events/gateway). A killed process instead leaves Discord to time the session out.
4. Close database pools, flush logs, exit 0.

Notes:

- discord.py's `client.run()` treats Ctrl+C (KeyboardInterrupt) as a clean stop but installs no SIGTERM handler. Add one with `loop.add_signal_handler` (Unix only; https://docs.python.org/3/library/asyncio-eventloop.html#unix-signals) as in `examples/py/graceful_shutdown.py`, or make the supervisor send SIGINT (`KillSignal=SIGINT` in systemd, `STOPSIGNAL SIGINT` in Docker).
- Windows has no SIGTERM from service managers; Ctrl+C arrives as SIGINT in Node.
- Make the supervisor's grace period (`TimeoutStopSec`, `kill_timeout`, `stop_grace_period`) longer than the shutdown takes.
