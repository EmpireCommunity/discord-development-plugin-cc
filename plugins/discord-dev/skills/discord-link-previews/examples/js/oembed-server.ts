// Link preview server for Discord (Node 18+, TypeScript, ESM, no dependencies).
// - GET /blog/:slug             HTML with server-rendered Open Graph tags, an oEmbed <link>
//                               and a linked Component Embed <link>
// - GET /oembed?url=...         JSON oEmbed (the only way to add an author line)
// - GET /embeds/:slug.json      Component Embed JSON, validated against the documented rules
// Verified 2026-12-07 against https://docs.discord.com/developers/link-previews/overview and
// .../link-previews/component-embeds (both "subject to change": recheck limits on the live pages).
//
// Run: node --experimental-strip-types oembed-server.ts (Node 22.6+), or npx tsx oembed-server.ts.
// Importing this module only exposes validateComponentEmbed; the server starts when the file is run directly.
//
// .env.example
//   PORT=3000
//   PUBLIC_BASE_URL=          # e.g. the https origin Discord can reach, without a trailing slash

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';

const PORT = Number(process.env.PORT ?? 3000);
const BASE_URL = (process.env.PUBLIC_BASE_URL ?? `http://localhost:${PORT}`).replace(/\/+$/, '');

interface Post {
	title: string;
	summary: string;
	author: { name: string; url: string };
	image: { path: string; width: number; height: number; alt: string };
	gallery: string[];
	publishedAt: string; // RFC 3339 with time and offset
}

// Stand-in for a database or CMS.
const posts = new Map<string, Post>([
	[
		'release-3-2',
		{
			title: 'Release 3.2: faster search',
			summary: 'Search is now three times faster and supports filters by tag, author and date.',
			author: { name: 'Docs Team', url: `${BASE_URL}/team` },
			image: { path: '/static/og/release-3-2.png', width: 1200, height: 630, alt: 'Search speed chart' },
			gallery: ['/static/shots/filters.webp', '/static/shots/results.webp'],
			publishedAt: '2026-12-01T09:30:00Z',
		},
	],
]);

// ---------- Component Embed validation (documented rules, as of 2026-12) ----------

