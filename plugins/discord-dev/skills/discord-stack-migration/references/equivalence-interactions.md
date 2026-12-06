> Verified: 2026-12-06 against discord-api-docs@0a2391b, discord.js@14.28.1 (incl. @discordjs/builders, discord-api-types@0.38.62), discord.py@2.8.0a (commit 65232c3).

# Equivalence tables: interactions (discord.js v14 ↔ discord.py 2.x)

Commands, options, responses, components, modals, embeds, collectors and permission checks. **No 1:1** marks a row with no direct counterpart. The payload rules behind these APIs are in the `discord-interactions` and `discord-components` skills; this file only maps library code.

Contents: 1 Slash commands · 2 Options · 3 Subcommands and groups · 4 Context menus · 5 Permissions, contexts, installs · 6 Localization · 7 Autocomplete · 8 Responses · 9 Components and custom_id routing · 10 Modals · 11 Components V2 · 12 Embeds · 13 Collectors · 14 Runtime permission checks · 15 Prefix and hybrid commands

## 1. Slash commands

| discord.js | discord.py |
|---|---|
| `new SlashCommandBuilder().setName('ping').setDescription('...')` in `data` | `@app_commands.command(name="ping", description="...")` in a cog, or `@bot.tree.command(...)` |
| `execute(interaction)` routed by `interaction.commandName` | The decorated coroutine; discord.py routes by name for you |
| `.setNSFW(true)` | `@app_commands.command(..., nsfw=True)` |
| One dispatcher in `Events.InteractionCreate` | `bot.tree` (pass `tree_cls=` for a custom `CommandTree.on_error`) |

**Always pass `name=` and `description=` explicitly when porting to Python.** Without them discord.py uses the function name and the docstring's first paragraph (whitespace collapsed, cut to 100 characters with `…`), or `…` when there is no docstring. Parameter descriptions also default to `…` unless set with `@app_commands.describe` or the docstring. Any of these changes the payload (see `parity-and-cutover.md`).

## 2. Options and types

In Python, each parameter after `interaction` becomes an option, in signature order. Its annotation picks the type; a default value (or `Optional[...]`) makes it optional.

| Option type (value) | discord.js builder / getter | discord.py annotation |
|---|---|---|
| String (3) | `addStringOption` / `getString` | `str` |
| Integer (4) | `addIntegerOption` / `getInteger` | `int` |
| Boolean (5) | `addBooleanOption` / `getBoolean` | `bool` |
| User (6) | `addUserOption` / `getUser`, `getMember` | `discord.User` or `discord.Member` |
| Channel (7) | `addChannelOption` / `getChannel`, `.addChannelTypes(ChannelType.GuildText)` | `discord.TextChannel`, `VoiceChannel`, `Thread`, `app_commands.AppCommandChannel`… (the annotation sets `channel_types`, see below) |
| Role (8) | `addRoleOption` / `getRole` | `discord.Role` |
| Mentionable (9) | `addMentionableOption` / `getMentionable` | `Union[discord.Member, discord.Role]` (or `User`, `Role`) |
| Number (10) | `addNumberOption` / `getNumber` | `float` |
| Attachment (11) | `addAttachmentOption` / `getAttachment` | `discord.Attachment` |

| Feature | discord.js | discord.py |
|---|---|---|
| Required | `.setRequired(true)` | No default value |
| Option description | `.setDescription('...')` | `@app_commands.describe(param="...")` |
| Option name differs from a valid Python identifier (for example `max-age`) | `.setName('max-age')` | `@app_commands.rename(max_age="max-age")` |
| Fixed choices | `.addChoices({ name, value }, ...)` | `@app_commands.choices(param=[app_commands.Choice(name=..., value=...)])` with `app_commands.Choice[str]` annotation; or `typing.Literal[...]` (name == value); or an `enum.Enum` (names become choice names) |
| Min/max value | `.setMinValue(1).setMaxValue(10)` | `app_commands.Range[int, 1, 10]` (or `Range[float, ...]`) |
| Min/max length | `.setMinLength(1).setMaxLength(100)` | `app_commands.Range[str, 1, 100]` |
| Autocomplete flag | `.setAutocomplete(true)` | `@cmd.autocomplete("param")` (§7) |

Choice order, option order and option names are visible to users: keep them identical.

