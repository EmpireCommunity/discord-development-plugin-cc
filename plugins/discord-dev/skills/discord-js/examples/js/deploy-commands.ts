// Registers slash commands from a script, never on every bot start.
// Run after tsc:
//   node --env-file=.env dist/deploy-commands.js            -> DISCORD_DEV_GUILD_ID guild (instant, development)
//   node --env-file=.env dist/deploy-commands.js --global   -> global commands (production)
// Global is opt-in: a missing DISCORD_DEV_GUILD_ID is an error, never a silent global deploy (R6).
import process from 'node:process';
import { REST, Routes, type RESTPutAPIApplicationCommandsResult } from 'discord.js';
import { loadCommands } from './structures.js';

const token = process.env.DISCORD_TOKEN;
const applicationId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.DISCORD_DEV_GUILD_ID;

if (!token || !applicationId) {
	throw new Error('DISCORD_TOKEN and DISCORD_APPLICATION_ID must be set.');
}

const isGlobal = process.argv.includes('--global');
if (!isGlobal && !guildId) {
	throw new Error('Set DISCORD_DEV_GUILD_ID for a dev deploy, or pass --global to publish global commands.');
}

// Same modules the bot loads, so registered data always matches the running code.
const commands = await loadCommands(new URL('./commands/', import.meta.url));
const body = [...commands.values()].map((command) => command.data);

const rest = new REST().setToken(token);
const route = isGlobal
	? Routes.applicationCommands(applicationId)
	: Routes.applicationGuildCommands(applicationId, guildId!);

// PUT = bulk overwrite: commands missing from `body` are deleted from this scope.
const result = (await rest.put(route, { body })) as RESTPutAPIApplicationCommandsResult;

console.log(`Registered ${result.length} command(s) ${isGlobal ? 'globally' : `in guild ${guildId}`}.`);
