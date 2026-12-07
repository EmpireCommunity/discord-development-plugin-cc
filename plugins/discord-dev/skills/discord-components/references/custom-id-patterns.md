> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# `custom_id` patterns, routing and persistence

Facts from https://docs.discord.com/developers/components/reference ("Custom ID"): `custom_id` is a developer-defined string of **1-100 characters**, required on interactive components (except Link and Premium buttons), **unique among the components of one message**, and returned verbatim in the interaction. Modals have their own `custom_id` (1-100) and so does each input inside them. The rest of this file is recommended practice, not Discord rules.

## Recommended format

```
<namespace>:<version>:<action>[:<arg>...]
ticket:v1:close:123456789012345678
shop:v2:page:3
poll:v1:vote:42:b
```

- **Namespace** (feature or module name) routes to the handler and prevents collisions between features.
- **Version** lets you change the argument layout without breaking messages that were posted months ago. Keep handlers for old versions or answer them with a friendly "this button has expired".
- **Action** distinguishes buttons within a feature.
- **Args** carry only short identifiers: snowflakes, small integers, enum codes. Never put secrets, tokens, or text that needs escaping. Pick a separator that never appears in args.
- **Budget:** 100 characters total. A snowflake is up to 20 digits, so a scheme like `ns:v1:act:<snowflake>:<snowflake>` fits comfortably; anything larger belongs in storage.
- **Uniqueness:** two buttons on one message cannot share an ID. Add an index or the action to disambiguate.

## Larger state

When state does not fit, store it server-side (database, KV, cache) under a short random or sequential key and put only the key in the `custom_id`, for example `wizard:v1:step:k7Gq2`. Give stored state a TTL that matches how long the message stays useful.

## Security

- Anyone who can see the message can click: encode the owner (`...:owner:<userId>`) or look it up, and compare with `interaction.user.id`.
- Treat parsed args as untrusted input: validate types and ranges, and re-check permissions at click time (roles or permissions may have changed since posting).
- Do not trust a `custom_id` to prove that an action was authorized when the message was sent. Re-authorize on click.

## Parsing and routing

discord.js (stateless global router; survives restarts):
```ts
type Handler = (i: ButtonInteraction | AnySelectMenuInteraction, args: string[]) => Promise<unknown>;
const handlers = new Map<string, Handler>([
  ['ticket:v1:close', closeTicket],
  ['shop:v2:page', showPage],
]);
client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isButton() && !interaction.isAnySelectMenu()) return;
  const [ns, version, action, ...args] = interaction.customId.split(':');
  const handler = handlers.get(`${ns}:${version}:${action}`);
  if (!handler) return interaction.reply({ content: 'This control has expired.', flags: MessageFlags.Ephemeral });
  await handler(interaction, args);
});
```

discord.py (`DynamicItem`, parsed by regex `template`, persistent across restarts):
```py
class CloseTicket(discord.ui.DynamicItem[discord.ui.Button], template=r'ticket:v1:close:(?P<id>[0-9]{17,20})'):
    def __init__(self, ticket_id: int) -> None:
        super().__init__(discord.ui.Button(label='Close', custom_id=f'ticket:v1:close:{ticket_id}'))
        self.ticket_id = ticket_id
    @classmethod
    async def from_custom_id(cls, interaction: discord.Interaction, item: discord.ui.Item[Any], match: re.Match[str], /):  # base signature; Any from typing
        return cls(int(match['id']))
    async def callback(self, interaction: discord.Interaction) -> None: ...
# in setup_hook:
self.add_dynamic_items(CloseTicket)
```

## Persistence checklist

| Library | Requirement |
|---|---|
| Any (raw API) | Components persist on the message forever; only your handler must still exist after deploys. |
| discord.js | Route in the global `interactionCreate` handler. Collectors (`createMessageComponentCollector`, `awaitMessageComponent`) are in-memory and end on restart; use them only for short, interactive flows with a `time` limit, and disable the components on `end`. |
| discord.py `View` / `LayoutView` | `timeout=None`, every item has an explicit `custom_id`, and `client.add_view(view)` runs at startup (in `setup_hook`). Pass `message_id=` to bind a view to a single message. `add_view` raises if the view is not persistent. |
| discord.py `DynamicItem` | `template` regex + `client.add_dynamic_items(Cls)`; best when the ID carries data. |

## Versioning workflow

1. Change the layout? Bump the version (`v1` → `v2`) in newly sent messages.
2. Keep the `v1` handler (or a stub that says "expired, run /command again") for as long as old messages matter.
3. Log unknown IDs to find stale messages, then remove old handlers deliberately.
