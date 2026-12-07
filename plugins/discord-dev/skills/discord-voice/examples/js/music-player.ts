// Voice playback with discord.js 14.28 + @discordjs/voice 0.19.x (TypeScript, ESM).
// /join, /play <file> (replaces the current track; add a queue in the Idle handler),
// /volume <percent>, /stop, /leave, one AudioPlayer per guild, the disconnect/reconnect
// recipe, Stage unsuppression, and auto-leave when the channel empties.
//
// Install: npm install discord.js @discordjs/voice @discordjs/opus   (or opusscript)
// Also needs FFmpeg on PATH (or: npm install ffmpeg-static). @snazzah/davey (DAVE E2EE)
// ships with @discordjs/voice 0.19.1+. Node >= 22.12 for @discordjs/voice 0.19.x.
// Debug a broken install with: node -e "import('@discordjs/voice').then(v => console.log(v.generateDependencyReport()))"
//
// Assumes these chat commands are deployed (see discord-interactions):
//   /join, /play file:<string>, /volume percent:<integer 0-200>, /stop, /leave
//
// .env.example
//   DISCORD_TOKEN=
//   AUDIO_DIR=./audio

import { once } from 'node:events';
import { createReadStream, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import {
	AudioPlayerStatus,
	NoSubscriberBehavior,
	VoiceConnectionDisconnectReason,
	VoiceConnectionStatus,
	createAudioPlayer,
	createAudioResource,
	demuxProbe,
	entersState,
	getVoiceConnection,
	joinVoiceChannel,
	type AudioPlayer,
	type AudioResource,
	type VoiceConnection,
} from '@discordjs/voice';
import {
	ChannelType,
	Client,
	Events,
	GatewayIntentBits,
	MessageFlags,
	PermissionFlagsBits,
	type ChatInputCommandInteraction,
	type VoiceBasedChannel,
} from 'discord.js';

// GuildVoiceStates is required: without it the library never sees the voice state and
// server updates it needs to connect, and member.voice is always empty.
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });

const AUDIO_DIR = resolve(process.env.AUDIO_DIR ?? './audio');
const players = new Map<string, AudioPlayer>(); // guildId -> player
const NO_RECONNECT = new Set([4014, 4021, 4022]); // kicked/deleted, rate limited, call terminated

function getPlayer(guildId: string): AudioPlayer {
	let player = players.get(guildId);
	if (player) return player;
	// Pause (not Stop) while no connection is subscribed, for example during a reconnect.
	player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
	player.on('error', (error) => {
		// Stream errors (missing FFmpeg, bad file) land here; without a listener they crash the process.
		console.error(`[voice ${guildId}] player error on ${String(error.resource.metadata)}:`, error.message);
	});
	player.on(AudioPlayerStatus.Idle, () => {
		// Track finished: start the next queued item here.
	});
	players.set(guildId, player);
	return player;
}

function watchConnection(connection: VoiceConnection, guildId: string) {
	connection.on(VoiceConnectionStatus.Disconnected, async (_oldState, newState) => {
		// 0.19.2 auto-rejoins on 4021/4022; Discord says not to reconnect on them, so stop here.
		if (newState.reason === VoiceConnectionDisconnectReason.WebSocketClose && NO_RECONNECT.has(newState.closeCode)) {
			// 4014 can also mean "moved": give the library 5 s to start a new connection first.
			if (newState.closeCode !== 4014) {
				connection.destroy();
				return;
			}
		}
		if (connection.rejoinAttempts > 5) {
			connection.destroy();
			return;
		}
		try {
			// Moved to another channel or a voice server change: the library reconnects by itself,
			// so it reaches Signalling or Connecting quickly.
			await Promise.race([
				entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
				entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
			]);
		} catch {
			// Kicked from the channel or the channel was deleted: give up cleanly.
			connection.destroy();
		}
	});
	connection.on(VoiceConnectionStatus.Destroyed, () => {
		players.get(guildId)?.stop(true);
		players.delete(guildId);
	});
	connection.on('error', (error) => console.error(`[voice ${guildId}] connection error:`, error));
}

function canUseChannel(channel: VoiceBasedChannel): string | null {
	const me = channel.guild.members.me;
	if (!me) return 'I am not in this server.';
	const perms = channel.permissionsFor(me);
	if (!perms.has(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.Connect)) return 'I need View Channel and Connect there.';
	if (!channel.joinable) return 'That channel is full or I cannot join it.';
	if (channel.type === ChannelType.GuildVoice && !perms.has(PermissionFlagsBits.Speak)) return 'I need Speak there.';
	if (channel.type === ChannelType.GuildStageVoice && !perms.has(PermissionFlagsBits.MuteMembers)) {
		return 'On a Stage I need Mute Members to become a speaker.';
	}
	return null;
}

