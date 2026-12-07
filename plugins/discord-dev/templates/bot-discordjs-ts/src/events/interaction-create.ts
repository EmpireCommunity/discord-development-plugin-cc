// The single interaction dispatcher: slash commands by name, autocomplete, and buttons/selects by
// custom_id prefix. Every handler runs inside try/catch and the user always gets an answer.
import { Events, MessageFlags, type InteractionEditReplyOptions, type InteractionReplyOptions } from 'discord.js';
import { commands, components, splitCustomId, type Event } from '../structures.ts';

/** The response state and methods shared by command and component interactions. */
export interface ErrorReplyTarget {
	readonly deferred: boolean;
	readonly replied: boolean;
	reply(options: InteractionReplyOptions): Promise<unknown>;
	editReply(options: InteractionEditReplyOptions): Promise<unknown>;
	followUp(options: InteractionReplyOptions): Promise<unknown>;
}

/** Sends an ephemeral error with the right method for the interaction's state; never throws. */
export async function replyWithError(interaction: ErrorReplyTarget, content: string): Promise<void> {
	const payload = { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } } satisfies InteractionReplyOptions;
	try {
		// Deferred, nothing sent yet: edit the loading message. Its visibility was fixed by the defer,
		// and a followUp here would edit that same message, ignoring the ephemeral flag.
		if (interaction.deferred && !interaction.replied) await interaction.editReply({ content, allowedMentions: { parse: [] } });
		else if (interaction.replied) await interaction.followUp(payload);
		else await interaction.reply(payload);
	} catch (error) {
		// Usually 10062 Unknown interaction: the 3 s window or the 15 min token already expired.
		console.error('Could not send the error reply:', error);
	}
}

export default {
	name: Events.InteractionCreate,
	async execute(interaction) {
		// Autocomplete answers with choices only and cannot be deferred.
		if (interaction.isAutocomplete()) {
			try {
				await commands.get(interaction.commandName)?.autocomplete?.(interaction);
			} catch (error) {
				console.error(`Autocomplete for /${interaction.commandName} failed:`, error);
			}
			return;
		}

		if (interaction.isChatInputCommand()) {
			const command = commands.get(interaction.commandName);
			if (!command) {
				// Still registered on Discord but gone from the code: run the deploy script again.
				await replyWithError(interaction, 'This command is not available right now.');
				return;
			}
			try {
				await command.execute(interaction);
			} catch (error) {
				console.error(`/${interaction.commandName} failed (interaction ${interaction.id}):`, error);
				await replyWithError(interaction, 'Something went wrong while running this command.');
			}
			return;
		}

		if (interaction.isMessageComponent()) {
			const { prefix, args } = splitCustomId(interaction.customId);
			const component = components.get(prefix);
			if (!component) {
				// An old message whose custom_id version has no handler any more (rule R12).
				console.warn(`No handler for custom_id "${interaction.customId}"`);
				await replyWithError(interaction, 'This control has expired. Run the command again.');
				return;
			}
			try {
				await component.execute(interaction, args);
			} catch (error) {
				console.error(`Component ${prefix} failed (interaction ${interaction.id}):`, error);
				await replyWithError(interaction, 'Something went wrong with this button.');
			}
		}
	},
} satisfies Event<Events.InteractionCreate>;
