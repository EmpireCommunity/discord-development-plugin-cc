> Verified: 2026-12-07 against discord-api-docs@0a2391b, Cloudflare Workers secrets docs (https://developers.cloudflare.com/workers/configuration/secrets/).

# HTTP interactions endpoint

Sources: https://docs.discord.com/developers/interactions/overview ("Preparing for Interactions"), https://docs.discord.com/developers/interactions/receiving-and-responding, https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers. Paraphrased.

## When you set an Interactions Endpoint URL

- Interactions go to your HTTPS endpoint as `POST` requests with a JSON body. Gateway delivery of interactions stops (the two are mutually exclusive). Your app may still connect to the Gateway for other events.
- The URL is set in the Developer Portal (General Information → Interactions Endpoint URL) or via the application's `interactions_endpoint_url` field.

## Signature verification (every request)

Headers:
- `X-Signature-Ed25519`: hex-encoded Ed25519 signature.
- `X-Signature-Timestamp`: timestamp string.

Algorithm:
1. Read the **raw** request body exactly as received. Do not parse and re-serialize JSON first, because any byte change breaks the signature.
2. Message = UTF-8 bytes of `timestamp + rawBody` (string concatenation).
3. Public key = the application's **Public Key** from General Information (the `verify_key` field on the application object), hex-encoded, 32 bytes.
4. Verify with Ed25519. If verification fails or a header is missing, respond **`401`**.
5. Only after verification, parse the JSON.

Implementation choices:
| Runtime | Verified approach |
|---|---|
| Cloudflare Workers | WebCrypto: `crypto.subtle.importKey('raw', key, { name: 'Ed25519' }, false, ['verify'])` then `crypto.subtle.verify('Ed25519', key, sig, msg)`. Cloudflare documents `Ed25519` as a supported WebCrypto algorithm (https://developers.cloudflare.com/workers/runtime-apis/web-crypto/, checked 2026-12; this is Cloudflare's documentation, not Discord's). See `examples/js/http-interactions-worker.ts`. |
| Python | PyNaCl, as in the Discord docs: `VerifyKey(bytes.fromhex(PUBLIC_KEY)).verify(message, bytes.fromhex(signature))`, which raises `BadSignatureError` on failure. See `examples/py/http_interactions.py`. |
| Node.js (Express etc.) | The docs show `tweetnacl` `nacl.sign.detached.verify`. The `discord-interactions` npm package (used by Discord's tutorials) wraps verification, but its `verifyKey` signature has changed between major versions; check the installed version's README before use. |

Keep the public key in configuration (for example `DISCORD_PUBLIC_KEY`). It is not a secret, but the bot token is: never ship it to the endpoint unless the endpoint makes API calls (follow-ups do not need it; they use the interaction token).

## PING and endpoint validation

- On save, Discord sends a `POST` with `{"type": 1}`. Reply `200` with `{"type": 1}` (PONG) and a valid `Content-Type: application/json`.
- Discord checks that the endpoint enforces signature validation when you save it, and keeps running **automated security checks** afterwards, including requests with **deliberately invalid signatures**. If the endpoint accepts a bad signature, Discord **removes the URL** and notifies the owner by email and system DM.
- Therefore: verify before handling PING, never special-case PING to skip verification, and return `401` (not `200`, not `500`) on bad signatures.

## Responding

Two valid patterns for the initial response (3 s deadline):
1. **Inline:** return `200` with the interaction response JSON as the body (`{"type": 4, "data": {...}}`). This is simplest and fastest.
2. **Callback endpoint:** call `POST /interactions/{id}/{token}/callback` yourself, then answer the incoming request with **`202` and no body**.

For slow work: return `{"type": 5}` (or `6` for components) inline, then in the background `PATCH https://discord.com/api/v10/webhooks/{application_id}/{token}/messages/@original` (no auth header needed; the token is in the path). Follow-ups use `POST /webhooks/{application_id}/{token}`.

## Cloudflare Workers notes

- Workers expose a `fetch(request, env, ctx)` handler. `DISCORD_PUBLIC_KEY` and `DISCORD_APPLICATION_ID` are public: put them in `vars` in `wrangler.jsonc` (committed), and override them for local development in a git-ignored `.dev.vars`. Only `DISCORD_TOKEN` is a secret, and only if handlers call the REST API as the bot (deferred replies and follow-ups use the interaction token instead): `wrangler secret put DISCORD_TOKEN`, which deploys a new version at once, and list it under `secrets.required` so deploys fail when it is missing. Run `wrangler types` to generate the `Env` type from the config (as of 2026-12; https://developers.cloudflare.com/workers/configuration/secrets/).
- Background work after returning the response must go through `ctx.waitUntil(promise)`; Cloudflare limits how long `waitUntil` work may run after the response (30 s as of 2026-12; check the current limit at https://developers.cloudflare.com/workers/runtime-apis/context/). For longer jobs, enqueue to a Queue and edit `@original` from the consumer within the 15 min token window.
- Per the Discord tutorial, Workers **cannot fetch non-ephemeral Discord CDN media** (`403`); ephemeral CDN media is accessible.
- Register commands with a separate Node script (bulk `PUT`), not from the Worker.
- For local development, tunnel (for example ngrok) to the dev server and set the tunnel URL as the endpoint; switch it to the Worker URL after deploying.

## Testing

- Generate an Ed25519 key pair in tests, sign `timestamp + body` yourself, and assert: valid PING → PONG, tampered body → 401, missing headers → 401.
- Never disable verification behind a flag that could ship to production.
- Contract tests for signed HTTP interactions (locally signed PING and command requests) are covered by the `discord-testing` skill. Webhook Events use the same signature scheme; see the `discord-webhooks-and-events` skill.
