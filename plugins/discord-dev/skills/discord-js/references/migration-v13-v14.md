> Verified: 2026-12-07 against discord.js@14.28.1, the Node release schedule (github.com/nodejs/Release schedule.json) (and the v14 update guide source, `apps/guide/content/docs/legacy/additional-info/changes-in-v14.mdx` on discord.js `main`).

# Migrating discord.js v13 → v14 (and cleaning up v14 deprecations)

Live guide: https://discordjs.guide/legacy/additional-info/changes-in-v14

## 0. Before you start

- Upgrade Node: discord.js 14.28.1 declares `>=18`, but use Node 24 or 26 LTS (as of 2026-12; 18 and 20 are past end of life).
- `npm install discord.js@14`, then **uninstall** separately installed `@discordjs/builders`, `@discordjs/formatters`, `@discordjs/rest` and `discord-api-types`: v14 bundles and re-exports them, and duplicate copies cause type and `instanceof` mismatches.
- v14 talks to Discord API **v10**. Message content in guilds now requires the privileged `MessageContent` intent.
- Work file by file with the TypeScript compiler (or `tsc --checkJs` on JS) as your checklist.

## 1. Enums: strings → numeric enums from discord-api-types

Enum-typed parameters accept only enum numbers now. Enum names are singular, drop the `Message` prefix, and members are PascalCase.

| v13 | v14 |
|---|---|
| `Intents.FLAGS.GUILDS`, `new Intents()` | `GatewayIntentBits.Guilds`, `new IntentsBitField()` |
| `partials: ['CHANNEL']` | `partials: [Partials.Channel]` |
| `type: 'CHAT_INPUT'` | `type: ApplicationCommandType.ChatInput` |
| option `type: 'STRING'` | `ApplicationCommandOptionType.String` |
| `style: 'PRIMARY'` | `ButtonStyle.Primary` |
| `componentType: 'BUTTON'` | `ComponentType.Button` |
| `channel.type === 'GUILD_TEXT'` | `channel.type === ChannelType.GuildText` |
| `Permissions.FLAGS.MANAGE_GUILD`, `new Permissions()` | `PermissionFlagsBits.ManageGuild`, `new PermissionsBitField()` |
| `Constants.Colors`, `Opcodes`, `WSEvents`, `WSCodes`, `InviteScopes` | `Colors`, `GatewayOpcodes`, `GatewayDispatchEvents`, `GatewayCloseCodes`, `OAuth2Scopes` |

Bitfield classes gained a `BitField` suffix (`MessageFlagsBitField`, `UserFlagsBitField`, `ThreadMemberFlagsBitField`, `SystemChannelFlagsBitField`, `ApplicationFlagsBitField`, `ActivityFlagsBitField`), and `.FLAGS` became `.Flags`. Permission overwrites are keyed by PascalCase names.

## 2. Builders and components

| v13 | v14 |
|---|---|
| `MessageEmbed` | `EmbedBuilder` (`setAuthor`/`setFooter` take one object; `addField` removed → `addFields`) |
| `MessageButton` | `ButtonBuilder` |
| `MessageSelectMenu` | `StringSelectMenuBuilder` (`addOption` removed → `addOptions`) |
| `MessageActionRow` | `ActionRowBuilder<T>()` |
| `TextInputComponent` | `TextInputBuilder` |
| `Modal` | `ModalBuilder` |
| `new MessageAttachment(buf, 'a.png')` | `new AttachmentBuilder(buf, { name: 'a.png' })` |

- Received components and embeds are read-only (`ButtonComponent`, `Embed`); convert with `ButtonBuilder.from(c)` / `EmbedBuilder.from(e)` before changing.
- Builders validate; `disableValidators()` / `enableValidators()` exist as top-level exports.

## 3. Events and interactions

- `message` → `messageCreate`; `interaction` → `interactionCreate`. Application command create/update/delete events were removed.
- `Interaction` → `BaseInteraction`; channel base class → `BaseChannel`.
- Channel guards `isText()`, `isVoice()`, `isDM()`, `isGroupDM()`, `isCategory()`, `isNews()`, `isDirectory()` were removed: compare `channel.type` with `ChannelType`, or use the new `isTextBased()`, `isVoiceBased()`, `isDMBased()`. `isRepliable()` was added for interactions.
- `CommandInteractionOptionResolver#getMember()` lost its `required` parameter; `getChannel()` gained a channel-type filter argument.
- Collector component filters use `ComponentType` and emit a new `ignore` event.

