> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (@discordjs/rest@2.6.3, discord-api-types@0.38.62), discord.py@2.8.0a.

# Errors: status codes, JSON codes and the `errors` tree

Sources: https://docs.discord.com/developers/topics/opcodes-and-status-codes (HTTP and JSON sections) and https://docs.discord.com/developers/reference#error-messages. The JSON code list is long and grows; fetch the live table for codes not listed here.

## 1. Error body shape

```json
{
  "code": 50035,
  "message": "Invalid Form Body",
  "errors": {
    "embeds": { "0": { "title": { "_errors": [ { "code": "BASE_TYPE_MAX_LENGTH", "message": "..." } ] } } }
  }
}
```

- `code`: numeric JSON error code; **branch on this**.
- `message`: human-readable; may change, do not parse it.
- `errors` (optional, mostly with 50035): a tree that mirrors the request body. Object keys are field names, array indexes are string keys (`"0"`), and each leaf holds `_errors: [{ code, message }]`, where `code` is a string such as `BASE_TYPE_REQUIRED`, `BASE_TYPE_CHOICES`, `BASE_TYPE_MAX_LENGTH`. A request-level problem appears as `errors._errors` at the root (for example a command payload that is too large).
- Discord adds new validation messages often, so there is no complete list; read the path and message.

Flatten the tree into `path: message` lines:

```ts
function flattenErrors(node: unknown, path = ''): string[] {
	if (!node || typeof node !== 'object') return [];
	const out: string[] = [];
	for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
		if (key === '_errors' && Array.isArray(value)) {
			for (const e of value as { code: string; message: string }[]) out.push(`${path || '(body)'}: ${e.code} ${e.message}`);
		} else {
			out.push(...flattenErrors(value, path ? `${path}.${key}` : key));
		}
	}
	return out;
}
```

Both libraries already do this: `DiscordAPIError.message` (discord.js) and `HTTPException.text` (discord.py) contain the flattened lines.

OAuth2 token endpoints return a different shape: `{ "error": "invalid_grant", "error_description": "..." }`. `@discordjs/rest` puts the `error` string into `DiscordAPIError.code` in that case. See the `discord-oauth2-permissions` skill.

## 2. HTTP status codes

| Status | Meaning | Action |
|---|---|---|
| 200, 201 | Success with body | Parse JSON |
| 204 | Success, no body | Do not parse |
| 304 | Not modified, nothing done | Treat as success |
| 400 | Malformed or invalid request | Read `code` and `errors`; fix the request; never retry unchanged |
| 401 | Missing or invalid `Authorization` | Stop; fix the token (counts as invalid request) |
| 403 | Authenticated but not allowed | Check permissions / hierarchy (counts as invalid request) |
| 404 | Resource does not exist | Treat as gone; drop webhooks that return 404 |
| 405 | Wrong method for the route | Fix the method |
| 429 | Rate limited | Wait `retry_after`; see `rate-limits.md` |
| 502 | No gateway available to process the request | Wait and retry |
| 5xx | Server error (rare) | Retry idempotent requests with backoff |

Some endpoints use other success codes, for example Search Guild Messages answers **202** with code 110000 and `retry_after` while the guild is not indexed (added 2026-03-19, as of 2026-12).

## 3. JSON codes worth handling explicitly

Names in the third column are `RESTJSONErrorCodes` members from `discord-api-types/v10` (re-exported by discord.js).

