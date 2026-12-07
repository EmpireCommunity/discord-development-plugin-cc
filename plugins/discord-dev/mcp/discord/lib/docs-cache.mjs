// Local cache of the official Discord docs (decision D5) plus a small BM25 search index.
//
// Source: the GitHub tarball of discord/discord-api-docs (public, no auth). Only
// developers/**/*.mdx is kept, under <dataDir>/docs/, next to meta.json and index.json.
// Nothing is bundled with the plugin: the docs are CC BY-SA 4.0 and are fetched at runtime.
//
// Freshness: the cache is refreshed when older than 24 h. Before downloading again, the
// latest commit id is asked from the GitHub API; if it did not change, the cache is kept.
// If the network fails and a cache exists, it is used and flagged as possibly stale.
//
// Test hook: if DISCORD_DEV_DOCS_DIR is set, it must point at a local folder that contains
// developers/ (for example a checkout of discord-api-docs). The network is never used then,
// and the index is built in memory. It exists for tests only and is not a user setting.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { ToolError } from './context.mjs';
import { looseKey, pageUrl, parsePage, plainText } from './mdx.mjs';
import { TarReader } from './tar.mjs';

export const TARBALL_URL = 'https://codeload.github.com/discord/discord-api-docs/tar.gz/refs/heads/main';
export const COMMIT_URL = 'https://api.github.com/repos/discord/discord-api-docs/commits/main';
const INDEX_FORMAT = 1;
const TTL_MS = 24 * 60 * 60 * 1000;
const RETRY_AFTER_FAILURE_MS = 15 * 60 * 1000;
const STALE_WAIT_MS = 8_000;
const DOWNLOAD_IDLE_MS = 60_000;
const DOWNLOAD_TOTAL_MS = 10 * 60_000;
const MAX_TAR_BYTES = 2 * 1024 ** 3;
const MAX_FILE_BYTES = 4 * 1024 ** 2;
const KEEP = /^developers\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.mdx$/;

let state = null; // { root, local, meta, index, byPath, warning }
let refreshing = null; // in-process lock: the pending refresh promise
let lastFailure = 0;
const pageMemo = new Map();

// ---------------------------------------------------------------------------------------
// Tokens and index

const STOP = new Set(
	'a an and are as at be by can do does for from has have how i if in into is it its my of on or so that the their then there these this to was we what when where which while will with you your'.split(' '),
);

