// Gateway bot that handles slash commands, autocomplete and context menu commands
// with discord.js 14.28 (TypeScript, ESM). Command definitions live in deploy-commands.ts.
//
// .env.example
//   DISCORD_TOKEN=

import {
	Client,
	Events,
	GatewayIntentBits,
	MessageFlags,
	type AutocompleteInteraction,
	type ChatInputCommandInteraction,
	type Interaction,
	type MessageContextMenuCommandInteraction,
	type UserContextMenuCommandInteraction,
} from 'discord.js';

// Interactions only need the Guilds intent; no privileged intents.
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const ITEMS = ['apple', 'apricot', 'banana', 'blueberry', 'cherry', 'grape', 'lemon', 'mango'];

async function lookupItems(query: string, limit: number): Promise<string[]> {
	// Stand-in for a slow database or HTTP call.
	await new Promise((resolve) => setTimeout(resolve, 4_000));
	return ITEMS.filter((item) => item.includes(query.toLowerCase())).slice(0, limit);
}

async function handleSearch(interaction: ChatInputCommandInteraction) {
	// Defer FIRST: the lookup takes longer than the 3 s deadline.
	await interaction.deferReply();

	const query = interaction.options.getString('query', true);
	const limit = interaction.options.getInteger('limit') ?? 5;

	// Autocomplete values are suggestions only; validate the final input here.
	if (query.length > 100) {
		await interaction.editReply('Query too long.');
		return;
	}

	const results = await lookupItems(query, limit);
	// After a defer, edit the original response (do not call reply again).
	await interaction.editReply({
		content: results.length ? `Found: ${results.join(', ')}` : `No results for "${query}".`,
		allowedMentions: { parse: [] }, // never ping from echoed user input
	});

	// Additional messages are follow-ups; this one is visible only to the invoker.
	await interaction.followUp({ content: 'Tip: use /search again to refine.', flags: MessageFlags.Ephemeral });
}

async function handleSearchAutocomplete(interaction: AutocompleteInteraction) {
	const focused = interaction.options.getFocused(true);
	if (focused.name !== 'query') return interaction.respond([]);
	const value = focused.value.toLowerCase();
	// Respond fast (no defer exists for autocomplete) with at most 25 choices.
	const choices = ITEMS.filter((item) => item.startsWith(value))
		.slice(0, 25)
		.map((item) => ({ name: item, value: item }));
	await interaction.respond(choices);
}

async function handleMod(interaction: ChatInputCommandInteraction) {
	if (interaction.options.getSubcommand() === 'note') {
		const member = interaction.options.getUser('member', true);
		const text = interaction.options.getString('text', true);
		// default_member_permissions can be overridden by admins: re-check at runtime.
		if (!interaction.memberPermissions?.has('ModerateMembers')) {
			await interaction.reply({ content: 'You need Moderate Members.', flags: MessageFlags.Ephemeral });
			return;
		}
		await interaction.reply({
			content: `Noted for ${member.username}: ${text}`,
			flags: MessageFlags.Ephemeral,
			allowedMentions: { parse: [] },
		});
	}
}

async function handleUserInfo(interaction: UserContextMenuCommandInteraction) {
	const user = interaction.targetUser;
	await interaction.reply({
		content: `${user.username} joined Discord <t:${Math.floor(user.createdTimestamp / 1000)}:R>.`,
		flags: MessageFlags.Ephemeral,
	});
}

async function handleQuote(interaction: MessageContextMenuCommandInteraction) {
	const message = interaction.targetMessage;
	await interaction.reply({
		content: `> ${message.content.slice(0, 1_500) || '(no text content)'}\n- ${message.author.username}`,
		allowedMentions: { parse: [] },
	});
}

async function route(interaction: Interaction) {
	if (interaction.isAutocomplete()) {
		if (interaction.commandName === 'search') await handleSearchAutocomplete(interaction);
		return;
	}
	if (interaction.isChatInputCommand()) {
		if (interaction.commandName === 'search') return handleSearch(interaction);
		if (interaction.commandName === 'mod') return handleMod(interaction);
	}
	if (interaction.isUserContextMenuCommand() && interaction.commandName === 'User Info') {
		return handleUserInfo(interaction);
	}
	if (interaction.isMessageContextMenuCommand() && interaction.commandName === 'Quote Message') {
		return handleQuote(interaction);
	}
}

client.on(Events.InteractionCreate, async (interaction) => {
	try {
		await route(interaction);
	} catch (error) {
		console.error(error);
		// Always answer something, using the method that matches the current state.
		if (!interaction.isRepliable()) return;
		const payload = { content: 'Something went wrong.', flags: MessageFlags.Ephemeral } as const;
		try {
			if (interaction.deferred && !interaction.replied) await interaction.editReply({ content: payload.content });
			else if (interaction.replied) await interaction.followUp(payload);
			else await interaction.reply(payload);
		} catch (followUpError) {
			// Token expired (10062) or already acknowledged (40060): nothing else to do.
			console.error(followUpError);
		}
	}
});

client.once(Events.ClientReady, (ready) => console.log(`Ready as ${ready.user.tag}`));

await client.login(process.env.DISCORD_TOKEN);
