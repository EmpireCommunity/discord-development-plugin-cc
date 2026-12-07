// Premium features with discord.js 14.28 (TypeScript, ESM):
// - /stats       gated by a subscription SKU; non-subscribers get a premium button
// - /redeem      grants coins from a consumable SKU idempotently, then consumes the entitlement
// - /test-premium grant|revoke   owner-only helper that creates or deletes a test entitlement
// - entitlement and subscription events keep a local view in sync
// Run with --deploy once to register the commands in DISCORD_DEV_GUILD_ID (see discord-interactions).
// Verified 2026-12-07 against https://docs.discord.com/developers/monetization/* and discord.js 14.28.1.
//
// .env.example
//   DISCORD_TOKEN=
//   PREMIUM_SKU_ID=        # subscription SKU id (type 5, from skus_list), not the type 6 group
//   COINS_SKU_ID=          # consumable SKU id
//   BOT_OWNER_ID=          # your user id, for /test-premium
//   DISCORD_DEV_GUILD_ID=  # only for --deploy

import {
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
	Client,
	type Collection,
	type Entitlement,
	Events,
	GatewayIntentBits,
	MessageFlags,
	SlashCommandBuilder,
	type ChatInputCommandInteraction,
} from 'discord.js';

function env(name: string): string {
	const value = process.env[name]?.trim();
	if (!value) throw new Error(`${name} is not set`);
	return value;
}

const PREMIUM_SKU_ID = env('PREMIUM_SKU_ID');
const COINS_SKU_ID = env('COINS_SKU_ID');
const COINS_PER_PACK = 100;
// API values (docs corrected 2026-06-16). Map raw ints: some library enum versions name 1 and 2 the other way round.
const API_SUBSCRIPTION_STATUS: Record<number, string> = { 0: 'ACTIVE', 1: 'INACTIVE', 2: 'ENDING' };

// Stand-ins for a database. Use a table with a unique key on the entitlement id in production.
const coinBalances = new Map<string, number>();
const grantedEntitlementIds = new Set<string>();

// Entitlements decide access (never subscription status).
function isActive(e: Entitlement, now = Date.now()): boolean {
	return !e.deleted && (e.startsTimestamp === null || e.startsTimestamp <= now) && (e.endsTimestamp === null || e.endsTimestamp > now);
}

function hasSku(entitlements: Collection<string, Entitlement>, skuId: string, guildId: string | null): boolean {
	// Guild-subscription entitlements carry guild_id and only count in that guild.
	return entitlements.some((e) => e.skuId === skuId && isActive(e) && (e.guildId === null || e.guildId === guildId));
}

function premiumButtonRow(skuId: string) {
	// Style 6 takes only sku_id: no label, emoji, custom_id or url. Clicking it sends no interaction.
	return new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Premium).setSKUId(skuId));
}

// Idempotent: safe if the same entitlement arrives twice (event + /redeem, retries, reconnects).
async function grantConsumable(entitlement: Entitlement): Promise<boolean> {
	if (entitlement.skuId !== COINS_SKU_ID || entitlement.consumed || entitlement.deleted || !entitlement.userId) return false;
	if (!grantedEntitlementIds.has(entitlement.id)) {
		grantedEntitlementIds.add(entitlement.id);
		coinBalances.set(entitlement.userId, (coinBalances.get(entitlement.userId) ?? 0) + COINS_PER_PACK);
	}
	await entitlement.consume(); // only after the grant is stored; lets the user buy again
	return true;
}

const commands = [
	new SlashCommandBuilder().setName('stats').setDescription('Premium statistics'),
	new SlashCommandBuilder().setName('redeem').setDescription('Redeem purchased coin packs'),
	new SlashCommandBuilder()
		.setName('test-premium')
		.setDescription('Owner only: toggle a test entitlement for yourself')
		.addStringOption((o) =>
			o.setName('action').setDescription('grant or revoke').setRequired(true).addChoices({ name: 'grant', value: 'grant' }, { name: 'revoke', value: 'revoke' }),
		),
];

const client = new Client({ intents: [GatewayIntentBits.Guilds] }); // entitlement events need no intent

async function onStats(interaction: ChatInputCommandInteraction) {
	if (!hasSku(interaction.entitlements, PREMIUM_SKU_ID, interaction.guildId)) {
		await interaction.reply({
			content: 'Statistics are a premium feature.',
			components: [premiumButtonRow(PREMIUM_SKU_ID)],
			flags: MessageFlags.Ephemeral,
		});
		return;
	}
	await interaction.reply({ content: 'Premium statistics: ...', flags: MessageFlags.Ephemeral });
}

