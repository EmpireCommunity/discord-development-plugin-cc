// Discord API constants and the one REST call this Worker makes.
// discord-api-types is used for types only (`import type`): importing its enums at runtime would add
// about 200 KiB to the bundle. The numeric values below come from the official docs:
// https://docs.discord.com/developers/interactions/receiving-and-responding
// https://docs.discord.com/developers/interactions/application-commands

import type { RESTPatchAPIInteractionOriginalResponseJSONBody } from 'discord-api-types/v10';

export const InteractionType = { Ping: 1, ApplicationCommand: 2 } as const;
export const ResponseType = { Pong: 1, ChannelMessageWithSource: 4, DeferredChannelMessageWithSource: 5 } as const;
export const CommandType = { ChatInput: 1 } as const;
export const OptionType = { String: 3 } as const;
export const IntegrationType = { GuildInstall: 0, UserInstall: 1 } as const;
export const ContextType = { Guild: 0, BotDM: 1, PrivateChannel: 2 } as const;
export const MessageFlags = { Ephemeral: 1 << 6 } as const;

export const API = 'https://discord.com/api/v10'; // pin the API version (R15)
// Discord asks for `DiscordBot ($url, $versionNumber)`; put your project URL here (R15).
export const USER_AGENT = 'DiscordBot (https://github.com/your-name/your-app, 1.0.0)';

/**
 * Edits the deferred "is thinking..." message: PATCH /webhooks/{application.id}/{token}/messages/@original.
 * The interaction token in the path is the authorization (no bot token); it stays valid for 15 minutes (R5).
 */
export async function editOriginal(
	applicationId: string,
	interactionToken: string,
	body: RESTPatchAPIInteractionOriginalResponseJSONBody,
): Promise<void> {
	const res = await fetch(`${API}/webhooks/${applicationId}/${interactionToken}/messages/@original`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
		body: JSON.stringify(body),
	});
	// Never log the URL: it contains the interaction token.
	if (!res.ok) throw new Error(`editing @original failed: HTTP ${res.status}`);
}
