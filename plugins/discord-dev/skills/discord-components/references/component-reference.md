> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Component reference (paraphrased)

Source: https://docs.discord.com/developers/components/reference. Limits are **as of 2026-12** and change often: **fetch the live page (append `.md`) before hard-coding a limit**, and check the change log's Components tag for recent additions.

## All component types

| Type | Name | Category | Allowed in | Notes |
|---|---|---|---|---|
| 1 | Action Row | layout | messages (top level or in Container); modals (deprecated) | up to 5 buttons **or** exactly 1 select |
| 2 | Button | interactive | messages | in an Action Row or as a Section accessory |
| 3 | String Select | interactive | messages (in Action Row), modals (in Label) | |
| 4 | Text Input | interactive | modals only (in Label) | |
| 5 | User Select | interactive | messages, modals | auto-populated |
| 6 | Role Select | interactive | messages, modals | auto-populated |
| 7 | Mentionable Select | interactive | messages, modals | users and roles |
| 8 | Channel Select | interactive | messages, modals | filter with `channel_types` |
| 9 | Section | layout | messages (V2) | 1-3 Text Displays + 1 accessory |
| 10 | Text Display | content | messages (V2), modals | markdown text |
| 11 | Thumbnail | content | messages (V2), only as Section accessory | images only |
| 12 | Media Gallery | content | messages (V2) | 1-10 items |
| 13 | File | content | messages (V2) | one `attachment://` file |
| 14 | Separator | layout | messages (V2) | spacing/divider |
| 17 | Container | layout | messages (V2) | groups children, accent color |
| 18 | Label | layout | modals | wraps exactly one input |
| 19 | File Upload | interactive | modals (in Label) | 0-10 files |
| 21 | Radio Group | interactive | modals (in Label) | pick exactly one |
| 22 | Checkbox Group | interactive | modals (in Label) | pick several |
| 23 | Checkbox | interactive | modals (in Label) | boolean |

Types 15, 16 and 20 are not listed in the docs.

## Fields common to all components

- `type` (required).
- `id` (optional 32-bit integer): identifies the component in interaction payloads. It must be unique within the message; Discord assigns sequential values when omitted, and `0` counts as empty. Components on pre-V2 legacy messages report `id: 0`.
- `custom_id` (interactive components): **1-100 characters**, must be unique among the message's components, and is returned in the interaction.

## Interactive components

### Button (2)
| Field | Limit / rule |
|---|---|
| `style` | 1 Primary, 2 Secondary, 3 Success, 4 Danger, 5 Link, 6 Premium |
| `label` | max 80 chars (design guidance: about 34-38 chars) |
| `emoji` | partial emoji (`id`, `name`, `animated`) |
| `custom_id` | required for styles 1-4; forbidden for Link and Premium |
| `url` | Link style only, max 512 chars |
| `sku_id` | Premium style only; Premium buttons take no label, emoji, url or custom_id |
| `disabled` | default false |

Link and Premium buttons do **not** send interactions.

### String Select (3)
| Field | Limit / rule |
|---|---|
| `options` | max 25; each `label`, `value` and `description` max 100 chars; `emoji`, `default` |
| `placeholder` | max 150 chars |
| `min_values` | default 1, range 0-25 (in modals: ≥ 1 unless `required: false`) |
| `max_values` | default 1, max 25 |
| `required` | modals only, default true; ignored in messages |
| `disabled` | messages only; **error in modals** |

### User (5), Role (6), Mentionable (7), Channel (8) Selects
Same `custom_id`, `placeholder` (150), `min_values`/`max_values` (0-25 / max 25), `required` (modals) and `disabled` (messages) rules as String Select, without `options`. Extras:
- `default_values`: list of `{ id, type }` with type `"user"`, `"role"` or `"channel"`; the count must fit `min_values`..`max_values`.
- `channel_types` (Channel Select only).
Interaction data: `values` (IDs) plus `resolved` (users, members, roles, channels).

### Text Input (4)
| Field | Limit / rule |
|---|---|
| `style` | 1 Short (single line), 2 Paragraph (multi-line) |
| `min_length` / `max_length` | 0-4000 / 1-4000 |
| `value` | prefilled text, max 4000 |
| `placeholder` | max 100 |
| `required` | default true |
| `label` | **deprecated**; use the Label component's `label` and `description` |

### File Upload (19)
`custom_id`; `min_values` (default 1, 0-10); `max_values` (default 1, max 10); `required` (default true); `file_types` (up to 10 of `image`, `video`, `audio` or dot-prefixed extensions; matches the extension only; added on 2026-08-05; discord.py 2.8.0a `ui.FileUpload` has no `file_types` parameter, so validate extensions after submit). The maximum file size follows the user's upload limit in that channel. Submitted `values` are attachment IDs found in `resolved.attachments`. Uploaded files carry **no content-scan flags** until you post them in a message.