async function onRedeem(interaction: ChatInputCommandInteraction) {
	await interaction.deferReply({ flags: MessageFlags.Ephemeral }); // API calls may exceed 3 s
	const entitlements = await interaction.client.application.entitlements.fetch({
		user: interaction.user,
		skus: [COINS_SKU_ID],
		excludeEnded: true,
		cache: false,
	});
	let packs = 0;
	for (const entitlement of entitlements.values()) if (await grantConsumable(entitlement)) packs += 1;
	const balance = coinBalances.get(interaction.user.id) ?? 0;
	await interaction.editReply({
		content: packs ? `Redeemed ${packs} pack(s). Balance: ${balance} coins.` : `Nothing to redeem. Balance: ${balance} coins.`,
		components: packs ? [] : [premiumButtonRow(COINS_SKU_ID)],
	});
}

async function onTestPremium(interaction: ChatInputCommandInteraction) {
	if (interaction.user.id !== process.env.BOT_OWNER_ID) {
		await interaction.reply({ content: 'Owner only.', flags: MessageFlags.Ephemeral });
		return;
	}
	await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	const manager = interaction.client.application.entitlements;
	if (interaction.options.getString('action', true) === 'grant') {
		// User-subscription SKU assumed; for a guild-subscription SKU pass { sku, guild: interaction.guildId! } instead.
		const created = await manager.createTest({ sku: PREMIUM_SKU_ID, user: interaction.user });
		await interaction.editReply(`Test entitlement ${created.id} created. Reload the Discord client to see it.`);
		return;
	}
	const existing = await manager.fetch({ user: interaction.user, skus: [PREMIUM_SKU_ID], cache: false });
	const tests = existing.filter((e) => e.isTest() && !e.deleted); // test entitlements have no start date
	for (const e of tests.values()) await manager.deleteTest(e);
	await interaction.editReply(`Deleted ${tests.size} test entitlement(s). Reload the Discord client to see it.`);
}

client.on(Events.InteractionCreate, async (interaction) => {
	if (!interaction.isChatInputCommand()) return;
	try {
		if (interaction.commandName === 'stats') await onStats(interaction);
		else if (interaction.commandName === 'redeem') await onRedeem(interaction);
		else if (interaction.commandName === 'test-premium') await onTestPremium(interaction);
	} catch (error) {
		console.error(error);
		const payload = { content: 'Something went wrong.', flags: MessageFlags.Ephemeral } as const;
		if (interaction.deferred || interaction.replied) await interaction.followUp(payload).catch(() => {});
		else await interaction.reply(payload).catch(() => {});
	}
});

// Arrive only on shard 0 (no guild_id). Make handlers idempotent and order-independent.
client.on(Events.EntitlementCreate, async (entitlement) => {
	console.log(`[entitlement] create ${entitlement.id} sku=${entitlement.skuId} user=${entitlement.userId} guild=${entitlement.guildId}`);
	try {
		await grantConsumable(entitlement); // no-op for non-consumables
	} catch (error) {
		console.error('consumable grant failed; /redeem or a reconciliation job will retry', error);
	}
});

client.on(Events.EntitlementUpdate, (_old, entitlement) => {
	// For subscriptions this fires when the subscription ends; ends_at says when access stops.
	console.log(`[entitlement] update ${entitlement.id} ends=${entitlement.endsAt?.toISOString() ?? 'never'}`);
});

client.on(Events.EntitlementDelete, (entitlement) => {
	// Refund, removal by Discord, or a deleted test entitlement: revoke anything granted for it.
	console.log(`[entitlement] delete ${entitlement.id} sku=${entitlement.skuId}`);
});

client.on(Events.SubscriptionUpdate, (_old, subscription) => {
	// Reporting only; never grant perks from status.
	const status = API_SUBSCRIPTION_STATUS[subscription.status] ?? String(subscription.status);
	console.log(`[subscription] ${subscription.id} status=${status} renews=${subscription.renewalSkuIds?.join(',') ?? '-'}`);
});

client.once(Events.ClientReady, (c) => console.log(`Ready as ${c.user.tag}`));

if (process.argv.includes('--deploy')) {
	const guildId = env('DISCORD_DEV_GUILD_ID');
	client.once(Events.ClientReady, async (c) => {
		await c.application.commands.set(
			commands.map((cmd) => cmd.toJSON()),
			guildId,
		);
		console.log(`Deployed ${commands.length} commands to guild ${guildId}`);
	});
}

await client.login(env('DISCORD_TOKEN'));
