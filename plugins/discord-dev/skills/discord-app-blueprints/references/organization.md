> Verified: 2026-12-07 (O9 plural forms: 2026-12-08, CLDR rules via Node 24 Intl.PluralRules) against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a (65232c3), the plugin templates, example/cc-discord-framework@62fb29f (MIT), discord-example-app@0cb592a (MIT), pronoun-bot@37cfe95 (MIT), airhornbot@2424119 (no license file: described only, nothing copied).

# Organization rules O1–O12

These rules decide **where code goes** in a Discord app. They sit on top of the development rules R1–R19 (`discord-app-architecture` skill, `references/rules.md`) and never restate them: when a rule depends on one, it cites it. Cite these as O1–O12. Library-level layouts are in the `discord-js` and `discord-py` skills (`references/project-structure.md`); hosting and scaling in `discord-deploy-and-scale`; test layers in `discord-testing`.

| ID | Rule |
|---|---|
| O1 | Group code by feature once the app has about ten commands, or features that share nothing |
| O2 | Thin handlers → services → repositories; no Discord objects below the service layer |
| O3 | One interaction router and one event registry; route components by `custom_id` prefix |
| O4 | One typed config module, validated at startup; separate dev and prod applications |
| O5 | Structured logs with per-interaction correlation; no secrets or message content |
| O6 | Classify errors: user errors, expected Discord errors, bugs, fatal configuration |
| O7 | Persist with migrations; IDs as strings or BIGINT; per-guild settings with defaults |
| O8 | Background jobs are stored in the DB, idempotent, non-overlapping, and run in exactly one place |
| O9 | Localize with command localizations and the interaction's `locale`; choose plural forms with CLDR rules and never show a raw key |
| O10 | Gate features per guild in data (a `guild_features` table), not with per-guild command sets or code branches |
| O11 | Tests mirror features and follow the `discord-testing` layers |
| O12 | Version releases; deploy commands from CI only when their payload changes |

---

## O1. Group code by feature once the app has about ten commands, or features that share nothing

**Rule.** Start with the template's layer folders (`commands/`, `components/`, `events/`). When the app grows past roughly ten commands, or two features share nothing, move to one folder per feature that holds its command definitions, handlers, components, service, repository, strings and tests. Shared plumbing (router, logger, DB client, errors) goes in `core/`.

**Why.** Layer folders scatter one feature over five places; deleting or disabling a feature then means hunting. Feature folders make ownership, flags (O10) and tests (O11) line up.

