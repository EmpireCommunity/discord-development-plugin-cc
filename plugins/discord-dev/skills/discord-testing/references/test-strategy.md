> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a (fakes also run against discord.py 2.7.1), TypeScript tsconfig reference and 6.0 announcement.

# Test strategy for Discord apps: layers, seams and fakes

Sources: https://docs.discord.com/developers/interactions/receiving-and-responding (deadlines, callback types, message flags, `allowed_mentions`), https://docs.discord.com/developers/interactions/application-commands (naming rules, registration limits), https://docs.discord.com/developers/change-log. Library shapes: `reference/discord.js-v14/packages/discord.js/typings/index.d.ts`, `reference/discord.py/discord/interactions.py`, `reference/discord.py/discord/app_commands/commands.py`. Paraphrased.

## 1. The layers

| Layer | What it covers | Needs | Speed | Share of tests |
|---|---|---|---|---|
| 1. Pure logic | `custom_id` parsing/building, duration and option parsing, permission bit math, formatting, embed/component builders as data | nothing | ms | most |
| 2. Handler tests | one command/component/modal handler against a fake interaction: which response, in what order, with which flags and `allowed_mentions` | typed fake + injected services | ms | many |
| 3. Payload snapshots | the JSON of every command you register | builders or the command tree, no login | ms | one per app |
| 4. HTTP contract tests | the interactions endpoint: signature, PING, 401, deadline/defer, response shape | local Ed25519 key pair | ms | one suite per endpoint |
| 5. Integration / E2E | the real app in a test guild: registration, permissions, intents, real clicks | a **separate test application**, test guild, human clicks | minutes | a short checklist |

Push every decision you can down a layer. A handler that both parses input and calls Discord can only be tested at layer 5; split it and most of it becomes layer 1.

## 2. Layer 1: extract pure logic

Move out of handlers, into plain functions with no library objects in their signatures:
- `custom_id` encode/decode and validation (see the `discord-components` skill's `custom_id` patterns). Test round trips, the 100-character limit, old versions and malformed input (IDs come back from old messages and must be treated as untrusted).
- Permission math on bitfields: required vs present, the new split permissions (as of 2026-12: since 2026-02-23 pinning needs `PIN_MESSAGES` and `MANAGE_MESSAGES` alone no longer grants it; `BYPASS_SLOWMODE` was split the same way; changelog 2025-11-24 entry "Permission Changes Going into Effect February 2026"). Use `BigInt` (JS) or `int` (Python); permissions exceed 32 bits.
- Input parsing (durations, amounts), pagination math, text truncation to Discord limits, timestamp formatting (`<t:unix:R>`).
- Channel visibility logic: as of 2026-12, channels the bot cannot view arrive over the Gateway obfuscated (name `___hidden___`, `CHANNEL_OBFUSCATED` flag `1 << 17`) and are omitted from `GET /guilds/{id}/channels`; interaction payloads are not obfuscated (changelog 2026-08-12 and 2026-11-16). Add fixtures for obfuscated channels and assert code branches on the flag, not on the name.

## 3. Layer 2: handler tests with typed fakes

### Why not construct the real objects
- discord.js: `BaseInteraction` has a `protected constructor(client, data)` and a `private readonly _cacheType` brand in the typings, so an object literal can never be type-compatible with `ChatInputCommandInteraction`, and `new` needs a logged-in `Client` plus raw payloads. Building real instances couples tests to internals.
- discord.py: `Interaction.__init__(*, data, state)` needs an internal `ConnectionState`, and the class uses `__slots__`. Same problem.
- Monkey-patching library methods (`InteractionResponse.send_message = ...`, prototype patching) leaks between tests and breaks on library upgrades. Do not.

### Pattern: depend on a narrow interface (TypeScript)
1. Declare an interface with only the members the handler uses (for example `user.id`, `options.getString(name, true)`, `reply`, `deferReply`, `editReply`), typed with the library's option types (`InteractionReplyOptions`, `InteractionDeferReplyOptions`, `InteractionEditReplyOptions`).
2. Type the handler parameter as that interface.
3. Add a one-line compile-time proof that the real class is assignable to it: `const asX = (i: ChatInputCommandInteraction): X => i;`. If a library upgrade changes a signature you rely on, compilation fails instead of tests drifting from reality.
4. In tests, implement the interface with a small class that records calls and **mirrors the library's state rules**: a second initial response throws (discord.js `InteractionAlreadyReplied`), `editReply` before `reply`/`deferReply` throws (`InteractionNotReplied`). Both checks exist in `InteractionResponses.js`.

When a handler must keep the full type (framework signature), confine the escape hatch to one helper that returns `fake as unknown as ChatInputCommandInteraction`, and accept that the compiler no longer checks it. Some bot frameworks' own test suites do exactly this; it works, but a renamed library method then fails only at runtime.

### Pattern: duck-typed fake (Python)
discord.py callbacks only use attributes at runtime, so a fake with the same names works: `user` (`discord.Object(id=...)` is enough when only `.id` is read), `response` with `send_message`, `defer`, `is_done`, and `edit_original_response`. Raise `discord.InteractionResponded(interaction)` on a second response, as the library does. Use `typing.cast(discord.Interaction, fake)` at the call site. Optionally declare a `typing.Protocol` for the subset and type helper functions with it.

Call the command's undecorated function through `Command.callback`. For a command defined in a Cog, pass the cog first: `await cog.remind.callback(cog, interaction, when="10m", text="x")`. Checks, transformers and `Range` validation do **not** run on this path (they run in the tree's dispatch); test them separately or treat input as already validated.

