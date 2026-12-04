// Modals with discord.js 14.28 (TypeScript, ESM): Label-wrapped inputs (text input,
// string select, file upload, radio group), opened from a slash command and from a button,
// with submits handled in the global router (no in-memory state needed).
// Assumes /feedback and /feedback-button are deployed (see discord-interactions).
// The modal has 5 top-level components (1 Text Display + 4 Labels); check the live docs for the current cap.
//
// .env.example
//   DISCORD_TOKEN=

import {
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
	Client,
	Events,
	GatewayIntentBits,
	MessageFlags,
	ModalBuilder,
	TextInputStyle,
	type ModalSubmitInteraction,
} from 'discord.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function feedbackModal() {
	return (
		new ModalBuilder()
			.setCustomId('feedback:v1:submit') // 1-100 chars
			.setTitle('Send feedback') // max 45 chars
			.addTextDisplayComponents((t) => t.setContent('Tell us what works and what does not.'))
			// Label replaces the deprecated ActionRow + TextInput pattern.
			.addLabelComponents(
				(label) =>
					label
						.setLabel('Summary')
						.setDescription('One line, please')
						.setTextInputComponent((input) =>
							input.setCustomId('summary').setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true),
						),
				(label) =>
					label.setLabel('Area').setStringSelectMenuComponent((select) =>
						select
							.setCustomId('area')
							.setPlaceholder('Pick one')
							.addOptions({ label: 'Commands', value: 'commands' }, { label: 'Dashboard', value: 'dashboard' }),
					),
				(label) =>
					label.setLabel('How was it?').setRadioGroupComponent((radio) =>
						radio
							.setCustomId('mood')
							.addOptions({ label: 'Great', value: 'great' }, { label: 'Okay', value: 'okay' }, { label: 'Bad', value: 'bad' }),
					),
				(label) =>
					label
						.setLabel('Screenshots')
						.setDescription('Optional, up to 3 images')
						.setFileUploadComponent((upload) =>
							upload.setCustomId('shots').setMinValues(0).setMaxValues(3).setRequired(false).setFileTypes('image'),
						),
			)
	);
}

async function onFeedbackSubmit(interaction: ModalSubmitInteraction) {
	// A submit is a NEW interaction with its own 3 s deadline.
	const summary = interaction.fields.getTextInputValue('summary');
	const [area] = interaction.fields.getStringSelectValues('area');
	const mood = interaction.fields.getRadioGroup('mood'); // string | null
	const shots = interaction.fields.getUploadedFiles('shots'); // Collection | null when empty

	// Uploaded files are user content: the extension filter is not content validation.
	const shotCount = shots?.size ?? 0;
	const text = `Thanks! [${area}/${mood ?? 'n/a'}] ${summary} (${shotCount} screenshot(s))`;

	// Always answer privately. The panel with the button is shared, so do not overwrite it
	// with one user's answers.
	await interaction.reply({ content: text, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

	// Only when the modal came from a message the submitter owns (for example their own
	// ephemeral prompt), update() may replace that message instead of replying:
	//   if (interaction.isFromMessage()) {
	//     await interaction.update({ content: text, components: [], allowedMentions: { parse: [] } });
	//   }
}

client.on(Events.InteractionCreate, async (interaction) => {
	try {
		if (interaction.isChatInputCommand() && interaction.commandName === 'feedback') {
			// The modal must be the FIRST response: never defer before showModal.
			await interaction.showModal(feedbackModal());
			return;
		}

		if (interaction.isChatInputCommand() && interaction.commandName === 'feedback-button') {
			const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
				new ButtonBuilder().setCustomId('feedback:v1:open').setLabel('Give feedback').setStyle(ButtonStyle.Primary),
			);
			await interaction.reply({ content: 'We would love your feedback.', components: [row] });
			return;
		}

		if (interaction.isButton() && interaction.customId === 'feedback:v1:open') {
			await interaction.showModal(feedbackModal());
			return;
		}

		if (interaction.isModalSubmit() && interaction.customId === 'feedback:v1:submit') {
			await onFeedbackSubmit(interaction);
		}
	} catch (error) {
		console.error(error);
		if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
			await interaction.reply({ content: 'Something went wrong.', flags: MessageFlags.Ephemeral }).catch(() => {});
		}
	}
});

await client.login(process.env.DISCORD_TOKEN);
