// Registers slash commands from a script, never on every bot start.
// Run: tsc && node --env-file=.env dist/deploy-commands.js
// With DISCORD_DEV_GUILD_ID set: guild commands (instant, for development). Without it: global commands (production).
import process from 'node:process';
import { REST, Routes, type RESTPutAPIApplicationCommandsResult } from 'discord.js';
import { loadCommands } from './structures.js';

const token = process.env.DISCORD_TOKEN;
const applicationId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.DISCORD_DEV_GUILD_ID;

if (!token || !applicationId) {
	throw new Error('DISCORD_TOKEN and DISCORD_APPLICATION_ID must be set.');
}

// Same modules the bot loads, so registered data always matches the running code.
const commands = await loadCommands(new URL('./commands/', import.meta.url));
const body = [...commands.values()].map((command) => command.data);

const rest = new REST().setToken(token);
const route = guildId
	? Routes.applicationGuildCommands(applicationId, guildId)
	: Routes.applicationCommands(applicationId);

// PUT = bulk overwrite: commands missing from `body` are deleted from this scope.
const result = (await rest.put(route, { body })) as RESTPutAPIApplicationCommandsResult;

console.log(`Registered ${result.length} command(s) ${guildId ? `in guild ${guildId}` : 'globally'}.`);
