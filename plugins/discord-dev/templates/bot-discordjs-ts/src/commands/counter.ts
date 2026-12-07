import {
	ApplicationIntegrationType,
	InteractionContextType,
	SlashCommandBuilder,
	type ChatInputCommandInteraction,
	type InteractionReplyOptions,
} from 'discord.js';
import { counterRow } from '../components/counter.ts';
import type { Command } from '../structures.ts';

export interface CounterInteraction {
	readonly user: { readonly id: string };
	reply(options: InteractionReplyOptions): Promise<unknown>;
}

export const asCounterInteraction = (interaction: ChatInputCommandInteraction): CounterInteraction => interaction;

export default {
	data: new SlashCommandBuilder()
		.setName('counter')
		.setDescription('Post a counter button that only you can press.')
		.setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
		.setContexts(InteractionContextType.Guild, InteractionContextType.BotDM)
		.toJSON(),

	async execute(interaction: CounterInteraction) {
		// The button is handled by components/counter.ts, which survives restarts.
		await interaction.reply({
			content: 'Press the button to count. Only you can press it.',
			components: [counterRow(interaction.user.id, 0)],
		});
	},
} satisfies Command;
