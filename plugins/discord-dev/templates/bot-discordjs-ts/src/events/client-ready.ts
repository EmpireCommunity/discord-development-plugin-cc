import { Events } from 'discord.js';
import { commands, components, type Event } from '../structures.ts';

export default {
	name: Events.ClientReady, // 'clientReady'; the old 'ready' event is deprecated since discord.js 14.22.
	once: true,
	execute(client) {
		// client is Client<true> here, so client.user is not null.
		console.log(
			`Ready as ${client.user.tag} in ${client.guilds.cache.size} guild(s); ${commands.size} command(s), ${components.size} component handler(s).`,
		);
	},
} satisfies Event<Events.ClientReady>;
