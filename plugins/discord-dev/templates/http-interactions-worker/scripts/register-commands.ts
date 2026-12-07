// Registers the commands in src/commands.ts with a bulk overwrite. Runs with Node, never in the Worker (R6).
// Run it only when command definitions change, not on every deploy:
//   npm run register            -> PUT to the dev guild (DISCORD_DEV_GUILD_ID), visible at once
//   npm run register -- --global -> PUT global commands (production)
// Reads DISCORD_TOKEN, DISCORD_APPLICATION_ID and DISCORD_DEV_GUILD_ID from the environment
// (npm run register loads .dev.vars when it exists).
// Docs: https://docs.discord.com/developers/interactions/application-commands (Bulk Overwrite)

import { commands } from '../src/commands.ts';
import { API, USER_AGENT } from '../src/discord.ts';

function requireEnv(name: string): string {
	const value = process.env[name]?.trim();
	if (!value) {
		console.error(`${name} is not set. Add it to .dev.vars (see .dev.vars.example) or the environment.`);
		process.exit(1);
	}
	return value;
}

const isGlobal = process.argv.includes('--global');
const token = requireEnv('DISCORD_TOKEN');
const applicationId = requireEnv('DISCORD_APPLICATION_ID');
const path = isGlobal
	? `/applications/${applicationId}/commands`
	: `/applications/${applicationId}/guilds/${requireEnv('DISCORD_DEV_GUILD_ID')}/commands`;

// The body is the COMPLETE list for this scope: commands missing from it are deleted.
const res = await fetch(API + path, {
	method: 'PUT',
	headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
	body: JSON.stringify(commands),
});

if (res.ok) {
	const registered = (await res.json()) as { name: string }[];
	console.log(`Registered ${registered.length} ${isGlobal ? 'global' : 'guild'} commands: ${registered.map((c) => c.name).join(', ')}`);
} else {
	// 50035 Invalid Form Body names the bad field in its `errors` tree; 429 carries retry_after.
	// No automatic retry: re-run later instead of looping (R7, 200 creates per day per guild).
	console.error(`Registration failed: HTTP ${res.status}`);
	console.error(await res.text());
	process.exitCode = 1;
}
