// Bot entry point. npm run dev (sources, restarts on change) or npm run build && npm start (dist/).
// Commands are registered by deploy-commands.ts, never here (rule R6).
import process from 'node:process';
import { Client, DiscordjsError, DiscordjsErrorCodes, Events, GatewayIntentBits, RESTEvents } from 'discord.js';
import { loadEnv, requireSecret } from './config.ts';
import {
	commands,
	components,
	contextMenus,
	loadCommands,
	loadComponents,
	loadContextMenus,
	loadEvents,
	loadModals,
	modals,
	registerEvent,
} from './structures.ts';

loadEnv();
const token = requireSecret('DISCORD_TOKEN'); // DISCORD_TOKEN or DISCORD_TOKEN_FILE

const client = new Client({
	// Least privilege (rule R2): commands, buttons and modals only need Guilds. Add intents only for
	// events you handle, and enable privileged ones in the Developer Portal first.
	intents: [GatewayIntentBits.Guilds],
	// Never ping anyone unless a message opts in explicitly (rule R8).
	allowedMentions: { parse: [] },
});

// Modules load from the sibling folders: src/*.ts under npm run dev, dist/*.js after the build.
for (const [name, command] of await loadCommands(new URL('./commands/', import.meta.url))) commands.set(name, command);
for (const [key, menu] of await loadContextMenus(new URL('./context-menus/', import.meta.url))) contextMenus.set(key, menu);
for (const [prefix, component] of await loadComponents(new URL('./components/', import.meta.url))) components.set(prefix, component);
for (const [prefix, modal] of await loadModals(new URL('./modals/', import.meta.url))) modals.set(prefix, modal);
for (const event of await loadEvents(new URL('./events/', import.meta.url))) registerEvent(client, event);

// Fatal configuration errors (bad token, invalid shard, disallowed intents): restarting cannot fix
// them and every restart spends a daily Identify. Exit 78 and tell the process manager not to
// restart on it (see the discord-gateway and discord-deploy-and-scale skills).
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

client.on(Events.ShardError, (error, shardId) => console.error(`Shard ${shardId} error:`, error));
client.on(Events.ShardDisconnect, (event, shardId) => {
	if (FATAL_CLOSE_CODES.has(event.code)) {
		void stop(EX_CONFIG, `Shard ${shardId} closed with fatal code ${event.code}; fix the configuration.`);
	}
});
client.on(Events.Warn, (message) => console.warn('Client warning:', message));
client.rest.on(RESTEvents.RateLimited, (info) => console.warn(`Rate limited on ${info.route}; retrying in ${info.retryAfter} ms`));
process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.once(signal, () => void stop(0, `Received ${signal}, shutting down.`));
}

try {
	await client.login(token);
} catch (error) {
	const isBadToken = error instanceof DiscordjsError && error.code === DiscordjsErrorCodes.TokenInvalid;
	await stop(isBadToken ? EX_CONFIG : 1, 'Login failed:', error);
}
