// HTTP-only Discord interactions app on Cloudflare Workers. No Gateway connection, no bot token.
//
// Flow per request: read the raw body -> verify the Ed25519 signature (401 if invalid) -> parse ->
// PING gets PONG -> slash commands answer inline (type 4) or defer (type 5) and finish in the
// background with ctx.waitUntil, editing the original response with the interaction token.
// Docs: https://docs.discord.com/developers/interactions/receiving-and-responding

import type {
	APIChatInputApplicationCommandInteraction,
	APIInteraction,
	APIInteractionResponse,
} from 'discord-api-types/v10';
import { CommandType, InteractionType, MessageFlags, ResponseType } from './discord.ts';
import { handleEcho, handlePing } from './handlers.ts';
import { verifyDiscordRequest } from './verify.ts';

const json = (body: APIInteractionResponse | { error: string }, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const ephemeral = (content: string) =>
	json({
		type: ResponseType.ChannelMessageWithSource,
		data: { content, flags: MessageFlags.Ephemeral },
	});

function handleCommand(
	interaction: APIChatInputApplicationCommandInteraction,
	env: Env,
	ctx: ExecutionContext,
): Response {
	switch (interaction.data.name) {
		case 'ping':
			// Fast path: the HTTP response body is the interaction response (type 4).
			return json(handlePing());
		case 'echo':
			// Slow path: acknowledge now (type 5) to meet the 3 s deadline (R5), then finish in the
			// background. waitUntil keeps the Worker alive after the response, within Cloudflare's limit.
			ctx.waitUntil(handleEcho(interaction, env));
			return json({ type: ResponseType.DeferredChannelMessageWithSource });
		default:
			// Registered somewhere but not handled here (for example a stale global command).
			return ephemeral('Unknown command.');
	}
}

export default {
	async fetch(request, env, ctx): Promise<Response> {
		if (request.method === 'GET' && new URL(request.url).pathname === '/') {
			return new Response('Discord interactions endpoint. POST only.', { status: 200 });
		}
		if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });

		if (!env.DISCORD_PUBLIC_KEY) {
			console.error('DISCORD_PUBLIC_KEY is not set (wrangler.jsonc vars or .dev.vars).');
			return new Response('Server misconfigured', { status: 500 });
		}

		// Read the raw body BEFORE parsing: re-serialized JSON would not match the signature.
		const rawBody = await request.text();
		const valid = await verifyDiscordRequest(
			env.DISCORD_PUBLIC_KEY,
			request.headers.get('X-Signature-Ed25519'),
			request.headers.get('X-Signature-Timestamp'),
			rawBody,
		);
		// Verify everything, PING included. Discord probes with invalid signatures and expects 401 (R9).
		if (!valid) return new Response('Bad request signature', { status: 401 });

		let interaction: APIInteraction;
		try {
			interaction = JSON.parse(rawBody) as APIInteraction;
		} catch {
			return json({ error: 'invalid JSON' }, 400);
		}

		if (interaction.type === InteractionType.Ping) return json({ type: ResponseType.Pong });

		if (
			interaction.type === InteractionType.ApplicationCommand &&
			interaction.data.type === CommandType.ChatInput
		) {
			try {
				return handleCommand(interaction as APIChatInputApplicationCommandInteraction, env, ctx);
			} catch (error) {
				// Still answer, so the user sees a message instead of "The application did not respond".
				console.error(`/${interaction.data.name} failed:`, error instanceof Error ? error.message : error);
				return ephemeral('Something went wrong.');
			}
		}

		// Components, modals and autocomplete are not used by this template; route them here when added.
		return json({ error: 'unsupported interaction type' }, 400);
	},
} satisfies ExportedHandler<Env>;
