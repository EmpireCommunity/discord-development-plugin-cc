import {
	ApplicationIntegrationType,
	InteractionContextType,
	SlashCommandBuilder,
	type ChatInputCommandInteraction,
	type ModalBuilder,
} from 'discord.js';
import { feedbackModal } from '../modals/feedback.ts';
import type { Command } from '../structures.ts';

/** Only what the handler uses (see the discord-testing skill). */
export interface FeedbackCommandInteraction {
	showModal(modal: ModalBuilder): Promise<unknown>;
}

export const asFeedbackCommandInteraction = (interaction: ChatInputCommandInteraction): FeedbackCommandInteraction => interaction;

export default {
	data: new SlashCommandBuilder()
		.setName('feedback')
		.setDescription('Send feedback about this bot.')
		.setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
		.setContexts(InteractionContextType.Guild, InteractionContextType.BotDM)
		.toJSON(),

	async execute(interaction: FeedbackCommandInteraction) {
		// The modal must be the FIRST response: never defer or reply before showModal.
		// The submit arrives later as a separate interaction, handled by modals/feedback.ts.
		await interaction.showModal(feedbackModal());
	},
} satisfies Command;
