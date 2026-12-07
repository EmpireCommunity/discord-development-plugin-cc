// OAuth2 authorization code grant with state + PKCE, on plain node:http (no framework), Node 20+.
// - GET /login        -> "Sign in with Discord" (scope identify)
// - GET /linked-role  -> Linked Roles verification (scopes identify role_connections.write)
// - GET <path of DISCORD_REDIRECT_URI> -> checks error, state and iss, exchanges the code server-side,
//                        reads /users/@me and, if granted, writes the Linked Roles connection
// unlink() refreshes the token if needed, deletes the role connection and revokes the authorization;
// call it from your own authenticated account page (never expose it unauthenticated).
// Set /linked-role as the app's "Linked Roles Verification URL" and register DISCORD_REDIRECT_URI
// exactly (trailing slash included) under OAuth2 -> Redirects in the Developer Portal.
// Register the metadata schema first: examples/js/register-role-metadata.ts.
//
// .env.example
//   DISCORD_APPLICATION_ID=
//   DISCORD_CLIENT_SECRET=
//   DISCORD_REDIRECT_URI=
//   PORT=3000

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type {
	APIUser,
	RESTPostOAuth2AccessTokenResult,
	RESTPutAPICurrentUserApplicationRoleConnectionJSONBody,
} from 'discord.js'; // type-only: discord.js re-exports discord-api-types/v10

function requireEnv(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`Missing environment variable ${name}`);
	return value;
}

const CLIENT_ID = requireEnv('DISCORD_APPLICATION_ID');
const CLIENT_SECRET = requireEnv('DISCORD_CLIENT_SECRET'); // server-side only, never sent to the browser
const REDIRECT_URI = requireEnv('DISCORD_REDIRECT_URI'); // e.g. https://example.com/auth/discord/callback
const CALLBACK_PATH = new URL(REDIRECT_URI).pathname;
const PORT = Number(process.env.PORT ?? 3000);
const SECURE = REDIRECT_URI.startsWith('https://');
// __Host- cookies must be Secure, Path=/ and host-only; plain name for http://localhost development.
const COOKIE = SECURE ? '__Host-oauth_sid' : 'oauth_sid';

const API = 'https://discord.com/api/v10';
const AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';
const ISSUER = 'https://discord.com';
// Request only what each flow uses (R3).
const ROUTE_SCOPES: Record<string, string[]> = {
	'/login': ['identify'],
	'/linked-role': ['identify', 'role_connections.write'],
};
// Responses on the callback URL carry the code: never cache them or leak the URL as a referrer.
const NO_STORE = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const MAX_PENDING = 10_000; // unauthenticated /login creates entries: cap them (and rate-limit in production)

// Pending logins: session ID -> state + PKCE verifier. Use a shared store (Redis, DB) with several instances.
const pending = new Map<string, { state: string; verifier: string; expires: number }>();
// Linked users: Discord user ID -> tokens. Demo only: persist encrypted in production, never log.
interface StoredTokens {
	accessToken: string;
	refreshToken: string;
	expiresAt: number;
}
const linked = new Map<string, StoredTokens>();

const b64url = (buf: Buffer) => buf.toString('base64url');
// Client authentication in the form body (client_secret_post); HTTP Basic works too. Server-side only.
const clientAuth = { client_id: CLIENT_ID, client_secret: CLIENT_SECRET };

function cookies(req: IncomingMessage): Record<string, string> {
	const out: Record<string, string> = {};
	for (const part of (req.headers.cookie ?? '').split(';')) {
		const [k, ...v] = part.trim().split('=');
		if (!k) continue;
		try {
			out[k] = decodeURIComponent(v.join('='));
		} catch {
			// malformed cookie: ignore it
		}
	}
	return out;
}

function safeEqual(a: string, b: string): boolean {
	const x = Buffer.from(a);
	const y = Buffer.from(b);
	return x.length === y.length && timingSafeEqual(x, y);
}

function escapeHtml(s: string): string {
	return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function send(res: ServerResponse, status: number, body: string, headers: Record<string, string | string[]> = {}) {
	res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
	res.end(body);
}

function startLogin(res: ServerResponse, scopes: string[]) {
	if (pending.size >= MAX_PENDING) return send(res, 503, 'Too many sign-ins in progress. Try again shortly.');
	const sid = b64url(randomBytes(32));
	const state = b64url(randomBytes(32));
	const verifier = b64url(randomBytes(32)); // PKCE code_verifier (43 chars)
	const challenge = b64url(createHash('sha256').update(verifier).digest());
	pending.set(sid, { state, verifier, expires: Date.now() + 10 * 60_000 });

	const url = new URL(AUTHORIZE_URL);
	url.search = new URLSearchParams({
		response_type: 'code',
		client_id: CLIENT_ID,
		scope: scopes.join(' '),
		redirect_uri: REDIRECT_URI,
		state,
		code_challenge: challenge,
		code_challenge_method: 'S256',
	}).toString();

	const cookie = `${COOKIE}=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600${SECURE ? '; Secure' : ''}`;
	res.writeHead(302, { Location: url.toString(), 'Set-Cookie': cookie });
	res.end();
}

async function tokenRequest(form: Record<string, string>): Promise<Response> {
	return fetch(`${API}/oauth2/token`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, // JSON is rejected
		body: new URLSearchParams({ ...form, ...clientAuth }),
	});
}

