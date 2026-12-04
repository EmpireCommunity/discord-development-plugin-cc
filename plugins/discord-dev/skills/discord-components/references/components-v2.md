> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Components V2

Sources: https://docs.discord.com/developers/components/overview, https://docs.discord.com/developers/components/reference, https://docs.discord.com/developers/components/using-message-components, https://docs.discord.com/developers/resources/message (flags and editing), change log entries 2025-04-22 and 2025-04-29. Paraphrased.

## The flag

- `IS_COMPONENTS_V2` is message flag `1 << 15` (32768). Set it per message on Create Message, Execute Webhook, interaction responses and follow-ups.
- **Permanent:** once a message has the flag, editing cannot remove it. Editing can *add* it to an existing message (`flags` on edit accepts only `SUPPRESS_EMBEDS` and `IS_COMPONENTS_V2`).
- **Deferred responses** (callback type 5) accept only `EPHEMERAL`. To end up with a V2 message after a defer, include the flag in the **Edit Original Interaction Response** call (discord.js `editReply({ components, flags: MessageFlags.IsComponentsV2 })`).

## What changes when the flag is set

- `content`, `embeds`, `sticker_ids`, `poll` (and `shared_client_theme`) are rejected with **400**. Use Text Display and Container instead.
- Attachments are not displayed unless a component references them (`attachment://name` in a Thumbnail, Media Gallery item or File).
- Up to **40 total components** per message, nested ones included (discord.py enforces this in `LayoutView`). No top-level count limit, no per-Container limit (since 2025-04-29).
- All Text Displays together are limited to **4000 characters** (as of 2026-12).
- Mentions inside Text Display ping according to `allowed_mentions`.
- When **editing** a message to add the flag, reset the fields that V2 forbids: `content: null`, `poll: null`, `embeds: []`, `sticker_ids: []`, or the edit fails with 400.
- Webhooks (https://docs.discord.com/developers/resources/webhook, Execute and Edit Webhook Message): app-owned webhooks can always send components. Other webhooks can never send interactive components, and their `components` are ignored unless the request sets `?with_components=true` (discord.js `withComponents: true` in `WebhookClient#send`/`editMessage` options; discord.py sets it when you pass `view=`).
- With `IS_COMPONENTS_V2`, the webhook docs reject `content`, `embeds`, `poll` **and `files[n]`** on Execute Webhook, and require any of those used in the original message to be nulled when editing to V2. Interaction follow-ups and `@original` edits go through these webhook endpoints, so keep deferred V2 edits and V2 follow-ups free of new uploads, and attach files in the initial interaction response or with Create Message instead. This conflicts with File components needing an `attachment://` upload; test the exact path before relying on it.

Legacy (V1) behavior is **not deprecated**: a message without the flag may use `content` and `embeds` plus up to 5 Action Rows. Discord recommends V2 for new work.

## Layout building blocks

```
Container (accent color, spoiler)
├── Text Display            markdown heading/body
├── Section                 1-3 Text Displays + accessory
│   └── accessory: Button | Thumbnail
├── Media Gallery           1-10 images/videos
├── Separator               divider + small/large spacing
├── File                    attachment://report.pdf
└── Action Row              5 buttons or 1 select
```
Every block above can also sit at the top level. A Container cannot contain another Container (its allowed children are Action Row, Text Display, Section, Media Gallery, Separator and File).

## Patterns

- **Card:** Container(accent) → Section(title text, Thumbnail avatar) → Separator → Text Display(body) → Action Row(buttons).
- **List with per-row actions:** repeated Sections, each with a Button accessory whose `custom_id` encodes the row's item ID. Watch the 40-component total; paginate long lists.
- **Paginated view:** on a "next" click, respond with `UPDATE_MESSAGE` and rebuild all components (encode the page in the `custom_id`, for example `shop:v1:page:3`).
- **Disabled after use:** on click, `update` with the same layout and `disabled: true` on the buttons.
- **Images from your bot:** upload as a multipart attachment and reference it as `attachment://<filename>`, or use a direct HTTPS URL.
- **Website link previews** built from a Container ("Component Embeds", 2026-10-05) are a separate, display-only feature: see the `discord-link-previews` skill (planned) or https://docs.discord.com/developers/link-previews/overview.

## Library support (verified in `reference/`)

**discord.js 14.28** (V2 builders since 14.19.0, re-exported from `@discordjs/builders`):
```ts
const card = new ContainerBuilder()
  .setAccentColor(0x5865f2)
  .addTextDisplayComponents((t) => t.setContent('## Title'))
  .addSectionComponents((s) =>
    s.addTextDisplayComponents((t) => t.setContent('Body'))
     .setButtonAccessory((b) => b.setCustomId('app:v1:open').setLabel('Open').setStyle(ButtonStyle.Primary)))
  .addSeparatorComponents((sep) => sep.setSpacing(SeparatorSpacingSize.Small))
  .addActionRowComponents((row) =>
    row.setComponents(new ButtonBuilder().setLabel('Docs').setStyle(ButtonStyle.Link).setURL('https://docs.discord.com')));
await interaction.reply({ components: [card], flags: MessageFlags.IsComponentsV2 });
```
Other methods: `SectionBuilder.setThumbnailAccessory`, `MediaGalleryBuilder.addItems`, `MediaGalleryItemBuilder.setURL/setDescription/setSpoiler`, `ThumbnailBuilder.setURL`, `FileBuilder.setURL`, `ContainerBuilder.addMediaGalleryComponents/addFileComponents/setSpoiler`.

**discord.py 2.6+** uses `discord.ui.LayoutView` (a different class from `View`):
```py
class Card(discord.ui.LayoutView):
    # Class attributes become children in definition order: the Container first, then the row.
    container = discord.ui.Container(
        discord.ui.TextDisplay('## Title'),
        discord.ui.Section('Body', accessory=discord.ui.Thumbnail('https://example.com/a.png')),
        discord.ui.Separator(spacing=discord.SeparatorSpacing.small),
        accent_colour=discord.Colour.blurple(),
    )
    row = discord.ui.ActionRow()

    @row.button(label='Open', custom_id='app:v1:open')
    async def open_card(self, interaction: discord.Interaction, button: discord.ui.Button): ...
await interaction.response.send_message(view=Card())  # flag set automatically
```
Sending a `LayoutView` does not allow `content`, `embeds`, stickers or polls. `LayoutView` supports persistence the same way as `View` (`timeout=None`, explicit `custom_id`s, `client.add_view`).

**Raw JSON** (any library or HTTP-only app):
```json
{ "flags": 32768, "components": [ { "type": 17, "accent_color": 5793266, "components": [
  { "type": 10, "content": "## Title" },
  { "type": 9, "components": [ { "type": 10, "content": "Body" } ],
    "accessory": { "type": 2, "style": 1, "label": "Open", "custom_id": "app:v1:open" } } ] } ] }
```
