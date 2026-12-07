// Effective permissions with discord.js 14.28 (TypeScript, ESM):
// 1. computeEffectivePermissions(): the documented algorithm on raw API data (bigint math),
//    including implicit permissions, thread rules and timeouts.
// 2. canInChannel(): channel.permissionsFor() plus the implicit/timeout rules discord.js does not apply.
// 3. /announce and /timeout handlers that check the bot's (and the member's) permissions
//    and the role hierarchy before acting, and turn 50013/50001 into a clear message.
// Assumes /announce (channel, text) and /timeout (user, minutes) are already deployed
// (see the discord-interactions skill), with default_member_permissions set.
//
// .env.example
//   DISCORD_TOKEN=

import {
	ChannelType,
	Client,
	DiscordAPIError,
	Events,
	GatewayIntentBits,
	MessageFlags,
	PermissionFlagsBits,
	PermissionsBitField,
	RESTJSONErrorCodes,
	type APIOverwrite,
	type ChatInputCommandInteraction,
	type GuildBasedChannel,
	type GuildMember,
} from 'discord.js';

// ---------- 1. The algorithm on raw API data ----------

const ALL = PermissionsBitField.All;
const F = PermissionFlagsBits;
// Text-side permissions that are ignored without SEND_MESSAGES (topics/permissions#implicit-permissions).
const NEEDS_SEND = F.MentionEveryone | F.SendTTSMessages | F.AttachFiles | F.EmbedLinks;
// Timed-out members keep only these (topics/permissions#permissions-for-timed-out-members).
const TIMEOUT_KEEP = F.ViewChannel | F.ReadMessageHistory;

export interface PermissionInput {
	guildId: string; // the @everyone role ID equals the guild ID
	ownerId: string;
	memberId: string;
	memberRoleIds: string[]; // without @everyone
	rolePermissions: Map<string, string>; // role ID -> permissions string, including @everyone
	overwrites: APIOverwrite[]; // the channel's, or the PARENT's for a thread
	channelKind: 'text' | 'voice' | 'thread';
	timedOutUntil?: Date | null;
}

export function computeEffectivePermissions(input: PermissionInput): bigint {
	if (input.memberId === input.ownerId) return ALL;

	// Base: @everyone | every role of the member. Role positions do not matter here.
	let perms = BigInt(input.rolePermissions.get(input.guildId) ?? '0');
	for (const roleId of input.memberRoleIds) perms |= BigInt(input.rolePermissions.get(roleId) ?? '0');
	if ((perms & F.Administrator) === F.Administrator) return ALL; // also skips overwrites and timeout

	// Overwrites: @everyone, then all of the member's roles aggregated, then the member.
	const everyone = input.overwrites.find((o) => o.id === input.guildId);
	if (everyone) perms = (perms & ~BigInt(everyone.deny)) | BigInt(everyone.allow);

	let roleAllow = 0n;
	let roleDeny = 0n;
	for (const o of input.overwrites) {
		if (o.type === 0 && o.id !== input.guildId && input.memberRoleIds.includes(o.id)) {
			roleAllow |= BigInt(o.allow);
			roleDeny |= BigInt(o.deny);
		}
	}
	perms = (perms & ~roleDeny) | roleAllow;

	const own = input.overwrites.find((o) => o.type === 1 && o.id === input.memberId);
	if (own) perms = (perms & ~BigInt(own.deny)) | BigInt(own.allow);

	// Timeout: everything except VIEW_CHANNEL and READ_MESSAGE_HISTORY is gone.
	if (input.timedOutUntil && input.timedOutUntil.getTime() > Date.now()) perms &= TIMEOUT_KEEP;

	return applyImplicit(perms, input.channelKind);
}

function applyImplicit(perms: bigint, kind: PermissionInput['channelKind']): bigint {
	if ((perms & F.ViewChannel) === 0n) return 0n; // cannot see the channel: nothing else applies
	// In threads, SEND_MESSAGES_IN_THREADS replaces SEND_MESSAGES.
	const sendFlag = kind === 'thread' ? F.SendMessagesInThreads : F.SendMessages;
	if ((perms & sendFlag) === 0n) perms &= ~NEEDS_SEND;
	// Voice: without CONNECT, other channel permissions are ignored (SET_VOICE_CHANNEL_STATUS still works
	// for members already connected). The docs give examples, not a full list, so this is an approximation:
	// ask GET /channels/{id}/permissions/member/{id} for non-bot members when exactness matters.
	if (kind === 'voice' && (perms & F.Connect) === 0n) perms &= F.ViewChannel | F.SetVoiceChannelStatus;
	return perms;
}

// ---------- 2. Library helper + the rules discord.js does not apply ----------