function store(userId: string, result: RESTPostOAuth2AccessTokenResult) {
	linked.set(userId, {
		accessToken: result.access_token,
		refreshToken: result.refresh_token,
		expiresAt: Date.now() + result.expires_in * 1000,
	});
}

// Returns a valid access token, refreshing it (and storing the NEW refresh token) when close to expiry.
async function getFreshAccessToken(userId: string): Promise<string | null> {
	const tokens = linked.get(userId);
	if (!tokens) return null;
	if (tokens.expiresAt - Date.now() > 60_000) return tokens.accessToken;
	const res = await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken });
	if (!res.ok) {
		linked.delete(userId); // revoked or deauthorized: the user must sign in again
		return null;
	}
	const token = (await res.json()) as RESTPostOAuth2AccessTokenResult;
	store(userId, token);
	return token.access_token;
}

// Replace with a lookup in your own system: these values are what admins compare against.
async function lookUpPlayer(discordUserId: string): Promise<RESTPutAPICurrentUserApplicationRoleConnectionJSONBody> {
	void discordUserId;
	return { platform_name: 'Example Game', metadata: { level: '42', verified: '1' } };
}

async function handleCallback(req: IncomingMessage, res: ServerResponse, params: URLSearchParams) {
	const sid = cookies(req)[COOKIE];
	const entry = sid ? pending.get(sid) : undefined;
	if (sid) pending.delete(sid); // one-time use
	const headers = { ...NO_STORE, 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${SECURE ? '; Secure' : ''}` };

	if (params.get('error')) return send(res, 400, 'Authorization was cancelled.', headers);
	const code = params.get('code');
	const state = params.get('state');
	if (!entry || entry.expires < Date.now() || !code || !state || !safeEqual(state, entry.state)) {
		return send(res, 400, 'Invalid or expired login attempt. Please start again.', headers);
	}
	// RFC 9207: Discord sends iss on every authorization response (since 2026-10-14); reject anything else.
	if (params.get('iss') !== ISSUER) return send(res, 400, 'Unexpected issuer.', headers);

	const tokenRes = await tokenRequest({
		grant_type: 'authorization_code',
		code,
		redirect_uri: REDIRECT_URI, // must equal the one in the authorize URL
		code_verifier: entry.verifier,
	});
	if (!tokenRes.ok) {
		console.error('Token exchange failed with HTTP', tokenRes.status); // never log the body or tokens
		return send(res, 502, 'Could not complete sign-in.', headers);
	}
	const token = (await tokenRes.json()) as RESTPostOAuth2AccessTokenResult;
	const granted = token.scope.split(' ');
	const auth = { Authorization: `Bearer ${token.access_token}` };

	const userRes = await fetch(`${API}/users/@me`, { headers: auth });
	if (!userRes.ok) return send(res, 502, 'Could not read your Discord profile.', headers);
	const user = (await userRes.json()) as APIUser;
	store(user.id, token);
	// Next: create your own logged-in session for user.id here (not shown).

	let note = '';
	if (granted.includes('role_connections.write')) {
		const body = await lookUpPlayer(user.id);
		const put = await fetch(`${API}/users/@me/applications/${CLIENT_ID}/role-connection`, {
			method: 'PUT',
			headers: { ...auth, 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		});
		note = put.ok ? ' Your linked role data was updated; return to Discord.' : ' Updating linked role data failed.';
	}
	send(res, 200, `<p>Signed in as ${escapeHtml(user.global_name ?? user.username)}.${note}</p>`, headers);
}

// Unlink: delete the role connection, then revoke the whole authorization.
// Returns false when something failed, so the caller can retry later; tokens are kept until revoke succeeds.
export async function unlink(userId: string): Promise<boolean> {
	const accessToken = await getFreshAccessToken(userId);
	if (!accessToken) return !linked.has(userId); // nothing stored, or the authorization is already gone
	const del = await fetch(`${API}/users/@me/applications/${CLIENT_ID}/role-connection`, {
		method: 'DELETE',
		headers: { Authorization: `Bearer ${accessToken}` },
	});
	if (!del.ok && del.status !== 404) return false;
	const tokens = linked.get(userId);
	if (!tokens) return true;
	const revoke = await fetch(`${API}/oauth2/token/revoke`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ token: tokens.refreshToken, token_type_hint: 'refresh_token', ...clientAuth }),
	});
	if (!revoke.ok) return false;
	linked.delete(userId);
	return true;
}

createServer((req, res) => {
	const url = new URL(req.url ?? '/', 'http://localhost');
	const run = async () => {
		const scopes = ROUTE_SCOPES[url.pathname];
		if (req.method === 'GET' && scopes) return startLogin(res, scopes);
		if (req.method === 'GET' && url.pathname === CALLBACK_PATH) return handleCallback(req, res, url.searchParams);
		send(res, 404, 'Not found');
	};
	run().catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : 'Unknown error');
		if (!res.headersSent) send(res, 500, 'Internal error', NO_STORE);
	});
}).listen(PORT, () => console.log(`OAuth2 demo listening on port ${PORT}`));

// Expired logins are dropped periodically so the map cannot grow forever.
setInterval(() => {
	const now = Date.now();
	for (const [sid, entry] of pending) if (entry.expires < now) pending.delete(sid);
}, 60_000).unref();
