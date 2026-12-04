---
name: discord-components
description: Use when the user is adding or debugging components on Discord messages and modals in discord.js, discord.py or raw API payloads, covering buttons, link buttons, select menus (string, user, role, channel, mentionable), action rows, modals, text inputs, the Label component, file upload in modals, radio groups, checkboxes, Components V2 (IS_COMPONENTS_V2, Container, Section, Text Display, Thumbnail, Media Gallery, File, Separator), ContainerBuilder and other builders, discord.ui.View, LayoutView, Modal, DynamicItem, custom_id design, persistent views or buttons that stop working after a restart, "View is not persistent", "This interaction failed" on a button click, "Invalid Form Body" (50035) for components, and handling component clicks and modal submits (update vs reply vs deferUpdate). Not for slash command registration or defer rules in general (use discord-interactions), embeds and plain message content (discord-messages, planned), or website link previews (discord-link-previews, planned).
---

# Discord components (V1, V2 and modals)

## Mental model

Components are JSON objects in a message's or modal's `components` array. Each has a numeric `type` and an optional integer `id`. Interactive ones also carry a developer-defined **`custom_id`** (1-100 characters, unique within the message) that comes back in the interaction when a user uses them.

There are **two message layout modes**, chosen per message:

| | Legacy ("V1") | Components V2 |
|---|---|---|
| Flag | none | `IS_COMPONENTS_V2` = `1 << 15` = **32768** |
| Top level | up to 5 **Action Rows** | any layout or content components (Action Row, Section, Text Display, Media Gallery, File, Separator, Container) |
| Text and media | `content` and `embeds` alongside the rows | **only components**: `content`, `embeds`, `poll`, stickers are rejected with 400; attachments appear only if a component references them |
| Size | 5 rows × (5 buttons or 1 select) | **40 total components** (nested ones count) as of 2026-12 |
| Reversible | n/a | **No.** Once sent with the flag, the message keeps it |

Modals are a third surface: a popup opened as an interaction response (callback type 9). Their top-level components are **Label** (which wraps one input) and **Text Display**. Action Row + Text Input in modals still works but is **deprecated**.

Clicking a button, choosing in a select or submitting a modal sends your app an interaction (`MESSAGE_COMPONENT` = 3 or `MODAL_SUBMIT` = 5). The same 3 s / 15 min response rules apply; see the `discord-interactions` skill.

## Decision guide

**V1 or V2?**
- Use **V2** for new UI that mixes text, images and controls: dashboards, cards, menus, paginated views, rich confirmations. Discord recommends V2 for new work.
- Keep **V1** when you need `content` or `embeds` with a few buttons under them, when editing existing V1 messages (you can upgrade a message to V2 by editing, but never downgrade it), or when the library version in use predates V2 support.
- Never mix: a V2 message cannot also carry `content` or `embeds`.

**Which interactive component?**
| Need | Use |
|---|---|
| One-click action | Button (Primary/Secondary/Success/Danger) in an Action Row or as a Section accessory |
| Open a URL | Link button (style 5, `url`, no `custom_id`, sends **no** interaction) |
| Sell an SKU | Premium button (style 6, `sku_id` only) |
| Pick from your own list (≤ 25) | String Select |
| Pick users, roles, both, or channels | User / Role / Mentionable / Channel Select (auto-populated; `default_values`, `channel_types`) |
| More than 25 dynamic options | A slash command option with autocomplete (see `discord-interactions`), or paginate selects |
| Free text, files, single or multiple choice in a form | Modal: Label + Text Input / File Upload / Radio Group / Checkbox Group / Checkbox / selects |

**How to answer a component interaction?**
| Goal | Response |
|---|---|
| Change the message that holds the component (toggle, paginate, disable buttons) | `UPDATE_MESSAGE` (7): discord.js `interaction.update()`; discord.py `interaction.response.edit_message()` |
| Same, but the work is slow | `DEFERRED_UPDATE_MESSAGE` (6): `deferUpdate()` / `response.defer()`, then edit the message |
| Reply separately (often ephemeral) | `CHANNEL_MESSAGE_WITH_SOURCE` (4): `reply()` / `response.send_message()` |
| Ask for input | `MODAL` (9): `showModal()` / `response.send_modal()`; must be the first response |

## Workflow

### 1. Design the `custom_id` scheme first
Use a versioned, parseable, namespaced format such as `app:v1:action:arg1:arg2`. Keep it at most **100 characters**, put only identifiers in it (never secrets or long text), and store larger state server-side under a short key. Patterns and parsing code: `references/custom-id-patterns.md`.

