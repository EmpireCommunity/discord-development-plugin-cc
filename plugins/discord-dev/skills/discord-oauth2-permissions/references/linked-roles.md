> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (with discord-api-types 0.38.62), discord.py@2.8.0a (65232c3).

# Linked Roles: role connection metadata and user role connections

Sources: https://docs.discord.com/developers/resources/application-role-connection-metadata, https://docs.discord.com/developers/resources/user (Application Role Connection Object; Get/Update/Delete Current User Application Role Connection), https://docs.discord.com/developers/tutorials/configuring-app-metadata-for-linked-roles, https://docs.discord.com/developers/resources/application (`role_connections_verification_url`, Edit Current Application). Library names from `discord.js/src/structures/ClientApplication.js` and `discord-api-types` (`Routes`, `ApplicationRoleConnectionMetadataType`). The official sample is https://github.com/discord/linked-roles-sample.

## How it fits together

1. **Developer, once**: registers up to **5** metadata fields (the app's "schema") with the **bot token**, and sets the **Linked Roles Verification URL** (`role_connections_verification_url`) on the General Information page or via `PATCH /applications/@me`.
2. **Server admin**: on a role, opens **Links → Add requirement**, picks the app (it must be in the server), and sets a threshold per metadata field (for example "level ≥ 10").
3. **User**: opens Linked Roles in the server, clicks the requirement, and is sent to the verification URL. The app runs an **authorization code grant** with `role_connections.write` (plus `identify` to know who it is), looks the user up in its own system, then writes the user's metadata values with the **user's Bearer token**.
4. **Discord** compares the stored values with the admin's thresholds to decide whether the user qualifies for the role. Keep the values current by writing them again when your data changes.

## Metadata records

`PUT /applications/{application.id}/role-connections/metadata` replaces the whole list (bot token). `GET` on the same route reads it.

| Field | Rule |
|---|---|
| `type` | `ApplicationRoleConnectionMetadataType` (below) |
| `key` | 1-50 chars, only `a-z`, `0-9`, `_`; the dictionary key used when writing values |
| `name`, `name_localizations?` | 1-100 chars; shown to admins |
| `description`, `description_localizations?` | 1-200 chars |

Maximum **5** records per application.

| Type | Value | The user's value | The admin configures |
|---|---|---|---|
| `INTEGER_LESS_THAN_OR_EQUAL` | 1 | integer | integer; passes if value ≤ it |
| `INTEGER_GREATER_THAN_OR_EQUAL` | 2 | integer | integer; passes if value ≥ it |
| `INTEGER_EQUAL` | 3 | integer | integer |
| `INTEGER_NOT_EQUAL` | 4 | integer | integer |
| `DATETIME_LESS_THAN_OR_EQUAL` | 5 | ISO8601 date-time | a number of days before today |
| `DATETIME_GREATER_THAN_OR_EQUAL` | 6 | ISO8601 date-time | a number of days before today |
| `BOOLEAN_EQUAL` | 7 | integer `1`/`0` | `1` |
| `BOOLEAN_NOT_EQUAL` | 8 | integer `1`/`0` | `1` |

Libraries: discord.js `client.application.editRoleConnectionMetadataRecords([{ key, name, description, type, nameLocalizations?, descriptionLocalizations? }])` and `fetchRoleConnectionMetadataRecords()`, with `ApplicationRoleConnectionMetadataType` from discord.js. discord.py has **no** wrapper; use an HTTP request (`examples/py/register_role_metadata.py`).

The tutorial page's prose names the wrong route for this step (it mentions the user role-connection route) while linking to the metadata endpoint; the metadata route above is the correct one.

## The user's role connection

Routes on `/users/@me/applications/{application.id}/role-connection`, all with the **user's Bearer token** that has `role_connections.write` for that application:

| Method | Effect |
|---|---|
| `GET` | Read the current connection |
| `PUT` | Set it. Body: `platform_name?` (max 50), `platform_username?` (max 100), `metadata?` = object mapping each `key` to a **stringified** value (each max 100 chars) |
| `DELETE` | Remove it (on unlink) |

Example body:

```json
{
  "platform_name": "Example Game",
  "platform_username": "player-name",
  "metadata": { "level": "42", "verified": "1", "joined_at": "2024-05-01T00:00:00Z" }
}
```

Routes in discord-api-types: `Routes.applicationRoleConnectionMetadata(appId)`, `Routes.userApplicationRoleConnection(appId)`; body type `RESTPutAPICurrentUserApplicationRoleConnectionJSONBody`.

## Implementation checklist

- Verification URL page = the start of your OAuth2 flow (`examples/js/oauth2-server.ts` uses `/linked-role`). Request `identify role_connections.write`, validate `state`, exchange the code server-side.
- Store the refresh token (encrypted) if values change over time; push updates when your data changes (webhook from your platform, job, or on next login). Without a fresh token you cannot update the user's values.
- Values are strings even for integers and booleans.
- Admins configure requirements against your keys, so treat keys and types as a public contract: add new keys rather than repurposing old ones.
- On account unlink: `DELETE` the role connection, then revoke the OAuth2 token (`oauth2.md`).
- `role_connections.write` does not work with the implicit grant.
