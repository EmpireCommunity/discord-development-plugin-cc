// Game Stats Widget sync from a game backend (discord.js 14.28 REST client, ESM).
// Run it after a player links Discord and when a session ends. Backend only.
//
// .env.example
//   DISCORD_TOKEN=
//   DISCORD_APPLICATION_ID=
//
// Docs: https://docs.discord.com/developers/resources/application-identity-profile
//       https://docs.discord.com/developers/social-layer/game-stats-widgets/sending-game-data
//       https://docs.discord.com/developers/social-layer/game-stats-widgets/best-practices

import { DiscordAPIError, REST } from 'discord.js';

interface Media {
	url: string; // must be reachable from the public internet
}

interface PrimaryProfileData {
	season?: string;
	rank_name?: string;
	rank_image?: Media;
	highest_rank?: string;
	highest_rank_image?: Media;
	featured_played_character?: string;
	featured_played_character_image?: Media;
	playtime_hours?: number;
	total_wins?: number;
	current_period_wins?: number;
	total_games?: number;
	current_period_games?: number;
	total_kills?: number;
	current_period_kills?: number;
	total_assists?: number;
	current_period_assists?: number;
	total_deaths?: number;
	current_period_deaths?: number;
}

type DynamicField =
	| { type: 1; name: string; value: string }
	| { type: 2; name: string; value: number }
	| { type: 3; name: string; value: Media };

export interface ProfileData {
	primary?: PrimaryProfileData;
	dynamic?: DynamicField[]; // max 30
}

export interface PlayerStats {
	discordUserId: string;
	/** Stable account-level ID from your own system. Never a display name or character ID. */
	gameAccountId: string;
	username?: string;
	data: ProfileData;
}

const token = process.env.DISCORD_TOKEN;
const applicationId = process.env.DISCORD_APPLICATION_ID;
if (!token || !applicationId) throw new Error('Set DISCORD_TOKEN and DISCORD_APPLICATION_ID');

// The REST client queues requests and honors 429 retry_after for you.
const rest = new REST({ version: '10' }).setToken(token);

const profileRoute = (userId: string, accountId: string) =>
	`/applications/${applicationId}/users/${userId}/identities/${encodeURIComponent(accountId)}/profile` as const;

/**
 * Write the full stats object. `data` replaces everything stored before, so always send
 * every field the widget uses. Returns 201 on the first write and 204 afterwards.
 */
export async function syncPlayerStats(stats: PlayerStats): Promise<void> {
	const body = { username: stats.username, data: stats.data };
	if (Buffer.byteLength(JSON.stringify(stats.data)) > 10_000) {
		throw new Error('Serialized data must stay under 10 KB'); // conservative check
	}
	try {
		await rest.patch(profileRoute(stats.discordUserId, stats.gameAccountId), { body });
	} catch (error) {
		if (error instanceof DiscordAPIError && error.status === 400 && /application identity|does not match/i.test(error.message)) {
			// Identity conflict: the account ID changed or an old link was never revoked.
			// Verify ownership on your server, then run the cleanup in references/game-stats-widgets.md.
			throw new Error(`Identity conflict for ${stats.discordUserId}: ${error.message}`, { cause: error });
		}
		if (error instanceof DiscordAPIError && error.status === 403) {
			// Documented as "application not authorized for game stats": finish the claim, Social SDK terms
			// and widget setup. Every identity endpoint also needs the player's application_identities.write grant.
			throw new Error('Game stats not authorized for this app or player', { cause: error });
		}
		throw error;
	}
}

/** Read back what Discord stored (useful in support tooling). */
export async function readPlayerStats(discordUserId: string, gameAccountId: string): Promise<unknown> {
	return rest.get(profileRoute(discordUserId, gameAccountId));
}

// Example: after a match ends. `data` replaces everything stored, so real code must send
// every field the widget uses, not just the ones that changed.
export async function onMatchEnd(discordUserId: string, gameAccountId: string): Promise<void> {
	await syncPlayerStats({
		discordUserId,
		gameAccountId,
		username: 'PlayerOne',
		data: {
			primary: {
				season: 'Season 3',
				rank_name: 'Gold',
				rank_image: { url: 'https://cdn.example.com/ranks/gold.png' },
				total_wins: 120,
				playtime_hours: 69.5,
			},
			dynamic: [{ type: 2, name: 'dungeons_cleared', value: 42 }],
		},
	});
}
