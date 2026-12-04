> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1 (incl. @discordjs/rest@2.6.3). discord.js 14.28.1 depends on `@discordjs/ws ^1.2.3`; the close-code error messages below were checked against the `@discordjs/ws@2.0.4` source in the v14 branch.

# Errors in discord.js v14

## 1. Error classes

| Class | Thrown when | Useful fields | Printed as |
|---|---|---|---|
| `DiscordAPIError` (`@discordjs/rest`, re-exported) | Discord returned a 4xx/5xx with a JSON error body | `code` (Discord JSON error code, number), `status` (HTTP), `method`, `url`, `rawError`, `requestBody` | `DiscordAPIError[50013]: Missing Permissions` |
| `HTTPError` | Non-JSON HTTP failure (e.g. 5xx from a proxy) | `status`, `method`, `url` | `HTTPError` |
| `RateLimitError` | Only when `rejectOnRateLimit` matches | `route`, `retryAfter`, `global`, `limit`, `method`, `sublimitTimeout` | |
| `DiscordjsError`, `DiscordjsTypeError`, `DiscordjsRangeError` | Library-side validation and state errors | `code` = a key of `DiscordjsErrorCodes` (string) | `DiscordjsError [TokenInvalid]: An invalid token was provided.` |
| Builder validation errors | Invalid builder input, e.g. name too long (validators from `@sapphire/shapeshift`) | message lists the failed constraint | shapeshift error class names |
| Gateway errors from `@discordjs/ws` | Fatal close codes; re-emitted as `Events.ShardError` | message | `Error: Used disallowed intents` |

Compare API errors with the `RESTJSONErrorCodes` enum (re-exported from `discord-api-types`), not magic numbers:

```ts
import { DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';

try {
	await member.roles.add(roleId);
} catch (error) {
	if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.MissingPermissions) {
		await interaction.editReply('I need **Manage Roles** and my role must be above that role.');
		return;
	}
	throw error;
}
```

`DiscordjsErrorCodes` can be compared the same way: `error instanceof DiscordjsError && error.code === DiscordjsErrorCodes.InteractionAlreadyReplied`.

## 2. Common errors

Numeric codes: https://docs.discord.com/developers/topics/opcodes-and-status-codes (JSON error codes and Gateway close codes).

| Error | `RESTJSONErrorCodes` / code | Typical cause in discord.js code | Fix |
|---|---|---|---|
| `DiscordAPIError[10062]: Unknown interaction` | `UnknownInteraction` (10062) | First response after the 3 s deadline (slow DB/API call before `deferReply`), event loop blocked, or a second bot process already answered | `deferReply()` first; avoid blocking work; run a single instance per token |
| `DiscordAPIError[40060]: Interaction has already been acknowledged` | `InteractionHasAlreadyBeenAcknowledged` (40060) | Two listeners or two processes answering the same interaction; listener registered twice (hot reload) | One `InteractionCreate` dispatcher, one process |
| `DiscordAPIError[50013]: Missing Permissions` | `MissingPermissions` (50013) | Missing channel/guild permission, role hierarchy, timing out an admin or owner | Check `appPermissions` / `permissionsFor(guild.members.me)` first; tell the user what is missing (rule R11) |
| `DiscordAPIError[50001]: Missing Access` | `MissingAccess` (50001) | Bot cannot see the channel, or app not in the guild (user-installed) | Check `View Channel`; handle `inRawGuild()` |
| `DiscordAPIError[50007]: Cannot send messages to this user` | `CannotSendMessagesToThisUser` (50007) | User blocks DMs or shares no server | Catch and fall back to an ephemeral reply |
| `DiscordAPIError[50035]: Invalid Form Body` | `InvalidFormBodyOrContentType` (50035) | Payload violates a limit or shape (embed too long, bad component, wrong option type); the message lists the failing path | Read `error.rawError` / the message path; fix the payload |
| `DiscordAPIError[10008]: Unknown Message` | `UnknownMessage` (10008) | Editing/deleting a message that is gone (or an expired ephemeral reply) | Catch and ignore when deletion is the goal |
| `DiscordAPIError[10003]: Unknown Channel`, `[10007]: Unknown Member`, `[10011]: Unknown Role` | `UnknownChannel`, `UnknownMember`, `UnknownRole` | Stale ids in config or database | Validate ids; clean up stored references |
| `DiscordjsTypeError [ClientMissingIntents]` | — | `new Client()` without `intents` | Pass intents |
| `DiscordjsError [TokenInvalid]: An invalid token was provided.` | — | Token missing (env not loaded, wrong variable name) or 401 when fetching gateway info (revoked/reset token) | Load `.env`; reset the token in the portal (rule R1) |
| `shardError` `Error: Used disallowed intents` + `shardDisconnect` code 4014 | Gateway close 4014 | Privileged intent not enabled in the portal (or not approved for verified apps) | Enable it or drop it (`discord-gateway`) |
| `shardError` `Error: Used invalid intents` + `shardDisconnect` code 4013 | Gateway close 4013 | Invalid intent bitfield | Use `GatewayIntentBits` members |
| `DiscordjsError [InteractionAlreadyReplied]` | — | `reply()`/`deferReply()`/`update()`/`showModal()` after a response | Branch on `deferred`/`replied`; use `editReply`/`followUp` |
| `DiscordjsError [InteractionNotReplied]` | — | `editReply()`/`followUp()`/`deleteReply()` before any response | Respond or defer first |
| `DiscordjsError [InteractionCollectorError]: Collector received no interactions before ending with reason: time` | — | `awaitMessageComponent()` / `awaitModalSubmit()` timed out | `try/catch` and clean up the UI |
| Validation error thrown by a builder method | — | Builder input out of range (e.g. command name with uppercase or spaces) | Fix the value; validation happens when the builder method is called |

