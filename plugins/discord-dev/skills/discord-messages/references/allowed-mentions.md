> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# `allowed_mentions`

Source: https://docs.discord.com/developers/resources/message#allowed-mentions-object (paraphrased). Library behavior from `discord.js/src/structures/MessagePayload.js` and `discord.py/discord/mentions.py`, `http.py`.

## What it does

`allowed_mentions` decides which mentions written in `content` (or in Text Display components) actually notify. It never creates a mention by itself: the mention syntax (`<@id>`, `<@&id>`, `@everyone`, `@here`) must also appear in the message. IDs listed but not present in the text are ignored silently.

Notification still depends on other things:
- Role mentions notify only if the role is `mentionable` or the bot has `MENTION_EVERYONE`.
- `@everyone` / `@here` need `MENTION_EVERYONE`.
- `SUPPRESS_NOTIFICATIONS` (silent messages) turns pushes into a badge.
- User notification settings can still reduce a ping to a badge.

## Object

| Field | Type | Meaning |
|---|---|---|
| `parse` | array of `"users"`, `"roles"`, `"everyone"` | Mention types parsed from the text |
| `users` | snowflake array, max 100 | Only these users may be pinged |
| `roles` | snowflake array, max 100 | Only these roles may be pinged |
| `replied_user` | boolean, default `false` | Whether a reply pings the author of the referenced message |

**`parse` and the explicit lists are mutually exclusive per type:** `parse: ["users"]` together with `users: [...]` is a 400 validation error. Use either `parse: ["users"]` (everyone mentioned in text) or `users: [...]` (only these). Mixing types is fine, for example `parse: ["everyone"], users: ["123"]`. An empty array or `null` in `users`/`roles` does not error.

## API defaults (when the field is omitted)

| Context | Default |
|---|---|
| Regular messages (Create Message) | `parse: ["users", "roles", "everyone"]`: **everything pings** |
| Interaction responses and webhooks | `parse: ["users"]`: users only |
| Edits without `allowed_mentions` | Mentions are re-parsed with the **default** allowances above, not with what the original send used |

## Recommended strict settings

Block everything, then opt in:

```json
{ "allowed_mentions": { "parse": [] } }
{ "allowed_mentions": { "users": ["<user id>"], "replied_user": false } }
```

Use strict settings whenever the text contains anything a user, a database, an API or an AI model produced (rule R8 in `discord-app-architecture`). Escaping markdown does **not** stop pings; `allowed_mentions` does.

## Library defaults and differences

| | discord.js 14 | discord.py 2.x |
|---|---|---|
| Client-wide default | `new Client({ allowedMentions: { parse: [], repliedUser: false } })` | `Client(..., allowed_mentions=discord.AllowedMentions.none())` |
| Library default if you set nothing | Sends nothing, so the **API default** applies (everything pings in regular messages) | Sends nothing, so the API default applies |
| Per-message value vs client default | Per-message `allowedMentions` **replaces** the client default entirely | Per-message `AllowedMentions` is **merged** over `Client.allowed_mentions`; attributes you do not pass keep the client's value |
| Field names | `parse`, `users`, `roles`, `repliedUser` (converted to `replied_user`) | `everyone`, `users`, `roles` (each `True`, `False` or a list of objects with `.id`), `replied_user` |
| Reply ping shortcut | `allowedMentions: { repliedUser: false }` on `message.reply()` | `message.reply(..., mention_author=False)` (overrides `replied_user`) |
| "Allow all" | `{ parse: ['users', 'roles', 'everyone'], repliedUser: true }` | `AllowedMentions.all()` |
| Edits | The client default is sent on edits of the bot's own messages | The client default is merged into edits as well |

Gotchas:
- **discord.py `AllowedMentions()` attributes you do not pass are a "default" sentinel.** With no client-level default they act as `True` (including `replied_user`), so `AllowedMentions(everyone=False)` still pings users, roles and the replied user. With a client default, unpassed attributes inherit the client's value. Set a strict client default, or pass all four attributes.
- In discord.py, a list in `users=`/`roles=` serializes to an explicit ID list, `True` to `parse`, `False` to nothing, so the mutual-exclusion rule cannot be broken by accident. In discord.js you write the raw shape, so `{ parse: ['users'], users: [...] }` is possible and fails with 400.
- `replied_user` only matters for replies. Set it explicitly (`repliedUser` / `mention_author`) in both directions instead of relying on defaults, which differ between the API object default, the client default and the library.
- Mentions in Components V2 Text Display obey the same rules (see `discord-components`).

## Examples

discord.js:
```ts
await channel.send({
  content: `${userMention(winnerId)} won! ${escapeMarkdown(userSuppliedText)}`,
  allowedMentions: { users: [winnerId] }, // nobody else, no roles, no @everyone
});
```

discord.py:
```python
await channel.send(
    f"<@{winner.id}> won! {discord.utils.escape_markdown(user_text)}",
    allowed_mentions=discord.AllowedMentions(everyone=False, roles=False, users=[winner], replied_user=False),
)
```
