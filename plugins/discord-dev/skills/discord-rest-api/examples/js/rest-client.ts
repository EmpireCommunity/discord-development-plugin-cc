// Standalone REST script with @discordjs/rest 2.6 and discord-api-types v10 (TypeScript, ESM).
// Shows: rate-limit events and a reject filter, typed Routes, message pagination with `before`,
// BigInt snowflake helpers, a member timeout with an audit-log reason, and error handling for
// DiscordAPIError / RateLimitError / HTTPError with token redaction.
// Inside a discord.js bot use the existing client.rest instead of creating another REST instance.
//
// Install: npm i @discordjs/rest discord-api-types   (both ship with discord.js too)
// Run:     node --env-file=.env dist/rest-client.js <channelId> [<guildId> <userId>]
//
// .env.example
//   DISCORD_TOKEN=

import process from 'node:process';
import { DiscordAPIError, HTTPError, makeURLSearchParams, RateLimitError, REST, RESTEvents } from '@discordjs/rest';
import {
	RESTJSONErrorCodes,
	Routes,
	type RESTGetAPIChannelMessagesQuery,
	type RESTGetAPIChannelMessagesResult,
	type RESTPatchAPIGuildMemberJSONBody,
	type Snowflake,
} from 'discord-api-types/v10';

const token = process.env.DISCORD_TOKEN;
if (!token) throw new Error('DISCORD_TOKEN is not set');

const rest = new REST({
	version: '10', // the default; pinned explicitly (R15)
	// Throw RateLimitError instead of silently waiting more than 30 s for one bucket.
	rejectOnRateLimit: (info) => info.timeToReset > 30_000,
	// Warn every 500 invalid responses (401/403/429) within the 10-minute Cloudflare window.
	invalidRequestWarningInterval: 500,
}).setToken(token);

rest.on(RESTEvents.RateLimited, (info) => {
	console.warn(
		`[rate limit] ${info.method.toUpperCase()} ${info.route} scope=${info.scope} global=${info.global} wait=${info.timeToReset}ms`,
	);
});
rest.on(RESTEvents.InvalidRequestWarning, ({ count, remainingTime }) => {
	console.warn(`[invalid requests] ${count} in the current window, ${Math.round(remainingTime / 1000)} s left`);
});

// --- Snowflakes: strings on the wire, BigInt for math, never Number ---------------------------

const DISCORD_EPOCH = 1_420_070_400_000n;

export function snowflakeToDate(id: Snowflake): Date {
	return new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH));
}

/** Smallest possible snowflake for a moment; usable as an `after`/`before` cursor. */
export function snowflakeFromDate(date: Date): Snowflake {
	return ((BigInt(date.getTime()) - DISCORD_EPOCH) << 22n).toString();
}

// --- Pagination: newest to oldest with `before`, stop on a short page or a time bound -----------

async function fetchMessagesSince(channelId: Snowflake, since: Date, max = 500): Promise<RESTGetAPIChannelMessagesResult> {
	const collected: RESTGetAPIChannelMessagesResult = [];
	let before: Snowflake | undefined;

	while (collected.length < max) {
		const query: RESTGetAPIChannelMessagesQuery = { limit: Math.min(100, max - collected.length) };
		if (before) query.before = before;

		const page = (await rest.get(Routes.channelMessages(channelId), {
			query: makeURLSearchParams(query),
		})) as RESTGetAPIChannelMessagesResult;

		for (const message of page) {
			if (snowflakeToDate(message.id) < since) return collected; // older than the window: done
			collected.push(message);
		}

		const oldest = page.at(-1);
		if (!oldest || page.length < (query.limit ?? 50)) break; // last page
		before = oldest.id;
	}

	return collected;
}

// --- A moderation action with an audit-log reason ------------------------------------------------

async function timeoutMember(guildId: Snowflake, userId: Snowflake, minutes: number, reason: string): Promise<void> {
	const body: RESTPatchAPIGuildMemberJSONBody = {
		// Up to 28 days in the future.
		communication_disabled_until: new Date(Date.now() + minutes * 60_000).toISOString(),
	};
	// `reason` is sent as the X-Audit-Log-Reason header, URL-encoded by the library (1-512 chars).
	await rest.patch(Routes.guildMember(guildId, userId), { body, reason });
}

// --- Error handling: branch on the JSON code, keep tokens out of logs ----------------------------

/** Webhook and interaction routes carry a token in the path; never log it. */
function redact(url: string): string {
	return url.replace(/\/(webhooks|interactions)\/(\d+)\/[^/?]+/g, '/$1/$2/[token]');
}

function describeError(error: unknown): string {
	if (error instanceof DiscordAPIError) {
		switch (error.code) {
			case RESTJSONErrorCodes.MissingPermissions:
				return 'Missing permissions (50013): grant Moderate Members and move the bot role above the target.';
			case RESTJSONErrorCodes.MissingAccess:
				return 'Missing access (50001): the bot cannot see that channel or guild.';
			case RESTJSONErrorCodes.UnknownChannel:
			case RESTJSONErrorCodes.UnknownMember:
				return `Not found (${error.code}): the channel or member no longer exists.`;
			case RESTJSONErrorCodes.InvalidFormBodyOrContentType:
				// error.message already contains the flattened `errors` tree (path: message lines).
				return `Invalid form body (50035):\n${error.message}`;
			default:
				return `Discord API error ${error.code} (HTTP ${error.status}) on ${error.method.toUpperCase()} ${redact(error.url)}: ${error.message}`;
		}
	}

	if (error instanceof RateLimitError) {
		return `Gave up on a rate limit: ${error.route} (scope ${error.scope}), retry in ${Math.ceil(error.retryAfter / 1000)} s.`;
	}

	if (error instanceof HTTPError) {
		return `Discord returned HTTP ${error.status} on ${error.method.toUpperCase()} ${redact(error.url)} after retries.`;
	}

	return error instanceof Error ? error.message : String(error);
}

// --- Main ----------------------------------------------------------------------------------------

const [channelId, guildId, userId] = process.argv.slice(2);
if (!channelId) {
	console.error('Usage: node rest-client.js <channelId> [<guildId> <userId>]');
	process.exit(1);
}

try {
	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const messages = await fetchMessagesSince(channelId, since);
	console.log(`${messages.length} messages in the last 24 h (cursor for that time: ${snowflakeFromDate(since)})`);

	if (guildId && userId) {
		await timeoutMember(guildId, userId, 10, 'Automated check: message flood');
		console.log('Member timed out for 10 minutes.');
	}
} catch (error) {
	console.error(describeError(error));
	process.exitCode = 1;
}