| Code | Meaning (paraphrased) | `RESTJSONErrorCodes` | What to do |
|---|---|---|---|
| 0 | General error, often a malformed body | `GeneralError` | Inspect the body you sent |
| 10003 / 10004 / 10007 / 10008 / 10011 / 10013 / 10015 | Unknown channel / guild / member / message / role / user / webhook | `UnknownChannel`, `UnknownGuild`, `UnknownMember`, `UnknownMessage`, `UnknownRole`, `UnknownUser`, `UnknownWebhook` | Resource is gone; clean up stored IDs; do not retry |
| 10062 | Unknown interaction (token expired or never acknowledged in time) | `UnknownInteraction` | See `discord-interactions` (3 s / 15 min rules) |
| 20028 / 20029 | Channel / server write rate limit | `ChannelSendRateLimit`, `ServerSendRateLimit` | Slow down writes to that channel / server |
| 30xxx | A maximum was reached (roles, channels, pins, webhooks, ...) | `Maximum...` | Tell the user; do not retry |
| 40001 | Unauthorized | `Unauthorized` | Fix the token |
| 40005 | Request entity too large | `RequestEntityTooLarge` | Shrink the upload |
| 40060 | Interaction already acknowledged | `InteractionHasAlreadyBeenAcknowledged` | Use follow-up or edit instead |
| 40062 | Service resource is being rate limited | `ServiceResourceIsBeingRateLimited` | Back off |
| 40333 | Cloudflare is blocking the request; often fixed by a proper User-Agent | `CloudflareIsBlockingYourRequest` | Send `User-Agent: DiscordBot (url, version)`; check invalid request volume |
| 50001 | Missing access (cannot see the channel or guild) | `MissingAccess` | Ask for View Channel or skip (R11) |
| 50007 | Cannot send messages to this user (DMs closed or blocked) | `CannotSendMessagesToThisUser` | Fall back to an in-guild message |
| 50013 | Missing permissions (includes role hierarchy) | `MissingPermissions` | Tell the user which permission to grant (R11) |
| 50014 / 50027 | Invalid authentication token / invalid webhook token | `InvalidToken`, `InvalidWebhookToken` | Stop using that credential |
| 50034 | Message too old to bulk delete | `OneOfTheMessagesProvidedWasTooOldForBulkDelete` | Filter by snowflake time (2 weeks) |
| 50035 | Invalid form body, or invalid `Content-Type` | `InvalidFormBodyOrContentType` | Read the `errors` tree |
| 50041 | Invalid API version | `InvalidAPIVersion` | Use `/api/v10` |
| 50045 | Uploaded file exceeds the maximum size | `FileUploadedExceedsMaximumSize` | Respect the upload limit |
| 50109 | Request body is invalid JSON | `RequestBodyContainsInvalidJSON` | Fix serialization |
| 110000 | Search index not yet available (202 response) | `IndexNotYetAvailable` | Retry after `retry_after` |
| 130000 | API resource overloaded | `APIResourceOverloaded` | Retry later with backoff |
| 160014 | Cannot forward a message whose content the app cannot read (since 2026-04-14, as of 2026-12) | `CannotForwardMessageWithUnreadableContent` | Needs message content access |
| 200000 / 200001 | Blocked by AutoMod (message / title) | `MessageWasBlockedByAutomaticModeration`, `TitleWasBlockedByAutomaticModeration` | Tell the user; do not retry |
| 240000 | Blocked by the harmful links filter | `MessageBlockedByHarmfulLinksFilter` | Remove the link |

If a `RESTJSONErrorCodes` name does not exist in your installed `discord-api-types` version, compare with the number instead.

## 4. Library error classes

### @discordjs/rest / discord.js

| Class | When | Useful fields |
|---|---|---|
| `DiscordAPIError` | Any 4xx response other than 429 | `code` (number, or OAuth2 `error` string), `status`, `method`, `url`, `rawError` (the JSON body), `requestBody` (`{ files, json }`); `name` is `DiscordAPIError[<code>]`; `message` includes flattened `errors` |
| `RateLimitError` | `rejectOnRateLimit` matched | `retryAfter`, `timeToReset`, `scope`, `global`, `route`, `method`, `url`, `limit`, `hash`, `majorParameter`, `sublimitTimeout` |
| `HTTPError` | 5xx after `retries` attempts | `status`, `method`, `url`, `requestBody` |
| Error with `name === 'AbortError'` | Request exceeded `timeout` (after `retries` attempts) or your `signal` aborted | Retry later if idempotent |

`url` and `requestBody` can contain webhook or interaction tokens and user data; redact before logging (R1).

```ts
import { DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';

try {
	await member.timeout(10 * 60_000, 'Spam');
} catch (error) {
	if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.MissingPermissions) {
		// tell the user to grant Moderate Members or move the bot's role higher
	} else {
		throw error;
	}
}
```

### discord.py

| Exception | When | Useful attributes |
|---|---|---|
| `discord.HTTPException` | Any failed request | `status`, `code` (JSON code, 0 if none), `text` (message + flattened errors), `response` |
| `discord.Forbidden` | 403 | as above (typical codes 50013, 50001, 50007) |
| `discord.NotFound` | 404 | as above (10xxx codes) |
| `discord.DiscordServerError` | 5xx after retries | as above |
| `discord.RateLimited` | Wait would exceed `max_ratelimit_timeout` | `retry_after` (seconds); **not** an `HTTPException` |

Catch the specific subclasses first, then `HTTPException`. Inside app commands the error reaches `CommandTree.on_error` wrapped in `app_commands.CommandInvokeError`; unwrap `error.original`.

```python
try:
    await member.timeout(datetime.timedelta(minutes=10), reason="Spam")
except discord.Forbidden as e:
    ...  # e.code == 50013: missing Moderate Members or role hierarchy
except discord.NotFound:
    ...  # 10007: member left
except discord.HTTPException as e:
    log.warning("Discord error %s (HTTP %s): %s", e.code, e.status, e.text)
```