Close codes 4004 (authentication failed), 4010, 4011, 4012, 4013 and 4014 are treated as unrecoverable by discord.js 14.28: the shard emits `shardDisconnect` and does not reconnect; the error message is emitted as `shardError`. Exit with code 78 on these so the process manager does not restart a misconfigured bot (rule R10, `discord-gateway`).

## 3. Handling patterns

### Per-interaction

Catch in the dispatcher (see `examples/js/events/interaction-create.ts`): log the error with context, then answer with `editReply` if the interaction was deferred but not yet replied (a `followUp` there would edit the loading message and ignore the ephemeral flag), `followUp` if already replied, otherwise an ephemeral `reply`. Guard that fallback with `.catch()` because the interaction may be the thing that failed (10062).

### Per-listener

Event listeners are not awaited; wrap `execute` in a promise `.catch()` (see `registerEvent` in `examples/js/structures.ts`).

### Process level

```ts
process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));
process.on('uncaughtException', (error) => {
	console.error('Uncaught exception:', error);
	process.exit(1); // state may be corrupt: let the process manager restart
});
client.on(Events.Error, (error) => console.error('Client error:', error));
client.on(Events.ShardError, (error, shardId) => console.error(`Shard ${shardId} error:`, error));
```

### Deprecation warnings

discord.js emits each of these once per process with `process.emitWarning`. The `ready` one is a `DeprecationWarning`; the `ephemeral` and `fetchReply` ones are plain `Warning`s (no type argument), and `sendPremiumRequired` uses `util.deprecate`. Treat them as migration tasks for v15:

| Warning text (start) | Replace with |
|---|---|
| `Supplying "ephemeral" for interaction response options is deprecated` | `flags: MessageFlags.Ephemeral` |
| `Supplying "fetchReply" for interaction response options is deprecated` | `withResponse: true` → `response.resource?.message` |
| `The ready event has been renamed to clientReady` | `Events.ClientReady` |
| `InteractionResponses#sendPremiumRequired() is deprecated` | A premium button (`ButtonStyle.Premium` with an SKU id; see `discord-components`, and the `discord-monetization` skill (planned), meanwhile https://docs.discord.com/developers/monetization/overview) |

Run with `node --trace-warnings` to get a stack trace for every warning (`--trace-deprecation` covers only `DeprecationWarning`s).

## 4. Logging without leaking secrets

- Never log `client.token`, `rest` request headers, or full `DiscordAPIError.requestBody` when it may contain user data or attachments.
- `Events.Debug` messages censor the token, but keep debug logging off in production.
- Include `interaction.id`, `commandName`, `guildId`, and `error.code` in error logs to correlate with user reports.
