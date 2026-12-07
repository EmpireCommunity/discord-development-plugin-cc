// Backend helpers for a Discord Social SDK game (Node 18+, ESM, no dependencies).
// The game client never sees the bot token or client secret: it calls YOUR backend,
// which calls Discord and returns only user access tokens.
//
// .env.example
//   DISCORD_APPLICATION_ID=
//   DISCORD_CLIENT_SECRET=
//   DISCORD_TOKEN=
//
// Docs: https://docs.discord.com/developers/discord-social-sdk/development-guides/provisional-accounts/bot-token-endpoint
//       https://docs.discord.com/developers/discord-social-sdk/development-guides/provisional-accounts/merging-accounts
//       https://docs.discord.com/developers/discord-social-sdk/development-guides/provisional-accounts/unmerging-accounts
//       https://docs.discord.com/developers/discord-social-sdk/development-guides/account-linking-with-discord

const API = 'https://discord.com/api/v10';

function env(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`Missing environment variable ${name}`);
	return value;
}

export interface TokenResponse {
	access_token: string;
	token_type: string;
	expires_in: number;
	scope: string;
	refresh_token?: string;
	id_token?: string;
}

export class DiscordApiError extends Error {
	constructor(
		readonly status: number,
		readonly code: number | string | undefined,
		readonly body: unknown,
	) {
		super(`Discord API ${status}${code === undefined ? '' : ` (code ${code})`}`);
	}
}

async function send(path: string, init: RequestInit): Promise<Response> {
	const res = await fetch(`${API}${path}`, init);
	if (!res.ok) {
		const body: unknown = await res.json().catch(() => undefined);
		const code =
			typeof body === 'object' && body !== null
				? ((body as { code?: number; error?: string }).code ?? (body as { error?: string }).error)
				: undefined;
		throw new DiscordApiError(res.status, code, body);
	}
	return res;
}

const botHeaders = () => ({
	Authorization: `Bot ${env('DISCORD_TOKEN')}`,
	'Content-Type': 'application/json',
});

const basicAuth = () =>
	`Basic ${Buffer.from(`${env('DISCORD_APPLICATION_ID')}:${env('DISCORD_CLIENT_SECRET')}`).toString('base64')}`;

async function oauthForm(path: string, fields: Record<string, string>): Promise<Response> {
	return send(path, {
		method: 'POST',
		headers: { Authorization: basicAuth(), 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(fields),
	});
}

/** Create or fetch the provisional account for a game account (Bot Token Endpoint). */
export async function getProvisionalToken(externalUserId: string, preferredGlobalName?: string): Promise<TokenResponse> {
	const res = await send('/partner-sdk/token/bot', {
		method: 'POST',
		headers: botHeaders(),
		body: JSON.stringify({ external_user_id: externalUserId, preferred_global_name: preferredGlobalName }),
	});
	return (await res.json()) as TokenResponse;
}

/** True when the identity is already merged into a full Discord account: send the player through OAuth2. */
export const needsOAuth2 = (err: unknown): boolean => err instanceof DiscordApiError && err.code === 530010;

export interface CodeExchange {
	code: string;
	redirectUri: string;
	codeVerifier: string;
	/** Provisional access token from getProvisionalToken, to merge that account while linking. */
	mergeProvisionalToken?: string;
}

/** Exchange the code from Client::Authorize. With mergeProvisionalToken, Discord merges the provisional account. */
export async function exchangeCode(input: CodeExchange): Promise<TokenResponse> {
	const fields: Record<string, string> = {
		grant_type: 'authorization_code',
		code: input.code,
		redirect_uri: input.redirectUri,
		code_verifier: input.codeVerifier,
	};
	if (input.mergeProvisionalToken) {
		fields.external_auth_type = 'DISCORD_BOT_ISSUED_ACCESS_TOKEN';
		fields.external_auth_token = input.mergeProvisionalToken;
	}
	return (await (await oauthForm('/oauth2/token', fields)).json()) as TokenResponse;
}

/** Refresh a full Discord account token. A 400 invalid_grant means the authorization is gone. */
export async function refreshToken(refresh: string): Promise<TokenResponse> {
	const res = await oauthForm('/oauth2/token', { grant_type: 'refresh_token', refresh_token: refresh });
	return (await res.json()) as TokenResponse;
}

/** Revoke on unlink. Revoking one token invalidates all of the app's tokens for that user. */
export async function revokeToken(token: string, hint: 'access_token' | 'refresh_token' = 'refresh_token'): Promise<void> {
	await oauthForm('/oauth2/token/revoke', { token, token_type_hint: hint });
}

/** Unmerge a bot-issued identity back into a new provisional account (new user ID). */
export async function unmergeBotIdentity(externalUserId: string): Promise<void> {
	await send('/partner-sdk/provisional-accounts/unmerge/bot', {
		method: 'POST',
		headers: botHeaders(),
		body: JSON.stringify({ external_user_id: externalUserId }),
	});
}

/** Typical launch flow for a player signed in with the game's own account system. */
export async function tokenForPlayer(gameAccountId: string, displayName: string, storedRefresh?: string) {
	if (storedRefresh) {
		try {
			// Persist the returned access_token and refresh_token, replacing the stored ones.
			return { kind: 'linked' as const, token: await refreshToken(storedRefresh) };
		} catch (err) {
			if (!(err instanceof DiscordApiError && err.status === 400 && err.code === 'invalid_grant')) throw err;
			// invalid_grant: drop stored Discord tokens and fall through to the provisional flow.
		}
	}
	try {
		return { kind: 'provisional' as const, token: await getProvisionalToken(gameAccountId, displayName) };
	} catch (err) {
		if (needsOAuth2(err)) return { kind: 'needs-oauth2' as const };
		throw err;
	}
}
