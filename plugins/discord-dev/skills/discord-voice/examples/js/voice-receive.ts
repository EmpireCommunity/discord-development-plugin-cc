// Receiving voice with @discordjs/voice 0.19.x (TypeScript, ESM): a talk-time counter.
// The bot announces itself, joins undeafened, subscribes to each speaker until 1 s of
// silence, and counts 20 ms Opus frames. It stores no audio; /unlisten reports and clears
// the counts.
//
// Policy: receiving audio is processing users' voice data. Announce it in the channel,
// get consent before recording or transcribing, keep only what the feature needs, and
// cover it in your privacy policy (see discord-security-compliance).
//
// Assumes /listen and /unlisten chat commands are deployed (see discord-interactions).
//
// .env.example
//   DISCORD_TOKEN=

import {
	EndBehaviorType,
	VoiceConnectionStatus,
	entersState,
	getVoiceConnection,
	joinVoiceChannel,
	type VoiceConnection,
} from '@discordjs/voice';
import { Client, Events, GatewayIntentBits, MessageFlags, PermissionFlagsBits, userMention } from 'discord.js';

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });

const FRAME_MS = 20; // Discord sends 20 ms Opus frames
const talkTime = new Map<string, Map<string, number>>(); // guildId -> userId -> ms

function startCounting(connection: VoiceConnection, guildId: string) {
	const counts = new Map<string, number>();
	talkTime.set(guildId, counts);
	const { receiver } = connection;

	receiver.speaking.on('start', (userId) => {
		if (receiver.subscriptions.has(userId)) return; // already streaming this user
		// One Readable of Opus packets per user; it ends after 1 s of silence.
		// With DAVE, the library decrypts end-to-end encrypted frames before they reach this stream.
		const stream = receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: 1_000 } });
		let frames = 0;
		stream.on('data', () => frames++);
		stream.once('end', () => counts.set(userId, (counts.get(userId) ?? 0) + frames * FRAME_MS));
		stream.on('error', (error) => console.error(`[receive ${userId}]`, error.message));
		// To get PCM, pipe through an Opus decoder (for example prism-media's opus.Decoder with
		// rate 48000, channels 2, frameSize 960). Only do that with the users' consent.
	});

	connection.on(VoiceConnectionStatus.Disconnected, async () => {
		try {
			await Promise.race([
				entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
				entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
			]);
		} catch {
			connection.destroy();
		}
	});
	connection.on(VoiceConnectionStatus.Destroyed, () => talkTime.delete(guildId));
	connection.on('error', (error) => console.error(`[voice ${guildId}]`, error));
}

client.on(Events.InteractionCreate, async (interaction) => {
	if (!interaction.isChatInputCommand() || !interaction.inCachedGuild()) return;
	const guildId = interaction.guildId;

	if (interaction.commandName === 'unlisten') {
		const counts = talkTime.get(guildId);
		const lines = [...(counts ?? new Map<string, number>())]
			.sort((a, b) => b[1] - a[1])
			.map(([userId, ms]) => `${userMention(userId)}: ${(ms / 1000).toFixed(1)} s`);
		getVoiceConnection(guildId)?.destroy(); // also clears the counts
		await interaction.reply({
			content: ['Stopped listening.', ...lines].join('\n'),
			allowedMentions: { parse: [] },
		});
		return;
	}
	if (interaction.commandName !== 'listen') return;

	const channel = interaction.member.voice.channel;
	const me = interaction.guild.members.me;
	if (!channel || !me) {
		await interaction.reply({ content: 'Join a voice channel first.', flags: MessageFlags.Ephemeral });
		return;
	}
	if (!channel.permissionsFor(me).has(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.Connect) || !channel.joinable) {
		await interaction.reply({ content: 'I cannot join that channel.', flags: MessageFlags.Ephemeral });
		return;
	}
	if (getVoiceConnection(guildId)) {
		await interaction.reply({ content: 'Already listening in this server.', flags: MessageFlags.Ephemeral });
		return;
	}

	// Announce before any audio is received.
	await interaction.reply(
		`Joining ${channel.toString()} to count talk time only. Nothing is recorded. Use /unlisten to stop.`,
	);

	const connection = joinVoiceChannel({
		channelId: channel.id,
		guildId,
		adapterCreator: interaction.guild.voiceAdapterCreator,
		selfDeaf: false, // a deafened bot receives no audio
		selfMute: true,
	});

	try {
		await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
	} catch {
		connection.destroy();
		console.error('[voice] connect timeout: check UDP egress and generateDependencyReport()');
		await interaction.editReply('Could not connect to voice. Try again later.');
		return;
	}
	startCounting(connection, guildId);
});

await client.login(process.env.DISCORD_TOKEN);
