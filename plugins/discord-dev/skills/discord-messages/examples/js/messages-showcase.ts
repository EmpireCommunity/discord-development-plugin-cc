// Channel messages with discord.js 14.28 (TypeScript, ESM).
// On start it posts to DISCORD_CHANNEL_ID (a guild text channel):
//   1. an embed whose image is an uploaded attachment (attachment://banner.png)
//   2. a reply that echoes user-supplied text with strict allowed_mentions
//   3. a message plus a public thread started from it
//   4. a poll, then logs votes as they arrive
// Put a banner.png (PNG/JPEG/WebP/GIF) next to this file before running.
// Required bot permissions in the channel: View Channel, Send Messages, Embed Links,
// Attach Files, Read Message History, Create Public Threads, Send Messages in Threads, Send Polls.
//
// .env.example
//   DISCORD_TOKEN=
//   DISCORD_CHANNEL_ID=
//   DISCORD_PING_USER_ID=

import { readFile } from 'node:fs/promises';
import {
	AttachmentBuilder,
	ChannelType,
	Client,
	Colors,
	EmbedBuilder,
	Events,
	GatewayIntentBits,
	MessageFlags,
	Partials,
	PollLayoutType,
	ThreadAutoArchiveDuration,
	TimestampStyles,
	escapeMarkdown,
	time,
	userMention,
	type TextChannel,
} from 'discord.js';

const token = process.env.DISCORD_TOKEN;
const channelId = process.env.DISCORD_CHANNEL_ID;
if (!token || !channelId) throw new Error('Set DISCORD_TOKEN and DISCORD_CHANNEL_ID.');

const client = new Client({
	// No MessageContent intent needed: the bot only reads its own messages and poll votes.
	intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessagePolls],
	// Vote events for polls that are not in the cache (for example after a restart).
	partials: [Partials.Message, Partials.Poll, Partials.PollAnswer],
	// Strict default for every message this client sends: nothing pings unless a
	// message opts in explicitly (rule R8). Per-message allowedMentions replaces this.
	allowedMentions: { parse: [], repliedUser: false },
});

async function postEmbedWithImage(channel: TextChannel) {
	const banner = new AttachmentBuilder(await readFile(new URL('./banner.png', import.meta.url)), {
		name: 'banner.png', // must match the attachment:// reference below
		description: 'Release banner', // alt text
	});

	const embed = new EmbedBuilder()
		.setTitle('Release 2.4')
		.setDescription(`Rolling out ${time(new Date(), TimestampStyles.RelativeTime)}.`)
		.setColor(Colors.Blurple)
		.addFields(
			{ name: 'Status', value: 'Stable', inline: true },
			{ name: 'Downtime', value: 'None', inline: true },
		)
		.setImage('attachment://banner.png')
		.setTimestamp(); // ISO8601 timestamp shown in the footer area

	// Title, description, field names/values, footer text and author name across all
	// embeds of one message share a 6000-character budget.
	if (embed.length > 6000) throw new Error('Embed too long');

	return channel.send({
		embeds: [embed],
		files: [banner],
		// Silent: badge only, no push or desktop notification.
		flags: MessageFlags.SuppressNotifications,
	});
}

async function replyWithStrictMentions(channel: TextChannel, replyTo: string, userText: string) {
	const pingUserId = process.env.DISCORD_PING_USER_ID;
	const intro = pingUserId ? `${userMention(pingUserId)} ` : '';

	// userText may contain "@everyone" or role mentions; escaping keeps the markdown
	// literal and allowedMentions guarantees nobody but the chosen user is pinged.
	return channel.send({
		content: `${intro}Feedback received: ${escapeMarkdown(userText)}`.slice(0, 2000),
		reply: { messageReference: replyTo, failIfNotExists: false },
		allowedMentions: {
			users: pingUserId ? [pingUserId] : [], // explicit list; do not combine with parse: ['users']
			repliedUser: false, // do not ping the author of the replied-to message
		},
	});
}

async function startDiscussionThread(channel: TextChannel) {
	const starter = await channel.send({ content: 'Discuss the release in the thread below.' });

	// Public thread with the same ID as the starter message (one thread per message).
	const thread = await starter.startThread({
		name: 'release-2-4-discussion', // 1-100 characters
		autoArchiveDuration: ThreadAutoArchiveDuration.OneDay, // 60, 1440, 4320 or 10080 minutes
	});
	await thread.send({ content: 'Thread opened. Keep it on topic.' });
	return thread;
}

async function postPoll(channel: TextChannel) {
	// Polls cannot be edited after sending. End early with message.poll?.end().
	return channel.send({
		poll: {
			question: { text: 'Ship on Friday?' }, // up to 300 characters
			answers: [
				{ text: 'Yes', emoji: '\u{1F44D}' }, // up to 10 answers, 55 characters each
				{ text: 'No', emoji: '\u{1F44E}' },
				{ text: 'Next week' },
			],
			duration: 24, // hours, up to 32 days (768)
			allowMultiselect: false,
			layoutType: PollLayoutType.Default,
		},
	});
}

client.on(Events.MessagePollVoteAdd, (answer, userId) => {
	// One event per answer; multiselect votes arrive as several events.
	console.log(`User ${userId} voted for answer ${answer.id} (${answer.text ?? 'uncached'})`);
});

client.on(Events.MessagePollVoteRemove, (answer, userId) => {
	console.log(`User ${userId} removed a vote from answer ${answer.id}`);
});

client.once(Events.ClientReady, async (ready) => {
	try {
		const channel = await ready.channels.fetch(channelId);
		if (channel?.type !== ChannelType.GuildText) throw new Error('DISCORD_CHANNEL_ID must be a guild text channel.');

		const announcement = await postEmbedWithImage(channel);
		await replyWithStrictMentions(channel, announcement.id, 'Great job @everyone <@&123> **bold**');
		await startDiscussionThread(channel);
		await postPoll(channel);
		console.log('Demo messages posted.');
	} catch (error) {
		// 50013 Missing Permissions and 50001 Missing Access are the usual causes here.
		console.error(error);
	}
});

await client.login(token);