### 2. Build the payload
- discord.js 14.28 exports V1 and V2 builders: `ActionRowBuilder`, `ButtonBuilder`, `StringSelectMenuBuilder`, `UserSelectMenuBuilder`, `ContainerBuilder`, `SectionBuilder`, `TextDisplayBuilder`, `ThumbnailBuilder`, `MediaGalleryBuilder`, `FileBuilder`, `SeparatorBuilder`, plus modal builders `ModalBuilder`, `LabelBuilder`, `TextInputBuilder`, `FileUploadBuilder`, `RadioGroupBuilder`, `CheckboxGroupBuilder`, `CheckboxBuilder`. Send V2 with `flags: MessageFlags.IsComponentsV2`.
- discord.py 2.x: `discord.ui.View` for V1 (rows auto-laid out), `discord.ui.LayoutView` for V2 (added in 2.6; holds `ActionRow`, `Container`, `Section`, `TextDisplay`, `MediaGallery`, `File`, `Separator`, `Thumbnail` as accessory). Sending a `LayoutView` sets the V2 flag for you. Modal components `Label` (2.6), `FileUpload` (2.7), `RadioGroup`, `CheckboxGroup`, `Checkbox` (2.7).
- Raw HTTP: build JSON directly (`references/component-reference.md` lists types and fields).

Examples:
- `examples/js/buttons-and-selects.ts`: V1 buttons and selects, a global `custom_id` router, a display-only like counter and a short-lived collector.
- `examples/js/components-v2.ts`: a V2 profile card with Section, Thumbnail and accessory button, and a V2 report with an attached file.
- `examples/js/modal.ts`: a modal with Text Display, Label, Text Input, String Select, Radio Group and File Upload, plus the submit handler.
- `examples/py/views.py`: a persistent `View`, a `DynamicItem` counter and a timed confirmation view.
- `examples/py/components_v2.py`: a `LayoutView` profile card with an owner-checked `DynamicItem` button, and a V2 report with a file.
- `examples/py/modal.py`: the same modal in discord.py with `Label`, `RadioGroup` and `FileUpload`.

### 3. Route interactions by `custom_id`
- **Stateless global handler (recommended):** in the `interactionCreate` handler (discord.js) or via persistent views or `DynamicItem` (discord.py), parse the `custom_id` and dispatch. This keeps working after restarts and across shards or instances.
- **Collectors / non-persistent views:** convenient for short-lived flows (a 60 s confirmation), but they live in process memory and **die on restart**. Always set a timeout and disable the components when it ends.
- Check **who** clicked (R11). Anyone who can see a message can click its components, including on messages from user-installed apps. Compare `interaction.user.id` with the owner encoded in the `custom_id` or stored state.

### 4. Make components survive restarts
- discord.js: components are just data on the message. Route by `custom_id` in the global handler, and rebuild state from the ID or your database. Do not rely on collectors.
- discord.py: create views with `timeout=None` and an explicit `custom_id` on every item, then register them at startup with `bot.add_view(MyView())` (optionally `message_id=`). For IDs that carry data, use `discord.ui.DynamicItem` with a `template` regex and `bot.add_dynamic_items(...)`.

### 5. Modals
Open them from a command or component (never after deferring), give them a stable `custom_id`, and handle the `MODAL_SUBMIT` interaction. That interaction is separate from the one that opened the modal and has its own 3 s deadline. Details and limits: `references/modals.md`.

## Rules

- **`custom_id`: 1-100 characters, unique per message, versioned and parseable (R12).** Validate everything parsed from a `custom_id` as untrusted input; your own older ID versions will still arrive.
- **Persistent by default** for anything posted to a channel: global routing or registered persistent views, not only in-memory collectors.
- **Set the V2 flag deliberately.** It cannot be removed, it forbids `content` and `embeds`, and a deferred response cannot set it: send V2 in `reply`/`followUp`, or set it when editing the original response after a defer.
- **When upgrading an existing message to V2 by editing**, clear the old fields: `content: null`, `embeds: []` (the API rejects the edit otherwise).
- **Text Display content counts toward a 4000-character total** per message or modal (as of 2026-12).
- **Mentions in Text Display ping** according to `allowed_mentions`; restrict them for user-supplied text (R8).
- **No `disabled` components inside modals**; it is an error.
- **Respond to every component interaction (R5)**, even if only `deferUpdate()`, or the client shows "This interaction failed".
- **Verify limits on the live page (R17)** before hard-coding them; component rules change often (latest component changes 2026-10-28, as of 2026-12).

