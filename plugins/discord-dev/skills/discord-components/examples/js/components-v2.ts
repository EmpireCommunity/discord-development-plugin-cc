// Components V2 with discord.js 14.28 (TypeScript, ESM). The V2 builders ship in
// discord.js 14.19+ (re-exported from @discordjs/builders 1.11+).
// /profile-card replies with a V2 layout; /report sends a V2 message with an attached file.
// Assumes the slash commands are already deployed (see discord-interactions).
//
// .env.example
//   DISCORD_TOKEN=

import {
	AttachmentBuilder,
	ButtonBuilder,
	ButtonStyle,
	Client,
	ContainerBuilder,
	Events,
	FileBuilder,
	GatewayIntentBits,
	MediaGalleryBuilder,
	MediaGalleryItemBuilder,
	MessageFlags,
	SectionBuilder,
	SeparatorBuilder,
	SeparatorSpacingSize,
	TextDisplayBuilder,
	ThumbnailBuilder,
	type ChatInputCommandInteraction,
	type User,
} from 'discord.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function profileCard(user: User) {
	// Section = 1-3 Text Displays + one accessory (Button or Thumbnail).
	const header = new SectionBuilder()
		.addTextDisplayComponents(
			new TextDisplayBuilder().setContent(`## ${user.username}`),
			new TextDisplayBuilder().setContent(`Member since <t:${Math.floor(user.createdTimestamp / 1000)}:D>`),
		)
		.setThumbnailAccessory(new ThumbnailBuilder().setURL(user.displayAvatarURL()).setDescription('Avatar'));

	const action = new SectionBuilder()
		.addTextDisplayComponents((t) => t.setContent('Want a fresh card?'))
		.setButtonAccessory((b) =>
			b.setCustomId(`card:v1:refresh:${user.id}`).setLabel('Refresh').setStyle(ButtonStyle.Secondary),
		);

	// Container groups everything with an accent bar. No content/embeds allowed in V2.
	return new ContainerBuilder()
		.setAccentColor(0x5865f2)
		.addSectionComponents(header)
		.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
		.addTextDisplayComponents(new TextDisplayBuilder().setContent('**Stats**\nLevel 7 · 1,240 XP'))
		.addSectionComponents(action)
		.addActionRowComponents((row) =>
			row.setComponents(
				new ButtonBuilder().setLabel('Docs').setStyle(ButtonStyle.Link).setURL('https://docs.discord.com/developers'),
			),
		);
}

async function report(interaction: ChatInputCommandInteraction) {
	// Attach files in the INITIAL response. The webhook docs reject files[n] on V2 messages sent or
	// edited through webhook endpoints, which is what editReply and followUp use after a defer.
	// If building the file is slow, defer and post it with channel.send() instead.
	// (A deferred response may only carry the Ephemeral flag; a file-free V2 editReply sets
	// IS_COMPONENTS_V2 on the edit.)

	// Attachments are hidden in V2 unless a component references them via attachment://
	const csv = new AttachmentBuilder(Buffer.from('day,count\nmon,3\ntue,5\n'), { name: 'report.csv' });

	const layout = [
		new TextDisplayBuilder().setContent('# Weekly report'),
		new MediaGalleryBuilder().addItems(
			new MediaGalleryItemBuilder().setURL(interaction.user.displayAvatarURL()).setDescription('Requested by'),
		),
		new FileBuilder().setURL('attachment://report.csv'),
	];

	await interaction.reply({
		components: layout,
		files: [csv],
		flags: MessageFlags.IsComponentsV2,
		allowedMentions: { parse: [] },
	});
}

client.on(Events.InteractionCreate, async (interaction) => {
	try {
		if (interaction.isChatInputCommand()) {
			if (interaction.commandName === 'profile-card') {
				await interaction.reply({ components: [profileCard(interaction.user)], flags: MessageFlags.IsComponentsV2 });
			} else if (interaction.commandName === 'report') {
				await report(interaction);
			}
			return;
		}

		// Stateless routing: works for cards posted before the last restart.
		if (interaction.isButton() && interaction.customId.startsWith('card:v1:refresh:')) {
			const ownerId = interaction.customId.split(':')[3];
			if (ownerId !== interaction.user.id) {
				await interaction.reply({ content: 'Not your card.', flags: MessageFlags.Ephemeral });
				return;
			}
			// The message already has the V2 flag (it can never be removed); update its components.
			await interaction.update({ components: [profileCard(interaction.user)] });
		}
	} catch (error) {
		console.error(error);
		if (!interaction.isRepliable()) return;
		// The fallback is a plain ephemeral message, so it does not need the V2 flag.
		const fallback = { content: 'Something went wrong.', flags: MessageFlags.Ephemeral } as const;
		if (interaction.replied || interaction.deferred) await interaction.followUp(fallback).catch(() => {});
		else await interaction.reply(fallback).catch(() => {});
	}
});

await client.login(process.env.DISCORD_TOKEN);