**Channel types are a parity trap.** discord.py derives `channel_types` from the annotation, and several annotations expand to more than one type (from `CHANNEL_TO_TYPES` in `app_commands/transformers.py`): `discord.TextChannel` → text and announcement (`[0, 5]`), `discord.ForumChannel` → forum and media (`[15, 16]`), `discord.Thread` → the three thread types, `AppCommandChannel`/`GuildChannel` → every non-thread guild type; `Union[...]` combines them. So JS `.addChannelTypes(ChannelType.GuildText)` (`[0]`) has no plain annotation, and a JS channel option with no `channel_types` has none either. Write an `app_commands.Transformer` subclass whose `type` is `AppCommandOptionType.channel` and whose `channel_types` returns the exact list (empty for "all"). Python → JS: list every type the annotation implied (`ChannelType.GuildText, ChannelType.GuildAnnouncement` for `TextChannel`).

## 3. Subcommands and groups

| discord.js | discord.py |
|---|---|
| `.addSubcommand(s => s.setName('add')...)` on the root builder; `interaction.options.getSubcommand()` | `group = app_commands.Group(name="role", description="...")`, then `@group.command(name="add")`; or a `commands.GroupCog` with `group_name=` / `group_description=` |
| `.addSubcommandGroup(g => g.setName('perm').addSubcommand(...))` | `perm = app_commands.Group(name="perm", description="...", parent=group)`; or a nested `Group` class attribute |
| `getSubcommandGroup()` / `getSubcommand()` switch | Separate coroutines per subcommand |

Permissions, `nsfw`, contexts and installs apply to the **root** group in both stacks.

## 4. Context menus

| discord.js | discord.py |
|---|---|
| `new ContextMenuCommandBuilder().setName('Report').setType(ApplicationCommandType.Message)` | `@app_commands.context_menu(name="Report")` on `async def report(interaction, message: discord.Message)` |
| `ApplicationCommandType.User` | Parameter annotated `discord.Member` or `discord.User` |
| `interaction.isMessageContextMenuCommand()` / `targetMessage`, `isUserContextMenuCommand()` / `targetUser` | The second parameter |

**Trap:** discord.py refuses `@app_commands.context_menu` on a method inside a class ("context menus cannot be defined inside a class"). In a cog, build `app_commands.ContextMenu(name="Report", callback=self.report)` in `__init__`, add it with `self.bot.tree.add_command(...)` in `cog_load`, and remove it in `cog_unload`. Always pass `name=`: the default is a title-cased function name.

## 5. Default permissions, contexts and integration types

| discord.js | discord.py | Payload field |
|---|---|---|
| `.setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)` | `@app_commands.default_permissions(manage_guild=True)` | `default_member_permissions` |
| `.setDefaultMemberPermissions(0)` (admins only) | `@app_commands.default_permissions()` | `"0"` |
| `.setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel)` | `@app_commands.allowed_contexts(guilds=True, dms=True, private_channels=True)`; shortcuts `guild_only`, `dm_only`, `private_channel_only` | `contexts` |
| `.setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)` | `@app_commands.allowed_installs(guilds=True, users=True)`; shortcuts `guild_install`, `user_install` | `integration_types` |
| Set per command | Per command, or as tree-wide defaults with `commands.Bot(allowed_contexts=..., allowed_installs=...)` | |
| `.setDMPermission(false)` (deprecated) | `@app_commands.guild_only` (sets `dm_permission: false` **and** `contexts: [0]`) | `dm_permission` is deprecated in favor of `contexts` |

discord.py always sends `nsfw` and `dm_permission`, and `default_member_permissions` as an integer; discord.js omits unset fields and sends the permission as a string. The dump scripts normalize these. Protocol: https://docs.discord.com/developers/interactions/application-commands (R18).

## 6. Localization

| discord.js | discord.py |
|---|---|
| `.setNameLocalizations({ 'pt-BR': '...' })`, `.setDescriptionLocalizations(...)`, choice `name_localizations` | A `app_commands.Translator` subclass whose `translate(string, locale, context)` returns the text or `None`, installed with `await bot.tree.set_translator(MyTranslator())` in `setup_hook`; mark strings with `app_commands.locale_str("...")` |

JS → Python: put the JS localization maps in a dict keyed by the English string (or by a key passed as a keyword argument to `locale_str`, read back from `string.extras`) and look them up in `translate`. Python → JS: run the translator once per locale and paste the results into the builders. The translated payload is only produced when the translator is set, which `dump_commands.py` handles. Locale codes: https://docs.discord.com/developers/reference#locales.

## 7. Autocomplete

| discord.js | discord.py |
|---|---|
| `if (interaction.isAutocomplete())`, `interaction.options.getFocused(true)` | `@cmd.autocomplete("param")` on `async def param_autocomplete(interaction, current: str) -> list[app_commands.Choice[str]]` |
| Other option values: `interaction.options.getString('other')` | `interaction.namespace.other` |
| `await interaction.respond([{ name, value }])` | Return the list (discord.py calls `interaction.response.autocomplete(...)`) |

