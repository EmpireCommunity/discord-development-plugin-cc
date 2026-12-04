import { Events } from 'discord.js';
import { commands, type Event } from '../structures.js';

export default {
	name: Events.ClientReady, // 'clientReady'; the old 'ready' event is deprecated in v14.
	once: true,
	execute(client) {
		// client is Client<true>, so client.user is non-null here.
		console.log(`Ready as ${client.user.tag} in ${client.guilds.cache.size} guild(s), ${commands.size} command(s) loaded.`);
	},
} satisfies Event<Events.ClientReady>;
