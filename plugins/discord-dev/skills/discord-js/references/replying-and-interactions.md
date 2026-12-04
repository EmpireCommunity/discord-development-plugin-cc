> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1 (incl. @discordjs/builders@1.15.0).

# Replying and interactions in discord.js v14

Protocol facts (response types, the 3 s deadline, 15 min token lifetime, contexts, registration) are in the `discord-interactions` skill; component limits and Components V2 layout rules are in `discord-components`. This page maps them to discord.js methods.

## 1. Type guards

All on `BaseInteraction` (`src/structures/BaseInteraction.js`, `typings/index.d.ts`).

| Guard | Narrows to | Notes |
|---|---|---|
| `isChatInputCommand()` | `ChatInputCommandInteraction` | Slash commands. Has `options.getString()` etc. |
| `isContextMenuCommand()` | `ContextMenuCommandInteraction` | `isUserContextMenuCommand()`, `isMessageContextMenuCommand()` for each kind |
| `isCommand()` | `CommandInteraction` | Matches slash **and** context menu commands; prefer the specific guards |
| `isAutocomplete()` | `AutocompleteInteraction` | Answer with `respond(choices)` only |
| `isButton()` | `ButtonInteraction` | |
| `isStringSelectMenu()`, `isUserSelectMenu()`, `isRoleSelectMenu()`, `isMentionableSelectMenu()`, `isChannelSelectMenu()` | matching select interaction | `isAnySelectMenu()` matches all; `isSelectMenu()` is deprecated |
| `isMessageComponent()` | `MessageComponentInteraction` | Any button or select |
| `isModalSubmit()` | `ModalSubmitInteraction` | `isFromMessage()` when the modal was opened from a component |
| `isPrimaryEntryPointCommand()` | `PrimaryEntryPointCommandInteraction` | Activity entry point command |
| `isRepliable()` | `RepliableInteraction` | Everything except autocomplete |
| `inGuild()` | `<'raw' \| 'cached'>` | `guildId` is non-null |
| `inCachedGuild()` | `<'cached'>` | `guild`, `member` (a `GuildMember`) available; needs the guild in cache (`Guilds` intent) |
| `inRawGuild()` | `<'raw'>` | In a guild the client has not cached (e.g. user-installed app, or no `Guilds` intent): `member` is raw API data |

## 2. Response methods

| Method | When | Result (v14) |
|---|---|---|
| `reply(options)` | First response, visible message | `InteractionResponse`; with `withResponse: true` an `InteractionCallbackResponse` |
| `deferReply({ flags? })` | First response when work may exceed ~3 s | Shows "thinking"; only `MessageFlags.Ephemeral` is allowed here |
| `editReply(options)` | After `reply` or `deferReply` | Edits `@original` (or `options.message`); returns `Message` |
| `followUp(options)` | Additional messages after the first response | New `Message` |
| `deleteReply(message?)` | Remove `@original` or a follow-up | |
| `fetchReply(message?)` | Get the `@original` (or a follow-up) message | `Message` |
| `deferUpdate()` | Component: acknowledge without changing the message yet | |
| `update(options)` | Component: edit the message the component is on | |
| `showModal(modal)` | First response for commands and components (not after defer, not for modal submits) | |
| `awaitModalSubmit({ filter, time })` | Wait for the modal you just showed | `ModalSubmitInteraction`; rejects on timeout |
| `respond(choices)` | Autocomplete only | |
| `launchActivity()` | Launch the app's Activity | |
| `sendPremiumRequired()` | Deprecated: send a premium (SKU) button instead | |

State: `interaction.deferred`, `interaction.replied`, `interaction.ephemeral`. discord.js checks them locally: a second `reply`/`deferReply`/`update`/`showModal` throws `DiscordjsError [InteractionAlreadyReplied]`; `editReply`/`followUp`/`deleteReply` before any response throw `[InteractionNotReplied]`.

### Ephemeral and other flags

```ts
await interaction.reply({ content: 'Only you can see this.', flags: MessageFlags.Ephemeral });
await interaction.deferReply({ flags: MessageFlags.Ephemeral });
```

