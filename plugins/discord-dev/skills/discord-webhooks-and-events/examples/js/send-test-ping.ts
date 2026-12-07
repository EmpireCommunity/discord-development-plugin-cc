// Local contract test for a Webhook Events receiver, before saving the URL in the portal.
// Generates a throwaway Ed25519 key pair, starts the receiver with that public key, then sends:
// a signed PING (expect 204), a tampered PING (expect 401), and a signed APPLICATION_AUTHORIZED (expect 204).
// Discord signs real requests with its own key, so a throwaway pair is the only way to test signing.
//
//   npx tsx send-test-ping.ts ./webhook-events-receiver.ts
//   (or: node send-test-ping.ts ./webhook-events-receiver.ts on Node versions that run TypeScript)

import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const receiverPath = process.argv[2] ?? './webhook-events-receiver.ts';
const port = '18923';
const url = `http://127.0.0.1:${port}/discord/webhook-events`;

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const jwk = publicKey.export({ format: 'jwk' });
const publicKeyHex = Buffer.from(jwk.x!, 'base64url').toString('hex');

// Same loader flags as this process (tsx, strip-types), test key and port in the environment.
const receiver = spawn(process.execPath, [...process.execArgv, receiverPath], {
	env: { ...process.env, DISCORD_PUBLIC_KEY: publicKeyHex, PORT: port },
	stdio: 'inherit',
});

async function post(body: string, tamper = false): Promise<number> {
	const timestamp = String(Math.floor(Date.now() / 1000));
	const signature = sign(null, Buffer.from(timestamp + body), privateKey).toString('hex');
	const sent = tamper ? (signature[0] === '0' ? '1' : '0') + signature.slice(1) : signature;
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Signature-Ed25519': sent, 'X-Signature-Timestamp': timestamp },
		body,
	});
	return res.status;
}

let failed = false;
function expect(name: string, actual: number, expected: number): void {
	const ok = actual === expected;
	if (!ok) failed = true;
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: got ${actual}, expected ${expected}`);
}

try {
	await sleep(1500); // let the receiver start
	const ping = JSON.stringify({ version: 1, application_id: '0', type: 0 });
	expect('signed PING', await post(ping), 204);
	expect('tampered PING', await post(ping, true), 401);
	const authorized = JSON.stringify({
		version: 1,
		application_id: '0',
		type: 1,
		event: {
			type: 'APPLICATION_AUTHORIZED',
			timestamp: new Date().toISOString(),
			data: { integration_type: 1, scopes: ['applications.commands'], user: { id: '0', username: 'test' } },
		},
	});
	expect('signed APPLICATION_AUTHORIZED', await post(authorized), 204);
	await sleep(300);
} finally {
	receiver.kill();
	process.exitCode = failed ? 1 : 0;
}