## 8. Interaction responses

| discord.js | discord.py | Notes |
|---|---|---|
| `reply({ content, embeds, components })` | `interaction.response.send_message(content, embeds=..., view=...)` | First response |
| `flags: MessageFlags.Ephemeral` | `ephemeral=True` | |
| `deferReply()` / `deferReply({ flags: MessageFlags.Ephemeral })` | `interaction.response.defer()` / `defer(ephemeral=True)` | On components, Python `defer()` is a deferred **update** unless `thinking=True` |
| `editReply(...)` | `interaction.edit_original_response(...)` | |
| `followUp(...)` | `interaction.followup.send(...)` | |
| `deleteReply()` | `interaction.delete_original_response()` | |
| `update(...)` (components) | `interaction.response.edit_message(...)` | |
| `deferUpdate()` | `interaction.response.defer()` on a component interaction | |
| `showModal(modal)` | `interaction.response.send_modal(modal)` | Must be the first response |
| `reply({ withResponse: true })` → `res.resource?.message` | `await interaction.original_response()` after `send_message` | |
| `interaction.deferred` / `interaction.replied` | `interaction.response.is_done()` | |
| `InteractionAlreadyReplied` | `discord.InteractionResponded` | |

Deadlines (3 s, 15 min) are protocol facts: see `discord-interactions` and R5.

## 9. Components and custom_id routing

| discord.js | discord.py |
|---|---|
| `new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('x').setLabel('..').setStyle(ButtonStyle.Primary))` | A `ui.View` with `@ui.button(label="..", style=discord.ButtonStyle.primary, custom_id="x")`, or `view.add_item(ui.Button(...))` |
| `ButtonStyle.Primary / Secondary / Success / Danger / Link / Premium` | `discord.ButtonStyle.primary / secondary / success / danger / link / premium` (aliases `blurple`, `grey`, `green`, `red`, `url`) |
| `StringSelectMenuBuilder`, `UserSelectMenuBuilder`, `RoleSelectMenuBuilder`, `ChannelSelectMenuBuilder`, `MentionableSelectMenuBuilder` | `ui.Select`, `ui.UserSelect`, `ui.RoleSelect`, `ui.ChannelSelect`, `ui.MentionableSelect` (or `@ui.select(cls=...)`) |
| Global router in `InteractionCreate`: `isButton()` + `customId` parsing (exact ids, `startsWith`, `split(':')`) | **Exact static ids:** a persistent view (`timeout=None`, explicit `custom_id` on every item) registered with `bot.add_view(View())` in `setup_hook`. **Ids that carry state:** one `ui.DynamicItem[ui.Button]` (or `[ui.Select]`) subclass per format, with `template=r"..."`, registered with `bot.add_dynamic_items(...)` |
| `ButtonBuilder.from(received)` to edit a received button | Rebuild the view; `discord.ui.View.from_message(message)` reads one back |

**Matching semantics differ.** discord.py matches `DynamicItem` templates with `re.fullmatch` and keys static views by (component type, `custom_id`). Every matching template runs, so overlapping templates cause double responses. Translate `startsWith('ticket:')` into `template=r"ticket:(?P<rest>.*)"`, not `r"ticket:"`. Python named groups `(?P<id>...)` become `(?<id>...)` in JS, and JS needs explicit `^…$` to keep fullmatch semantics. Alternative for JS → Python when the router is large: port it as a single `@bot.listen("on_interaction")` that reads `interaction.data["custom_id"]` for `discord.InteractionType.component`, but then do not also register views for the same ids.

Items without an explicit `custom_id` get a random one in discord.py (`os.urandom(16).hex()`); those messages stop working after any restart in either stack, so they need no parity. Format rules (1–100 characters, versioned ids): https://docs.discord.com/developers/components/reference and R12.

## 10. Modals

| discord.js | discord.py |
|---|---|
| `new ModalBuilder().setCustomId('m').setTitle('...')` + `LabelBuilder` / `TextInputBuilder` (`TextInputStyle.Short` / `Paragraph`) | `class M(ui.Modal, title="..."):` with `ui.TextInput(label=..., style=discord.TextStyle.short / paragraph, custom_id=...)` attributes, or `ui.Label` wrapping a component |
| `interaction.isModalSubmit()` in the router, `interaction.fields.getTextInputValue('id')` | `async def on_submit(self, interaction)`, read `self.field.value` |
| `awaitModalSubmit({ time, filter })` | `on_submit` on the modal instance (it already waits) |

