// The /feedback form: the modal builder and its submit handler. The submit is routed by the modal's
// custom_id prefix (feedback:v1), so it works with no in-memory state, even after a restart.
// Inputs sit inside a Label (discord.js 14.28: ActionRow + TextInput.setLabel is deprecated in modals).
import { MessageFlags, ModalBuilder, TextInputStyle, type InteractionReplyOptions, type ModalSubmitInteraction } from 'discord.js';
import type { Modal } from '../structures.ts';

export const FEEDBACK_PREFIX = 'feedback:v1';
export const MESSAGE_INPUT = 'message';
export const MAX_FEEDBACK = 1000;

export function feedbackModal(): ModalBuilder {
	return new ModalBuilder()
		.setCustomId(FEEDBACK_PREFIX) // 1-100 characters
		.setTitle('Send feedback') // at most 45 characters
		.addLabelComponents((label) =>
			label
				.setLabel('Your feedback')
				.setDescription('What works, what does not, what you miss.')
				.setTextInputComponent((input) =>
					input.setCustomId(MESSAGE_INPUT).setStyle(TextInputStyle.Paragraph).setMinLength(1).setMaxLength(MAX_FEEDBACK).setRequired(true),
				),
		);
}

/** Only what the handler uses (see the discord-testing skill). */
export interface FeedbackSubmitInteraction {
	readonly user: { readonly id: string };
	readonly fields: { getTextInputValue(customId: string): string };
	reply(options: InteractionReplyOptions): Promise<unknown>;
}

export const asFeedbackSubmitInteraction = (interaction: ModalSubmitInteraction): FeedbackSubmitInteraction => interaction;

export default {
	prefix: FEEDBACK_PREFIX,

	async execute(interaction: FeedbackSubmitInteraction) {
		// User input: Discord enforces the length limits, but validate again before storing it.
		const text = interaction.fields.getTextInputValue(MESSAGE_INPUT).trim();
		if (!text) {
			await interaction.reply({ content: 'The feedback was empty, so nothing was sent.', flags: MessageFlags.Ephemeral });
			return;
		}
		// Store or forward `text` here (database, a staff channel, an issue tracker). It can contain
		// personal data: keep it only as long as you need it and never log it.
		await interaction.reply({
			content: `Thanks! Your feedback (${text.length} characters) was received.`,
			flags: MessageFlags.Ephemeral,
		});
	},
} satisfies Modal;
