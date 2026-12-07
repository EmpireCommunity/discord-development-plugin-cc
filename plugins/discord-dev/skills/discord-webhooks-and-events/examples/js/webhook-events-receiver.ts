// Webhook Events receiver with node:http and node:crypto only (Node 18+, TypeScript, ESM).
// Route: POST /discord/webhook-events. Verifies Ed25519 on every request, answers PING (type 0)
// with 204, hands each event to a queue, answers 204 (within 3 s), then processes the queue.
// Test it locally with send-test-ping.ts (signs requests with a throwaway key pair).
// Put it behind HTTPS (reverse proxy or tunnel) and paste the public URL in the portal's
// Webhooks page, or set event_webhooks_url with PATCH /applications/@me.
//
// .env.example
//   DISCORD_PUBLIC_KEY=
//   DISCORD_APPLICATION_ID=
//   PORT=8080

import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
// Types only (erased at runtime): npm i -D discord-api-types (discord.js already depends on it).
import type {
	APIEntitlement,
	APIWebhookEventApplicationAuthorizedData,
	APIWebhookEventApplicationDeauthorizedData,
} from 'discord-api-types/v10';

function requireEnv(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`Set ${name}.`);
	return value;
}

// The Public Key from General Information (hex, 32 bytes). Not a secret, but must be the right app's.
const publicKey: KeyObject = createPublicKey({
	key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(requireEnv('DISCORD_PUBLIC_KEY').trim(), 'hex').toString('base64url') },
	format: 'jwk',
});

const MAX_BODY_BYTES = 1024 * 1024;
const ROUTE = '/discord/webhook-events';
const APPLICATION_ID = process.env.DISCORD_APPLICATION_ID; // optional sanity check

// Envelope from https://docs.discord.com/developers/events/webhook-events#payload-structure.
// event.type stays a string: discord-api-types does not type the Social SDK events yet.
interface WebhookEnvelope {
	version: number;
	application_id: string;
	type: 0 | 1; // 0 = PING, 1 = event
	event?: { type: string; timestamp: string; data?: unknown };
}

function isValidSignature(signature: string | undefined, timestamp: string | undefined, rawBody: Buffer): boolean {
	if (!signature || !timestamp || !/^[0-9a-f]{128}$/i.test(signature)) return false;
	// Signed message = timestamp + raw body bytes, exactly as received.
	const message = Buffer.concat([Buffer.from(timestamp, 'utf8'), rawBody]);
	return verify(null, message, publicKey, Buffer.from(signature, 'hex'));
}

async function readRawBody(req: IncomingMessage): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req) {
		size += (chunk as Buffer).length;
		if (size > MAX_BODY_BYTES) throw new Error('Body too large');
		chunks.push(chunk as Buffer);
	}
	return Buffer.concat(chunks);
}

function header(req: IncomingMessage, name: string): string | undefined {
	const value = req.headers[name];
	return Array.isArray(value) ? value[0] : value;
}

// Events can arrive more than once (retries) and out of order. There is no event id in the
// envelope, so this derives a key; that the timestamp stays identical across retries is an
// assumption, not documented. Prefer idempotent effects (upsert entitlements by id).
// Use a database or Redis with a TTL in production.
const seen = new Map<string, number>();
function isDuplicate(event: NonNullable<WebhookEnvelope['event']>): boolean {
	const data = (event.data ?? {}) as { id?: string; user?: { id?: string } };
	const key = `${event.type}:${event.timestamp}:${data.id ?? data.user?.id ?? ''}`;
	const now = Date.now();
	for (const [k, t] of seen) if (now - t > 60 * 60 * 1000) seen.delete(k);
	if (seen.has(key)) return true;
	seen.set(key, now);
	return false;
}

