// HTTP-only interactions app: no Gateway connection, no discord.js Client.
// Packages: @discordjs/core (http-only entry) + @discordjs/rest. @discordjs/core 2.x declares Node >=20; use Node 24/26 LTS.
// Env: DISCORD_PUBLIC_KEY= (hex, portal "General Information"), DISCORD_APPLICATION_ID=, PORT=
// Set the Interactions Endpoint URL in the portal to https://<your-host>/interactions after this is reachable.
// Protocol details (signatures, PING, deadlines): see the discord-interactions skill.
import { Buffer } from 'node:buffer';
import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import process from 'node:process';
import {
	API,
	InteractionResponseType,
	InteractionType,
	MessageFlags,
	type APIChatInputApplicationCommandInteraction,
	type APIInteraction,
	type APIInteractionResponse,
} from '@discordjs/core/http-only';
import { REST } from '@discordjs/rest';

const publicKeyHex = process.env.DISCORD_PUBLIC_KEY;
const applicationId = process.env.DISCORD_APPLICATION_ID;
if (!publicKeyHex || !applicationId) {
	throw new Error('DISCORD_PUBLIC_KEY and DISCORD_APPLICATION_ID must be set.');
}
const appId: string = applicationId;

// Raw 32-byte Ed25519 key wrapped in the fixed SPKI DER header so node:crypto can load it.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const publicKey: KeyObject = createPublicKey({
	key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyHex, 'hex')]),
	format: 'der',
	type: 'spki',
});

// Follow-ups and edits use the interaction token (auth: false), so no bot token is needed here.
const api = new API(new REST());

const MAX_BODY_BYTES = 1024 * 1024; // interactions are small; refuse anything larger

function isValidSignature(rawBody: Buffer, signature: string | undefined, timestamp: string | undefined): boolean {
	if (!signature || !timestamp) return false;
	try {
		const message = Buffer.concat([Buffer.from(timestamp, 'utf8'), rawBody]);
		return verify(null, message, publicKey, Buffer.from(signature, 'hex'));
	} catch {
		return false;
	}
}

async function readBody(request: IncomingMessage): Promise<Buffer | null> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of request) {
		size += (chunk as Buffer).length;
		if (size > MAX_BODY_BYTES) return null;
		chunks.push(chunk as Buffer);
	}
	return Buffer.concat(chunks);
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
	response.writeHead(status, { 'Content-Type': 'application/json' });
	response.end(JSON.stringify(body));
}

/** What to send in the HTTP response, plus optional work to run once it has been sent. */
interface Handled {
	reply: APIInteractionResponse;
	after?: () => Promise<void>;
}

/** Slow work after a deferred response: edit the original reply within the 15 minute token lifetime. */
async function finishReport(interaction: APIChatInputApplicationCommandInteraction): Promise<void> {
	try {
		const summary = await buildReport();
		await api.interactions.editReply(appId, interaction.token, { content: summary });
	} catch (error) {
		console.error('Deferred work failed:', error);
		await api.interactions
			.editReply(appId, interaction.token, { content: 'Sorry, the report failed.' })
			.catch(() => undefined);
	}
}

async function buildReport(): Promise<string> {
	// Placeholder for a database query or external API call.
	return 'Report ready.';
}

function handleInteraction(interaction: APIInteraction): Handled | null {
	if (interaction.type === InteractionType.Ping) {
		return { reply: { type: InteractionResponseType.Pong } };
	}

	if (interaction.type === InteractionType.ApplicationCommand && interaction.data.name === 'ping') {
		return {
			reply: {
				type: InteractionResponseType.ChannelMessageWithSource,
				data: { content: 'Pong from an HTTP-only app!', flags: MessageFlags.Ephemeral },
			},
		};
	}

	if (interaction.type === InteractionType.ApplicationCommand && interaction.data.name === 'report') {
		// Acknowledge now (3 s deadline); the edit runs only after the deferral has been sent.
		return {
			reply: { type: InteractionResponseType.DeferredChannelMessageWithSource },
			after: async () => finishReport(interaction as APIChatInputApplicationCommandInteraction),
		};
	}

	return null;
}

const server = createServer(async (request, response) => {
	if (request.method !== 'POST' || request.url !== '/interactions') {
		response.writeHead(404).end();
		return;
	}

	try {
		const rawBody = await readBody(request);
		if (!rawBody) {
			response.writeHead(413).end();
			return;
		}

		const signature = request.headers['x-signature-ed25519'];
		const timestamp = request.headers['x-signature-timestamp'];
		if (!isValidSignature(rawBody, signature as string | undefined, timestamp as string | undefined)) {
			response.writeHead(401).end('invalid request signature');
			return;
		}

		const interaction = JSON.parse(rawBody.toString('utf8')) as APIInteraction;
		const handled = handleInteraction(interaction);
		if (!handled) {
			sendJson(response, 400, { error: 'unhandled interaction' });
			return;
		}

		// Editing before Discord has the deferral can fail with Unknown Webhook (10015), so wait for 'finish'.
		const { after } = handled;
		if (after) response.once('finish', () => void after());
		sendJson(response, 200, handled.reply);
	} catch (error) {
		console.error('Failed to handle interaction:', error);
		if (!response.headersSent) sendJson(response, 500, { error: 'internal error' });
	}
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => console.log(`Listening for interactions on :${port}/interactions`));
