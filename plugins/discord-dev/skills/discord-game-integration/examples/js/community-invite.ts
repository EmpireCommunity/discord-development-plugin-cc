// Community invites with discord.js 14.28 (ESM): grant roles on join and/or restrict who can accept.
// Example: a "Founders" invite only your early supporters can use, giving them a role.
// Uses DISCORD_TOKEN, the plugin-wide name for the bot token (the stats examples use it too).
//
// .env.example
//   DISCORD_TOKEN=
//   GUILD_ID=
//   CHANNEL_ID=
//   FOUNDER_ROLE_ID=
//   FOUNDER_USER_IDS=          (comma-separated user IDs)
//
// Docs: https://docs.discord.com/developers/communities/guides/community-invites
//       https://docs.discord.com/developers/resources/channel#create-channel-invite
//       https://docs.discord.com/developers/resources/invite

import {
	Client,
	Events,
	GatewayIntentBits,
	InviteTargetUsersJobStatus,
	PermissionFlagsBits,
	type Guild,
	type Invite,
} from 'discord.js';
import { setTimeout as sleep } from 'node:timers/promises';

const { DISCORD_TOKEN, GUILD_ID, CHANNEL_ID, FOUNDER_ROLE_ID, FOUNDER_USER_IDS } = process.env;
if (!DISCORD_TOKEN || !GUILD_ID || !CHANNEL_ID || !FOUNDER_ROLE_ID || !FOUNDER_USER_IDS) {
	throw new Error('Set DISCORD_TOKEN, GUILD_ID, CHANNEL_ID, FOUNDER_ROLE_ID and FOUNDER_USER_IDS');
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

/**
 * Create a targeted role invite.
 * - roles: needs MANAGE_ROLES; roles must sit below the bot's highest role.
 * - targetUsersFile: an array of users (discord.js builds the CSV) or a CSV Buffer with one column of IDs.
 * Roles are granted even to existing members and stay after the invite expires.
 */
export async function createFounderInvite(guild: Guild, channelId: string, roleId: string, userIds: readonly string[]): Promise<Invite> {
	const me = await guild.members.fetchMe();
	const channel = await guild.channels.fetch(channelId);
	if (!channel) throw new Error('Channel not found');
	// Check the channel, not the guild: overwrites can deny Create Instant Invite.
	const perms = channel.permissionsFor(me);
	if (!perms.has(PermissionFlagsBits.CreateInstantInvite | PermissionFlagsBits.ManageRoles)) {
		throw new Error('The bot needs Create Instant Invite and Manage Roles in that channel');
	}
	const role = await guild.roles.fetch(roleId);
	if (!role || role.position >= me.roles.highest.position) {
		throw new Error("The role must exist and sit below the bot's highest role");
	}

	return guild.invites.create(channelId, {
		maxAge: 7 * 24 * 60 * 60, // seconds; 0 means never expires
		maxUses: 0,
		unique: true,
		roles: [role],
		targetUsersFile: userIds,
		reason: 'Founders community invite',
	});
}

/** Wait for the target-users CSV job, then return the allowed user IDs (inviter or MANAGE_GUILD). */
export async function waitForTargets(invite: Invite, timeoutMs = 30_000): Promise<string[]> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const job = await invite.fetchTargetUsersJobStatus();
		if (job.status === InviteTargetUsersJobStatus.Completed) break;
		if (job.status === InviteTargetUsersJobStatus.Failed) throw new Error(`Target users job failed: ${job.errorMessage}`);
		if (Date.now() > deadline) throw new Error('Target users job still processing');
		console.log(`Processing target users: ${job.processedUsers}/${job.totalUsers}`);
		await sleep(2_000);
	}
	const csv = (await invite.fetchTargetUsers()).toString('utf8');
	// As of 2026-02-05 the header is always "user_id".
	return csv
		.split(/\r?\n/)
		.slice(1)
		.map((line) => line.trim())
		.filter(Boolean);
}

client.once(Events.ClientReady, async (ready) => {
	const guild = await ready.guilds.fetch(GUILD_ID);
	const userIds = FOUNDER_USER_IDS.split(',').map((id) => id.trim()).filter(Boolean);
	const invite = await createFounderInvite(guild, CHANNEL_ID, FOUNDER_ROLE_ID, userIds);
	console.log(`Founders invite: ${invite.url}`);
	console.log('Allowed users:', await waitForTargets(invite));
	await client.destroy();
});

await client.login(DISCORD_TOKEN);
