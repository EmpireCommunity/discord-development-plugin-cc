import {
	ApplicationIntegrationType,
	InteractionContextType,
	MessageFlags,
	SlashCommandBuilder,
} from 'discord.js';
import type { Command } from '../structures.js';

export default {
	data: new SlashCommandBuilder()
		.setName('ping')
		.setDescription('Shows gateway and round-trip latency.')
		.addBooleanOption((option) =>
			option.setName('private').setDescription('Only show the result to you'),
		)
		// Be explicit about where the command can be installed and used.
		.setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
		.setContexts(InteractionContextType.Guild, InteractionContextType.BotDM)
		.toJSON(),

	async execute(interaction) {
		const isPrivate = interaction.options.getBoolean('private') ?? false;

		// withResponse returns the created message without an extra fetch (replaces fetchReply).
		const response = await interaction.reply({
			content: 'Pinging...',
			flags: isPrivate ? MessageFlags.Ephemeral : undefined,
			withResponse: true,
		});

		const sent = response.resource?.message;
		const roundTrip = sent ? `${sent.createdTimestamp - interaction.createdTimestamp} ms` : 'unknown';

		await interaction.editReply(`Pong! Gateway heartbeat: ${interaction.client.ws.ping} ms, round trip: ${roundTrip}.`);
	},
} satisfies Command;