## Pitfalls and troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Button works until the bot restarts, then "This interaction failed" | Collector or non-persistent view held the handler in memory | Global `custom_id` routing (discord.js); `timeout=None` + `add_view` / `DynamicItem` (discord.py) |
| "This interaction failed" on a click | No response within 3 s, or the handler threw | Respond with `update`/`deferUpdate` first; catch errors |
| `50035 Invalid Form Body` on send | `custom_id` too long or duplicated, more than 5 buttons in a row, select mixed with buttons in a row, link button with `custom_id`, label too long, more than 25 options, `min_values`/`max_values` out of range, V2 components without the flag | Read the error path (for example `components[0].components[5]`); check `references/component-reference.md` |
| 400 when sending V2 | `content` or `embeds` included with `IS_COMPONENTS_V2` | Move text into Text Display components |
| Edit to V2 fails | Old `content`/`embeds` not cleared | Send `content: null`, `embeds: []` with the flag |
| Defer then V2 reply fails | Deferred responses allow only the ephemeral flag | Set V2 on `editReply` / `edit_original_response` |
| Image or file not shown in V2 | Attachments are hidden unless referenced | Reference it as `attachment://name.ext` in a Thumbnail, Media Gallery or File |
| Components ignored on a webhook message | A webhook not owned by an app sent components without `?with_components=true` (it can never send interactive ones) | Set `with_components` (discord.js `withComponents: true`; discord.py sets it when a `view` is passed), or use an app-owned webhook or the bot |
| 400 when a V2 webhook message or interaction edit carries files | The webhook docs say `IS_COMPONENTS_V2` messages sent or edited through webhook endpoints may hold only `components`; `files[n]` is rejected | Attach files in the initial interaction response or with Create Message; keep deferred V2 edits and follow-ups file-free, and test this path |
| Modal does not open | Called after `deferReply`/`deferUpdate`, or in response to a modal submit | Show the modal as the first response |
| Modal submit "failed" | Submit handler did not respond within 3 s | Reply, `deferReply`, or `deferUpdate` in the submit handler |
| Select values missing in a modal submit | Read from the wrong place; modal responses nest values inside Label | Use library getters (`fields.getStringSelectValues`, `Label.component.values`) |
| Strangers can press someone else's buttons | No ownership check | Encode the owner ID in `custom_id` and compare it with `interaction.user.id` |
| discord.py `ValueError: View is not persistent...` from `add_view` | An item has no explicit `custom_id`, or the view has a timeout | Set `timeout=None` and a `custom_id` on every item |
| discord.py `ValueError: maximum number of children exceeded (40)` | A `LayoutView` holds more than 40 components in total | Split the content across messages or paginate |
| discord.py `ValueError: v2 items cannot be added to this view` | A V2 item (Container, Section, Text Display, ...) was added to a plain `View` | Use `discord.ui.LayoutView` |
| discord.py `ValueError: item would not fit at row N (...)` | More than 5 width units in one row of a `View` (a select fills a row) | Move the item to another `row=` |
| discord.js builder throws `ExpectedConstraintError` or `CombinedPropertyError` at `toJSON()` or `addComponents()` | Builder validation (v14 builders use `@sapphire/shapeshift`) caught a length, count or missing-field violation | Read the error's constraint and given value; check `references/component-reference.md` |

## References

- `references/component-reference.md`: every component type with type ID, where it is allowed, key fields and limits. Read when building or validating payloads.
- `references/components-v2.md`: the V2 flag, its consequences, layout patterns, editing and library support. Read before building V2 messages.
- `references/modals.md`: modal structure, allowed components, submit payloads, library getters. Read when building forms.
- `references/custom-id-patterns.md`: ID schemes, parsing, routing, persistence, versioning. Read when designing interactive flows.

## Official docs

Append `.md` to any URL for markdown (for example `https://docs.discord.com/developers/components/reference.md`); `https://docs.discord.com/llms.txt` indexes all pages. **Fetch the live component reference whenever exact limits matter.**

- https://docs.discord.com/developers/components/overview
- https://docs.discord.com/developers/components/reference
- https://docs.discord.com/developers/components/using-message-components
- https://docs.discord.com/developers/components/using-modal-components
- https://docs.discord.com/developers/interactions/receiving-and-responding
- https://docs.discord.com/developers/resources/message (message flags, editing rules)
- https://docs.discord.com/developers/change-log (filter by the Components tag)
