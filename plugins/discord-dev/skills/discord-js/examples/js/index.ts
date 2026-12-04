// Bot entry point (discord.js v14, ESM TypeScript).
// Run: tsc && node --env-file=.env dist/index.js   (.env: DISCORD_TOKEN=, DISCORD_APPLICATION_ID=, DISCORD_DEV_GUILD_ID=)
import process from 'node:process';
import {
	Client,
	DiscordjsError,
	DiscordjsErrorCodes,
	Events,
	GatewayIntentBits,
	Options,
	RESTEvents,
} from 'discord.js';
import { commands, loadCommands, loadEvents, registerEvent } from './structures.js';

if (!process.env.DISCORD_TOKEN) {
	throw new Error('DISCORD_TOKEN is not set. Copy .env.example to .env and fill it in.');
}

const client = new Client({
	// Least privilege: slash commands only need Guilds (for cached guild data).
	intents: [GatewayIntentBits.Guilds],
	// Never ping anyone unless a message opts in explicitly.
	allowedMentions: { parse: [] },
	makeCache: Options.cacheWithLimits({
		...Options.DefaultMakeCacheSettings,
		ReactionManager: 0,
	}),
});

// Load command and event modules from the sibling folders (dist/commands, dist/events after tsc).
for (const [name, command] of await loadCommands(new URL('./commands/', import.meta.url))) {
	commands.set(name, command);
}
for (const event of await loadEvents(new URL('./events/', import.meta.url))) {
	registerEvent(client, event);
}

// Fatal configuration errors (bad token, invalid shard, disallowed intents...): restarting cannot fix them.
// Exit with 78 and configure the process manager not to restart on it (see the discord-gateway skill).
const EX_CONFIG = 78;
const FATAL_CLOSE_CODES = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

let stopping = false;
async function stop(exitCode: number, reason: string, error?: unknown): Promise<void> {
	if (stopping) return;
	stopping = true;
	console.error(reason, error ?? '');
	await client.destroy().catch(() => undefined);
	process.exit(exitCode);
}

// Gateway errors are emitted as shardError; fatal closes as shardDisconnect (the shard will not reconnect).
client.on(Events.ShardError, (error, shardId) => console.error(`Shard ${shardId} error:`, error));
client.on(Events.ShardDisconnect, (event, shardId) => {
	if (FATAL_CLOSE_CODES.has(event.code)) {
		void stop(EX_CONFIG, `Shard ${shardId} closed with fatal code ${event.code}; fix the configuration.`);
	}
});
// In v14 Events.Error only comes from sharding IPC (ShardClientUtil); log it anyway.
client.on(Events.Error, (error) => console.error('Client error:', error));
client.on(Events.Warn, (message) => console.warn('Client warning:', message));
client.rest.on(RESTEvents.RateLimited, (info) => {
	console.warn(`Rate limited on ${info.route}; retrying in ${info.retryAfter} ms`);
});

process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.once(signal, () => void stop(0, `Received ${signal}, shutting down.`));
}

try {
	// login() reads process.env.DISCORD_TOKEN when called without an argument.
	await client.login();
} catch (error) {
	const isBadToken = error instanceof DiscordjsError && error.code === DiscordjsErrorCodes.TokenInvalid;
	await stop(isBadToken ? EX_CONFIG : 1, 'Login failed:', error);
}