async function ensureConnection(interaction: ChatInputCommandInteraction<'cached'>): Promise<VoiceConnection | null> {
	const channel = interaction.member.voice.channel;
	if (!channel) {
		await interaction.editReply('Join a voice channel first.');
		return null;
	}
	const problem = canUseChannel(channel);
	if (problem) {
		await interaction.editReply(problem);
		return null;
	}

	const existing = getVoiceConnection(channel.guild.id);
	if (existing && existing.joinConfig.channelId === channel.id) return existing;

	const connection = joinVoiceChannel({
		channelId: channel.id,
		guildId: channel.guild.id,
		adapterCreator: channel.guild.voiceAdapterCreator,
		selfDeaf: true, // a playback bot does not need to hear anyone
	});
	if (!existing) watchConnection(connection, channel.guild.id);

	try {
		// The handshake (Gateway -> voice WebSocket -> UDP -> DAVE) can take a few seconds.
		await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
	} catch {
		connection.destroy();
		console.error('[voice] connect timeout: check UDP egress and generateDependencyReport()');
		await interaction.editReply('Could not connect to voice. Try again later.');
		return null;
	}
	if (channel.type === ChannelType.GuildStageVoice) {
		// Bots join Stages as suppressed audience members; unsuppress to be heard.
		await channel.guild.members.me?.voice.setSuppressed(false);
	}
	connection.subscribe(getPlayer(channel.guild.id));
	return connection;
}

async function loadTrack(name: string): Promise<AudioResource<string> | null> {
	// Only play regular files directly inside AUDIO_DIR: never hand user input to FFmpeg as a path or URL.
	const file = join(AUDIO_DIR, basename(name));
	if (dirname(file) !== AUDIO_DIR || !statSync(file, { throwIfNoEntry: false })?.isFile()) return null;
	const title = basename(file);

	if (['.ogg', '.opus', '.webm'].includes(extname(file).toLowerCase())) {
		// Ogg/WebM Opus is only demuxed: no FFmpeg, no re-encode (cheapest path).
		// inlineVolume would force decode + re-encode, so these files play at fixed volume.
		const input = createReadStream(file);
		try {
			const { stream, type } = await demuxProbe(input);
			return createAudioResource(stream, { inputType: type, metadata: title });
		} catch (error) {
			input.destroy();
			throw error;
		}
	}
	// Anything else (mp3, wav, flac, ...) goes through FFmpeg, then the Opus encoder.
	return createAudioResource(file, { metadata: title, inlineVolume: true });
}

client.on(Events.InteractionCreate, async (interaction) => {
	if (!interaction.isChatInputCommand() || !interaction.inCachedGuild()) return;
	const guildId = interaction.guildId;

	try {
		switch (interaction.commandName) {
			case 'join': {
				await interaction.deferReply({ flags: MessageFlags.Ephemeral });
				if (await ensureConnection(interaction)) await interaction.editReply('Joined.');
				return;
			}
			case 'play': {
				await interaction.deferReply();
				const connection = await ensureConnection(interaction);
				if (!connection) return;
				const resource = await loadTrack(interaction.options.getString('file', true));
				if (!resource) {
					await interaction.editReply('No such file.');
					return;
				}
				resource.volume?.setVolume(0.5); // only FFmpeg-path resources have a volume transformer
				const player = getPlayer(guildId);
				player.play(resource);
				// Fail fast if the stream errors instead of waiting for the full timeout.
				await Promise.race([
					entersState(player, AudioPlayerStatus.Playing, 10_000),
					once(player, 'error').then(([error]) => Promise.reject(error)),
				]);
				await interaction.editReply({ content: `Now playing: ${resource.metadata}`, allowedMentions: { parse: [] } });
				return;
			}
			case 'volume': {
				const state = players.get(guildId)?.state;
				const percent = interaction.options.getInteger('percent', true);
				if (state?.status !== AudioPlayerStatus.Playing || !state.resource.volume) {
					await interaction.reply({ content: 'Nothing with adjustable volume is playing.', flags: MessageFlags.Ephemeral });
					return;
				}
				state.resource.volume.setVolume(Math.min(Math.max(percent, 0), 200) / 100);
				await interaction.reply(`Volume set to ${percent}%.`);
				return;
			}
			case 'stop': {
				players.get(guildId)?.stop();
				await interaction.reply('Stopped.');
				return;
			}
			case 'leave': {
				getVoiceConnection(guildId)?.destroy(); // destroy() also leaves the channel
				await interaction.reply('Left the voice channel.');
				return;
			}
		}
	} catch (error) {
		console.error(error);
		const content = 'Something went wrong with voice.';
		if (interaction.deferred || interaction.replied) await interaction.editReply(content).catch(() => {});
		else await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
	}
});

// Leave when the bot is alone in its channel (saves bandwidth and CPU).
client.on(Events.VoiceStateUpdate, (oldState) => {
	const connection = getVoiceConnection(oldState.guild.id);
	const channel = oldState.channel;
	if (!connection || !channel || channel.id !== connection.joinConfig.channelId) return;
	if (channel.members.filter((m) => !m.user.bot).size === 0) connection.destroy();
});

// Process managers and containers send SIGTERM; terminals send SIGINT.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.once(signal, () => {
		for (const guild of client.guilds.cache.values()) getVoiceConnection(guild.id)?.destroy();
		void client.destroy().then(() => process.exit(0));
	});
}

await client.login(process.env.DISCORD_TOKEN);
