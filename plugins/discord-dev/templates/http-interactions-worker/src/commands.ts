// Command definitions as raw API payloads: the single source of truth.
// scripts/register-commands.ts sends this list with a bulk overwrite (PUT), and
// discord.app.json repeats it under commands.global (a test keeps the two equal).
// Docs: https://docs.discord.com/developers/interactions/application-commands

import type { RESTPutAPIApplicationCommandsJSONBody } from 'discord-api-types/v10';
import { CommandType, ContextType, IntegrationType, OptionType } from './discord.ts';

// Installable in servers and on user accounts; usable in servers, the bot DM and other DMs.
// integration_types and contexts only take effect on global commands (R18).
const everywhere = {
	integration_types: [IntegrationType.GuildInstall, IntegrationType.UserInstall],
	contexts: [ContextType.Guild, ContextType.BotDM, ContextType.PrivateChannel],
};

export const commands = [
	{
		type: CommandType.ChatInput,
		name: 'ping',
		description: 'Check that the app is alive',
		...everywhere,
	},
	{
		type: CommandType.ChatInput,
		name: 'echo',
		description: 'Repeat a message after some background work (deferred response)',
		...everywhere,
		options: [
			{
				type: OptionType.String,
				name: 'text',
				description: 'What to repeat',
				required: true,
				max_length: 200,
			},
		],
	},
] satisfies RESTPutAPIApplicationCommandsJSONBody;