### Radio Group (21)
`custom_id`; `options` (min 2, max 10; each `value`, `label`, `description` max 100 chars, `default`); `required` (default true). The submit `value` is the chosen value or `null`.

### Checkbox Group (22)
`custom_id`; `options` (1-10); `min_values` (0-10, default 1); `max_values` (1-10, default the number of options); `required` (default true). The submit `values` are the chosen values, or `[]`.

### Checkbox (23)
`custom_id`; `default`. It cannot be required. To force a tick, use a Checkbox Group with one option and `required`. The submit `value` is a boolean.

## Layout and content components (messages, V2 flag required)

| Component | Key fields and limits |
|---|---|
| Section (9) | `components`: 1-3 Text Displays (more child types may be added later, so do not hard-code); `accessory`: Button or Thumbnail |
| Text Display (10) | `content` markdown; **all Text Displays in a message or modal total at most 4000 chars**; mentions ping per `allowed_mentions` |
| Thumbnail (11) | `media` (unfurled media item), `description` (alt text, max 1024), `spoiler`; images including animated GIF/WebP, no video |
| Media Gallery (12) | `items`: 1-10 of `{ media, description (max 1024), spoiler }` |
| File (13) | `file`: unfurled media item that **must** use `attachment://<filename>`; `spoiler`; `name`/`size` are filled in by the API |
| Separator (14) | `divider` (default true), `spacing` 1 small / 2 large (default 1) |
| Container (17) | `components`: Action Row, Text Display, Section, Media Gallery, Separator, File (no fixed count since 2025-04-29); `accent_color` (RGB int `0x000000`-`0xFFFFFF`, nullable); `spoiler` |

### Unfurled media item
Only `url` is settable: an `https://` URL or `attachment://<filename>` for a file uploaded in the same request (multipart). Discord fills in `proxy_url`, `width`, `height`, `content_type`, `flags` (`IS_ANIMATED`), `attachment_id`, and since 2026-10-28 `content_scan_metadata.flags` (`IS_EXPLICIT_CONTENT`, `IS_GORE_CONTENT`, `IS_SELF_HARM_CONTENT`). Scanning can finish after sending, so the metadata may appear in a later Message Update.

## Modal-only layout

| Component | Fields |
|---|---|
| Label (18) | `label` (max 45), `description` (max 100; may render above or below), `component`: Text Input, String/User/Role/Mentionable/Channel Select, File Upload, Radio Group, Checkbox Group or Checkbox |

## Message-level limits

| Mode | Limit |
|---|---|
| Legacy (no flag) | up to 5 Action Rows at top level, with `content`/`embeds` allowed |
| V2 (`1 << 15`) | up to 40 total components; no top-level count limit (removed 2025-04-29) |

## Library class names (verified)

| API type | discord.js 14.28 builder | discord.py 2.x `discord.ui` |
|---|---|---|
| Action Row | `ActionRowBuilder` | `ActionRow` (LayoutView) / automatic rows (View) |
| Button | `ButtonBuilder` (`ButtonStyle`) | `Button`, `@discord.ui.button` (`discord.ButtonStyle`) |
| String Select | `StringSelectMenuBuilder`, `StringSelectMenuOptionBuilder` | `Select`, `discord.SelectOption` |
| User/Role/Mentionable/Channel Select | `UserSelectMenuBuilder`, `RoleSelectMenuBuilder`, `MentionableSelectMenuBuilder`, `ChannelSelectMenuBuilder` | `UserSelect`, `RoleSelect`, `MentionableSelect`, `ChannelSelect` |
| Text Input | `TextInputBuilder` (`TextInputStyle`) | `TextInput` (`discord.TextStyle`) |
| Section | `SectionBuilder` | `Section` |
| Text Display | `TextDisplayBuilder` | `TextDisplay` |
| Thumbnail | `ThumbnailBuilder` | `Thumbnail` |
| Media Gallery | `MediaGalleryBuilder`, `MediaGalleryItemBuilder` | `MediaGallery`, `discord.MediaGalleryItem` |
| File | `FileBuilder` | `File` |
| Separator | `SeparatorBuilder` (`SeparatorSpacingSize`) | `Separator` (`discord.SeparatorSpacing`) |
| Container | `ContainerBuilder` | `Container` |
| Label | `LabelBuilder` | `Label` |
| File Upload | `FileUploadBuilder` | `FileUpload` (2.7+) |
| Radio Group | `RadioGroupBuilder`, `RadioGroupOptionBuilder` | `RadioGroup`, `discord.RadioGroupOption` (2.7+) |
| Checkbox Group | `CheckboxGroupBuilder`, `CheckboxGroupOptionBuilder` | `CheckboxGroup`, `discord.CheckboxGroupOption` (2.7+) |
| Checkbox | `CheckboxBuilder` | `Checkbox` (2.7+) |
| Modal | `ModalBuilder` | `Modal` |

discord.js versions per its changelog: V2 builders since 14.19.0, file upload since 14.24.0, radio group and checkbox since 14.26.0.