// Works for any member: the bot (guild.members.me) or the invoker.
export function canInChannel(channel: GuildBasedChannel, member: GuildMember, needed: bigint): { ok: boolean; missing: string[] } {
	// permissionsFor handles owner, Administrator and overwrites (threads -> parent),
	// but NOT implicit permissions or timeouts.
	const raw = channel.permissionsFor(member)?.bitfield ?? 0n;
	const isAdmin = (raw & F.Administrator) === F.Administrator || member.id === member.guild.ownerId;
	let perms = raw;
	if (!isAdmin) {
		if (member.isCommunicationDisabled()) perms &= TIMEOUT_KEEP;
		const kind = channel.isThread()
			? 'thread'
			: channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice
				? 'voice'
				: 'text';
		perms = applyImplicit(perms, kind);
	}
	const missing = new PermissionsBitField(needed & ~perms).toArray();
	return { ok: missing.length === 0, missing };
}

// ---------- 3. Checking before acting ----------

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

async function announce(interaction: ChatInputCommandInteraction<'cached'>) {
	const target = interaction.options.getChannel('channel', true);
	const me = interaction.guild.members.me ?? (await interaction.guild.members.fetchMe());
	const needed = target.isThread() ? F.ViewChannel | F.SendMessagesInThreads : F.ViewChannel | F.SendMessages;
	// The invoker must be allowed to post there too, or the bot becomes a proxy into
	// channels they cannot see or write in (default_member_permissions is only a default).
	if (!interaction.memberPermissions.has(F.ManageMessages) || !canInChannel(target, interaction.member, needed).ok) {
		await interaction.reply({ content: `You can't post in ${target} yourself.`, flags: MessageFlags.Ephemeral });
		return;
	}
	const check = canInChannel(target, me, needed);
	if (!check.ok) {
		await interaction.reply({
			content: `I can't post in ${target}. Missing: ${check.missing.join(', ')}.`,
			flags: MessageFlags.Ephemeral,
		});
		return;
	}
	if (!target.isTextBased()) {
		await interaction.reply({ content: 'Pick a text channel.', flags: MessageFlags.Ephemeral });
		return;
	}
	await target.send({ content: interaction.options.getString('text', true), allowedMentions: { parse: [] } });
	await interaction.reply({ content: 'Posted.', flags: MessageFlags.Ephemeral });
}

async function timeout(interaction: ChatInputCommandInteraction<'cached'>) {
	const target = interaction.options.getMember('user');
	const minutes = Math.min(interaction.options.getInteger('minutes', true), 28 * 24 * 60); // API max: 28 days
	if (minutes < 1) {
		await interaction.reply({ content: 'Use at least 1 minute.', flags: MessageFlags.Ephemeral });
		return;
	}
	if (!target) {
		await interaction.reply({ content: 'That user is not in this server.', flags: MessageFlags.Ephemeral });
		return;
	}
	// The invoking member: default_member_permissions is only a default, so re-check.
	if (!interaction.memberPermissions.has(F.ModerateMembers)) {
		await interaction.reply({ content: 'You need Timeout Members.', flags: MessageFlags.Ephemeral });
		return;
	}
	// The bot in this channel (computed by Discord, includes overwrites).
	if (!interaction.appPermissions.has(F.ModerateMembers)) {
		await interaction.reply({ content: 'I need the Timeout Members permission.', flags: MessageFlags.Ephemeral });
		return;
	}
	// Hierarchy and admin/owner targets: moderatable = not admin, below the bot's highest role, bot has the flag.
	if (!target.moderatable) {
		await interaction.reply({
			content: `I can't time out ${target}: they are the owner, an admin, or their highest role is not below mine.`,
			flags: MessageFlags.Ephemeral,
		});
		return;
	}
	// Moderators should not act on people at or above their own highest role either.
	if (interaction.member.id !== interaction.guild.ownerId && target.roles.highest.comparePositionTo(interaction.member.roles.highest) >= 0) {
		await interaction.reply({ content: 'Their highest role is not below yours.', flags: MessageFlags.Ephemeral });
		return;
	}
	await target.timeout(minutes * 60_000, `By ${interaction.user.tag} via /timeout`);
	await interaction.reply({ content: `${target} is timed out for ${minutes} minute(s).`, flags: MessageFlags.Ephemeral });
}

client.on(Events.InteractionCreate, async (interaction) => {
	if (!interaction.isChatInputCommand() || !interaction.inCachedGuild()) return;
	try {
		if (interaction.commandName === 'announce') await announce(interaction);
		else if (interaction.commandName === 'timeout') await timeout(interaction);
	} catch (error) {
		// Permissions can change between the check and the call (R11): report, do not retry.
		const known =
			error instanceof DiscordAPIError &&
			(error.code === RESTJSONErrorCodes.MissingPermissions || error.code === RESTJSONErrorCodes.MissingAccess);
		const content = known ? 'Discord refused: I am missing a permission or cannot see that channel.' : 'Something went wrong.';
		if (!known) console.error(error);
		const send = interaction.deferred || interaction.replied ? interaction.followUp.bind(interaction) : interaction.reply.bind(interaction);
		await send({ content, flags: MessageFlags.Ephemeral }).catch(() => undefined); // the token may have expired
	}
});

client.once(Events.ClientReady, (c) => console.log(`Ready as ${c.user.tag}`));
await client.login(process.env.DISCORD_TOKEN);
