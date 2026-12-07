// Registers the slash commands (rule R6): run it when command definitions change, never on boot.
//
//   npm run deploy                 guild commands in DISCORD_DEV_GUILD_ID (instant; for development)
//   npm run deploy -- --global     global commands (production)
//   npm run deploy -- --dry-run    print the payloads; no token, no network
//
// PUT is a bulk overwrite: commands missing from the list are deleted from that scope.
import { parseArgs } from 'node:util';
import { REST, Routes, type RESTPutAPIApplicationCommandsResult } from 'discord.js';
import { loadEnv, requireEnv } from './config.ts';
import { loadCommands } from './structures.ts';

const { values } = parseArgs({
	options: { global: { type: 'boolean', default: false }, 'dry-run': { type: 'boolean', default: false } },
});

// The same modules the bot loads, so what is registered always matches the running code.
const commands = await loadCommands(new URL('./commands/', import.meta.url));
const body = [...commands.values()].map((command) => command.data);

async function register(): Promise<void> {
	loadEnv();
	const token = requireEnv('DISCORD_TOKEN');
	const applicationId = requireEnv('DISCORD_APPLICATION_ID');
	const guildId = values.global ? undefined : requireEnv('DISCORD_DEV_GUILD_ID');

	const rest = new REST().setToken(token);
	const route = guildId ? Routes.applicationGuildCommands(applicationId, guildId) : Routes.applicationCommands(applicationId);
	const result = (await rest.put(route, { body })) as RESTPutAPIApplicationCommandsResult;
	console.log(`Registered ${result.length} command(s) ${guildId ? `in guild ${guildId}` : 'globally'}.`);
}

if (values['dry-run']) console.log(JSON.stringify(body, null, 2));
else await register();