**discord.js.** Each `features/<name>/index.ts` exports `{ commands, components, events, jobs }`; the bootstrap and `deploy-commands.ts` iterate over a list of features instead of reading flat folders (the template's `loadCommands(dir)` loader would need this small change).

**discord.py.** Each feature is an extension package `bot/features/<name>/` whose `__init__.py` defines `async def setup(bot)` and adds its cog; `setup_hook` loads `bot.features.<name>`. Extension names are dotted module paths (`discord-py` skill).

```
src/                                   bot/
├── index.ts         bootstrap only    ├── __main__.py, config.py, client.py
├── config.ts        O4                ├── core/      db.py, errors.py, log.py
├── core/            router, errors,   └── features/
│                    logger, db           └── tickets/
├── features/tickets/                         ├── __init__.py  setup(bot)
│   ├── commands.ts  data + thin execute      ├── cog.py       commands, DynamicItem
│   ├── components.ts prefix ticket:v1        ├── service.py   no discord imports
│   ├── service.ts   logic, plain types       └── repo.py      SQL
│   ├── repo.ts      SQL                migrations/
│   └── index.ts     feature manifest   tests/features/tickets/
└── deploy-commands.ts
```

**Source.** Template layouts (`templates/bot-discordjs-ts`, `templates/bot-discordpy`); cc-discord-framework `client/src/commands/{ai,music,system}/` and its feature plugins under `plugins/*` with their own `tests/`.

## O2. Thin handlers → services → repositories

**Rule.** A handler parses the interaction (options, `custom_id` args, user/guild IDs as strings), calls one service function, and turns the result into a response. Services take plain values and return plain values or throw `UserError` (O6). Repositories own SQL/KV access. No `Interaction`, `Guild`, `Client` or `discord.*` model crosses below the service layer.

**Why.** Plain-data services are unit-testable without fakes (layer 1 in `discord-testing`), reusable from jobs (O8), HTTP routes and a future HTTP-interactions or worker architecture (`scale-architecture.md`, stage 3). Handlers stay short enough to answer within 3 s (R5).

**discord.js.** `execute(interaction)` → `await interaction.deferReply()` if slow → `service.closeTicket({ guildId, userId, ticketId })` → `editReply`. Services never import `discord.js`.

**discord.py.** The cog method does the same with `interaction.guild_id`, `interaction.user.id`; `service.py` has no `import discord`.

**Source.** `discord-js` skill project-structure ("keep business logic out of handlers"); pronoun-bot keeps storage in `src/guild-config-store.ts` and `src/role-store.ts`, separate from `src/commands/*` and `src/components/*`; airhornbot's `bot/src/utils/QueueHandler.ts` owns all usage-counter writes.

## O3. One interaction router and one event registry

**Rule.** Exactly one entry point receives interactions: it dispatches commands by name, autocomplete by command, and components/modals by the `custom_id` prefix (`<namespace>:v<n>`, R12). Unknown prefixes get an ephemeral "expired, run the command again" reply. Events are registered in one place that wraps every listener in error handling.

**Why.** One router gives one place for correlation (O5), error taxonomy (O6), feature gates (O10) and metrics. Prefix routing survives restarts and works unchanged over HTTP.

**discord.js.** The template's `events/interaction-create.ts` plus `splitCustomId()` and `registerEvent()` in `structures.ts` (listeners are not awaited by the emitter, so errors are caught there).

**discord.py.** `CommandTree` dispatches commands; components use persistent views or `DynamicItem` templates registered in `setup_hook`/`cog_load` (template `bot/cogs/counter.py`); one `AppTree.on_error`.

**Source.** `templates/bot-discordjs-ts/src/structures.ts`; pronoun-bot `src/index.ts` (one Worker route, command map by name, component map keyed by the text before the first `:`); airhornbot `bot/src/discord/listeners/InteractionCreateListener.ts` (button `custom_id` is JSON with a `name` and a `v` version; outdated versions get an ephemeral "outdated" reply).

## O4. One typed config module, validated at startup; separate dev and prod apps

**Rule.** Only `config.ts` / `config.py` reads the environment. It validates every value at startup and exports a frozen, typed object. Use the plugin-wide names `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY`, `DISCORD_DEV_GUILD_ID` (Activities: `VITE_DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`). Run a **separate Discord application** for development and production, each with its own token and `.env`.

**Why.** A typo fails at boot, not hours later in a rarely used path. Separate apps keep test commands, intents and tokens out of production (R1, R6).

```ts
// src/config.ts — builds on the template's loadEnv/requireEnv/optionalEnv helpers
loadEnv();
export const config = Object.freeze({
	token: requireEnv('DISCORD_TOKEN'),
	applicationId: requireEnv('DISCORD_APPLICATION_ID'),
	devGuildId: optionalEnv('DISCORD_DEV_GUILD_ID'), // snowflakes stay strings (R16)
	databaseUrl: requireEnv('DATABASE_URL'),
	logLevel: optionalEnv('LOG_LEVEL') ?? 'info',
});
```

**discord.py.** A `@dataclass(frozen=True) class Config` built by `load_config()` with the template's `require_env` / `optional_int_env` (which exit with a clear message). discord.py reads the application ID at login, so the template needs no `DISCORD_APPLICATION_ID`.

**Source.** `templates/*/.env.example` and `config.ts`/`config.py`; `discord-deploy-and-scale` (`references/deploy-targets.md`, fixed env names); `discord-testing` (`references/integration-and-ci.md`, separate test application). cc-discord-framework reads env in one file (`client/src/config/_env.ts`), turning unparsable optional values into startup warnings and missing required ones into errors. Counter-example: airhornbot's code reads `DISCORD_SHARDS` while its `.env.example` lists `DISCORD_SHARD_IDS`; a validated config module would have caught it.

## O5. Structured logs with per-interaction correlation

**Rule.** Log JSON to stdout. Every log line inside an interaction carries `interaction_id`, `command` or `custom_id` prefix, `guild_id`, `user_id` and `shard_id`; job logs carry a `job` and run ID. Never log tokens, `Authorization` headers, OAuth codes or message content (R1, R14). Send unhandled errors to an error tracker with the same fields.

**Why.** "It failed for me" becomes one query by interaction ID. Shard IDs explain regional or per-shard outages.

**discord.js.** A child logger per interaction (pino in cc-discord-framework, tslog in airhornbot): `log.child({ interactionId: interaction.id, guildId: interaction.guildId, shardId: interaction.guild?.shardId })`.

**discord.py.** `logging.LoggerAdapter(log, {"interaction_id": interaction.id, ...})` with a JSON formatter; `discord.utils.setup_logging()` when using `bot.start()`.

**Source.** `discord-deploy-and-scale` (`references/scaling.md`, logging and metrics); cc-discord-framework README (pino structured logging).

## O6. Classify errors

**Rule.** Four classes, handled once in the router (O3):

| Class | Example | Handling |
|---|---|---|
| User error | invalid input, cooldown, feature disabled | throw `UserError(message)`; ephemeral reply with that message; log at debug |
| Expected Discord error | 50013/50001 (R11), 10062 Unknown interaction (R5) | ephemeral "I need permission X" or nothing; log at warn with the code |
| Bug | any other exception | generic ephemeral reply; log at error with correlation (O5) |
| Fatal configuration | bad token, close codes 4004/4010–4014 | exit 78 so the supervisor does not restart (templates) |

**discord.js.** `class UserError extends Error {}`; in the dispatcher's `catch`, branch on `instanceof UserError`, then `DiscordAPIError` `code`, then default. The template's `replyWithError()` already picks reply/editReply/followUp safely.

**discord.py.** `class UserFacingError(app_commands.AppCommandError)`: subclasses of `AppCommandError` reach `CommandTree.on_error` unwrapped, other exceptions arrive as `CommandInvokeError` with `.original` (`app_commands/commands.py`). Extend the template's `AppTree.on_error` and `send_error()`.

**Source.** `templates/bot-discordjs-ts/src/events/interaction-create.ts`, `templates/bot-discordpy/bot/client.py`, both entry points (exit 78); cc-discord-framework `src/errors.ts` (`UserError` replied to the user, other errors logged) and `src/texts.ts` (all user-facing framework strings overridable).

## O7. Persist with migrations; per-guild settings with defaults

**Rule.** Any state that must survive a restart or be shared between processes lives in a database with versioned migrations, run as a deploy step. Store snowflakes as `TEXT` or `BIGINT` (never a JS `number`, R16). Keep one `guild_settings` row per guild with defaults in code, created lazily. Delete guild data on request and when no longer needed (R14).

**Why.** In-memory maps vanish on restart and are invisible to other shards. Lazy defaults avoid a migration per new setting.

**discord.js / discord.py.** Any migration tool (Prisma, Drizzle, Alembic, plain SQL files). Read settings through a repository with a short cache.

**Source.** `discord-deploy-and-scale` (`references/scaling.md`, "A database instead of in-memory state"); airhornbot `bot/prisma/schema.prisma` and `prisma/migrations/` (Postgres, Discord IDs in `BigInt` columns, `npx prisma migrate deploy` as a separate step in its README); pronoun-bot `src/guild-config-store.ts` (per-guild JSON config in Workers KV under `guild-config:<id>`, falling back to a frozen default). Counter-example: discord-example-app's `examples/app.js` keeps games in an in-memory object, fine for a tutorial only.

## O8. Background jobs are stored in the DB, idempotent, non-overlapping, and run in exactly one place

**Rule.** Schedules (reminders, cleanup, stats) are rows in the DB (`due_at`, `done_at`), not timers holding the only copy. A job run claims work atomically (`UPDATE … SET done_at = now() WHERE id = ? AND done_at IS NULL`), skips if the previous run is still going, and survives being run twice. With several shards or processes, run each job in exactly one place (the process holding shard 0, a dedicated worker, or a DB/Redis lock). Wait for the client to be ready before touching the API.

**Why.** Restarts lose timers; N shards running the same loop send N reminders.

**discord.js.** `setInterval` or a queue; note Node timers cannot exceed 2^31−1 ms (cc-discord-framework's scheduler rejects longer intervals), so store far-future due dates and poll.

**discord.py.** `@tasks.loop(minutes=…)` with `@loop.before_loop` awaiting `bot.wait_until_ready()`; start it in `cog_load`, cancel in `cog_unload` (`discord-py` skill, `references/tasks-and-background-work.md`).

**Source.** discord.py `ext/tasks/__init__.py`; cc-discord-framework `plugins/utils/src/scheduler.ts` (`every`, `runOnStart`, `overlap` off by default); airhornbot serializes DB writes through a concurrency-1 queue (`bot/src/utils/QueueHandler.ts`).

## O9. Localize with command localizations and the interaction's locale

**Rule.** Put `name_localizations` / `description_localizations` on commands, subcommands, options and choices, always including your default locale's key. Route on the default names (payloads use them). Pick reply language from the interaction's `locale` (the invoking user's language, present on every interaction type except PING); for public guild messages `guild_locale` (the guild's preferred locale, only when invoked in a guild) may fit better. Keep strings in a per-feature catalog keyed by locale.

**Why.** Missing default keys trigger Discord's fallback (for example `en-US` users seeing an `en-GB` value). Localized values count toward the per-command size limit (only the longest per field).

**discord.js.** `setNameLocalizations()` / `setDescriptionLocalizations()` on builders; `interaction.locale`, `interaction.guildLocale`.

**discord.py.** `app_commands.locale_str` plus a `Translator` installed with `await tree.set_translator(...)` before syncing; `interaction.locale`, `interaction.guild_locale`.

**Plural forms.** Discord localizes only command metadata; plurals in your replies are your catalog's job. Pick the form with the locale's CLDR plural rules, not with `n === 1`. Each language uses its own set of categories (`zero`, `one`, `two`, `few`, `many`, `other`): in Node 24, `new Intl.PluralRules(locale).resolvedOptions().pluralCategories` gives `one, other` for `en-US`, `one, many, other` for `pt-BR`, `es-ES` and `fr`, `one, few, many, other` for `ru` and `pl`, all six for `ar`, and only `other` for `ja`. Edge cases bite: in `pt-BR`, 0 selects `one` and exact multiples of one million (1,000,000, 2,000,000, …) select `many` ("1 milhão de moedas"), so a catalog without a `many` form falls back to the `other` text there, which is grammatically wrong; without the fallback below it shows the raw key. Discord's locale codes (`pt-BR`, `es-419`, `zh-CN`, …) are valid BCP 47 tags, so pass `interaction.locale` to the plural rules as is.

- **Lookup with fallback.** Resolve `key.<category>` → `key.other` → the unsuffixed `key` → the same chain in your default locale. Never show the raw key or an empty string to the user; log the miss once per key and locale (O5), not on every interaction.
- **Interpolate after choosing the form.** Format the number itself with the same locale (`Intl.NumberFormat`), and keep the count inside the translated string, not concatenated around it, because word order differs between languages.
- **Test it.** For every shipped locale and every count string, assert that each category of `pluralCategories` resolves to text without falling back to the raw key, and run sample counts (0, 1, 2, 5, 21, 1000000) through the selector. Run this as a unit test (O11) so a missing key fails CI instead of showing up as a boot warning in production.

In discord.js, `Intl.PluralRules` is built into Node; i18n libraries such as i18next select plural keys with it (check that your catalog uses the suffixes your library version expects). In discord.py, use an i18n library that reads CLDR data (for example Babel's plural forms or gettext `ngettext` with the locale's `Plural-Forms` header); `app_commands.Translator` translates command metadata only, not reply text.

**Source.** https://docs.discord.com/developers/interactions/application-commands#localization, https://docs.discord.com/developers/interactions/receiving-and-responding#interaction-object, https://docs.discord.com/developers/reference#locales; CLDR plural rules: https://cldr.unicode.org/index/cldr-spec/plural-rules and https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html; `Intl.PluralRules`: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/PluralRules.

## O10. Gate features per guild in data

**Rule.** Register one global command set (R6). Enable or disable features per guild with a `guild_features(guild_id, feature, enabled)` table (or columns on `guild_settings`), checked in the service and answered with a `UserError` when off. Restrict configuration commands with `default_member_permissions` (see `discord-interactions`). Premium gates read the interaction's `entitlements` (see `discord-monetization`). Global kill switches live in config (O4).

**Why.** Per-guild command sets cost a registration per guild against the 200-creates-per-day-per-guild budget and drift. Data gates are instant and reversible.

**Source.** https://docs.discord.com/developers/interactions/application-commands (`default_member_permissions`, registration limits); interaction object `entitlements` field (receiving-and-responding).

## O11. Tests mirror features

**Rule.** `test/features/<name>/` (or `tests/features/<name>/`) holds pure service tests, handler tests with fakes, and the feature's share of the command payload snapshot. CI runs them without a token or network.

**Source.** `discord-testing` (`references/test-strategy.md` layers 1–4, `references/integration-and-ci.md`); `templates/bot-discordjs-ts/test/`, `templates/bot-discordpy/tests/`; cc-discord-framework `plugins/*/tests/` next to each plugin.

## O12. Version releases; deploy commands from CI when their payload changes

**Rule.** Tag releases with semver and a changelog. The command payload snapshot (`commands.global` in the templates' `discord.app.json`) is the contract: CI registers commands (dev guild automatically, production after approval) only when it changes, and ships handler code no later than the registration. Bump the `custom_id` version (R12) when its format changes and keep the old handler for at least one release or answer "expired". Migrations are backward compatible with the previous release (add, backfill, then remove).

**Source.** R6; `discord-deploy-and-scale` (`references/deploy-targets.md` §8); `discord-testing` (`references/integration-and-ci.md` §5); pronoun-bot `.github/workflows/ci.yml` (lint and type-check on pull requests) and `deploy.yml` (deploy on push to `main`); airhornbot registers commands through an authenticated admin HTTP route or an opt-in `REGISTER_DISCORD_COMMANDS` flag on ready, never unconditionally.

---

## Reference layouts

| Project | Shape | Take from it |
|---|---|---|
| `templates/bot-discordjs-ts` | Layer folders `commands/`, `components/`, `events/`, plus `config.ts`, `structures.ts` (registries, prefix routing), `deploy-commands.ts`, `test/` | Router, error helper, exit 78, deploy script: the stage before O1 |
| `templates/bot-discordpy` | `bot/` package: `__main__.py`, `config.py`, `client.py` (bot + `AppTree`), `cogs/`, `sync.py`, `tests/` | Same, with `DynamicItem` routing |
| `templates/http-interactions-worker` | `src/index.ts` (verify, PING, route), `verify.ts`, `handlers.ts`, `commands.ts`, `scripts/register-commands.ts`, signed contract tests | Stateless HTTP router; config in `wrangler.jsonc` vars + secrets |
| `templates/activity-react-vite` | `client/` (SDK setup, UI) and `server/` (token exchange + tests) | Client/server split; secret only on the server |
| cc-discord-framework (Bun, MIT) | `client/src/{commands/<category>,listeners,preconditions,services,config}`; features as workspace packages under `plugins/*` with own tests | Feature packages, `UserError`, one env file, pino, non-overlapping scheduler |
| discord-example-app (MIT) | Flat `app.js` (Express endpoint), `commands.js` (register script), `utils.js`, `game.js` | Minimal HTTP app; in-memory state is the thing to replace (O7) |
| pronoun-bot (MIT) | Worker: `src/index.ts` router, `commands/`, `components/`, `discord/` (REST + models), `*-store.ts` over KV, `register.ts` | Stores behind repositories, per-user rate limit in KV, CI. Requests `Administrator` per its README: do not copy (R3) |
| airhornbot (no license) | `bot/` with two entry points (`bot.ts` Gateway, `web.ts` Express API + SSE stats), `src/discord/{commands,buttons,listeners,types}`, `src/routes/`, Prisma; `website/` React | Two processes sharing one DB; versioned button IDs; DB-driven dynamic commands |
