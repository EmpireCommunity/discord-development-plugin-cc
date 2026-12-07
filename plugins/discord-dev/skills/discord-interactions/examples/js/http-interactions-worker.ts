// Minimal HTTP interactions endpoint for Cloudflare Workers (TypeScript, ESM), no dependencies.
// Verifies the Ed25519 signature with WebCrypto, answers PING, handles one slash command
// inline and one deferred command finished in the background.
//
// Configuration: both values are public, so they go in `vars` in wrangler.jsonc (and in a
// git-ignored .dev.vars for local development), not in `wrangler secret put`:
//   DISCORD_PUBLIC_KEY=
//   DISCORD_APPLICATION_ID=
// In a wrangler project, `wrangler types` generates Env from the config; this inline type matches it.
// Register commands with a separate Node script (see deploy-commands.ts), not from the Worker.

interface Env {
	DISCORD_PUBLIC_KEY: string;
	DISCORD_APPLICATION_ID: string;
}

// Minimal shape of the Workers ExecutionContext (use @cloudflare/workers-types in a real project).
interface Ctx {
	waitUntil(promise: Promise<unknown>): void;
}

// Numeric values from https://docs.discord.com/developers/interactions/receiving-and-responding
const InteractionType = { Ping: 1, ApplicationCommand: 2 } as const;
const ResponseType = { Pong: 1, ChannelMessageWithSource: 4, DeferredChannelMessageWithSource: 5 } as const;
const EPHEMERAL = 1 << 6;

const API = 'https://discord.com/api/v10';
// Discord requires a User-Agent of the form `DiscordBot ($url, $versionNumber)` (R15).
const USER_AGENT = 'DiscordBot (https://example.invalid, 1.0.0)';

function hexToBytes(hex: string) {
	if (hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) throw new Error('invalid hex');
	const out = new Uint8Array(hex.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}

// Imported keys, cached per hex string so a changed DISCORD_PUBLIC_KEY (new version, other app) is honored.
const keyCache = new Map<string, Promise<CryptoKey>>();

function importPublicKey(publicKeyHex: string): Promise<CryptoKey> {
	const hex = publicKeyHex.trim().toLowerCase();
	let key = keyCache.get(hex);
	if (!key) {
		key = crypto.subtle.importKey('raw', hexToBytes(hex), { name: 'Ed25519' }, false, ['verify']);
		// Do not keep a rejected import around: the next request retries.
		key.catch(() => keyCache.delete(hex));
		keyCache.set(hex, key);
	}
	return key;
}

async function verifyDiscordRequest(request: Request, rawBody: string, publicKeyHex: string): Promise<boolean> {
	const signature = request.headers.get('X-Signature-Ed25519');
	const timestamp = request.headers.get('X-Signature-Timestamp');
	if (!signature || !timestamp) return false;
	try {
		const key = await importPublicKey(publicKeyHex);
		// Signed message = timestamp + raw body, exactly as received.
		const message = new TextEncoder().encode(timestamp + rawBody);
		return await crypto.subtle.verify('Ed25519', key, hexToBytes(signature), message);
	} catch (error) {
		// Malformed hex from a probe lands here too; a bad public key would fail every request.
		console.error('Signature verification error:', error);
		return false;
	}
}

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function finishSlowCommand(env: Env, token: string, query: string): Promise<void> {
	// Stand-in for slow work; must finish within the 15 min token lifetime
	// and within the Worker's waitUntil budget.
	await new Promise((resolve) => setTimeout(resolve, 5_000));
	// Edit the deferred "thinking" message. The interaction token in the path is the auth.
	// waitUntil swallows failures, so log them explicitly.
	try {
		const res = await fetch(`${API}/webhooks/${env.DISCORD_APPLICATION_ID}/${token}/messages/@original`, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
			body: JSON.stringify({ content: `Report for "${query}" is ready.`, allowed_mentions: { parse: [] } }),
		});
		if (!res.ok) console.error(`Editing @original failed: ${res.status} ${await res.text()}`);
	} catch (error) {
		console.error('Editing @original failed:', error);
	}
}

export default {
	async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
		if (request.method !== 'POST') return new Response('Not found', { status: 404 });

		// Read the raw body BEFORE parsing; re-serialized JSON would break the signature.
		const rawBody = await request.text();
		if (!(await verifyDiscordRequest(request, rawBody, env.DISCORD_PUBLIC_KEY))) {
			// Discord sends deliberately invalid signatures and expects 401.
			return new Response('Bad request signature', { status: 401 });
		}

		const interaction = JSON.parse(rawBody);

		if (interaction.type === InteractionType.Ping) {
			return json({ type: ResponseType.Pong });
		}

		if (interaction.type === InteractionType.ApplicationCommand) {
			const name: string = interaction.data.name;

			if (name === 'ping') {
				// Inline response: the HTTP response body IS the interaction response.
				return json({
					type: ResponseType.ChannelMessageWithSource,
					data: { content: 'Pong!', flags: EPHEMERAL },
				});
			}

			if (name === 'report') {
				const query = String(interaction.data.options?.[0]?.value ?? '');
				// Acknowledge within 3 s, then finish in the background.
				ctx.waitUntil(finishSlowCommand(env, interaction.token, query));
				return json({ type: ResponseType.DeferredChannelMessageWithSource });
			}
		}

		return json({ error: 'Unknown interaction' }, 400);
	},
};
