// POST /api/token logic: exchanges the code from the SDK's authorize() for an access token.
// The client secret lives only here (R1, R19). Framework-free and with an injectable fetch, so the
// tests run it without a server or network.
// Docs: https://docs.discord.com/developers/activities/how-activities-work
//       https://docs.discord.com/developers/topics/oauth2 (Authorization Code Grant)
//       https://docs.discord.com/developers/resources/application (Get Application Activity Instance)

export interface TokenConfig {
	clientId: string;
	clientSecret: string;
	/** Optional bot token: enables the check that the user is connected to the Activity instance. */
	botToken?: string;
	fetch?: typeof fetch;
	timeoutMs?: number;
}

export interface JsonResult {
	status: number;
	body: Record<string, unknown>;
}

const API = 'https://discord.com/api/v10'; // pin the API version (R15)
const TOKEN_URL = 'https://discord.com/api/oauth2/token';
// Discord asks for `DiscordBot ($url, $versionNumber)`; put your project URL here (R15).
const USER_AGENT = 'DiscordBot (https://github.com/your-name/your-activity, 1.0.0)';

/** Discord refused the code (expired, already used, from another app): the caller's problem, not an outage. */
class BadCodeError extends Error {}

const fail = (status: number, error: string): JsonResult => ({ status, body: { error } });

function isShortString(value: unknown, max: number): value is string {
	return typeof value === 'string' && value.length > 0 && value.length <= max;
}

export async function exchangeToken(input: unknown, config: TokenConfig): Promise<JsonResult> {
	const doFetch = config.fetch ?? fetch;
	const signal = () => AbortSignal.timeout(config.timeoutMs ?? 10_000);

	// Validate the request body before anything reaches Discord.
	if (typeof input !== 'object' || input === null) return fail(400, 'invalid_body');
	const { code, instance_id: instanceId } = input as { code?: unknown; instance_id?: unknown };
	if (!isShortString(code, 256)) return fail(400, 'invalid_code');
	if (instanceId !== undefined && !isShortString(instanceId, 128)) return fail(400, 'invalid_instance');
	// With a bot token configured, leaving out instance_id must not skip the check.
	if (config.botToken && instanceId === undefined) return fail(400, 'invalid_instance');

	try {
		// Form-encoded, not JSON. Codes from authorize() are exchanged without a redirect_uri.
		const res = await doFetch(TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
			body: new URLSearchParams({
				client_id: config.clientId,
				client_secret: config.clientSecret,
				grant_type: 'authorization_code',
				code,
			}),
			signal: signal(),
		});
		if (res.status === 400 || res.status === 401) throw new BadCodeError(`token exchange rejected: HTTP ${res.status}`);
		if (!res.ok) throw new Error(`token exchange failed: HTTP ${res.status}`);
		const token = (await res.json()) as { access_token?: unknown };
		if (typeof token.access_token !== 'string') throw new Error('token exchange returned no access_token');
		const accessToken = token.access_token;

		if (config.botToken && typeof instanceId === 'string') {
			// Identity comes from Discord, never from the client (it can be spoofed).
			const me = await doFetch(`${API}/users/@me`, {
				headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': USER_AGENT },
				signal: signal(),
			});
			if (!me.ok) throw new Error(`GET /users/@me failed: HTTP ${me.status}`);
			const userId = ((await me.json()) as { id: string }).id;

			const instance = await doFetch(
				`${API}/applications/${config.clientId}/activity-instances/${encodeURIComponent(instanceId)}`,
				{ headers: { Authorization: `Bot ${config.botToken}`, 'User-Agent': USER_AGENT }, signal: signal() },
			);
			if (instance.status === 404) return fail(403, 'not_in_instance'); // instance not active
			if (!instance.ok) throw new Error(`GET activity instance failed: HTTP ${instance.status}`);
			const { users } = (await instance.json()) as { users?: string[] };
			if (!users?.includes(userId)) return fail(403, 'not_in_instance');
		}

		// Only the access token goes to the browser. Keep a refresh_token server-side if you need one.
		return { status: 200, body: { access_token: accessToken } };
	} catch (error) {
		// Log the message only: never the code, tokens, the secret or request headers (R1).
		console.error('/api/token:', error instanceof Error ? error.message : 'unknown error');
		return error instanceof BadCodeError ? fail(400, 'invalid_code') : fail(502, 'exchange_failed');
	}
}
