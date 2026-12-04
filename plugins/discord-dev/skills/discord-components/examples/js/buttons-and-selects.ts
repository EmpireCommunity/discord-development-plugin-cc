// Legacy (V1) message components with discord.js 14.28 (TypeScript, ESM):
// buttons and selects in Action Rows, a persistent global router keyed by custom_id,
// and a short-lived confirmation using awaitMessageComponent.
// Assumes slash commands /panel and /purge-demo are already deployed (see discord-interactions).
//
// .env.example
//   DISCORD_TOKEN=

import {
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
	Client,
	ComponentType,
	Events,
	GatewayIntentBits,
	MessageFlags,
	StringSelectMenuBuilder,
	StringSelectMenuOptionBuilder,
	UserSelectMenuBuilder,
	type ButtonInteraction,
	type ChatInputCommandInteraction,
	type StringSelectMenuInteraction,
	type UserSelectMenuInteraction,
} from 'discord.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

// custom_id scheme: <namespace>:<version>:<action>[:args]  (max 100 chars)
const ID = {
	// State travels in the ID: the current count. Same scheme as examples/py/views.py.
	like: (likes: number) => `panel:v1:like:${likes}`,
	color: 'panel:v1:color',
	assign: 'panel:v1:assign',
};

function buildPanel(likes = 0) {
	const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
		new ButtonBuilder().setCustomId(ID.like(likes)).setLabel(`Like (${likes})`).setStyle(ButtonStyle.Primary),
		// Link buttons need a URL, have no custom_id and send no interaction.
		new ButtonBuilder().setLabel('Docs').setStyle(ButtonStyle.Link).setURL('https://docs.discord.com/developers'),
	);
	const colors = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
		new StringSelectMenuBuilder()
			.setCustomId(ID.color)
			.setPlaceholder('Pick colors')
			.setMinValues(1)
			.setMaxValues(2)
			.addOptions(
				new StringSelectMenuOptionBuilder().setLabel('Red').setValue('red'),
				new StringSelectMenuOptionBuilder().setLabel('Green').setValue('green'),
				new StringSelectMenuOptionBuilder().setLabel('Blue').setValue('blue'),
			),
	);
	// A select must be alone in its row.
	const users = new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
		new UserSelectMenuBuilder().setCustomId(ID.assign).setPlaceholder('Assign a user'),
	);
	return [buttons, colors, users];
}

async function sendPanel(interaction: ChatInputCommandInteraction) {
	// V1: content and embeds may accompany up to 5 action rows.
	await interaction.reply({ content: 'Control panel', components: buildPanel() });
}

async function onLike(interaction: ButtonInteraction, rawLikes: string | undefined) {
	// State is parsed from the custom_id, so this keeps working after a restart.
	// The count is display-only and racy: two clicks at the same moment both read N and write N + 1,
	// and nothing stops one user from clicking twice. Store real votes in a database keyed by user.
	const likes = Number(rawLikes);
	if (!/^[0-9]{1,9}$/.test(rawLikes ?? '') || !Number.isSafeInteger(likes)) {
		return interaction.reply({ content: 'Invalid.', flags: MessageFlags.Ephemeral });
	}
	// UPDATE_MESSAGE: edit the message the button is on.
	await interaction.update({ components: buildPanel(likes + 1) });
}

async function onColor(interaction: StringSelectMenuInteraction) {
	await interaction.reply({ content: `You picked: ${interaction.values.join(', ')}`, flags: MessageFlags.Ephemeral });
}

async function onAssign(interaction: UserSelectMenuInteraction) {
	const user = interaction.users.first();
	await interaction.reply({
		content: `Assigned ${user ? `<@${user.id}>` : 'nobody'}.`,
		allowedMentions: { parse: [] },
	});
}

// Short-lived flow: an in-memory wait is fine here because it expires in 30 s.
async function purgeDemo(interaction: ChatInputCommandInteraction) {
	const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
		new ButtonBuilder().setCustomId('purge:v1:confirm').setLabel('Delete').setStyle(ButtonStyle.Danger),
		new ButtonBuilder().setCustomId('purge:v1:cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
	);
	const response = await interaction.reply({
		content: 'Delete the demo data?',
		components: [row],
		flags: MessageFlags.Ephemeral,
		withResponse: true,
	});
	try {
		const click = await response.resource!.message!.awaitMessageComponent({
			componentType: ComponentType.Button,
			filter: (i) => i.user.id === interaction.user.id,
			time: 30_000,
		});
		const confirmed = click.customId === 'purge:v1:confirm';
		await click.update({ content: confirmed ? 'Deleted.' : 'Cancelled.', components: [] });
	} catch {
		// Timed out: remove the buttons so nobody clicks a dead control.
		await interaction.editReply({ content: 'Timed out.', components: [] });
	}
}

client.on(Events.InteractionCreate, async (interaction) => {
	try {
		if (interaction.isChatInputCommand()) {
			if (interaction.commandName === 'panel') return await sendPanel(interaction);
			if (interaction.commandName === 'purge-demo') return await purgeDemo(interaction);
			return;
		}
		if (!interaction.isMessageComponent()) return;

		const [ns, version, action, ...args] = interaction.customId.split(':');
		if (ns !== 'panel') return; // other namespaces are handled elsewhere (or by collectors)
		if (version !== 'v1') {
			return await interaction.reply({ content: 'This panel has expired.', flags: MessageFlags.Ephemeral });
		}
		if (action === 'like' && interaction.isButton()) return await onLike(interaction, args[0]);
		if (action === 'color' && interaction.isStringSelectMenu()) return await onColor(interaction);
		if (action === 'assign' && interaction.isUserSelectMenu()) return await onAssign(interaction);
	} catch (error) {
		console.error(error);
		if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
			await interaction.reply({ content: 'Something went wrong.', flags: MessageFlags.Ephemeral }).catch(() => {});
		}
	}
});

await client.login(process.env.DISCORD_TOKEN);
