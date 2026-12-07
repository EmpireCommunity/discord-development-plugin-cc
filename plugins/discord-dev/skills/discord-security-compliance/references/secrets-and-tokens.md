# Secrets and tokens

> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a, Cloudflare Workers secrets docs.

Docs URLs are relative to `https://docs.discord.com/developers/` (append `.md` for markdown).

## Inventory: what is secret and what is not

| Value | Secret? | Where it comes from | What it can do if leaked |
|---|---|---|---|
| Bot token | **Yes** | Bot page → Reset Token (shown once) | Everything the bot can do in every guild it is in: read what its intents/permissions allow, post, ban, delete, change its own app config through `PATCH /applications/@me` |
| OAuth2 client secret | **Yes** | OAuth2 page | Exchange codes and refresh tokens for your app; client-credentials tokens for the app owner |
| User access / refresh tokens | **Yes** | OAuth2 token endpoint | Act as that user within the granted scopes |
| Incoming webhook URL | **Yes** (contains the webhook token) | Channel integrations or `POST /channels/{channel.id}/webhooks` | Post as the webhook in that channel; edit/delete its messages |
| Interaction token | Short-lived (15 min) | Each interaction payload | Respond / follow up to that interaction |
| Application ID, Public Key, guild/channel IDs | No | General Information / client | Public; but use the correct public key per app |

Sources: `reference#authentication`, `platform/oauth2-and-permissions`, `topics/oauth2`, `resources/webhook`, `interactions/receiving-and-responding`, `resources/application`.

## Storage patterns

| Environment | Pattern |
|---|---|
| Local dev | `.env` loaded by `dotenv` or Node's built-in `--env-file` flag or `python-dotenv`; `.gitignore` covers `.env` and `.env.*` but not `.env.example` |
| Docker / Compose | `env_file:` or orchestrator secrets mounted at runtime; never `ENV DISCORD_TOKEN=...` or `COPY .env` in a Dockerfile (baked into image layers) |
| Cloudflare Workers | `wrangler secret put DISCORD_TOKEN` only if handlers call the API as the bot (declare it under `secrets.required`); the public key and application ID are not secrets and go in `vars`; local values in a git-ignored `.dev.vars`; read all from the `env` binding (https://developers.cloudflare.com/workers/configuration/secrets/) |
| Other serverless / PaaS | The provider's secret manager or encrypted environment variables |
| CI (command deploy) | Encrypted repository/environment secrets; mask in logs; restrict to protected branches |
| Activities / game clients | Never hold the bot token or client secret. The client gets an OAuth2 `code`; your backend exchanges it |

`.env.example` (commit this, values empty):

```
DISCORD_TOKEN=
DISCORD_APPLICATION_ID=
DISCORD_PUBLIC_KEY=
DISCORD_CLIENT_SECRET=
DISCORD_DEV_GUILD_ID=
```

Loading and failing fast:

```ts
// discord.js v14, TypeScript (ESM)
const token = process.env.DISCORD_TOKEN;
if (!token) throw new Error("DISCORD_TOKEN is not set");
await client.login(token);
```

```py
# discord.py 2.x
import os
token = os.environ.get("DISCORD_TOKEN")
if not token:
    raise RuntimeError("DISCORD_TOKEN is not set")
bot.run(token)
```

## Things that leak tokens in practice

- Committing `.env`, `config.json`, notebooks or test fixtures; pasting code into issues, gists or chats.
- Logging full request headers, `client.options`, `process.env`, or exception objects that include request headers.
- Printing the token in startup banners or debug output.
- Building tokens into Docker images, mobile apps, browser bundles or Activities.
- Sharing one token across many people instead of giving teammates access through a Team.

## Rotation

- Bot token: Bot page → Reset Token. Client secret: OAuth2 page → reset. Both are portal-only; the public API cannot create or reset them.
- Rotate on: suspected exposure, departure of someone who had access, CI/provider compromise, and as routine hygiene.
- After reset: update every deployment's secret, restart processes (Gateway sessions re-identify with the new token), and confirm the old token fails.
- User OAuth2 tokens: revoke via the token revocation endpoint when a user unlinks or when compromised (`topics/oauth2`).
- A 401 from REST means the token is invalid: stop sending requests with it (invalid requests count toward the Cloudflare ban, `topics/rate-limits`). A Gateway close code 4004 means authentication failed (`topics/opcodes-and-status-codes`).

## Leak response playbook

1. **Reset now** in the portal (bot token and, if exposed, client secret). Do this before anything else, including cleaning git history.
2. **Redeploy** with the new secret from the secret store.
3. **Assess**: check guild audit logs in the bot's servers for actions you did not take (mass messages, bans, role or channel changes, webhook creation); check the application's commands, endpoint URLs and Webhook Events settings for tampering (`GET /applications/@me`).
4. **Clean up**: remove the secret from the repository and its history (for example `git filter-repo`), invalidate CI caches and container images that contained it, and rotate any other secret in the same file.
5. **Notify**: if user data may have been accessed, the Developer Terms require notifying affected users as law requires and notifying Discord promptly.
6. **Prevent**: add a pre-commit or push-protection secret scan, limit who can see secrets or reset tokens with Team roles (Developer and above can read the client secret and reset the bot token; Read-only cannot, per `topics/teams`), and separate dev and prod apps.

GitHub secret scanning lists Discord bot tokens as a supported partner pattern with push protection (https://docs.github.com/en/code-security/secret-scanning/introduction/supported-secret-scanning-patterns). What Discord does after a partner report is not documented in the API docs; never treat it as a substitute for resetting the token yourself.

## Webhook URL hygiene

- Store as a secret; do not paste into public dashboards or client code.
- If exposed, delete the webhook and create a new one. With the leaked URL itself, `DELETE /webhooks/{webhook.id}/{webhook.token}` deletes it without any other auth; a bot with `MANAGE_WEBHOOKS` can use `DELETE /webhooks/{webhook.id}`; or delete it in the channel settings (`resources/webhook`).
- Stop calling a webhook that returned 404; repeated attempts lead to temporary restrictions (`topics/rate-limits`).
