// discord.js 14.28 ShardingManager entry point (TypeScript, ESM): one child process per shard.
// The child is a normal Client script compiled to bot.js in the same folder as the compiled sharding.js
// (for example intents-and-client.ts renamed to bot.ts); otherwise pass its path below.
// Do not set `shards` or `shardCount` in the child: the manager passes them through the environment.
// .env.example:
//   DISCORD_TOKEN=
// Run after building: node --env-file=.env dist/sharding.js
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ShardingManager } from 'discord.js';

const EX_CONFIG = 78; // exit code the child uses for fatal configuration errors (bad token, disallowed intents...)
const MAX_BACKOFF_MS = 5 * 60_000;

const manager = new ShardingManager(fileURLToPath(new URL('./bot.js', import.meta.url)), {
	token: process.env.DISCORD_TOKEN,
	totalShards: 'auto', // Discord's recommended count from GET /gateway/bot (each shard is capped at 2,500 guilds)
	// The built-in respawn restarts immediately with no backoff: a crash loop burns Identify calls
	// (1,000 per day) and ends with a token reset. Respawn manually with exponential backoff instead.
	respawn: false,
});

manager.on('shardCreate', (shard) => {
	console.log(`Launched shard ${shard.id}`);
	let attempts = 0;
	shard.on('ready', () => {
		attempts = 0;
	});
	shard.on('death', (child) => {
		const exitCode = 'exitCode' in child ? child.exitCode : null; // worker mode has no exit code here
		if (exitCode === EX_CONFIG) {
			console.error(`Shard ${shard.id} stopped on a configuration error; not respawning.`);
			return;
		}
		const delay = Math.min(1_000 * 2 ** attempts, MAX_BACKOFF_MS);
		attempts += 1;
		console.warn(`Shard ${shard.id} exited (code ${exitCode}); respawning in ${delay} ms`);
		setTimeout(() => {
			// spawn(), not respawn(): the process is already gone, respawn() would try to kill it again.
			shard.spawn().catch((error) => console.error(`Shard ${shard.id} failed to respawn:`, error));
		}, delay);
	});
});

try {
	// Spawns shards one after another (5.5 s apart by default) and waits for each to become ready.
	await manager.spawn();
} catch (error) {
	console.error('Failed to spawn shards:', error);
	process.exit(1);
}

// Each process has its own cache, so totals must be gathered across shards.
const guildCounts = (await manager.fetchClientValues('guilds.cache.size')) as number[];
console.log(`Serving ${guildCounts.reduce((total, count) => total + count, 0)} guilds on ${manager.totalShards} shards`);
