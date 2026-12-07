// A framework-agnostic HTTP interactions handler (Web Request -> Response), built to be
// contract-tested: command handlers, background work and follow-up edits are injected.
// Mount it in Express/Hono/Workers by converting to a Web Request, or call it directly in tests.
// Tested by interactions-endpoint.test.ts. Types and enums come from discord-api-types (a dependency of
// discord.js; HTTP-only apps install it directly: npm i discord-api-types). Needs TypeScript 5.7+.
//
// .env.example
//   DISCORD_PUBLIC_KEY=

import {
	ApplicationCommandType,
	InteractionResponseType,
	InteractionType,
	MessageFlags,
	type APIChatInputApplicationCommandInteraction,
	type APIInteraction,
	type APIInteractionResponse,
	type APIInteractionResponseCallbackData,
} from 'discord-api-types/v10';

export type CommandHandler = (
	interaction: APIChatInputApplicationCommandInteraction,
) => Promise<APIInteractionResponseCallbackData>;

export interface EndpointDeps {
	/** Application public key from the Developer Portal (hex). Not a secret, but per-app. */
	publicKeyHex: string;
	commands: Record<string, CommandHandler>;
	/** Keep work alive after the response is sent (Workers: ctx.waitUntil; Node: track the promise). */
	waitUntil(promise: Promise<unknown>): void;
	/** PATCH /webhooks/{application.id}/{interaction.token}/messages/@original */
	editOriginal(interaction: APIInteraction, data: APIInteractionResponseCallbackData): Promise<void>;
	/** Answer with a deferred response if the command is not done by then. Default 2000 ms (< 3 s). */
	deferAfterMs?: number;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
	if (hex.length === 0 || hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) throw new Error('invalid hex');
	const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
	for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}

export async function verifySignature(
	publicKeyHex: string,
	signatureHex: string | null,
	timestamp: string | null,
	rawBody: string,
): Promise<boolean> {
	if (!signatureHex || !timestamp) return false;
	try {
		const key = await crypto.subtle.importKey('raw', hexToBytes(publicKeyHex), { name: 'Ed25519' }, false, ['verify']);
		// The signed message is timestamp + raw body, byte for byte as received.
		const message = new TextEncoder().encode(timestamp + rawBody);
		return await crypto.subtle.verify({ name: 'Ed25519' }, key, hexToBytes(signatureHex), message);
	} catch {
		return false; // malformed hex or key: treat as invalid, never as a 500
	}
}

const json = (body: APIInteractionResponse, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export async function handleInteractionRequest(request: Request, deps: EndpointDeps): Promise<Response> {
	if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

	const rawBody = await request.text();
	const valid = await verifySignature(
		deps.publicKeyHex,
		request.headers.get('X-Signature-Ed25519'),
		request.headers.get('X-Signature-Timestamp'),
		rawBody,
	);
	// Verify before anything else, PING included (R9). Discord probes with bad signatures.
	if (!valid) return new Response('invalid request signature', { status: 401 });

	const interaction = JSON.parse(rawBody) as APIInteraction;

	if (interaction.type === InteractionType.Ping) return json({ type: InteractionResponseType.Pong });

	if (
		interaction.type === InteractionType.ApplicationCommand &&
		interaction.data.type === ApplicationCommandType.ChatInput
	) {
		const command = interaction as APIChatInputApplicationCommandInteraction;
		const handler = deps.commands[command.data.name];
		if (!handler) {
			return json({
				type: InteractionResponseType.ChannelMessageWithSource,
				data: { content: 'Unknown command.', flags: MessageFlags.Ephemeral },
			});
		}

		// Race the handler against the defer deadline (R5: initial response within 3 s).
		// A handler error becomes a message instead of a 500 (which the user sees as a failure).
		const work = handler(command).catch((error: unknown): APIInteractionResponseCallbackData => {
			console.error(`/${command.data.name} failed`, error);
			return { content: 'Something went wrong.', flags: MessageFlags.Ephemeral };
		});
		let timer: ReturnType<typeof setTimeout> | undefined;
		const deadline = new Promise<'deadline'>((resolve) => {
			timer = setTimeout(() => resolve('deadline'), deps.deferAfterMs ?? 2000);
		});
		const first = await Promise.race([work, deadline]).finally(() => clearTimeout(timer));

		if (first !== 'deadline') return json({ type: InteractionResponseType.ChannelMessageWithSource, data: first });

		// Too slow: acknowledge now, finish within the 15 min token lifetime by editing @original.
		deps.waitUntil(
			work
				.then((data) => deps.editOriginal(command, data))
				.catch((error: unknown) => console.error('editing @original failed', error)),
		);
		return json({ type: InteractionResponseType.DeferredChannelMessageWithSource });
	}

	// This example handles slash commands only; route components, modals and autocomplete the same way.
	return new Response('unsupported interaction type', { status: 400 });
}
