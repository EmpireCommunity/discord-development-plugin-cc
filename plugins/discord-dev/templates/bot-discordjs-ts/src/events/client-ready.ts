import { Events } from 'discord.js';
import { commands, components, contextMenus, modals, type Event } from '../structures.ts';

export default {
	name: Events.ClientReady, // 'clientReady'; the old 'ready' event is deprecated since discord.js 14.22.
	once: true,
	execute(client) {
		// client is Client<true> here, so client.user is not null.
		console.log(
			`Ready as ${client.user.tag} in ${client.guilds.cache.size} guild(s); ${commands.size} slash and ${contextMenus.size} context menu command(s), ` +
				`${components.size} component and ${modals.size} modal handler(s).`,
		);
	},
} satisfies Event<Events.ClientReady>;
