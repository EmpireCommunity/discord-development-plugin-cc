> Verified: 2026-12-08 (pnpm 10.26 and 11.0 release notes, https://pnpm.io/settings/build, https://pnpm.io/settings/dependency-resolution). Package-manager behavior changes between releases: confirm each option in the current docs of the tool you use (npm, pnpm, Yarn, Bun, pip, uv, Dependabot, Renovate) before relying on it.

# Package supply chain for Discord apps

A Discord bot is an attractive target: every process holds a token that controls the bot in every server that installed it, and token-stealing code is a recurring finding in malicious npm and PyPI packages. A dependency runs with the same rights as your bot: it can read `process.env` / `os.environ`, the `.env` file and the token file. Treat each new dependency as code you are about to give the token to (R1).

## 1. Choose packages

- **Exact names only.** discord.js is `discord.js` plus the `@discordjs/*` scope (`@discordjs/rest`, `@discordjs/voice`, `@discordjs/builders`, …). discord.py is `discord.py` on PyPI (import name `discord`). Discord's own interaction helper for JavaScript is `discord-interactions`. Look-alike names (extra words such as "selfbot", "fix", "fast", "utils", swapped dots and dashes, different scopes) are how typosquats get installed.
- **Before adding a package:** who publishes it, how long it has existed, weekly downloads relative to its claims, a linked source repository whose code matches the published files, and whether it has install scripts. Prefer the library's own feature over a wrapper package.
- **Never** install packages that promise self-bots, "token checkers", nitro generators or user-account automation: they break the Terms (R13) and are a common malware lure.
- Copying code from a gist, a Discord server or an AI answer is a dependency too: read it for network calls and for anything touching the token.

## 2. Install reproducibly

| Ecosystem | Commit | Install in CI and production |
|---|---|---|
| npm | `package-lock.json` | `npm ci` (fails if the lockfile and `package.json` disagree) |
| pnpm | `pnpm-lock.yaml` | `pnpm install --frozen-lockfile` |
| Yarn (Berry) | `yarn.lock` | `yarn install --immutable` |
| Bun | `bun.lock` | `bun install --frozen-lockfile` |
| pip | a pinned `requirements.txt` with hashes (`pip-compile --generate-hashes`) | `pip install --require-hashes -r requirements.txt` |
| uv | `uv.lock` | `uv sync --locked` |

One package manager and one lockfile per project. Review lockfile diffs in pull requests: a new transitive package or a changed `resolved` URL is worth a look.

## 3. Install scripts

`preinstall`/`install`/`postinstall` scripts run arbitrary code at install time, on developer laptops and in CI, usually with secrets in the environment.

- npm runs dependency install scripts by default: set `ignore-scripts=true` in `.npmrc` (or pass `--ignore-scripts`). npm has no per-package allowlist, so rebuild the few packages that need it afterwards (`npm rebuild <pkg>` with scripts enabled for that one command) or use an allowlist tool. Yarn Berry also runs them by default and does not read `.npmrc`: set `enableScripts: false` in `.yarnrc.yml` and re-enable single packages with `dependenciesMeta.<pkg>.built: true` in `package.json`. pnpm (since v10) does not run dependency scripts unless the package is allowed. Since pnpm 10.26 the setting is `allowBuilds` in `pnpm-workspace.yaml`, a map from package patterns to `true` (run its scripts) or `false` (never). pnpm 11 removed the older `onlyBuiltDependencies`, `onlyBuiltDependenciesFile`, `neverBuiltDependencies`, `ignoredBuiltDependencies` and `ignoreDepScripts`, and no longer reads the `pnpm` field of `package.json`; `pnpm approve-builds` writes the entries for you. pnpm 11 also turns `strictDepBuilds` on by default, so an install fails (`ERR_PNPM_IGNORED_BUILDS`) when a dependency has a build script nobody has reviewed: decide `true` or `false` for it instead of disabling the check. Bun runs them only for packages in `trustedDependencies` plus its own built-in list of popular packages.
- In Discord projects the usual package that needs a build step is the **voice** stack: native opus bindings and some encryption libraries build or download binaries at install time. Allowlist exactly those, or use the pure-JavaScript alternative the `discord-voice` skill lists.
- Never run installs with the production token present. In CI, install in a job or step that has no Discord secrets; inject them only into the deploy or smoke-test step.

## 4. Updates without surprises

- Automate update pull requests (Dependabot or Renovate) so security fixes land quickly, and add a **release-age delay** (Renovate `minimumReleaseAge`, Dependabot `cooldown`) of a few days for non-security updates: most hijacked releases are found and pulled within days.
- pnpm 11 ships with these protections **on by default**: `minimumReleaseAge: 1440` (minutes, so a version must be a day old before pnpm installs it, transitive dependencies included), `strictDepBuilds: true` (see §3) and `blockExoticSubdeps: true` (only direct dependencies may come from git or tarball URLs). Keep them. Raise `minimumReleaseAge` if you want a longer delay; to exempt packages, list names or patterns in `minimumReleaseAgeExclude` (for example your own `@your-scope/*` packages when their updates already go through reviewed pull requests with provenance checks), never the Discord library or other third-party code. Before pnpm 11 they were off or did not exist yet: on an older pnpm, check which of them your version supports and set them yourself.
- Check advisories: `npm audit` (and `npm audit signatures` to verify registry signatures and provenance attestations), `pnpm audit`, `pip-audit` for Python. Treat findings in packages that run at runtime first.
- Read the changelog of discord.js, discord.py and Discord's own changelog when updating (`/discord-dev:changelog`); version bumps of the Discord library change behavior, not only security.
- Run the test suite (`discord-testing`) on every update PR; templates in this plugin run without a token or network so CI needs no secrets for it.

## 5. Contain the damage if a dependency is malicious

- **Separate apps:** a development app and token on laptops, the production token only on the production host (R1, `discord-testing`). A compromised laptop then only leaks a test bot.
- **Least privilege:** intents, scopes and bot permissions limited to what features use (R2, R3): a stolen token can only do what the bot may do.
- **Secrets as files** (`DISCORD_TOKEN_FILE` in the templates, mounted secrets) keep the token out of the environment that every child process inherits, though code running inside your process can still read the file.
- **Runtime:** containers as a non-root user with a read-only filesystem where possible; egress limited to Discord and the services you use when the platform allows it.
- **On suspicion:** reset the bot token in the Developer Portal first, then the client secret and webhook URLs, remove the package, rebuild from a clean lockfile, and follow the leak playbook in `secrets-and-tokens.md`.

## 6. Checklist

- [ ] Every Discord package name is exact and from the expected publisher.
- [ ] Lockfile committed; CI and production install from it in frozen mode.
- [ ] Install scripts disabled or allowlisted; no Discord secrets during install.
- [ ] Update bot with a release-age delay; advisories checked in CI.
- [ ] Dev and prod tokens separate; production token only on the production host.
