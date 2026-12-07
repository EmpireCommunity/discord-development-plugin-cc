import {
	ApplicationIntegrationType,
	InteractionContextType,
	MessageFlags,
	SlashCommandBuilder,
	type ChatInputCommandInteraction,
	type InteractionReplyOptions,
} from 'discord.js';
import type { Command } from '../structures.ts';

/** Only what the handler uses, so tests can pass a small fake (see the discord-testing skill). */
export interface PingInteraction {
	readonly client: { readonly ws: { readonly ping: number } };
	reply(options: InteractionReplyOptions): Promise<unknown>;
}

// Compile-time proof that the real interaction still fits the seam after a library upgrade.
export const asPingInteraction = (interaction: ChatInputCommandInteraction): PingInteraction => interaction;

export function formatPing(heartbeatMs: number): string {
	// ws.ping is -1 until the first heartbeat is acknowledged.
	return heartbeatMs >= 0 ? `Pong! Gateway heartbeat: ${Math.round(heartbeatMs)} ms.` : 'Pong! Heartbeat not measured yet.';
}

export default {
	data: new SlashCommandBuilder()
		.setName('ping')
		.setDescription('Check that the bot is online and show its gateway latency.')
		// Be explicit about where the command can be installed and used (rule R18).
		.setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
		.setContexts(InteractionContextType.Guild, InteractionContextType.BotDM)
		.toJSON(),

	async execute(interaction: PingInteraction) {
		// Instant answer: no I/O before replying, so no defer is needed (rule R5).
		await interaction.reply({ content: formatPing(interaction.client.ws.ping), flags: MessageFlags.Ephemeral });
	},
} satisfies Command;
