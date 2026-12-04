import { Events, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { commands, type Event } from '../structures.js';

/** Sends an error without throwing if the interaction already expired. */
async function replyWithError(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
	const payload = { content, flags: MessageFlags.Ephemeral } as const;
	try {
		// Deferred but nothing sent yet: edit the loading message. A followUp here would also edit it
		// and keep the defer's visibility, so the ephemeral flag would be ignored.
		if (interaction.deferred && !interaction.replied) await interaction.editReply({ content });
		else if (interaction.replied) await interaction.followUp(payload);
		else await interaction.reply(payload);
	} catch (error) {
		console.error('Could not send the error reply:', error);
	}
}

export default {
	name: Events.InteractionCreate,
	async execute(interaction) {
		// Autocomplete: answer with choices only; it cannot be deferred.
		if (interaction.isAutocomplete()) {
			const command = commands.get(interaction.commandName);
			try {
				await command?.autocomplete?.(interaction);
			} catch (error) {
				console.error(`Autocomplete for /${interaction.commandName} failed:`, error);
			}
			return;
		}

		// Buttons, selects and modals would be routed here by customId prefix (see references/replying-and-interactions.md).
		if (!interaction.isChatInputCommand()) return;

		const command = commands.get(interaction.commandName);
		if (!command) {
			// Usually a command that is still registered but no longer in the code: redeploy.
			await replyWithError(interaction, 'This command is not available right now.');
			return;
		}

		try {
			await command.execute(interaction);
		} catch (error) {
			console.error(`/${interaction.commandName} failed (interaction ${interaction.id}):`, error);
			await replyWithError(interaction, 'Something went wrong while running this command.');
		}
	},
} satisfies Event<Events.InteractionCreate>;
