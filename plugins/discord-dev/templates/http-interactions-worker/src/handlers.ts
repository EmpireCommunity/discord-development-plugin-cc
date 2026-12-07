// Command handlers. Replace these with your own; keep slow work out of the inline path.

import type { APIChatInputApplicationCommandInteraction, APIInteractionResponse } from 'discord-api-types/v10';
import { OptionType, ResponseType, editOriginal } from './discord.ts';

/** /ping: answered inline with CHANNEL_MESSAGE_WITH_SOURCE (type 4). */
export function handlePing(): APIInteractionResponse {
	return { type: ResponseType.ChannelMessageWithSource, data: { content: 'Pong!' } };
}

function stringOption(interaction: APIChatInputApplicationCommandInteraction, name: string): string | undefined {
	const option = interaction.data.options?.find((o) => o.name === name);
	return option?.type === OptionType.String ? option.value : undefined;
}

/**
 * /echo: runs after the deferred response (type 5) was returned. Put slow work here
 * (database, external API, AI). It must finish within the Worker's waitUntil limit; for longer
 * jobs, hand off to a Queue and edit @original from the consumer within the 15 minute token window.
 */
export async function handleEcho(interaction: APIChatInputApplicationCommandInteraction, env: Env): Promise<void> {
	// application_id comes with every interaction; DISCORD_APPLICATION_ID is the configured fallback.
	const applicationId = interaction.application_id || env.DISCORD_APPLICATION_ID;
	try {
		// Option constraints (required, max_length) are enforced by Discord's client, not by this code:
		// validate again on the server.
		const text = (stringOption(interaction, 'text') ?? '').trim().slice(0, 200);
		const content = text ? `You said: ${text}` : 'Nothing to repeat.';
		// User text is echoed, so allow no mentions at all (R8).
		await editOriginal(applicationId, interaction.token, { content, allowed_mentions: { parse: [] } });
	} catch (error) {
		// waitUntil swallows rejections, so log here. Message only: no token, no headers.
		console.error('/echo failed:', error instanceof Error ? error.message : error);
	}
}
