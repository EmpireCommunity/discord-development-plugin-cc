// Minimal discord.js 14.28 Gateway client (TypeScript, ESM) that requests only the intents it uses.
// .env.example:
//   DISCORD_TOKEN=
// Run after building: node --env-file=.env dist/intents-and-client.js
import process from 'node:process';
import { ActivityType, Client, Events, GatewayIntentBits, Partials } from 'discord.js';

const client = new Client({
	// Each intent enables a group of events. Events for intents you omit are never sent.
	intents: [
		GatewayIntentBits.Guilds, // guilds, channels, roles, threads: almost every bot needs this cache
		GatewayIntentBits.GuildMessages, // messageCreate / messageUpdate / messageDelete in servers
		GatewayIntentBits.GuildMessageReactions, // messageReactionAdd / Remove in servers
		GatewayIntentBits.DirectMessages, // messageCreate in DMs (also needs Partials.Channel below)
		// Privileged intents: enable them on the app's Bot page too, or login fails with "Used disallowed intents" (4014).
		// GatewayIntentBits.MessageContent, // read text of messages that don't mention the bot (prefer slash commands)
		// GatewayIntentBits.GuildMembers, // member join/leave/update events and full member lists
		// GatewayIntentBits.GuildPresences, // other users' status and activities
	],
	// Partials let events fire for objects that are not cached. Handle `.partial` for each one you add.
	partials: [
		Partials.Channel, // DM channels are not cached before the first message: required to receive DMs
		Partials.Message, // reactions on messages sent before the bot started
		Partials.Reaction,
	],
	// Initial presence, sent in Identify. Change it later with client.user.setPresence().
	presence: { status: 'online', activities: [{ name: 'Use /help', type: ActivityType.Custom }] },
});

client.once(Events.ClientReady, (readyClient) => {
	console.log(`Ready as ${readyClient.user.tag} in ${readyClient.guilds.cache.size} guilds`);
});

client.on(Events.MessageCreate, async (message) => {
	if (message.author.bot) return;
	// In servers, only react when mentioned: those messages include content even without MessageContent.
	if (message.inGuild() && !message.mentions.users.has(message.client.user.id)) return;
	await message.reply({
		content: `I can read this message (${message.content.length} characters). Try my slash commands too.`,
		allowedMentions: { parse: [], repliedUser: false },
	});
});

client.on(Events.MessageReactionAdd, async (reaction, user) => {
	if (reaction.partial) {
		try {
			reaction = await reaction.fetch(); // fills in the uncached reaction and its message
		} catch {
			return; // message was deleted or is no longer accessible
		}
	}
	console.log(`${user.id} reacted ${reaction.emoji.name ?? '?'} to message ${reaction.message.id}`);
});

// Fatal configuration errors: restarting cannot fix them and every restart spends an Identify
// (1,000 per day; running out resets the token). Exit with EX_CONFIG and configure the process
// manager (systemd RestartPreventExitStatus=78, pm2 stop_exit_codes: [78], ...) not to restart on it.
const EX_CONFIG = 78;
const FATAL_CLOSE_CODES = new Set([4004, 4010, 4011, 4012, 4013, 4014]);
// Error messages @discordjs/ws uses for those close codes; login() rejects with them.
const FATAL_LOGIN_MESSAGES = new Set([
	'Authentication failed',
	'Invalid shard',
	'Sharding is required',
	'Used an invalid API version',
	'Used invalid intents',
	'Used disallowed intents',
]);

let stopping = false;
async function stop(exitCode: number, reason: string, error?: unknown): Promise<never> {
	if (!stopping) {
		stopping = true;
		console.error(reason, error ?? '');
		await client.destroy();
	}
	process.exit(exitCode);
}

// Emitted when a shard closes with a code the library will not recover from.
client.on(Events.ShardDisconnect, (event, shardId) => {
	if (FATAL_CLOSE_CODES.has(event.code)) {
		void stop(EX_CONFIG, `Shard ${shardId} closed with fatal code ${event.code}; fix the configuration.`);
	}
});
client.on(Events.Error, (error) => console.error('Client error:', error));

try {
	await client.login(process.env.DISCORD_TOKEN);
} catch (error) {
	const isConfigError =
		error instanceof Error &&
		(FATAL_LOGIN_MESSAGES.has(error.message) || (error as { code?: unknown }).code === 'TokenInvalid');
	// Config errors (e.g. "Used disallowed intents" = 4014) must not restart; transient ones (network) may.
	await stop(isConfigError ? EX_CONFIG : 1, 'Login failed:', error);
}
