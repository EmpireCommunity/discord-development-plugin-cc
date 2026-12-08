// The single interaction dispatcher: slash commands by name, autocomplete, context menu commands by
// type and name, and buttons/selects and modal submits by custom_id prefix. Every handler runs
// inside try/catch and the user always gets an answer.
import { Events, MessageFlags, type InteractionEditReplyOptions, type InteractionReplyOptions } from 'discord.js';
import { commands, components, contextMenuKey, contextMenus, modals, splitCustomId, type Event } from '../structures.ts';

/** The response state and methods shared by command, component and modal submit interactions. */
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

/** Runs a handler; on failure logs it and answers the user with `message`. */
async function run(interaction: ErrorReplyTarget & { readonly id: string }, label: string, message: string, handler: () => Promise<void>) {
	try {
		await handler();
	} catch (error) {
		console.error(`${label} failed (interaction ${interaction.id}):`, error);
		await replyWithError(interaction, message);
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
			// Still registered on Discord but gone from the code: run the deploy script again.
			if (!command) return replyWithError(interaction, 'This command is not available right now.');
			return run(interaction, `/${interaction.commandName}`, 'Something went wrong while running this command.', () =>
				command.execute(interaction),
			);
		}

		// User and message commands (right-click > Apps). Same name may exist for both types.
		if (interaction.isContextMenuCommand()) {
			const menu = contextMenus.get(contextMenuKey(interaction.commandType, interaction.commandName));
			if (!menu) return replyWithError(interaction, 'This command is not available right now.');
			return run(interaction, `Context menu "${interaction.commandName}"`, 'Something went wrong while running this command.', () =>
				menu.execute(interaction),
			);
		}

		if (interaction.isMessageComponent()) {
			const { prefix, args } = splitCustomId(interaction.customId);
			const component = components.get(prefix);
			if (!component) {
				// An old message whose custom_id version has no handler any more (rule R12).
				console.warn(`No component handler for custom_id "${interaction.customId}"`);
				return replyWithError(interaction, 'This control has expired. Run the command again.');
			}
			return run(interaction, `Component ${prefix}`, 'Something went wrong with this control.', () => component.execute(interaction, args));
		}

		// A modal submit is a new interaction with its own 3 s deadline, routed like components.
		if (interaction.isModalSubmit()) {
			const { prefix, args } = splitCustomId(interaction.customId);
			const modal = modals.get(prefix);
			if (!modal) {
				console.warn(`No modal handler for custom_id "${interaction.customId}"`);
				return replyWithError(interaction, 'This form has expired. Open it again.');
			}
			return run(interaction, `Modal ${prefix}`, 'Something went wrong while sending this form.', () => modal.execute(interaction, args));
		}
	},
} satisfies Event<Events.InteractionCreate>;
