> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1 (incl. @discordjs/rest@2.6.3, @discordjs/core@2.7.0, @discordjs/ws@2.0.4 as used by core 2.x; discord.js itself depends on `@discordjs/ws ^1.2.3`).

# REST-only and Gateway-less apps: @discordjs/rest and @discordjs/core

## 1. Package map

| Package | What it is | Node engine | Comes with discord.js? |
|---|---|---|---|
| `@discordjs/rest` | `REST` client: rate-limit buckets, retries, files, `DiscordAPIError` | `>=18` | Yes, re-exported (`import { REST } from 'discord.js'`) |
| `@discordjs/ws` | Gateway `WebSocketManager` (sharding strategies, identify throttling) | 2.x: `>=20` | discord.js 14.28.1 depends on `@discordjs/ws ^1.2.3` and re-exports it |
| `@discordjs/core` | `API` (typed wrappers per resource) + thin Gateway `Client` emitting raw payloads | `>=20` | No, install separately (core 2.x pulls in `@discordjs/ws` 2.x; keep its `@discordjs/rest` / `discord-api-types` ranges compatible with discord.js so npm dedupes) |
| `@discordjs/core/http-only` | `API` + utils + `discord-api-types`, **no** `@discordjs/ws` import | `>=20` | No |
| `@discordjs/builders` | Builders and validators | | Yes, re-exported |
| `discord-api-types` | Types, enums, `Routes` | | Yes, re-exported (`discord-api-types/v10`) |

`@discordjs/core` and `/http-only` also re-export everything from `discord-api-types/v10`, so `InteractionType`, `InteractionResponseType`, `MessageFlags`, `Routes` and the `API*` types can be imported from there.

## 2. `REST` from @discordjs/rest

Defaults (`DefaultRestOptions`): API version 10, 3 retries, 15 000 ms timeout.

```ts
import process from 'node:process';
import { REST, Routes, type RESTPostAPIChannelMessageResult } from 'discord.js';

const rest = new REST().setToken(process.env.DISCORD_TOKEN!);

const message = (await rest.post(Routes.channelMessages(channelId), {
	body: { content: 'Hello', allowed_mentions: { parse: [] } },
})) as RESTPostAPIChannelMessageResult;
```

- Methods: `get`, `post`, `put`, `patch`, `delete` (route from `Routes.*`, options `{ body, files, query, auth, reason, headers, signal, rejectOnRateLimit, ... }`).
- `body` is raw API JSON (snake_case), not discord.js option objects.
- `auth: false` sends no `Authorization` header (used for interaction callbacks and webhook-token routes).
- `files: [{ name, data }]` sends multipart; reference them in the body as `attachment://<name>`.
- `query: makeURLSearchParams({ ... })` for query strings.
- Results are untyped (`unknown`); cast to the matching `RESTGet...Result` / `RESTPost...Result` type, or use `@discordjs/core`'s `API`, which is typed.
- Events: `RESTEvents.RateLimited`, `Response`, `InvalidRequestWarning`, `Debug`.
- Rate limits are queued per bucket automatically. Set `rejectOnRateLimit` on the `REST` instance (a filter function or an array of route prefixes) to receive a `RateLimitError` instead of waiting. The published `@discordjs/rest` 2.6.3 has no per-request option; the `v14` branch source adds one (`boolean` and per-request `rejectOnRateLimit`) that is not released yet as of 2026-12. See the `discord-rest-api` skill for rate-limit detail.
- Inside a discord.js bot use the existing `client.rest`; do not create a second `REST` with the same token.

## 3. `API` from @discordjs/core

```ts
import { API } from '@discordjs/core/http-only';
import { REST } from '@discordjs/rest';

const api = new API(new REST().setToken(process.env.DISCORD_TOKEN!));

await api.applicationCommands.bulkOverwriteGuildCommands(applicationId, guildId, commandsJson);
const me = await api.users.getCurrent();
await api.channels.createMessage(channelId, { content: 'Hi', allowed_mentions: { parse: [] } });
```

