# Views, modals and Components V2 in discord.py

> Verified: 2026-12-07 against discord-api-docs@0a2391b, discord.py@2.8.0a.

Component types, limits, `custom_id` rules and the V2 layout model are protocol topics covered by the `discord-components` skill. Fetch live limits there or from https://docs.discord.com/developers/components/reference (as of 2026-12). This file covers `discord/ui/`.

## Version map

| Feature | discord.py |
|---|---|
| `ui.View`, `Button`, `Select`, `Modal`, `TextInput` | 2.0 |
| `UserSelect`, `RoleSelect`, `MentionableSelect`, `ChannelSelect` | 2.1 |
| `ui.DynamicItem` | 2.4 |
| `ui.LayoutView` + `ActionRow`, `Container`, `Section`, `TextDisplay`, `Thumbnail`, `MediaGallery`, `File`, `Separator` (Components V2) | **2.6** |
| `ui.Label`, selects inside modals (`TextInput.label` deprecated in favor of `Label`) | **2.6** |
| `ui.Checkbox`, `ui.CheckboxGroup`, `ui.RadioGroup`, `ui.FileUpload` (modal components) | **2.7** |

## ui.View (classic components)

```python
class Confirm(discord.ui.View):
    def __init__(self, author_id: int) -> None:
        super().__init__(timeout=60)          # seconds; None = never times out
        self.author_id = author_id
        self.value: bool | None = None

    async def interaction_check(self, interaction: discord.Interaction) -> bool:
        if interaction.user.id != self.author_id:
            await interaction.response.send_message("Not your prompt.", ephemeral=True)
            return False
        return True

    @discord.ui.button(label="Confirm", style=discord.ButtonStyle.success)
    async def confirm(self, interaction: discord.Interaction, button: discord.ui.Button) -> None:
        self.value = True
        await interaction.response.edit_message(content="Confirmed.", view=None)
        self.stop()

    @discord.ui.select(cls=discord.ui.UserSelect, placeholder="Pick users", max_values=3)
    async def pick(self, interaction: discord.Interaction, select: discord.ui.UserSelect) -> None:
        await interaction.response.send_message(", ".join(u.mention for u in select.values), ephemeral=True)
```

- Callback signature: `(self, interaction, item)`. `select.values` holds the chosen strings, users, roles or channels.
- Link buttons have no callback: `view.add_item(discord.ui.Button(label="Docs", url="https://..."))`.
- `await view.wait()` returns `True` on timeout. `view.stop()` ends listening.
- `on_timeout()` runs after the timeout. To disable items, keep a reference to the message (`view.message = await ctx.send(..., view=view)`, or `(await interaction.response.send_message(..., view=view)).resource` for interactions) and then `await view.message.edit(view=view)`.
- `on_error(interaction, error, item)` handles callback exceptions. By default it logs them.
- Respond in every callback (`response.send_message`, `edit_message`, `defer`, or `send_modal`), or Discord shows "This interaction failed".

## Modals

```python
class Feedback(discord.ui.Modal, title="Feedback"):
    topic = discord.ui.Label(text="Topic", component=discord.ui.TextInput(max_length=100))
    body = discord.ui.Label(
        text="Details",
        description="What happened?",
        component=discord.ui.TextInput(style=discord.TextStyle.paragraph, max_length=1000),
    )

    async def on_submit(self, interaction: discord.Interaction) -> None:
        assert isinstance(self.body.component, discord.ui.TextInput)
        await interaction.response.send_message(f"Thanks! ({len(self.body.component.value)} chars)", ephemeral=True)

    async def on_error(self, interaction: discord.Interaction, error: Exception) -> None:
        await interaction.response.send_message("Something went wrong.", ephemeral=True)
```

- Open it with `await interaction.response.send_modal(Feedback())` from a slash command or a component callback. It must be the **first** response, so you cannot defer first. Prefix commands cannot open modals.
- Before 2.6, use `discord.ui.TextInput(label="...")` directly as a class attribute (still works, but `label` there is deprecated).
- The `Modal` default `timeout` is `None`.

## Persistent views (survive restarts)

Requirements (from https://github.com/Rapptz/discord.py/blob/master/examples/views/persistent.py):

1. `timeout=None`.
2. Every item has an explicit `custom_id` (namespaced and versioned as `<namespace>:<version>:<action>`, for example `"roles:v1:join"`; same scheme as the `discord-components` skill).
3. Register once per process **before** events arrive: `self.add_view(RolesPanel())` in `setup_hook` or the cog's `cog_load`. Pass `message_id=` to bind the view to one message.
4. Send it once (an admin command), then never again. Registering does not send anything.

State in the id: subclass `discord.ui.DynamicItem[discord.ui.Button]` with a `template=r"vote:v1:(?P<poll>[0-9]+)"` class kwarg, implement the classmethod `from_custom_id(cls, interaction, item, match, /)` with the base signature's types (`item: discord.ui.Item[Any]`, `match: re.Match[str]`; narrowing `item` to `discord.ui.Button` breaks the override for type checkers), and register with `bot.add_dynamic_items(VoteButton)`. Use it for per-user or per-record buttons where you can't pre-register every view.

## Components V2: ui.LayoutView (2.6+)

```python
class Status(discord.ui.LayoutView):
    container = discord.ui.Container(
        discord.ui.TextDisplay("## Server status"),
        discord.ui.Separator(),
        discord.ui.Section(
            discord.ui.TextDisplay("All systems operational."),
            accessory=discord.ui.Button(label="Status page", url="https://example.com/status"),
        ),
        accent_colour=discord.Colour.green(),
    )
    row = discord.ui.ActionRow()

    @row.button(label="Details")
    async def details(self, interaction: discord.Interaction, button: discord.ui.Button) -> None:
        await interaction.response.send_message("...", ephemeral=True)
```

- Send with `await channel.send(view=Status())` or `interaction.response.send_message(view=Status())`. discord.py sets the `IS_COMPONENTS_V2` flag (`MessageFlags.components_v2`) only when the view contains V2 items. With the flag set, Discord (not discord.py) rejects `content`, `embeds`, stickers or a poll with a 400, so put text in `TextDisplay`.
- Top-level items: `ActionRow`, `Container`, `Section`, `TextDisplay`, `MediaGallery`, `File`, `Separator`. Buttons and selects go in an `ActionRow` (or as a `Section` accessory).
- `ui.File` and `ui.Thumbnail` accept `attachment://name` URIs. `discord.File(...).uri` (2.6+) gives that string. Upload the file in the same send.
- Once a message is sent with V2 components, the flag cannot be removed, so you can't edit it back to a classic `View` with `content` or `embeds` (https://docs.discord.com/developers/components/reference). Choose the model before sending.
- Persistence rules are the same as for `View` (timeout `None`, explicit ids, `add_view`). `DynamicItem` also works inside `LayoutView`.
- See https://github.com/Rapptz/discord.py/blob/master/examples/views/layout.py.

## Docs

- https://discordpy.readthedocs.io/en/stable/interactions/api.html (Bot UI Kit section)
- https://github.com/Rapptz/discord.py/tree/master/examples/views and https://github.com/Rapptz/discord.py/tree/master/examples/modals
