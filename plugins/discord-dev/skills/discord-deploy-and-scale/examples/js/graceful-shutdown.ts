// Graceful shutdown and an optional health endpoint for a discord.js 14.28 bot (TypeScript, ESM).
// Fatal Gateway close codes (exit 78) are handled in full in the discord-gateway skill's
// examples/js/intents-and-client.ts; combine both in a real bot.
//
// .env.example
//   DISCORD_TOKEN=
//   HEALTH_PORT=

import { createServer, type Server } from 'node:http';
import { Client, Events, GatewayIntentBits } from 'discord.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

// GET /healthz for a Docker HEALTHCHECK, a PaaS health check or an uptime monitor.
// Off unless HEALTH_PORT is set. It never calls the Discord API.
let health: Server | undefined;
const healthPort = Number(process.env.HEALTH_PORT ?? 0);
if (healthPort > 0) {
	health = createServer((req, res) => {
		if (req.url !== '/healthz') {
			res.writeHead(404).end();
			return;
		}
		const ready = client.isReady();
		res.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ ready, pingMs: client.ws.ping }));
	}).listen(healthPort);
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
	if (shuttingDown) return;
	shuttingDown = true;
	console.log(`${signal} received, shutting down`);
	health?.close(); // stop answering health checks first
	let exitCode = 0;
	try {
		// Close DB pools and finish in-flight work here.
		await client.destroy(); // closes the Gateway with code 1000: the bot shows offline at once
	} catch (error) {
		console.error('Error during shutdown:', error);
		exitCode = 1;
	} finally {
		process.exit(exitCode);
	}
}

// systemd, Docker and most PaaS send SIGTERM; Ctrl+C and pm2 send SIGINT.
// Windows delivers only SIGINT (Ctrl+C) to Node.
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

client.once(Events.ClientReady, (readyClient) => {
	console.log(`Ready as ${readyClient.user.tag}`);
});

try {
	await client.login(process.env.DISCORD_TOKEN);
} catch (error) {
	console.error('Login failed:', error); // login() has already destroyed the client
	health?.close();
	// A bad token (HTTP 401 on login) never fixes itself: exit 78 so systemd/pm2 do not restart-loop.
	const tokenInvalid = (error as { code?: unknown }).code === 'TokenInvalid';
	process.exit(tokenInvalid ? 78 : 1);
}