- `ephemeral: true` still works in v14 but emits `Supplying "ephemeral" for interaction response options is deprecated. Utilize flags instead.` and is removed in v15.
- Reply flags allowed by discord.js typings: `Ephemeral`, `SuppressEmbeds`, `SuppressNotifications`, `IsVoiceMessage`, `IsComponentsV2`. Combine with an array: `flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2]`.
- After `deferReply`, visibility is fixed by the defer: an ephemeral defer gives an ephemeral reply, and editing cannot change it. Decide before deferring.
- A deferred response cannot carry `IsComponentsV2`; send Components V2 content with `editReply({ components, flags: MessageFlags.IsComponentsV2 })` after the defer (interactions docs, "Create Interaction Response" notes).
- After `deferReply`, use `editReply` for the first real message. Discord treats a follow-up sent right after a defer as an edit of the loading message (deprecated compatibility behavior).

### Getting the sent message

```ts
const response = await interaction.reply({ content: 'Pick one', components: [row], withResponse: true });
const message = response.resource?.message; // Message | null | undefined
```

`fetchReply: true` is deprecated (warning: `Supplying "fetchReply" ... is deprecated`); `withResponse` avoids the extra API call. `InteractionResponse` (returned without `withResponse`) also supports `awaitMessageComponent()` / `createMessageComponentCollector()` in v14, but it is removed in v15.

### Safe error reply

```ts
async function replyError(interaction: RepliableInteraction, content: string): Promise<void> {
	const payload = { content, flags: MessageFlags.Ephemeral } as const;
	// After a defer, a followUp would edit the loading message and ignore the ephemeral flag: use editReply.
	if (interaction.deferred && !interaction.replied) await interaction.editReply({ content });
	else if (interaction.replied) await interaction.followUp(payload);
	else await interaction.reply(payload);
}
```

`editReply` sets `replied = true` (`InteractionResponses.js`), so later errors go to `followUp`. If the defer was public, the error is public too; defer ephemerally when errors must stay private. Wrap the call itself in `.catch(() => {})` when the interaction may already be expired (10062).

## 3. Reading command options

```ts
const query = interaction.options.getString('query', true); // string (throws if missing)
const limit = interaction.options.getInteger('limit') ?? 10; // number | null
const user = interaction.options.getUser('target');
const member = interaction.options.getMember('target'); // GuildMember when cached, raw API member otherwise, or null
const channel = interaction.options.getChannel('channel', true, [ChannelType.GuildText]); // narrowed by type list
const sub = interaction.options.getSubcommand(); // throws if none; getSubcommand(false) returns null
```

Other getters: `getBoolean`, `getNumber`, `getRole`, `getMentionable`, `getAttachment`, `getSubcommandGroup`. In a cached guild (`inCachedGuild()`), `getMember` returns a `GuildMember`.

## 4. Autocomplete

```ts
if (interaction.isAutocomplete()) {
	const focused = interaction.options.getFocused(true); // { name, value, type }
	const choices = allItems.filter((item) => item.startsWith(focused.value)).slice(0, 25);
	await interaction.respond(choices.map((item) => ({ name: item, value: item })));
	return;
}
```

Autocomplete must be answered within the same deadline and cannot be deferred. The maximum number of choices is defined by the API (25 at the time of writing; see `discord-interactions`).

## 5. Components: global routing vs collectors

**Global routing (default).** In the `InteractionCreate` dispatcher, parse `customId` and look up a handler. Handlers keep working after a restart.

```ts
if (interaction.isButton()) {
	const [scope, version, action, id] = interaction.customId.split(':');
	if (scope === 'poll' && version === 'v1') await handlePollButton(interaction, action, id);
}
```

**Collectors (short-lived, in-memory).** Good for "confirm / cancel" right after a command. They stop on restart.

```ts
const response = await interaction.reply({ content: 'Delete it?', components: [row], withResponse: true });
try {
	const click = await response.resource!.message!.awaitMessageComponent({
		componentType: ComponentType.Button,
		filter: (i) => i.user.id === interaction.user.id,
		time: 30_000,
	});
	await click.update({ content: click.customId === 'confirm' ? 'Deleted.' : 'Cancelled.', components: [] });
} catch {
	// Rejects with DiscordjsError [InteractionCollectorError] when time runs out.
	await interaction.editReply({ content: 'Timed out.', components: [] });
}
```

