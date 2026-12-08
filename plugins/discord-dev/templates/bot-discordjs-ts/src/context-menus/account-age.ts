// A user context menu command: right-click a user > Apps > Account age.
// Context menu names may use capitals and spaces (1-32 characters) and have no description or options.
import {
	ApplicationCommandType,
	ApplicationIntegrationType,
	ContextMenuCommandBuilder,
	InteractionContextType,
	MessageFlags,
	SnowflakeUtil,
	type ContextMenuCommandInteraction,
	type InteractionReplyOptions,
} from 'discord.js';
import type { ContextMenu } from '../structures.ts';

/** Only what the handler uses (see the discord-testing skill). */
export interface AccountAgeInteraction {
	/** The ID of the user that was right-clicked. */
	readonly targetId: string;
	reply(options: InteractionReplyOptions): Promise<unknown>;
}

export const asAccountAgeInteraction = (interaction: ContextMenuCommandInteraction): AccountAgeInteraction => interaction;

/** Pure logic: a snowflake holds its creation time, so no API call is needed. */
export function formatAccountAge(userId: string): string {
	const seconds = Math.floor(SnowflakeUtil.timestampFrom(userId) / 1000);
	// <t:...> timestamps render in each viewer's own time zone and language.
	return `<@${userId}> created their account <t:${seconds}:F> (<t:${seconds}:R>).`;
}

export default {
	data: new ContextMenuCommandBuilder()
		.setName('Account age')
		.setType(ApplicationCommandType.User)
		.setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
		.setContexts(InteractionContextType.Guild, InteractionContextType.BotDM)
		.toJSON(),

	async execute(interaction: AccountAgeInteraction) {
		// Ephemeral, and the client never pings (allowedMentions parse [] in index.ts).
		await interaction.reply({ content: formatAccountAge(interaction.targetId), flags: MessageFlags.Ephemeral });
	},
} satisfies ContextMenu;