Sub-APIs on `API`: `applicationCommands`, `applications`, `channels`, `gateway`, `guilds`, `interactions`, `invites`, `monetization`, `oauth2`, `poll`, `roleConnections`, `soundboardSounds`, `stageInstances`, `stickers`, `threads`, `users`, `voice`, `webhooks`. Every method accepts a trailing `{ signal }` for cancellation.

Interaction helpers (`api.interactions`): `reply`, `defer`, `deferMessageUpdate`, `updateMessage`, `createAutocompleteResponse`, `createModal`, `launchActivity`, `followUp(applicationId, token, body)`, `editReply(applicationId, token, body, messageId?)`, `getOriginalReply`, `deleteReply`. Those that create a callback accept `with_response: true` to return the callback object. Callbacks and webhook-token follow-ups are sent with `auth: false`, so they work even if the `REST` instance has no token.

Command registration helpers (`api.applicationCommands`): `getGlobalCommands`, `createGlobalCommand`, `editGlobalCommand`, `deleteGlobalCommand`, `bulkOverwriteGlobalCommands`, and the `...GuildCommand(s)` equivalents.

## 4. Gateway with @discordjs/core (no cache)

This is the pattern from the `@discordjs/core` README: you get raw API payloads and an `api` handle on every event.

```ts
import { Client, GatewayDispatchEvents, GatewayIntentBits, InteractionType, MessageFlags } from '@discordjs/core';
import { REST } from '@discordjs/rest';
import { WebSocketManager } from '@discordjs/ws';

const rest = new REST().setToken(process.env.DISCORD_TOKEN!);
const gateway = new WebSocketManager({ token: process.env.DISCORD_TOKEN!, intents: GatewayIntentBits.Guilds, rest });
const client = new Client({ rest, gateway });

client.on(GatewayDispatchEvents.InteractionCreate, async ({ data: interaction, api }) => {
	if (interaction.type !== InteractionType.ApplicationCommand || interaction.data.name !== 'ping') return;
	await api.interactions.reply(interaction.id, interaction.token, { content: 'Pong!', flags: MessageFlags.Ephemeral });
});
client.once(GatewayDispatchEvents.Ready, () => console.log('Ready'));

await gateway.connect();
```

Use it when memory matters more than convenience. You handle caching yourself (or not at all), and payload fields are snake_case API objects.

## 5. HTTP-only interactions apps

Discord can POST interactions to an Interactions Endpoint URL instead of sending them over the Gateway (protocol, signature rules and endpoint setup: `discord-interactions` skill). In Node:

1. Read the raw body, verify `X-Signature-Ed25519` over `X-Signature-Timestamp + rawBody` with the app's public key; reply `401` on failure (rule R9).
2. Answer `PING` (`InteractionType.Ping`) with `{ type: InteractionResponseType.Pong }`.
3. Answer commands **in the HTTP response body** within 3 s (`ChannelMessageWithSource`, or `DeferredChannelMessageWithSource` and then `api.interactions.editReply(applicationId, token, ...)` within 15 min). Start the follow-up work only after the HTTP response has been written (for example on the response's `finish` event); an edit that races ahead of the deferral can fail with 10015 Unknown Webhook.
4. Use `@discordjs/core/http-only` for follow-ups and other API calls; it pulls in no Gateway code.

A complete, dependency-light server (node:http + node:crypto Ed25519 verification) is in `examples/js/core-http-only.ts`. discord.js does not ship a request-verification helper; the example uses Node's built-in `crypto.verify` with an Ed25519 public key.

Rules of thumb:

- A discord.js `Client` and an HTTP endpoint never both receive interactions: once an Interactions Endpoint URL is set, interactions stop arriving over the Gateway.
- Serverless platforms often keep running only until the response is sent; for deferred work make sure your platform lets the follow-up finish (see the `discord-deploy-and-scale` skill; meanwhile https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers).
- Register commands from a script with `REST`/`API`; the HTTP app itself only needs the public key (and a token if it calls authenticated routes).
