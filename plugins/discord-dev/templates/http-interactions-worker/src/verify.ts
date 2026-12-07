// Ed25519 request verification with Web Crypto (no dependencies).
// Discord signs `X-Signature-Timestamp + raw body` with the app's key; the Public Key on the
// Developer Portal's General Information page verifies it (R9).
// Docs: https://docs.discord.com/developers/interactions/overview (Setting Up an Endpoint)
// Ed25519 in Workers' Web Crypto: https://developers.cloudflare.com/workers/runtime-apis/web-crypto/

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
	if (hex.length === 0 || hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) throw new Error('invalid hex');
	const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
	for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
	return out;
}

// One imported key per public key value, reused across requests in the same isolate.
const keys = new Map<string, Promise<CryptoKey>>();

function importPublicKey(publicKeyHex: string): Promise<CryptoKey> {
	let key = keys.get(publicKeyHex);
	if (!key) {
		key = crypto.subtle.importKey('raw', hexToBytes(publicKeyHex), { name: 'Ed25519' }, false, ['verify']);
		// Do not cache a failed import (for example an empty or malformed key).
		key.catch(() => keys.delete(publicKeyHex));
		keys.set(publicKeyHex, key);
	}
	return key;
}

/** True only for a well-formed, valid signature. Never throws: bad input is just "invalid". */
export async function verifyDiscordRequest(
	publicKeyHex: string,
	signatureHex: string | null,
	timestamp: string | null,
	rawBody: string,
): Promise<boolean> {
	if (!signatureHex || !timestamp) return false;
	try {
		const key = await importPublicKey(publicKeyHex.trim());
		// The signed message is the timestamp followed by the raw body, byte for byte as received.
		const message = new TextEncoder().encode(timestamp + rawBody);
		return await crypto.subtle.verify({ name: 'Ed25519' }, key, hexToBytes(signatureHex), message);
	} catch {
		// Malformed hex from a probe, or a wrong-length signature: invalid, never a 500.
		return false;
	}
}