const MAX_BYTES = 3000; // whole JSON text; escape sequences count at full length
const MAX_COMPONENTS = 40; // including the top-level Container
const MAX_GALLERY_ITEMS = 10; // across the whole embed; thumbnails do not count
const MAX_URL = 2048;
const ALLOWED_TYPES = new Set([1, 2, 9, 10, 11, 12, 14, 17]);
const BUTTON_KEYS = new Set(['id', 'type', 'url', 'style', 'label', 'emoji', 'disabled']);

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateComponentEmbed(jsonText: string): string[] {
	const errors: string[] = [];
	const bytes = Buffer.byteLength(jsonText, 'utf8');
	if (bytes > MAX_BYTES) errors.push(`payload is ${bytes} bytes; the limit is ${MAX_BYTES}`);

	let doc: unknown;
	try {
		doc = JSON.parse(jsonText);
	} catch {
		return [...errors, 'payload is not valid JSON'];
	}
	if (!isObject(doc) || Object.keys(doc).length !== 1 || !isObject(doc.component)) {
		return [...errors, 'payload must be an object with a single "component" key'];
	}
	if (doc.component.type !== 17) errors.push('the top-level component must be a Container (type 17)');

	let count = 0;
	let galleryItems = 0;
	const checkUrl = (url: unknown, where: string) => {
		if (typeof url !== 'string' || !/^https?:\/\//.test(url)) errors.push(`${where}: URL must be http(s)`);
		else if (url.length > MAX_URL) errors.push(`${where}: URL longer than ${MAX_URL} characters`);
	};

	const walk = (c: unknown, path: string, depth: number): void => {
		if (!isObject(c)) {
			errors.push(`${path}: not an object`);
			return;
		}
		count += 1;
		const type = c.type;
		if (typeof type !== 'number' || !ALLOWED_TYPES.has(type)) {
			errors.push(`${path}: component type ${String(type)} is not allowed in a component embed`);
			return;
		}
		if (type === 17 && depth > 0) errors.push(`${path}: a Container cannot contain another Container`);
		if (type === 2) {
			if (c.style !== 5) errors.push(`${path}: only link buttons (style 5) are allowed`);
			for (const key of Object.keys(c)) if (!BUTTON_KEYS.has(key)) errors.push(`${path}: button key "${key}" invalidates the payload`);
			if (c.label === undefined && c.emoji === undefined) errors.push(`${path}: a button needs a label, an emoji or both`);
			checkUrl(c.url, path);
		}
		if (type === 11) {
			if (isObject(c.media)) checkUrl(c.media.url, `${path}.media`);
			else errors.push(`${path}: a Thumbnail needs a media object`);
		}
		if (type === 12) {
			const items = Array.isArray(c.items) ? c.items : [];
			if (items.length < 1 || items.length > 10) errors.push(`${path}: a Media Gallery needs 1-10 items`);
			galleryItems += items.length;
			items.forEach((item, i) => {
				if (isObject(item) && isObject(item.media)) checkUrl(item.media.url, `${path}.items[${i}].media`);
				else errors.push(`${path}.items[${i}]: missing media`);
			});
		}
		if (Array.isArray(c.components)) c.components.forEach((child, i) => walk(child, `${path}.components[${i}]`, depth + 1));
		if (c.accessory !== undefined) walk(c.accessory, `${path}.accessory`, depth + 1);
	};

	walk(doc.component, 'component', 0);
	if (count > MAX_COMPONENTS) errors.push(`${count} components; the limit is ${MAX_COMPONENTS} including the Container`);
	if (galleryItems > MAX_GALLERY_ITEMS) errors.push(`${galleryItems} Media Gallery items; the limit is ${MAX_GALLERY_ITEMS} across the embed`);
	return errors;
}

// ---------- Rendering ----------

const escapeHtml = (s: string) =>
	s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function componentEmbedFor(slug: string, post: Post): string {
	const url = `${BASE_URL}/blog/${slug}`;
	const children: Json[] = [
		{
			type: 9,
			components: [{ type: 10, content: `## [${post.title}](${url})\n${post.summary}` }],
			accessory: { type: 2, style: 5, label: 'Read', url },
		},
	];
	// A Media Gallery needs 1-10 items; omit it when there are no images.
	if (post.gallery.length) children.push({ type: 12, items: post.gallery.slice(0, 10).map((p) => ({ media: { url: `${BASE_URL}${p}` } })) });
	children.push({ type: 10, content: `-# By ${post.author.name}` });
	return JSON.stringify({ component: { type: 17, accent_color: 0x5865f2, components: children } });
}

function pageHtml(slug: string, post: Post): string {
	const url = `${BASE_URL}/blog/${slug}`;
	const oembed = `${BASE_URL}/oembed?url=${encodeURIComponent(url)}`;
	const e = escapeHtml;
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${e(post.title)}</title>
<meta property="og:site_name" content="Example Docs">
<meta property="og:title" content="${e(post.title)}">
<meta property="og:description" content="${e(post.summary)}">
<meta property="og:url" content="${e(url)}">
<meta property="og:type" content="article">
<meta property="og:image" content="${e(BASE_URL + post.image.path)}">
<meta property="og:image:width" content="${post.image.width}">
<meta property="og:image:height" content="${post.image.height}">
<meta property="og:image:alt" content="${e(post.image.alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#5865F2">
<meta property="og:pubdate" content="${e(post.publishedAt)}">
<link rel="alternate" type="application/json+oembed" href="${e(oembed)}">
<link rel="discord:component-embed" type="application/json" href="${e(`${BASE_URL}/embeds/${slug}.json`)}">
</head>
<body><h1>${e(post.title)}</h1><p>${e(post.summary)}</p></body>
</html>`;
}

function send(res: ServerResponse, status: number, type: string, body: string) {
	// Short cache: Discord itself caches previews for about 30 minutes anyway.
	res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'public, max-age=300' });
	res.end(body);
}

function handle(req: IncomingMessage, res: ServerResponse) {
	const url = new URL(req.url ?? '/', BASE_URL);
	if (/Discordbot/i.test(req.headers['user-agent'] ?? '')) console.log(`[discordbot] ${req.method} ${url.pathname}${url.search}`);
	if (req.method !== 'GET') return send(res, 405, 'text/plain; charset=utf-8', 'Method not allowed');

	let m = url.pathname.match(/^\/blog\/([a-z0-9-]+)$/);
	if (m) {
		const post = posts.get(m[1]);
		return post ? send(res, 200, 'text/html; charset=utf-8', pageHtml(m[1], post)) : send(res, 404, 'text/plain; charset=utf-8', 'Not found');
	}

	m = url.pathname.match(/^\/embeds\/([a-z0-9-]+)\.json$/);
	if (m) {
		const post = posts.get(m[1]);
		if (!post) return send(res, 404, 'application/json', '{}');
		const json = componentEmbedFor(m[1], post);
		const errors = validateComponentEmbed(json);
		if (errors.length) {
			// An invalid payload would be dropped anyway; 404 keeps the Open Graph fallback clean.
			console.error(`[component-embed] ${m[1]}:`, errors);
			return send(res, 404, 'application/json', '{}');
		}
		return send(res, 200, 'application/json', json);
	}

	if (url.pathname === '/oembed') {
		const target = url.searchParams.get('url') ?? '';
		const slug = target.startsWith(`${BASE_URL}/blog/`) ? target.slice(`${BASE_URL}/blog/`.length) : '';
		const post = posts.get(slug);
		if (!post) return send(res, 404, 'application/json', '{}');
		// Discord uses title, author_*, provider_*, thumbnail_* (with both sizes) and type; ignores html, url, width, height, cache_age.
		return send(
			res,
			200,
			'application/json',
			JSON.stringify({
				version: '1.0',
				type: 'link',
				title: post.title,
				author_name: post.author.name,
				author_url: post.author.url,
				provider_name: 'Example Docs',
				provider_url: BASE_URL,
				thumbnail_url: BASE_URL + post.image.path,
				thumbnail_width: post.image.width,
				thumbnail_height: post.image.height,
			}),
		);
	}

	return send(res, 404, 'text/plain; charset=utf-8', 'Not found');
}

const runDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (runDirectly) createServer((req, res) => {
	try {
		handle(req, res);
	} catch (error) {
		console.error(error);
		if (!res.headersSent) send(res, 500, 'text/plain; charset=utf-8', 'Internal error');
	}
}).listen(PORT, () => console.log(`Listening on ${BASE_URL} (port ${PORT})`));