A modal submitted after a restart reaches the JS router like any interaction. In discord.py it is dropped unless a modal with the same `custom_id` was registered with `add_view` (it must be persistent), and a registered modal stops after its first successful `on_submit`, so it covers only one stale submit. For several, handle `discord.InteractionType.modal_submit` in an `on_interaction` listener for those ids. Keep modal `custom_id`s stable either way.

## 11. Components V2

| discord.js | discord.py |
|---|---|
| `ContainerBuilder`, `TextDisplayBuilder`, `SectionBuilder`, `ThumbnailBuilder`, `MediaGalleryBuilder`, `FileBuilder`, `SeparatorBuilder` | `ui.LayoutView` with `ui.Container`, `ui.TextDisplay`, `ui.Section`, `ui.Thumbnail`, `ui.MediaGallery`, `ui.File`, `ui.Separator`, `ui.ActionRow` |
| `flags: MessageFlags.IsComponentsV2`, no `content`/`embeds` | The flag is set when the view contains V2 items; do not pass `content` or `embeds` |

Needs discord.js 14.19+ and discord.py 2.6+. Limits: `discord-components` skill and https://docs.discord.com/developers/components/reference.

## 12. Embeds

| discord.js `EmbedBuilder` | `discord.Embed` |
|---|---|
| `.setTitle()`, `.setDescription()`, `.setURL()`, `.setColor(0x5865f2)`, `.setTimestamp()` | `discord.Embed(title=..., description=..., url=..., color=0x5865F2, timestamp=discord.utils.utcnow())` |
| `.setAuthor({ name, url, iconURL })` | `.set_author(name=..., url=..., icon_url=...)` |
| `.setFooter({ text, iconURL })` | `.set_footer(text=..., icon_url=...)` |
| `.setImage(url)` / `.setThumbnail(url)` | `.set_image(url=...)` / `.set_thumbnail(url=...)` |
| `.addFields({ name, value, inline })` | `.add_field(name=..., value=..., inline=...)` |

**Trap:** `add_field` defaults to `inline=True`; a JS field without `inline` is not inline. Pass `inline` explicitly on both sides. Raw dicts: `EmbedBuilder.from(json)` / `embed.toJSON()` ↔ `discord.Embed.from_dict(d)` / `embed.to_dict()`.

## 13. Collectors

| discord.js | discord.py |
|---|---|
| `message.awaitMessageComponent({ filter, time })` | View callback + `await view.wait()` (returns `True` on timeout); or `await bot.wait_for("interaction", check=..., timeout=...)` |
| `createMessageComponentCollector({ time })` with `collect` / `end` | A `ui.View(timeout=...)` with item callbacks and `on_timeout` |
| `channel.awaitMessages({ filter, max: 1, time })` | `await bot.wait_for("message", check=..., timeout=...)`; catch `asyncio.TimeoutError` |
| `message.awaitReactions(...)` | `await bot.wait_for("reaction_add", check=..., timeout=...)` |
| Filter `i.user.id === interaction.user.id` | `View.interaction_check` returning `False` for others |

Collectors live in memory in both stacks; they do not need `custom_id` parity, but the timeout values and the "only the invoker" filter must match.

## 14. Runtime permission checks

| discord.js | discord.py |
|---|---|
| `interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)` | `interaction.permissions.manage_guild`, or `@app_commands.checks.has_permissions(manage_guild=True)` |
| `interaction.appPermissions.has(...)` | `interaction.app_permissions.x`, or `@app_commands.checks.bot_has_permissions(...)` |
| `channel.permissionsFor(member).has(...)` | `channel.permissions_for(member).x` |

Flag names are the PascalCase ↔ snake_case conversion (`ManageGuild` ↔ `manage_guild`) with these exceptions: `UseVAD` ↔ `use_voice_activation`, `ManageGuildExpressions` ↔ `manage_expressions` (aliases `manage_emojis`, `manage_emojis_and_stickers`), `CreateGuildExpressions` ↔ `create_expressions`, `SendTTSMessages` ↔ `send_tts_messages`. Failed `app_commands.checks` raise `app_commands.MissingPermissions` / `BotMissingPermissions` into `CommandTree.on_error`; keep the same user-facing message the JS code sent (R11). Flags: https://docs.discord.com/developers/topics/permissions.

## 15. Prefix and hybrid commands

| discord.js | discord.py |
|---|---|
| `messageCreate` + `message.content.startsWith(prefix)` + manual argument parsing | `commands.Bot(command_prefix=...)` + `@commands.command()`; argument converters |
| **No 1:1** for `@commands.hybrid_command()` (one definition, slash and prefix) | Python → JS: register a slash command and keep a `messageCreate` parser for the prefix form |

Keep prefix behavior as it is during the migration (same prefix, same Message Content dependency). Moving users to slash commands (R4) is a separate project after cutover.