### Gateway event handlers, prefix commands and autocomplete
The same seam works outside interactions. Type a `messageCreate` / `on_message` or `guildMemberAdd` / `on_member_join` handler with only the fields it reads (for example `{ author: { id: string; bot: boolean }; content: string; reply(o): Promise<unknown> }`), or give a discord.py listener or `commands.Context` command a duck-typed fake with `author`, `content`/`message` and `send`/`reply`. Call the listener or cog method directly. Never simulate the Gateway (fake `READY`/dispatch frames) and avoid third-party simulators that patch library internals; they break on upgrades. For autocomplete, assert the list passed to `respond()` (at most 25 choices, per receiving-and-responding) and that the handler answers directly: the callback types include no deferred variant for autocomplete results (type 8).

### What to assert
| Concern | Assert |
|---|---|
| Deadline (R5) | Fast path: exactly one `reply`/`send_message`. Slow path: `deferReply`/`response.defer` happens **before** the first awaited I/O (make the fake service assert it), then `editReply`/`edit_original_response` or a follow-up. Never both `reply` and `deferReply`. |
| Visibility | `flags: MessageFlags.Ephemeral` (discord.js; the `ephemeral: true` option is deprecated in v14) / `ephemeral=True` (discord.py). Ephemeral must be set on the defer itself: the deferred response accepts only the `EPHEMERAL` flag and the edit cannot change the message's ephemeral state. |
| Mentions (R8) | Echoed user text carries `allowedMentions: { parse: [] }` / `discord.AllowedMentions.none()`; compare `to_dict()` in Python. |
| Errors | A throwing service still produces an answer (edit with an error message), never silence (the user would see the interaction fail). |
| Ownership | Component handlers reject clicks from users other than the owner encoded in the `custom_id` (see the `discord-components` skill). |
| Contexts (R18) | Handlers tolerate `guild` / `member` being absent for DM and user-install contexts. |

Time: inject a clock (`now()`), never sleep. For deadline logic, inject the defer threshold (for example 50 ms in tests instead of 2000 ms) rather than mocking global timers.

### Tooling
- TypeScript: Node's built-in `node:test` + `node:assert/strict` needs no dependency. Recent Node (22.18+ and 23.6+) runs `.ts` test files directly by stripping types; relative imports then use the `.ts` extension, and `tsc` needs `allowImportingTsExtensions` with `noEmit` (or `rewriteRelativeImportExtensions`, TS 5.7+, when emitting; it implies `allowImportingTsExtensions`). The `discord-js` examples import `./x.js` because they are compiled first; do not mix the two styles in one project. With TypeScript 6+ (npm `latest` is 7.0.2 as of 2026-12) list `"types": ["node"]` in tsconfig, because `types` now defaults to `[]` and `node:test` would be untyped. Type stripping rejects TS-only runtime syntax (`enum`, parameter properties, namespaces); library enums such as `MessageFlags` are fine. `t.mock.method(console, 'error', ...)` silences expected logs and restores after the test. Vitest is a fine alternative (`vi.fn()`, `expect(...).toHaveBeenCalledWith`) if the project already uses Vite.
- Python: `pytest` + `pytest-asyncio` (import name `pytest_asyncio`; mark async tests with `@pytest.mark.asyncio`). The plugin's default mode and fixture-loop options changed across releases: check the version you install before configuring `asyncio_mode` or loop scopes.

## 4. Layer 3: command payload snapshots

Changing a command's name or options changes what users see, and creating commands that do not exist yet (new names, or recreating after a delete) counts toward 200 creates per day per guild (application-commands page). Overwriting an existing command with the same payload is harmless but pointless. Catch unintended changes in CI:
- discord.js: snapshot `builder.toJSON()` for every command the deploy script registers (`examples/js/command-payloads.test.ts`).
- discord.py: add the cogs to a `commands.Bot` that never logs in and snapshot `[c.to_dict(bot.tree) for c in bot.tree.get_commands()]` (the same payload `tree.sync()` sends when no translator is set). Note that discord.py 2.x still emits the deprecated `dm_permission` field.
- For a whole project, reuse the dump scripts from the `discord-stack-migration` skill (`dump-commands.ts`, `dump_commands.py`): they import the project with login blocked and print normalized JSON. Snapshot their output.
- Gate the deploy step on the snapshot diff: no diff, no registration call.
- Add cheap invariants beside the snapshot: CHAT_INPUT names match the documented naming regex and are lowercase where a lowercase form exists, no duplicate names per type, the combined name/description/value size per command (8000 characters as of 2026-12), and per-type counts stay within the limits on the live application-commands page (as of 2026-12, user and message commands allow 15 each, raised from 5 in the 2026-03-03 changelog).
