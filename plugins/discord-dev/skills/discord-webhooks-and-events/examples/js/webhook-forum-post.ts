// Incoming webhook with discord.js 14.28 (TypeScript, ESM), no bot and no Gateway.
// Creates a forum post (thread_name) with an embed, replies inside the new thread (thread_id),
// edits the reply, and shows the same call with plain fetch for scripts without discord.js.
// The webhook must belong to a forum or media channel for thread_name to work.
//
// .env.example
//   DISCORD_WEBHOOK_URL=
//   DISCORD_FORUM_TAG_ID=

import { DiscordAPIError, EmbedBuilder, RESTJSONErrorCodes, WebhookClient, type APIMessage } from 'discord.js';

function requireEnv(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`Set ${name}.`);
	return value;
}

// The URL contains the webhook token: it is a secret, keep it in the environment only.
const webhookUrl = requireEnv('DISCORD_WEBHOOK_URL');

// Strict default for every message sent by this client: nothing pings, even if the text
// contains @everyone or a role mention coming from an external system.
const webhook = new WebhookClient({ url: webhookUrl }, { allowedMentions: { parse: [] } });

async function postBuildReport(): Promise<string> {
	const embed = new EmbedBuilder()
		.setTitle('Build #1042 passed')
		.setDescription('All 318 tests green on `main`.')
		.setColor(0x57f287)
		.setTimestamp(new Date());

	// discord.js always executes with ?wait=true, so `send` resolves to the created message
	// (an APIMessage for WebhookClient) or rejects with the API error.
	const starter: APIMessage = await webhook.send({
		threadName: 'Build #1042', // creates a new post in the forum/media channel
		appliedTags: process.env.DISCORD_FORUM_TAG_ID ? [process.env.DISCORD_FORUM_TAG_ID] : undefined,
		username: 'CI', // per-message overrides; the webhook's defaults stay unchanged
		embeds: [embed],
		allowedMentions: { parse: [] }, // per-message value wins over the client default
	});

	// The created message lives in the new thread, so its channel_id is the thread id.
	const threadId = starter.channel_id;

	const reply = await webhook.send({
		threadId, // adds ?thread_id=...; an archived thread is unarchived automatically
		content: 'Artifacts uploaded. @everyone in this text pings nobody because parse is empty.',
	});

	await webhook.editMessage(reply.id, { threadId, content: 'Artifacts uploaded and verified.' });
	return threadId;
}

// Same Execute Webhook call without discord.js (CI scripts, edge functions).
// A forum/media webhook needs thread_id (reply) or thread_name (new post), else 400 / 220001.
async function executeWithFetch(threadId: string): Promise<APIMessage> {
	const url = new URL(webhookUrl);
	url.searchParams.set('wait', 'true'); // return the message instead of 204 No Content
	url.searchParams.set('thread_id', threadId);

	const res = await fetch(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ content: 'Deploy finished.', allowed_mentions: { parse: [] } }),
	});

	if (res.status === 404) {
		// Deleted webhook (10015): stop using this URL (repeated 404s get you restricted).
		throw new Error('Webhook no longer exists; remove it from configuration.');
	}
	if (res.status === 401) {
		// Wrong or truncated token (50027). Do not retry: invalid requests count toward an IP ban.
		throw new Error('Webhook token rejected; re-copy the full URL.');
	}
	if (res.status === 429) {
		const body = (await res.json()) as { retry_after: number };
		throw new Error(`Rate limited; retry after ${body.retry_after}s.`);
	}
	if (!res.ok) throw new Error(`Execute Webhook failed with ${res.status}: ${await res.text()}`);
	return (await res.json()) as APIMessage;
}

try {
	const threadId = await postBuildReport();
	await executeWithFetch(threadId);
} catch (error) {
	if (error instanceof DiscordAPIError) {
		if (error.code === RESTJSONErrorCodes.UnknownWebhook) {
			console.error('Webhook was deleted (10015). Ask for a new URL; never retry in a loop.');
		} else if (error.code === RESTJSONErrorCodes.WebhooksPostedToForumChannelsMustHaveAThreadNameOrThreadId) {
			console.error('Forum/media webhooks need threadName or threadId (220001).');
		} else if (error.code === RESTJSONErrorCodes.WebhooksCanOnlyCreateThreadsInForumChannels) {
			console.error('thread_name only works for forum or media channel webhooks (220003).');
		} else {
			console.error(`Discord API error ${error.code}: ${error.message}`);
		}
	} else {
		// Never print the webhook URL: it is the credential.
		console.error(error instanceof Error ? error.message : error);
	}
	process.exitCode = 1;
} finally {
	webhook.destroy();
}
