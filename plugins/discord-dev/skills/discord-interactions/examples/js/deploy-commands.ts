// Deploy (bulk overwrite) application commands with discord.js 14.28 (TypeScript, ESM).
// Run once per change, never on every bot start:
//   npx tsx deploy-commands.ts            -> dev guild (instant)
//   npx tsx deploy-commands.ts --global   -> global (production)
//
// .env.example
//   DISCORD_TOKEN=
//   DISCORD_APPLICATION_ID=
//   DISCORD_DEV_GUILD_ID=

import {
	ApplicationCommandType,
	ApplicationIntegrationType,
	ContextMenuCommandBuilder,
	InteractionContextType,
	PermissionFlagsBits,
	REST,
	Routes,
	SlashCommandBuilder,
	type RESTPostAPIApplicationCommandsJSONBody,
} from 'discord.js';

const token = process.env.DISCORD_TOKEN;
const applicationId = process.env.DISCORD_APPLICATION_ID;
const devGuildId = process.env.DISCORD_DEV_GUILD_ID;
if (!token || !applicationId) throw new Error('DISCORD_TOKEN and DISCORD_APPLICATION_ID are required');

const isGlobal = process.argv.includes('--global');

// Slash command with an autocomplete option and a min/max-constrained integer.
const search = new SlashCommandBuilder()
	.setName('search')
	.setDescription('Search the item database')
	.addStringOption((o) =>
		o.setName('query').setDescription('Item name').setRequired(true).setAutocomplete(true).setMaxLength(100),
	)
	.addIntegerOption((o) => o.setName('limit').setDescription('Max results').setMinValue(1).setMaxValue(10))
	// Usable in servers, in the bot DM and in other DMs/GDMs when user-installed.
	.setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
	.setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel);

// Moderation command with subcommands, hidden from non-moderators by default.
const mod = new SlashCommandBuilder()
	.setName('mod')
	.setDescription('Moderation tools')
	.setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
	.setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
	.setContexts(InteractionContextType.Guild)
	.addSubcommand((s) =>
		s
			.setName('note')
			.setDescription('Add a note about a member')
			.addUserOption((o) => o.setName('member').setDescription('Member').setRequired(true))
			.addStringOption((o) => o.setName('text').setDescription('Note text').setRequired(true).setMaxLength(500)),
	);

// Context menu commands: no description, names may contain spaces and capitals.
const userInfo = new ContextMenuCommandBuilder()
	.setName('User Info')
	.setType(ApplicationCommandType.User)
	.setContexts(InteractionContextType.Guild);

const quote = new ContextMenuCommandBuilder()
	.setName('Quote Message')
	.setType(ApplicationCommandType.Message)
	.setContexts(InteractionContextType.Guild);

const body: RESTPostAPIApplicationCommandsJSONBody[] = [search, mod, userInfo, quote].map((c) => c.toJSON());

const rest = new REST().setToken(token);

try {
	if (isGlobal) {
		// Replaces ALL global commands (slash, user and message) with this list.
		const data = (await rest.put(Routes.applicationCommands(applicationId), { body })) as unknown[];
		console.log(`Deployed ${data.length} global commands.`);
	} else {
		if (!devGuildId) {
			throw new Error('DISCORD_DEV_GUILD_ID is not set. Set it to your test guild ID, or pass --global.');
		}
		// The same definitions are sent as-is. integration_types and contexts only take effect
		// on global commands, so test user-install and DM behavior with a global deploy.
		const data = (await rest.put(Routes.applicationGuildCommands(applicationId, devGuildId), {
			body,
		})) as unknown[];
		console.log(`Deployed ${data.length} commands to guild ${devGuildId}.`);
	}
} catch (error) {
	// Invalid Form Body (50035) errors include a nested `errors` object naming the bad field.
	console.error(error);
	process.exitCode = 1;
}