/** Light English stemmer: plurals, -ed/-ing, doubled consonants, final e (defer/deferred/deferring). */
function stem(word) {
	if (word.length <= 3 || /\d/.test(word)) return word;
	let w = word;
	if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`;
	else if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
	const m = w.match(/^(.{3,}?)(ing|ed)$/);
	if (m) w = m[1].replace(/([bdfgmnprt])\1$/, '$1');
	if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
	return w;
}

/** Lowercase tokens. Identifiers such as MESSAGE_CONTENT are kept whole and also split. */
export function tokenize(text) {
	const out = [];
	for (const m of String(text).toLowerCase().matchAll(/[\p{L}\p{N}_]+/gu)) {
		const word = m[0].replace(/^_+|_+$/g, '');
		if (!word) continue;
		if (word.includes('_')) {
			out.push(word);
			for (const part of word.split('_')) if (part && !STOP.has(part)) out.push(stem(part));
		} else if (!STOP.has(word) && (word.length > 1 || /\d/.test(word))) out.push(stem(word));
	}
	return out;
}

function listMdx(dir, base = '') {
	const out = [];
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		const rel = base ? `${base}/${name}` : name;
		if (statSync(full).isDirectory()) out.push(...listMdx(full, rel));
		else if (name.endsWith('.mdx')) out.push(rel.slice(0, -4));
	}
	return out.sort();
}

/** Build the search index for a docs root (a folder that contains developers/). */
export function buildIndex(root, commit) {
	const pages = [];
	const sections = [];
	const postings = new Map();
	let totalLen = 0;
	for (const path of listMdx(join(root, 'developers'))) {
		const page = parsePage(readFileSync(join(root, 'developers', `${path}.mdx`), 'utf8'), path);
		const p = pages.length;
		pages.push({ path, title: page.title, description: page.description });
		const titleTokens = tokenize(page.title);
		const base = sections.length;
		const stack = []; // open ancestors as local section indexes
		page.sections.forEach((s, i) => {
			while (stack.length && page.sections[stack.at(-1)].level >= s.level) stack.pop();
			const parent = stack.length ? stack.at(-1) : -1;
			stack.push(i);
			const body = page.lines.slice(s.level > 0 ? s.start + 1 : s.start, s.end);
			const tf = new Map();
			const add = (tokens, w) => {
				for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + w);
			};
			const bodyTokens = tokenize(plainText(body));
			const headTokens = tokenize(s.heading);
			add(bodyTokens, 1);
			add(headTokens, 3);
			if (parent !== -1) add(tokenize(page.sections[parent].heading), 1);
			if (s.level > 0) add(titleTokens, 1);
			const n = bodyTokens.length + headTokens.length;
			totalLen += n;
			const sIdx = sections.length;
			sections.push({
				p,
				i,
				h: s.heading,
				a: s.anchor,
				l: s.level,
				par: parent === -1 ? -1 : base + parent,
				n,
				t: body.some((l) => /^\s*\|\s*Field\s*\|/i.test(l)) ? 1 : 0,
			});
			for (const [term, count] of tf) {
				let list = postings.get(term);
				if (!list) postings.set(term, (list = []));
				list.push(sIdx, count);
			}
		});
	}
	return {
		format: INDEX_FORMAT,
		commit,
		builtAt: new Date().toISOString(),
		avgdl: totalLen / Math.max(1, sections.length),
		pages,
		sections,
		terms: Object.fromEntries(postings),
	};
}

/** BM25 over sections; returns [{ section, score }] best first, at most `perPage` per page. */
export function searchIndex(index, query, { area, limit = 8, perPage = 2 } = {}) {
	const terms = [...new Set(tokenize(query))];
	if (!terms.length) return [];
	const k1 = 1.2;
	const b = 0.75;
	const N = index.sections.length;
	const scores = new Float64Array(N);
	const matched = new Uint8Array(N);
	for (const term of terms) {
		const list = index.terms[term];
		if (!list) continue;
		const df = list.length / 2;
		const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
		for (let k = 0; k < list.length; k += 2) {
			const s = list[k];
			const tf = list[k + 1];
			const dl = index.sections[s].n;
			scores[s] += (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * dl) / index.avgdl));
			matched[s]++;
		}
	}
	const qKey = looseKey(query);
	const areaKey = area ? area.toLowerCase().replace(/^\/+|\/+$/g, '') : null;
	const ranked = [];
	for (let s = 0; s < N; s++) {
		if (!scores[s]) continue;
		const sec = index.sections[s];
		const path = index.pages[sec.p].path;
		if (areaKey && path !== areaKey && !path.startsWith(`${areaKey}/`)) continue;
		let score = scores[s] * (0.5 + (0.5 * matched[s]) / terms.length);
		if (looseKey(sec.h) === qKey) score *= 2;
		if (path === 'change-log') score *= 0.7; // reference pages first; the changelog tool covers history

		ranked.push({ section: s, score });
	}
	ranked.sort((x, y) => y.score - x.score);
	const perPageCount = new Map();
	const out = [];
	for (const r of ranked) {
		const p = index.sections[r.section].p;
		const c = perPageCount.get(p) ?? 0;
		if (c >= perPage) continue;
		perPageCount.set(p, c + 1);
		out.push(r);
		if (out.length >= limit) break;
	}
	return out;
}

// ---------------------------------------------------------------------------------------
// Download and extraction

/** Download the tarball and write developers/**\/*.mdx under `dest`. Returns { commit, fileCount, bytes }. */
async function downloadDocs(ctx, dest) {
	const res = await ctx.http(TARBALL_URL, { timeoutMs: 30_000 });
	if (!res.ok || !res.body) throw new ToolError(`GitHub (codeload.github.com) answered HTTP ${res.status} for the docs tarball.`);

	const files = new Map();
	const reader = new TarReader(
		(path) => KEEP.test(path.split('/').slice(1).join('/')),
		(path, data) => {
			const rel = path.split('/').slice(1).join('/');
			if (data.length > MAX_FILE_BYTES || rel.split('/').includes('..')) return;
			files.set(rel, data);
		},
	);
	const source = Readable.fromWeb(res.body);
	let idle;
	const fail = (message) => source.destroy(new Error(message));
	const total = setTimeout(() => fail(`download took longer than ${DOWNLOAD_TOTAL_MS / 60_000} minutes`), DOWNLOAD_TOTAL_MS);
	const touch = () => {
		clearTimeout(idle);
		idle = setTimeout(() => fail(`download stalled for ${DOWNLOAD_IDLE_MS / 1000} s`), DOWNLOAD_IDLE_MS);
	};
	touch();
	let compressed = 0;
	const meter = async function* (stream) {
		for await (const chunk of stream) {
			compressed += chunk.length;
			touch();
			yield chunk;
		}
	};
	try {
		await pipeline(source, meter, createGunzip(), async (stream) => {
			for await (const chunk of stream) {
				reader.push(chunk);
				if (reader.bytes > MAX_TAR_BYTES) throw new Error('docs archive is unexpectedly large');
			}
		});
	} catch (error) {
		throw new ToolError(`Downloading the docs from codeload.github.com failed: ${error?.message ?? error}.`);
	} finally {
		clearTimeout(total);
		clearTimeout(idle);
	}
	if (!reader.ended && !files.size) throw new ToolError('The docs archive from GitHub was empty or truncated.');
	if (!files.has('developers/intro.mdx') && files.size < 20) throw new ToolError(`The docs archive looks wrong: only ${files.size} docs files found.`);

	for (const [rel, data] of files) {
		const target = join(dest, ...rel.split('/'));
		mkdirSync(join(target, '..'), { recursive: true });
		writeFileSync(target, data);
	}
	return { commit: reader.comment && /^[0-9a-f]{40}$/.test(reader.comment) ? reader.comment : null, fileCount: files.size, bytes: compressed };
}

/** Latest commit id of the docs repo's main branch, or null if GitHub cannot be asked. */
async function latestCommit(ctx) {
	try {
		const res = await ctx.http(COMMIT_URL, { timeoutMs: 10_000, headers: { Accept: 'application/vnd.github.sha' } });
		if (!res.ok) return null;
		const sha = (await res.text()).trim();
		return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
	} catch {
		return null;
	}
}

function docsDir(ctx) {
	return join(ctx.dataDir, 'docs');
}

function readJson(file) {
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
	} catch {
		return null;
	}
}

/** Remove leftovers of interrupted refreshes (older than an hour). */
function cleanLeftovers(ctx) {
	for (const name of readdirSync(ctx.dataDir)) {
		if (!/^docs\.(tmp|old)-/.test(name)) continue;
		const full = join(ctx.dataDir, name);
		try {
			if (Date.now() - statSync(full).mtimeMs > 60 * 60 * 1000) rmSync(full, { recursive: true, force: true });
		} catch {
			// Another process may own it; ignore.
		}
	}
}

/**
 * Refresh the cache. With a cache present and `download` false, first ask GitHub for the
 * latest commit and skip the download when it is unchanged. One refresh at a time.
 */
function refresh(ctx, { download = false } = {}) {
	if (!refreshing) {
		refreshing = doRefresh(ctx, download).finally(() => {
			refreshing = null;
		});
	}
	return refreshing;
}

async function doRefresh(ctx, download) {
	const started = Date.now();
	const dir = docsDir(ctx);
	const meta = readJson(join(dir, 'meta.json'));
	const indexOk = meta && existsSync(join(dir, 'index.json'));

	if (indexOk && !download && meta.commit) {
		const sha = await latestCommit(ctx);
		if (sha && sha === meta.commit) {
			const updated = { ...meta, fetchedAt: new Date().toISOString(), checkedOnly: true };
			writeFileSync(join(dir, 'meta.json'), JSON.stringify(updated, null, 2));
			return { unchanged: true, meta: updated, ms: Date.now() - started };
		}
	}

	cleanLeftovers(ctx);
	const tmp = join(ctx.dataDir, `docs.tmp-${process.pid}-${Date.now()}`);
	mkdirSync(tmp, { recursive: true });
	try {
		const result = await downloadDocs(ctx, tmp);
		const commit = result.commit ?? 'unknown';
		const index = buildIndex(tmp, commit);
		const newMeta = {
			commit,
			fetchedAt: new Date().toISOString(),
			source: TARBALL_URL,
			fileCount: result.fileCount,
			downloadBytes: result.bytes,
			indexFormat: INDEX_FORMAT,
		};
		writeFileSync(join(tmp, 'index.json'), JSON.stringify(index));
		writeFileSync(join(tmp, 'meta.json'), JSON.stringify(newMeta, null, 2));

		// Swap atomically enough: move the old cache aside, move the new one in, delete the old.
		const old = join(ctx.dataDir, `docs.old-${process.pid}-${Date.now()}`);
		try {
			if (existsSync(dir)) renameSync(dir, old);
			try {
				renameSync(tmp, dir);
			} catch (error) {
				if (existsSync(old) && !existsSync(dir)) renameSync(old, dir);
				throw error;
			}
		} catch (error) {
			// Another Claude Code session sharing this data folder may have swapped in a cache at the
			// same moment (Windows then fails with EPERM, EBUSY or ENOTEMPTY). Use its cache if valid.
			const other = readJson(join(dir, 'meta.json'));
			if (other?.commit && existsSync(join(dir, 'index.json'))) return { unchanged: false, meta: other, ms: Date.now() - started };
			throw error;
		}
		rmSync(old, { recursive: true, force: true });
		return { unchanged: false, meta: newMeta, ms: Date.now() - started };
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}

// ---------------------------------------------------------------------------------------
// Public API

function localRoot() {
	const value = process.env.DISCORD_DEV_DOCS_DIR?.trim();
	return value && !/^\$\{[^}]*\}$/.test(value) ? value : null;
}

function makeState(root, meta, index, local) {
	const byPath = new Map(index.pages.map((p, i) => [p.path, i]));
	return { root, meta, index, byPath, local, warning: null };
}

function loadCache(ctx) {
	const dir = docsDir(ctx);
	const meta = readJson(join(dir, 'meta.json'));
	if (!meta) return null;
	const index = readJson(join(dir, 'index.json'));
	if (!index || index.format !== INDEX_FORMAT || index.commit !== meta.commit) return null;
	return makeState(dir, meta, index, false);
}

function loadLocal(root) {
	if (!existsSync(join(root, 'developers'))) throw new ToolError(`DISCORD_DEV_DOCS_DIR (${root}) has no developers/ folder.`);
	const index = buildIndex(root, 'local');
	const meta = { commit: 'local', fetchedAt: new Date().toISOString(), source: root, fileCount: index.pages.length };
	return makeState(root, meta, index, true);
}

/**
 * Get the docs, downloading or refreshing as needed.
 * @param {{ force?: boolean }} options  force: refresh now regardless of age
 * @returns state with { root, meta, index, byPath, local, warning, refreshed? }
 */
export async function getDocs(ctx, { force = false } = {}) {
	const local = localRoot();
	if (local) {
		if (!state || !state.local || force) state = loadLocal(local);
		return state;
	}
	if (!state || state.local) state = loadCache(ctx);
	const age = state ? Date.now() - Date.parse(state.meta.fetchedAt) : Infinity;
	const due = !state || age > TTL_MS;
	if (!force && !(due && Date.now() - lastFailure > RETRY_AFTER_FAILURE_MS)) {
		if (state && due) state.warning = `The cached docs are from ${ageText(state.meta.fetchedAt)} and may be stale (a refresh failed recently).`;
		return state;
	}

	const pending = refresh(ctx, { download: !state }).then(
		(result) => {
			const next = result.unchanged && state ? { ...state, meta: result.meta, warning: null } : loadCache(ctx);
			if (!next) throw new ToolError('The docs cache could not be read after refreshing.');
			next.refreshed = result;
			state = next;
			return next;
		},
		(error) => {
			lastFailure = Date.now();
			const reason = (error instanceof ToolError ? error.message : `${error?.message ?? error}`).replace(/\.$/, '');
			ctx.log(`docs refresh failed: ${reason}`);
			throw new ToolError(reason);
		},
	);

	// A stale cache answers right away if the refresh (usually a quick commit check) takes
	// more than a few seconds; the download then finishes in the background.
	const cached = state;
	const waited = cached && !force ? await Promise.race([pending.catch(() => 'failed'), delay(STALE_WAIT_MS)]) : undefined;
	if (waited === 'timeout') {
		pending.catch(() => {}); // logged above; keep serving the cache
		cached.warning = `The cached docs are from ${ageText(cached.meta.fetchedAt)}; a newer copy is downloading in the background.`;
		return cached;
	}
	try {
		return await pending;
	} catch (error) {
		if (!cached) {
			throw new ToolError(
				`The Discord docs are not cached yet and could not be downloaded: ${error.message}. ` +
					'The docs tools need network access to GitHub on first use; try again later or read https://docs.discord.com/developers directly.',
			);
		}
		cached.warning = `Could not refresh the docs (${error.message}); using the cached copy from ${ageText(cached.meta.fetchedAt)}, which may be stale.`;
		if (force) throw new ToolError(cached.warning);
		return cached;
	}
}

const delay = (ms) => new Promise((resolve) => setTimeout(() => resolve('timeout'), ms).unref());

/** Human age like "3 h ago". */
export function ageText(iso) {
	const ms = Date.now() - Date.parse(iso);
	if (!Number.isFinite(ms)) return 'an unknown time';
	if (ms < 90_000) return 'just now';
	if (ms < 90 * 60_000) return `${Math.round(ms / 60_000)} min ago`;
	if (ms < 48 * 3_600_000) return `${Math.round(ms / 3_600_000)} h ago`;
	return `${Math.round(ms / 86_400_000)} days ago`;
}

/** Parsed page (memoized). Throws ToolError if the page does not exist. */
export function loadPage(docs, path) {
	if (!docs.byPath.has(path)) throw new ToolError(`No docs page "${path}".`);
	const key = `${docs.meta.commit}|${docs.root}|${path}`;
	let page = pageMemo.get(key);
	if (!page) {
		page = parsePage(readFileSync(join(docs.root, 'developers', `${path}.mdx`), 'utf8'), path);
		pageMemo.set(key, page);
		if (pageMemo.size > 40) pageMemo.delete(pageMemo.keys().next().value);
	}
	return page;
}

/** Raw MDX of a page. */
export function loadRaw(docs, path) {
	if (!docs.byPath.has(path)) throw new ToolError(`No docs page "${path}".`);
	return readFileSync(join(docs.root, 'developers', `${path}.mdx`), 'utf8');
}

/** One-line provenance footer for tool output. */
export function footer(docs) {
	const version = docs.local ? 'local test copy' : `discord-api-docs@${String(docs.meta.commit).slice(0, 7)}, fetched ${ageText(docs.meta.fetchedAt)}`;
	return `\n\n_Source: Discord developer docs (CC BY-SA 4.0), ${version}._${docs.warning ? `\n**Note:** ${docs.warning}` : ''}`;
}

/** Cache folder info for refresh_docs. */
export function cacheInfo(ctx, docs) {
	let bytes = 0;
	const walk = (dir) => {
		for (const name of readdirSync(dir)) {
			const full = join(dir, name);
			const st = statSync(full);
			if (st.isDirectory()) walk(full);
			else bytes += st.size;
		}
	};
	try {
		walk(docs.root === localRoot() ? join(docs.root, 'developers') : docs.root);
	} catch {
		// ignore
	}
	return { folder: docs.root, bytes };
}

export { pageUrl };
