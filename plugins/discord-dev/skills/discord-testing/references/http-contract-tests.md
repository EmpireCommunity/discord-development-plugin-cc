> Verified: 2026-12-06 against discord-api-docs@0a2391b.

# Contract tests for HTTP interactions endpoints

Sources: https://docs.discord.com/developers/interactions/overview ("Preparing for Interactions": PING, security headers, automated checks), https://docs.discord.com/developers/interactions/receiving-and-responding (callback types, 3 s / 15 min, flags, `with_response`). Paraphrased. Endpoint implementation details live in the `discord-interactions` skill; this file is about testing one.

## What Discord expects (the contract)

- Every request is a `POST` with `X-Signature-Ed25519` (hex signature) and `X-Signature-Timestamp`. The signed message is the timestamp string followed by the raw body. Verification uses the app's public key from the Developer Portal.
- Invalid signature: answer `401`.
- `PING` (`type: 1`): answer `200` with `{"type": 1}` (PONG) and a valid `Content-Type`.
- Discord validates the endpoint when you save the URL and keeps sending **routine security checks, including deliberately invalid signatures**. An endpoint that accepts them gets its URL removed and the owner is notified. This is why the 401 tests are not optional.
- Initial response within **3 s**; the interaction token stays valid for **15 min** for edits and follow-ups.
- A deferred channel message (`type: 5`) accepts only the `EPHEMERAL` flag; V2 components must come in the later edit.

## Test cases (minimum suite)

| # | Request | Expected |
|---|---|---|
| 1 | Valid signature, `{"type":1}` | `200`, body `{"type":1}`, `Content-Type: application/json` |
| 2 | PING signed with a **different** key | `401` (no shortcut that answers PING before verifying) |
| 3 | Body modified after signing (one extra space is enough) | `401` |
| 4 | Timestamp header differs from the signed timestamp | `401` |
| 5 | Missing headers; non-hex or wrong-length signature | `401`, never `500` (a crash looks like an outage to Discord's checks) |
| 6 | Fast command | `200`, `{"type":4,"data":{...}}` |
| 7 | Slow command | `{"type":5}` well before 3 s, then exactly one edit of `@original` with the final data |
| 8 | Handler throws | still a `200` response (ephemeral error message), and the error is logged |
| 9 | Unknown command / unsupported interaction type | a deliberate response, not an exception |
| 10 | Component/modal interactions, if handled | `type: 6`/`7` (or `9` for a modal) as designed |

Optional hardening that is **not** a Discord requirement: reject timestamps far from the current time to limit replay. If you add it, test it with a clock you inject.

## Generating keys and signatures

Never use the real app's keys in tests. Generate a key pair per test run:

- **Node** (`node:crypto`): `generateKeyPairSync('ed25519')`; sign with `sign(null, Buffer.from(timestamp + rawBody), privateKey)` and hex-encode; export the public key as the 32-byte raw value the portal shows with `Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('hex')`. See `examples/js/interactions-endpoint.test.ts`.
- **Python** (PyNaCl, the library the Discord docs use for verification): `SigningKey.generate()`, `signing_key.verify_key.encode().hex()` for the public key, and `signing_key.sign((timestamp + body).encode()).signature.hex()` for the header. Check the installed PyNaCl version's docs; this was not executed for this skill.

Build the request from the **exact string** you signed. Serializing the JSON again after signing (or letting a test client do it) changes bytes and must fail verification, which is what case 3 checks on purpose.

## Testing the deadline without slow tests

- Make the defer threshold injectable (production about 2000 ms, tests about 50 ms) and give the slow handler a delay above it (for example 150 ms). Assert the response arrived before the handler finished.
- Capture background work: inject `waitUntil(promise)` (Workers' `ctx.waitUntil`, or a list in Node) and `editOriginal(interaction, data)`. After the response, `await Promise.all(background)` and assert the edit payload.
- Assert that the edit goes to `PATCH /webhooks/{application.id}/{interaction.token}/messages/@original` in the real implementation with one integration test against a local stub server, not against Discord.

## Running against a framework

- Keep the raw body. Express users must read it before any JSON parser (for example a raw body parser on that route); frameworks that parse first make signatures unverifiable.
- Test the framework-agnostic function (`Request -> Response`) for the contract, plus one thin adapter test per framework that proves headers and raw body reach it unchanged.
- Workers: the same `handleInteractionRequest(request, deps)` runs under Node's test runner because both expose Web `Request`, `Response` and `crypto.subtle` with Ed25519 (Node: current releases; Workers: per Cloudflare's WebCrypto docs).

## Manual end-to-end check

After the suite passes, point the **test application's** Interactions Endpoint URL at a tunnel or preview deployment and save it in the portal: saving triggers Discord's own PING and signature checks. Then run each command once in the test guild. Never repoint the production app's endpoint for testing.