## 4. API shape changes

- `create()`/`edit()` signatures were consolidated: `reason` moves into the options object (`guild.edit({ ..., reason })`, `role.edit({ ..., reason })`, `member.edit({ ..., reason })`), and `guild.channels.create({ name, type, ... })` takes `name` in the options.
- `messages.fetch(id, { cache, force })` → `messages.fetch({ message: id, cache, force })`; `threadMembers.fetch(...)` similarly.
- `guild.me` → `guild.members.me`; `Guild#setRolePositions`/`setChannelPositions` → `guild.roles.setPositions` / `guild.channels.setPositions`.
- CDN options: `{ dynamic, format }` → `{ forceStatic, extension }` (e.g. `user.displayAvatarURL({ extension: 'png', size: 1024 })`).
- `CategoryChannel#children` is a manager (`category.children.cache`, `category.children.create(...)`).
- `GuildBanManager#create` uses `deleteMessageSeconds` (`days`/`deleteMessageDays` deprecated).
- `Util.*` helpers are top-level exports (`escapeMarkdown`, ...); `Util.splitMessage` and `Util.removeMentions` were removed (use `allowedMentions`).
- `.deleted` properties were removed.

## 5. REST events moved to `client.rest`

| v13 | v14 |
|---|---|
| `client.on('rateLimit')` | `client.rest.on(RESTEvents.RateLimited)` |
| `client.on('apiResponse')` | `client.rest.on(RESTEvents.Response)` |
| `client.on('invalidRequestWarning')` | `client.rest.on(RESTEvents.InvalidRequestWarning)` |
| `client.on('apiRequest')` | removed; use undici diagnostics channels |

## 6. Deprecated inside v14 (fix now; removed in v15)

| Deprecated (since) | Use instead |
|---|---|
| `ephemeral: true` on `reply`/`deferReply`/`followUp` (14.17) | `flags: MessageFlags.Ephemeral` |
| `fetchReply: true` (14.17) | `withResponse: true` → `response.resource?.message` |
| `client.on('ready')` (14.22) | `client.once(Events.ClientReady, ...)` (`'clientReady'`) |
| `client.on('webhookUpdate')` | `Events.WebhooksUpdate` (`'webhooksUpdate'`) |
| `isSelectMenu()`, `SelectMenuBuilder`, `SelectMenuOptionBuilder`, `SelectMenuInteraction`, `SelectMenuComponent` | `isStringSelectMenu()`, `StringSelectMenu*` |
| `Formatters.userMention()` etc. | top-level `userMention()` etc. |
| `SlashCommandBuilder#setDMPermission()` / `setDefaultPermission()` | `setContexts(...)` / `setDefaultMemberPermissions(...)` |
| `TextInputBuilder#setLabel()`, `ModalBuilder#addComponents()` / `addActionRowComponents()` | `LabelBuilder` + `ModalBuilder#addLabelComponents()` |
| `interaction.sendPremiumRequired()` | Premium button |
| `Message#interaction` | `Message#interactionMetadata` |
| `GuildBanManager#create({ deleteMessageDays })` | `deleteMessageSeconds` |
| `Client#fetchPremiumStickerPacks()` | `Client#fetchStickerPacks()` |
| `User#fetchFlags()` / `UserManager#fetchFlags()` | `fetch()` and read `flags` |
| `Role#color` / `Role#setColor()` | `Role#colors` / `Role#setColors()` |
| `TeamMember#permissions` | `TeamMember#role` |

## 7. Quick grep checklist for a v13 codebase

```text
Intents.FLAGS | new Intents( | MessageEmbed | MessageButton | MessageActionRow | MessageSelectMenu
MessageAttachment | new Modal( | TextInputComponent | 'CHAT_INPUT' | 'STRING' | 'PRIMARY' | 'BUTTON'
.isText() | .isDM() | .isVoice() | on('message' | on('interaction' | on('ready'
guild.me | dynamic: true | format: ' | ephemeral: true | fetchReply | deleteMessageDays | addField(
```
