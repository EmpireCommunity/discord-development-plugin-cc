// Activity backend (Node built-in http, no framework): POST /api/token, plus the built client
// (client/dist) when it exists, so one host can serve the whole Activity behind the "/" URL Mapping.
// Run: npm run dev:server (development, with Vite proxying /api here) or npm start (after npm run build).

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { exchangeToken, type TokenConfig } from './token.ts';

function requireEnv(name: string): string {
	const value = process.env[name]?.trim();
	if (!value) {
		console.error(`${name} is not set. Copy .env.example to .env and fill it in.`);
		process.exit(1);
	}
	return value;
}

const config: TokenConfig = {
	// The client ID is public; the browser bundle uses the same VITE_ variable.
	clientId: requireEnv('VITE_DISCORD_CLIENT_ID'),
	clientSecret: requireEnv('DISCORD_CLIENT_SECRET'),
	botToken: process.env.DISCORD_TOKEN?.trim() || undefined,
};
const PORT = Number(process.env.PORT ?? 3001);
const MAX_BODY = 4 * 1024;
const DIST = resolve(import.meta.dirname, '../../client/dist');

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
	let size = 0;
	const chunks: Buffer[] = [];
	for await (const chunk of req as AsyncIterable<Buffer>) {
		size += chunk.length;
		if (size > MAX_BODY) throw new Error('body too large');
		chunks.push(chunk);
	}
	return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function handleToken(req: IncomingMessage, res: ServerResponse): Promise<void> {
	let input: unknown;
	try {
		input = await readJson(req);
	} catch {
		return sendJson(res, 400, { error: 'invalid_body' });
	}
	const result = await exchangeToken(input, config);
	sendJson(res, result.status, result.body);
}

const TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.wasm': 'application/wasm',
};

function serveStatic(req: IncomingMessage, res: ServerResponse): void {
	const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
	let file = resolve(DIST, `.${sep}${normalize(pathname)}`);
	if (file !== DIST && !file.startsWith(DIST + sep)) return sendJson(res, 404, { error: 'not_found' });
	if (!existsSync(file) || statSync(file).isDirectory()) {
		// One single-page app: unknown routes without a file extension get index.html.
		if (extname(pathname)) return sendJson(res, 404, { error: 'not_found' });
		file = join(DIST, 'index.html');
	}
	// Vite hashes asset file names, so they can be cached for good; index.html must stay fresh.
	const immutable = file.startsWith(join(DIST, 'assets') + sep);
	res.writeHead(200, {
		'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
		'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
	});
	createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
	if (req.url?.split('?')[0] === '/api/token') {
		if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
		handleToken(req, res).catch((error: unknown) => {
			console.error('/api/token:', error instanceof Error ? error.message : 'unknown error');
			if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' });
		});
		return;
	}
	if (req.method === 'GET' && existsSync(join(DIST, 'index.html'))) {
		try {
			return serveStatic(req, res);
		} catch {
			return sendJson(res, 400, { error: 'bad_request' }); // for example a malformed %-escape
		}
	}
	sendJson(res, 404, { error: 'not_found' });
});

server.listen(PORT, () => {
	console.log(`Activity server on http://localhost:${PORT}`);
	console.log(existsSync(DIST) ? 'Serving client/dist' : 'client/dist not built: API only (use Vite in development)');
	if (config.botToken) console.log('Instance membership check enabled');
});