- `createMessageComponentCollector({ componentType, filter, time, idle, max })` emits `collect`, `ignore` and `end`; it exists on `Message`, text-based channels and `InteractionResponse`.
- `awaitModalSubmit({ filter, time })` on the interaction that called `showModal`. Filter by `customId` and user, since every modal submit passes through the collector.
- Always set `time` (or `idle`) and a user filter; collectors without them keep listeners alive and react to anyone.
- `createMessageCollector` / `awaitMessages` / `createReactionCollector` need the matching message or reaction intents (and `MessageContent` to read message text).

## 6. Builders vs raw JSON

Everything that accepts components or embeds accepts builders (`JSONEncodable`) or plain API-shaped objects using the enums.

```ts
const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
	new ButtonBuilder().setCustomId('confirm').setLabel('Confirm').setStyle(ButtonStyle.Danger),
	new ButtonBuilder().setCustomId('cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
);
```

- Builders validate eagerly (via `@sapphire/shapeshift`); `disableValidators()` / `enableValidators()` toggle that globally.
- Received components (`message.components`) are immutable `Component` classes; use `ButtonBuilder.from(component)` / `ActionRowBuilder.from(row)` to modify and resend.
- Commands: `new SlashCommandBuilder().setName(...).setDescription(...).addStringOption((o) => o.setName(...).setDescription(...).setRequired(true).setAutocomplete(true))`, plus `setContexts(InteractionContextType.*)`, `setIntegrationTypes(ApplicationIntegrationType.*)`, `setDefaultMemberPermissions(PermissionFlagsBits.*)`, `setNSFW()`. `setDMPermission()` and `setDefaultPermission()` are deprecated; use `setContexts()` and `setDefaultMemberPermissions()`. `ContextMenuCommandBuilder` builds user/message commands.

### Components V2 (v14.19+)

Builders: `ContainerBuilder` (`addTextDisplayComponents`, `addSectionComponents`, `addSeparatorComponents`, `addMediaGalleryComponents`, `addFileComponents`, `addActionRowComponents`, `setAccentColor`, `setSpoiler`), `TextDisplayBuilder` (`setContent`), `SectionBuilder` (`addTextDisplayComponents`, `setButtonAccessory`, `setThumbnailAccessory`), `SeparatorBuilder`, `MediaGalleryBuilder` / `MediaGalleryItemBuilder`, `FileBuilder`, `ThumbnailBuilder`.

```ts
const container = new ContainerBuilder()
	.setAccentColor(0x5865f2)
	.addTextDisplayComponents((text) => text.setContent('## Server status\nAll systems normal.'));

await interaction.reply({ components: [container], flags: MessageFlags.IsComponentsV2 });
```

With `IsComponentsV2`, `content` and `embeds` cannot be used; all content goes in components. Limits and allowed nesting: `discord-components` skill (volatile: check the live docs).

### Modals (v14 current style)

`ModalBuilder.addLabelComponents()` with `LabelBuilder` is the current API; `TextInputBuilder.setLabel()`, `ModalBuilder.addComponents()` and `addActionRowComponents()` are deprecated in v14.

```ts
const modal = new ModalBuilder()
	.setCustomId('feedback:v1')
	.setTitle('Feedback')
	.addLabelComponents((label) =>
		label
			.setLabel('What should we improve?')
			.setTextInputComponent((input) => input.setCustomId('text').setStyle(TextInputStyle.Paragraph).setRequired(true)),
	);
await interaction.showModal(modal);
```

Read values on submit with `interaction.fields.getTextInputValue('text')`; other modal getters include `getStringSelectValues`, `getUploadedFiles`, `getRadioGroup` and `getField`. Label-wrapped selects, file uploads, checkboxes and radio groups use `LabelBuilder.setStringSelectMenuComponent`, `setFileUploadComponent`, `setCheckboxComponent`, `setCheckboxGroupComponent`, `setRadioGroupComponent`.

## 7. Guild context and user-installed apps

- For guild-only commands set `setContexts(InteractionContextType.Guild)` and still guard with `inGuild()`.
- A user-installed command used in a server without the bot gives `inRawGuild()` interactions: no `interaction.guild`, raw `member`, and the bot cannot act on that guild's resources. Use `interaction.appPermissions` (permissions the app has where it was invoked) before acting.
- `interaction.authorizingIntegrationOwners` tells which installation (guild or user) authorized the interaction (protocol in `discord-interactions`).