async function handleEvent(event: NonNullable<WebhookEnvelope['event']>): Promise<void> {
	if (isDuplicate(event)) return;

	switch (event.type) {
		case 'APPLICATION_AUTHORIZED': {
			const data = event.data as APIWebhookEventApplicationAuthorizedData;
			if (data.integration_type === 0) {
				// 0 = GUILD_INSTALL: guild is present.
				console.log(`Installed to guild ${data.guild?.id} by ${data.user.id}; scopes ${data.scopes.join(' ')}`);
			} else {
				// User install (integration_type 1), or an OAuth2 authorization without an install context.
				console.log(`Authorized by user ${data.user.id}; scopes ${data.scopes.join(' ')}`);
			}
			break;
		}
		case 'APPLICATION_DEAUTHORIZED': {
			const data = event.data as APIWebhookEventApplicationDeauthorizedData;
			// Delete stored OAuth2 tokens and per-user data for data.user.id here.
			console.log(`Deauthorized by user ${data.user.id}`);
			break;
		}
		case 'ENTITLEMENT_CREATE':
		case 'ENTITLEMENT_UPDATE':
		case 'ENTITLEMENT_DELETE': {
			const entitlement = event.data as APIEntitlement;
			// Upsert by entitlement.id so retries and reordering are harmless.
			console.log(`${event.type} ${entitlement.id} sku ${entitlement.sku_id}`);
			break;
		}
		case 'LOBBY_MESSAGE_CREATE':
		case 'LOBBY_MESSAGE_UPDATE':
		case 'GAME_DIRECT_MESSAGE_CREATE':
		case 'GAME_DIRECT_MESSAGE_UPDATE':
			// Social SDK: hand off to a moderation queue (see the discord-social-sdk skill, references/social-features.md, "Moderation").
			console.log(`${event.type} received`);
			break;
		default:
			// New event types appear over time: log and ignore, never fail the request.
			console.log(`Unhandled webhook event ${event.type}`);
	}
}

async function onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
	if (req.method !== 'POST' || req.url !== ROUTE) {
		res.writeHead(req.url === ROUTE ? 405 : 404).end();
		return;
	}

	let rawBody: Buffer;
	try {
		rawBody = await readRawBody(req);
	} catch {
		res.writeHead(413).end();
		return;
	}

	// Verify BEFORE parsing or answering PING. Discord sends invalid signatures on purpose.
	if (!isValidSignature(header(req, 'x-signature-ed25519'), header(req, 'x-signature-timestamp'), rawBody)) {
		res.writeHead(401).end('invalid request signature');
		return;
	}

	let payload: WebhookEnvelope;
	try {
		payload = JSON.parse(rawBody.toString('utf8')) as WebhookEnvelope;
	} catch {
		res.writeHead(400).end();
		return;
	}

	if (APPLICATION_ID && payload.application_id !== APPLICATION_ID) {
		console.warn(`Event for another application: ${payload.application_id}`);
	} else if (payload.type === 1 && payload.event) {
		// Once the 204 is sent Discord will not retry, so store the event durably BEFORE answering.
		// Production: INSERT the raw body into a table or queue here (fast), and let a worker process it.
		enqueue(payload.event);
	}

	// 204 with an empty body, for PING and for events alike. Slow work happens after this.
	res.writeHead(204).end();
}

// DEMO ONLY: an in-memory queue loses events on crash or redeploy.
const queue: NonNullable<WebhookEnvelope['event']>[] = [];
let draining = false;
function enqueue(event: NonNullable<WebhookEnvelope['event']>): void {
	queue.push(event);
	if (draining) return;
	draining = true;
	setImmediate(async () => {
		for (let next = queue.shift(); next; next = queue.shift()) {
			await handleEvent(next).catch((error: unknown) => console.error('Webhook event handler failed', error));
		}
		draining = false;
	});
}

const port = Number(process.env.PORT ?? 8080);
createServer((req, res) => {
	onRequest(req, res).catch((error: unknown) => {
		console.error(error);
		if (!res.headersSent) res.writeHead(500).end();
	});
}).listen(port, () => console.log(`Webhook Events receiver listening on :${port}${ROUTE}`));
