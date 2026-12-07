// Activity backend: exchanges the authorize() code for an access token (Node 18+, built-in http, ESM).
// The client secret lives only here. When DISCORD_TOKEN (the bot token) is set, it also requires the
// caller to be connected to the Activity instance it names.
//
// .env.example
//   DISCORD_APPLICATION_ID=
//   DISCORD_CLIENT_SECRET=
//   # optional: enables the instance check
//   DISCORD_TOKEN=
//   PORT=3001
// The application ID is the OAuth2 client ID; a Vite project that already sets VITE_DISCORD_CLIENT_ID
// for the browser can leave DISCORD_APPLICATION_ID empty and the server reuses that value.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

const CLIENT_ID = process.env.DISCORD_APPLICATION_ID || process.env.VITE_DISCORD_CLIENT_ID || requireEnv('DISCORD_APPLICATION_ID');
const CLIENT_SECRET = requireEnv('DISCORD_CLIENT_SECRET');
const BOT_TOKEN = process.env.DISCORD_TOKEN || undefined; // optional
const PORT = Number(process.env.PORT ?? 3001);

const API = 'https://discord.com/api/v10';
const TOKEN_URL = 'https://discord.com/api/oauth2/token';
const USER_AGENT = 'DiscordBot (https://example.com/my-activity, 1.0.0)';
const MAX_BODY = 4 * 1024;
const TIMEOUT_MS = 10_000;

// Discord rejected the code (expired, reused, other app): a client error, not an outage.
class BadCodeError extends Error {}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error('Body too large');
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token?: string;
  scope: string;
}

async function exchangeCode(code: string): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 400 || res.status === 401) throw new BadCodeError(`Token exchange rejected: HTTP ${res.status}`);
  if (!res.ok) throw new Error(`Token exchange failed: HTTP ${res.status}`);
  return (await res.json()) as TokenResponse;
}

async function fetchUserId(accessToken: string): Promise<string> {
  const res = await fetch(`${API}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}`, 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`GET /users/@me failed: HTTP ${res.status}`);
  return ((await res.json()) as { id: string }).id;
}

// Get Application Activity Instance: 404 when the instance is not active. Needs the app's bot token.
async function isInInstance(botToken: string, instanceId: string, userId: string): Promise<boolean> {
  const res = await fetch(`${API}/applications/${CLIENT_ID}/activity-instances/${encodeURIComponent(instanceId)}`, {
    headers: { Authorization: `Bot ${botToken}`, 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`GET activity instance failed: HTTP ${res.status}`);
  const instance = (await res.json()) as { users: string[] };
  return instance.users.includes(userId);
}

async function handleToken(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: { code?: unknown; instance_id?: unknown };
  try {
    body = ((await readJson(req)) ?? {}) as typeof body;
  } catch {
    return sendJson(res, 400, { error: 'invalid_body' });
  }
  if (typeof body.code !== 'string' || body.code.length === 0 || body.code.length > 256) {
    return sendJson(res, 400, { error: 'invalid_code' });
  }

  const token = await exchangeCode(body.code);
  const userId = await fetchUserId(token.access_token); // identity comes from Discord, not the client

  // With a bot token configured, omitting instance_id cannot skip the check.
  if (BOT_TOKEN) {
    const instanceId = body.instance_id;
    if (typeof instanceId !== 'string' || instanceId.length === 0 || instanceId.length > 128) {
      return sendJson(res, 400, { error: 'invalid_instance' });
    }
    if (!(await isInInstance(BOT_TOKEN, instanceId, userId))) {
      return sendJson(res, 403, { error: 'not_in_instance' });
    }
  }

  // Keep refresh_token server-side if you need it; the client only needs the access token.
  sendJson(res, 200, { access_token: token.access_token });
}

const server = createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api/token') {
    handleToken(req, res).catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : err); // never log tokens or the secret
      if (res.headersSent) return;
      if (err instanceof BadCodeError) sendJson(res, 400, { error: 'invalid_code' });
      else sendJson(res, 502, { error: 'exchange_failed' });
    });
    return;
  }
  sendJson(res, 404, { error: 'not_found' });
});

server.listen(PORT, () => console.log(`Activity backend listening on http://localhost:${PORT}`));
