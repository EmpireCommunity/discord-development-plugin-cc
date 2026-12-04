> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a.

# Modals

Sources: https://docs.discord.com/developers/components/using-modal-components, https://docs.discord.com/developers/components/reference (Label, Text Input, File Upload, Radio Group, Checkbox Group, Checkbox), https://docs.discord.com/developers/interactions/receiving-and-responding (Modal callback data, Modal Submit Data), change log entries 2025-08-25, 2025-09-10, 2025-10-15, 2026-02-12, 2026-08-05. Paraphrased; modal capabilities have grown quickly, so **fetch the live pages** before relying on a limit.

## Opening a modal

- Respond with callback type **9** (`MODAL`) to an application command or message component interaction. You cannot open a modal in response to a modal submit or a PING, and not after deferring: the modal must be the first response.
- Callback data: `custom_id` (1-100 chars), `title` (max 45 chars), `components`. The receiving-and-responding page states 1 to 5 components; check the live page if you need more.

## Allowed components (as of 2026-12)

Top level of a modal:
- **Label (18)**: `label` (max 45), optional `description` (max 100), and exactly one `component`.
- **Text Display (10)**: markdown text (added 2025-09-10).
- *Action Row (1) containing a Text Input:* still accepted but **deprecated** since 2025-08-25. Use Label.

Inside a Label:
| Component | Added | Notes |
|---|---|---|
| Text Input (4) | original | Short or Paragraph; `label` on the Text Input itself is not allowed inside a Label |
| String Select (3) | 2025-08-25 | `required` defaults to true in modals; `disabled` is an error |
| User / Role / Mentionable / Channel Select (5-8) | 2025-09-10 | same rules |
| File Upload (19) | 2025-10-15 | 0-10 files; `file_types` filter added 2026-08-05 |
| Radio Group (21) | 2026-02-12 | single choice, 2-10 options |
| Checkbox Group (22) | 2026-02-12 | multi choice, 1-10 options |
| Checkbox (23) | 2026-02-12 | boolean, cannot be required |

Not allowed in modals: buttons, Sections, Containers, Media Galleries, any `disabled` component.

Note: the Interactions Overview page still says modals can only contain text inputs. That sentence is outdated; the component reference and change log are authoritative.

## Handling the submit

The submit arrives as a new interaction of type `MODAL_SUBMIT` (5) with its own token and **its own 3 s deadline**. `data` holds `custom_id` (the modal's), `components` (submitted values mirroring the layout: Label → child) and `resolved` (users, roles, channels, attachments).

Submitted value shapes (in modal responses, components report `type`, not `component_type`):
| Component | Field |
|---|---|
| Text Input | `value` (string) |
| String Select | `values` (strings) |
| User/Role/Mentionable/Channel Select | `values` (IDs) + `resolved` |
| File Upload | `values` (attachment IDs) + `resolved.attachments` |
| Radio Group | `value` (string or `null`) |
| Checkbox Group | `values` (strings, possibly `[]`) |
| Checkbox | `value` (boolean) |
| Text Display | only `type` and `id` |

Valid responses to a submit: reply (4), defer (5), and, if the modal was opened from a component, update (7) or deferred update (6) of that component's message. Not another modal.

## Library usage

**discord.js 14.28**
```ts
const modal = new ModalBuilder()
  .setCustomId('feedback:v1')
  .setTitle('Feedback')
  .addLabelComponents(
    (l) => l.setLabel('Summary').setTextInputComponent((t) => t.setCustomId('summary').setStyle(TextInputStyle.Short)),
    (l) => l.setLabel('Rating').setRadioGroupComponent((r) =>
      r.setCustomId('rating').addOptions({ label: 'Good', value: 'good' }, { label: 'Bad', value: 'bad' })),
  )
  .addTextDisplayComponents((t) => t.setContent('Thanks for helping!'));
await interaction.showModal(modal);

// Submit (global handler, or interaction.awaitModalSubmit({ time, filter }) for short flows)
if (interaction.isModalSubmit() && interaction.customId === 'feedback:v1') {
  interaction.fields.getTextInputValue('summary');
  interaction.fields.getRadioGroup('rating');           // string | null
  interaction.fields.getStringSelectValues('topic');    // readonly string[]
  interaction.fields.getUploadedFiles('files');         // Collection<Snowflake, Attachment> | null
  interaction.fields.getCheckboxGroup('tags');          // readonly string[]
  interaction.fields.getCheckbox('subscribe');          // boolean
}
```
`ModalBuilder.addComponents` is deprecated in 14.28 in favor of `addLabelComponents` / `addTextDisplayComponents`; `TextInputBuilder.setLabel` is deprecated in favor of `LabelBuilder`. `interaction.isFromMessage()` tells you whether the modal came from a component, which enables `update()`.

**discord.py 2.x** (Label 2.6+; FileUpload, RadioGroup, CheckboxGroup, Checkbox 2.7+)
```py
class Feedback(discord.ui.Modal, title='Feedback'):
    summary = discord.ui.Label(text='Summary', component=discord.ui.TextInput(max_length=200))
    rating = discord.ui.Label(text='Rating', component=discord.ui.RadioGroup(options=[
        discord.RadioGroupOption(label='Good', value='good'), discord.RadioGroupOption(label='Bad', value='bad')]))
    async def on_submit(self, interaction: discord.Interaction) -> None:
        assert isinstance(self.summary.component, discord.ui.TextInput)
        assert isinstance(self.rating.component, discord.ui.RadioGroup)
        await interaction.response.send_message(f'{self.rating.component.value}: {self.summary.component.value}', ephemeral=True)
await interaction.response.send_modal(Feedback())
```
discord.py's `FileUpload` has no `file_types` option (checked in 2.8.0a), so check each `discord.Attachment.filename` and `content_type` in `on_submit` and reject unexpected types.

Values: `TextInput.value`, `Select.values`, `FileUpload.values` (list of `discord.Attachment`), `RadioGroup.value`, `CheckboxGroup.values`, `Checkbox.value`. Override `on_error` to always answer. Modal instances are in-memory: a submit after a restart will not reach `on_submit`, so keep modal flows short or handle `on_interaction` yourself by `custom_id`.

## Pitfalls

- Opening a modal after `deferReply()`: fails with "already acknowledged". Decide before deferring.
- Expecting the submit in the original command handler: it is a separate interaction.
- Uploaded files: validate type and size yourself (the `file_types` filter checks extensions only), and check content-scan flags on the message you post afterwards.
- Long-running processing after submit: `deferReply` in the submit handler, then edit.
