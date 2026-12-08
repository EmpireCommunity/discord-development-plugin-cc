// Docs toolset of the `discord` MCP server: search and read the official Discord developer
// docs, look up object field tables and changelog entries, and convert permission, intent
// and snowflake values using tables parsed from the docs. No credentials needed.
//
// Docs text is downloaded at runtime (see docs-cache.mjs) and never shipped with the plugin.

import { ToolError } from './context.mjs';
import { closeMatches, decodeSnowflake, hex, normalizeFlagName, parseBitfield, parseEventNames, parseIntents, parsePermissions } from './bits.mjs';
import { ageText, cacheInfo, footer, getDocs, loadPage, loadRaw, searchIndex } from './docs-cache.mjs';
import { extractBlocks, looseKey, objectString, pageUrl, plainText, renderMarkdown, sectionLines, slugify, stringsIn, stripInline } from './mdx.mjs';

const MAX_CHARS = 15_000;
const SNIPPET_CHARS = 240;

// ---------------------------------------------------------------------------------------
// Helpers

/** Validate and normalize arguments against the tool's JSON Schema subset. */
function validate(args, schema) {
	const input = args ?? {};
	if (typeof input !== 'object' || Array.isArray(input)) throw new ToolError('Arguments must be a JSON object.');
	const props = schema.properties;
	for (const key of Object.keys(input)) {
		if (!(key in props)) throw new ToolError(`Unknown argument "${key}". Allowed: ${Object.keys(props).join(', ') || 'none'}.`);
	}
	const out = {};
	for (const [key, spec] of Object.entries(props)) {
		let v = input[key];
		if (v === undefined || v === null || v === '') {
			if (schema.required?.includes(key)) throw new ToolError(`Missing required argument "${key}".`);
			if (spec.default !== undefined) out[key] = spec.default;
			continue;
		}
		if (spec.type === 'string') {
			if (typeof v === 'number') {
				if (!Number.isSafeInteger(v)) throw new ToolError(`"${key}" must be a string (large numbers lose precision in JSON).`);
				v = String(v);
			}
			if (typeof v !== 'string') throw new ToolError(`"${key}" must be a string.`);
			v = v.trim();
			if (spec.maxLength && v.length > spec.maxLength) throw new ToolError(`"${key}" is too long (max ${spec.maxLength} characters).`);
			if (spec.pattern && !new RegExp(spec.pattern).test(v)) throw new ToolError(`"${key}" has the wrong format (${spec.description ?? spec.pattern}).`);
		} else if (spec.type === 'integer') {
			if (typeof v === 'string' && /^\d+$/.test(v.trim())) v = Number(v);
			if (!Number.isInteger(v)) throw new ToolError(`"${key}" must be an integer.`);
			if ((spec.minimum !== undefined && v < spec.minimum) || (spec.maximum !== undefined && v > spec.maximum)) {
				throw new ToolError(`"${key}" must be between ${spec.minimum ?? '-∞'} and ${spec.maximum ?? '∞'}.`);
			}
		} else if (spec.type === 'boolean') {
			if (v === 'true' || v === 'false') v = v === 'true';
			if (typeof v !== 'boolean') throw new ToolError(`"${key}" must be true or false.`);
		} else if (spec.type === 'array') {
			if (typeof v === 'string') v = v.split(/[,|]/);
			if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new ToolError(`"${key}" must be an array of strings.`);
			v = v.map((x) => x.trim()).filter(Boolean);
			if (spec.maxItems && v.length > spec.maxItems) throw new ToolError(`"${key}" has too many items (max ${spec.maxItems}).`);
			if (!v.length) continue;
		}
		out[key] = v;
	}
	return out;
}

/** Cut text to MAX_CHARS at a line break; returns { text, end, truncated }. */
function window(body, offset, max = MAX_CHARS) {
	if (offset >= body.length && body.length) throw new ToolError(`offset ${offset} is past the end (${body.length} characters).`);
	let end = Math.min(body.length, offset + max);
	if (end < body.length) {
		const nl = body.lastIndexOf('\n', end);
		if (nl > offset + max / 2) end = nl;
	}
	return { text: body.slice(offset, end), end, truncated: end < body.length };
}

/** Resolve "interactions/overview", "/developers/...", or a docs URL to { path, hash }. */
function resolvePath(docs, input) {
	let s = String(input).trim();
	let hash = '';
	const h = s.indexOf('#');
	if (h !== -1) {
		hash = s.slice(h + 1);
		s = s.slice(0, h);
	}
	try {
		hash = decodeURIComponent(hash);
	} catch {
		// keep raw
	}
	s = s
		.replace(/^https?:\/\/[^/]+/i, '')
		.replace(/\?.*$/, '')
		.replace(/^\/+/, '')
		.replace(/^(developers\/docs\/|developers\/|docs\/)/i, '')
		.replace(/\.(mdx?|html?)$/i, '')
		.replace(/\/+$/, '')
		.toLowerCase();
	if (docs.byPath.has(s)) return { path: s, hash };
	if (docs.byPath.has(`${s}/overview`)) return { path: `${s}/overview`, hash };
	const paths = [...docs.byPath.keys()];
	const last = s.split('/').pop();
	let suggestions = paths.filter((p) => p.split('/').pop() === last);
	// Pages that moved folders (old URLs such as topics/gateway): accept a unique match.
	if (suggestions.length === 1 && last !== 'overview') return { path: suggestions[0], hash, note: `"${s}" resolved to "${suggestions[0]}".` };
	if (!suggestions.length) suggestions = closeMatches(s, paths);
	if (!suggestions.length) {
		suggestions = [...new Set(searchIndex(docs.index, s.replace(/[/-]/g, ' '), { limit: 5 }).map((r) => docs.index.pages[docs.index.sections[r.section].p].path))];
	}
	throw new ToolError(
		`No docs page "${input}".${suggestions.length ? ` Did you mean: ${suggestions.slice(0, 5).join(', ')}?` : ''} Use search_docs to find pages.`,
	);
}

/** Index of the section matching an anchor or heading text, or -1. */
function findSection(page, wanted) {
	const w = wanted.trim().replace(/^#/, '');
	let i = page.sections.findIndex((s) => s.anchors.includes(w) || s.anchor === w);
	if (i !== -1) return i;
	const k = looseKey(w);
	if (!k) return -1;
	i = page.sections.findIndex((s) => looseKey(s.heading) === k || s.anchors.some((a) => looseKey(a) === k));
	if (i !== -1) return i;
	return page.sections.findIndex((s) => s.level > 0 && looseKey(s.heading).includes(k));
}

function headingList(page, from = 0, maxLevel = 3, max = 40) {
	const items = page.sections.filter((s) => s.level > 0 && s.level <= maxLevel && s.start >= from).map((s) => `${s.heading} (#${s.anchor})`);
	return items.length > max ? [...items.slice(0, max), `… ${items.length - max} more`] : items;
}

function snippet(lines, query) {
	const text = plainText(lines);
	if (text.length <= SNIPPET_CHARS) return text;
	const lower = text.toLowerCase();
	const words = [...new Set(String(query).toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [])];
	const stems = words.map((word) => (word.length > 4 ? word.replace(/s$/, '') : word));
	// Every place a query word occurs, then the window holding the most distinct words
	// (ties: more total characters matched, then the earliest), so a hit deep in a section
	// (a callout, a limit) shows up in the snippet instead of the section's first lines.
	const hits = [];
	stems.forEach((stem, w) => {
		for (let i = lower.indexOf(stem); i !== -1 && hits.length < 2000; i = lower.indexOf(stem, i + 1)) hits.push({ at: i, w, len: stem.length });
	});
	hits.sort((a, b) => a.at - b.at);
	let at = -1;
	let best = [0, 0];
	for (let i = 0; i < hits.length; i++) {
		const seen = new Set();
		let chars = 0;
		for (let j = i; j < hits.length && hits[j].at < hits[i].at + SNIPPET_CHARS - 60; j++) {
			if (!seen.has(hits[j].w)) chars += hits[j].len;
			seen.add(hits[j].w);
		}
		if (seen.size > best[0] || (seen.size === best[0] && chars > best[1])) {
			best = [seen.size, chars];
			at = hits[i].at;
		}
	}
	const start = at > 80 ? text.lastIndexOf(' ', at - 40) + 1 : 0;
	const cut = text.slice(start, start + SNIPPET_CHARS);
	return `${start > 0 ? '…' : ''}${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : cut.length)}…`;
}

function areas(docs) {
	return [...new Set(docs.index.pages.map((p) => p.path.split('/')[0]))].sort();
}

// ---------------------------------------------------------------------------------------
// Tools

const searchDocs = {
	name: 'search_docs',
	title: 'Search Discord docs',
	description:
		'Search the official Discord developer docs and return the best matching pages and sections with snippets and docs.discord.com URLs. ' +
		'Use it first for any Discord API question (endpoints, fields, events, error codes such as 50035, flags such as MESSAGE_CONTENT), then read_doc to read a hit.',
	inputSchema: {
		type: 'object',
		properties: {
			query: { type: 'string', maxLength: 200, description: 'Words, identifiers or error codes to look for.' },
			area: { type: 'string', maxLength: 60, description: 'Optional top-level docs folder to search in, e.g. interactions, resources, topics, events, activities, components.' },
			limit: { type: 'integer', minimum: 1, maximum: 20, default: 8, description: 'Maximum results (default 8).' },
		},
		required: ['query'],
		additionalProperties: false,
	},
	annotations: { readOnlyHint: true, openWorldHint: true },
	async handler(args, ctx) {
		const { query, area, limit } = validate(args, searchDocs.inputSchema);
		const docs = await getDocs(ctx);
		if (area && !areas(docs).includes(area.toLowerCase())) {
			throw new ToolError(`Unknown area "${area}". Areas: ${areas(docs).join(', ')}.`);
		}
		const hits = searchIndex(docs.index, query, { area, limit });
		if (!hits.length) {
			return { text: `No docs sections match "${query}"${area ? ` in ${area}` : ''}. Try other words, an identifier, or drop the area filter.${footer(docs)}` };
		}
		const results = hits.map(({ section, score }) => {
			const sec = docs.index.sections[section];
			const pg = docs.index.pages[sec.p];
			const page = loadPage(docs, pg.path);
			const s = page.sections[sec.i];
			const own = page.lines.slice(s.level > 0 ? s.start + 1 : s.start, s.end);
			return {
				title: pg.title,
				heading: sec.l > 0 ? sec.h : null,
				path: pg.path,
				anchor: sec.a || null,
				url: pageUrl(pg.path, sec.a),
				snippet: snippet(own.length ? own : [pg.description], query),
				score: Math.round(score * 100) / 100,
			};
		});
		const lines = results.map(
			(r, n) => `${n + 1}. **${r.title}${r.heading ? ` › ${r.heading}` : ''}** (path: ${r.path}${r.anchor ? `, section: ${r.anchor}` : ''})\n   ${r.url}\n   ${r.snippet}`,
		);
		const text = `Docs results for "${query}"${area ? ` in ${area}` : ''}:\n\n${lines.join('\n\n')}\n\nRead one with read_doc { path, section }.${footer(docs)}`;
		return { text, data: { query, area: area ?? null, results } };
	},
};

const readDoc = {
	name: 'read_doc',
	title: 'Read a Discord docs page',
	description:
		'Read an official Discord docs page, or one section of it, as clean markdown with absolute links. ' +
		'Pass a path such as "interactions/receiving-and-responding" or a docs URL; long pages are paged with offset.',
	inputSchema: {
		type: 'object',
		properties: {
			path: { type: 'string', maxLength: 300, description: 'Page path like "resources/message", or a docs.discord.com URL (a #anchor selects the section).' },
			section: { type: 'string', maxLength: 200, description: 'Optional heading text or anchor; returns that section with its subsections.' },
			offset: { type: 'integer', minimum: 0, default: 0, description: 'Character offset to continue a truncated read.' },
		},
		required: ['path'],
		additionalProperties: false,
	},
	annotations: { readOnlyHint: true, openWorldHint: true },
	async handler(args, ctx) {
		const { path: input, section, offset } = validate(args, readDoc.inputSchema);
		const docs = await getDocs(ctx);
		const { path, hash, note } = resolvePath(docs, input);
		const page = loadPage(docs, path);
		// Stub pages (the policies) only point at another site: say so instead of returning nothing.
		if (page.externalUrl && !plainText(page.lines).replace(page.title, '').trim()) {
			return {
				text:
					`# ${page.title}\n${pageUrl(path)}\n\nThe docs repository has no text for this page: it redirects to ${page.externalUrl}, ` +
					'which is not part of the docs this server downloads. Read that URL with a web fetch tool, and cite it, ' +
					'instead of treating this page as empty. Paraphrased summaries of the developer policies are in the ' +
					'discord-security-compliance skill (references/policy-summary.md); check their "as of" dates.' +
					footer(docs),
				data: { path, external: true, url: page.externalUrl },
			};
		}
		const wanted = section ?? (hash || null);
		let lines = page.lines;
		let heading = null;
		let anchor = null;
		if (wanted) {
			const i = findSection(page, wanted);
			if (i === -1) {
				throw new ToolError(`No section "${wanted}" in ${path}. Sections: ${headingList(page).join('; ')}.`);
			}
			const s = page.sections[i];
			if (s.level > 0) {
				lines = sectionLines(page, i, true);
				heading = s.heading;
				anchor = s.anchor;
			}
		}
		const body = lines.join('\n').trim();
		const part = window(body, offset);
		const url = pageUrl(path, anchor);
		const head = `# ${page.title}${heading ? ` › ${heading}` : ''}\n${url}\n${note ? `(${note})\n` : ''}${offset ? `(continued from offset ${offset})\n` : ''}\n`;
		let tail = '';
		if (part.truncated) {
			const rest = heading ? [] : headingList(page, 0, 3, 25);
			tail =
				`\n\n[Truncated: characters ${offset}–${part.end} of ${body.length}. Continue with read_doc { path: "${path}"${heading ? `, section: "${anchor}"` : ''}, offset: ${part.end} }` +
				`${!heading && rest.length ? `, or read one section: ${rest.join('; ')}` : ''}.]`;
		}
		return { text: `${head}${part.text}${tail}${footer(docs)}` };
	},
};

// Words that do not identify an object in a heading such as "Message Object" or "Embed Structure".
const GENERIC = /\b(object|objects|structure|structures|fields?|the|json|params?|parameters|query|string|form)\b/gi;
const objectKey = (text) => looseKey(String(text).replace(GENERIC, ' '));
const AREA_RANK = ['resources', 'interactions', 'components', 'events', 'topics', 'monetization', 'activities'];

const getObject = {
	name: 'get_object',
	title: 'Get a Discord object field table',
	description:
		'Return the field table(s) of a Discord object or structure, such as "Message Object", "Embed Structure", "Button" or "Create Message" (its JSON params), with the docs URL. ' +
		'Use it when you need exact field names, types and optionality.',
	inputSchema: {
		type: 'object',
		properties: {
			name: { type: 'string', maxLength: 120, description: 'Object, structure or endpoint name, e.g. "Guild Member Object", "Button", "Embed Structure".' },
			page: { type: 'string', maxLength: 300, description: 'Optional page path to restrict the lookup, e.g. "resources/message".' },
		},
		required: ['name'],
		additionalProperties: false,
	},
	annotations: { readOnlyHint: true, openWorldHint: true },
	async handler(args, ctx) {
		const { name, page: pageArg } = validate(args, getObject.inputSchema);
		const docs = await getDocs(ctx);
		const onlyPage = pageArg ? resolvePath(docs, pageArg).path : null;
		const q = objectKey(name) || looseKey(name);
		const { sections, pages } = docs.index;
		const scored = [];
		sections.forEach((sec, idx) => {
			if (!sec.t) return;
			if (onlyPage && pages[sec.p].path !== onlyPage) return;
			const own = objectKey(sec.h);
			const parent = sec.par >= 0 ? objectKey(sections[sec.par].h) : '';
			let score = 0;
			if (own === q) score = 100;
			else if (parent === q && (!own || own.startsWith(q))) score = 90;
			else if (parent === q) score = 50;
			else if (q.length >= 4 && own && (own.includes(q) || q.includes(own))) score = 20;
			if (score) scored.push({ idx, score });
		});
		if (!scored.length) {
			const names = [...new Set(sections.filter((s) => s.t).map((s) => (objectKey(s.h) ? s.h : s.par >= 0 ? sections[s.par].h : s.h)))];
			const near = closeMatches(name, names, 8);
			throw new ToolError(`No field table found for "${name}"${onlyPage ? ` in ${onlyPage}` : ''}.${near.length ? ` Close matches: ${near.join(', ')}.` : ''} Try search_docs.`);
		}
		const best = Math.max(...scored.map((s) => s.score));
		const rank = (idx) => {
			const area = pages[sections[idx].p].path.split('/')[0];
			const r = AREA_RANK.indexOf(area);
			return r === -1 ? AREA_RANK.length : r;
		};
		const matches = scored.filter((s) => s.score === best).sort((a, b) => rank(a.idx) - rank(b.idx) || a.idx - b.idx);
		const limit = best === 50 ? 4 : 3;
		const blocks = [];
		let used = 0;
		const shown = [];
		for (const m of matches.slice(0, limit)) {
			const sec = sections[m.idx];
			const pg = pages[sec.p];
			const page = loadPage(docs, pg.path);
			const s = page.sections[sec.i];
			const parent = sec.par >= 0 ? sections[sec.par].h : null;
			const body = page.lines.slice(s.start + 1, s.end).join('\n').trim();
			const block = `## ${sec.h}${parent ? ` (${pg.title} › ${parent})` : ` (${pg.title})`}\n${pageUrl(pg.path, sec.a)}\n\n${body}`;
			if (used + block.length > MAX_CHARS && shown.length) break;
			blocks.push(block.length > MAX_CHARS ? `${block.slice(0, MAX_CHARS)}\n\n[Truncated. Read the rest with read_doc { path: "${pg.path}", section: "${sec.a}" }.]` : block);
			used += block.length;
			shown.push(m.idx);
		}
		const others = matches.filter((m) => !shown.includes(m.idx)).slice(0, 8);
		const more = others.length
			? `\n\nAlso matching: ${others.map((m) => `${sections[m.idx].h} (${pageUrl(pages[sections[m.idx].p].path, sections[m.idx].a)})`).join('; ')}. Narrow with the page argument.`
			: '';
		return { text: `${blocks.join('\n\n---\n\n')}${more}${footer(docs)}` };
	},
};

// Changelog ---------------------------------------------------------------------------

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const changelogMemo = new Map();

function parseDate(label) {
	const m = String(label).trim().match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
	const month = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
	if (month === -1) return null;
	return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function changelogEntries(docs) {
	const key = `${docs.meta.commit}|${docs.root}`;
	if (changelogMemo.has(key)) return changelogMemo.get(key);
	const blocks = extractBlocks(loadRaw(docs, 'change-log'), 'Update');
	const seen = new Map();
	const entries = blocks.map(({ attrs, inner }, order) => {
		const body = renderMarkdown(inner, 'change-log');
		const h = body.find((l) => /^#{1,6}\s/.test(l));
		const heading = h ? stripInline(h.replace(/^#{1,6}\s+/, '')) : null;
		const title = objectString(attrs.rss, 'title') ?? heading ?? String(attrs.label);
		let anchor = heading ? slugify(heading) : '';
		if (anchor) {
			const n = seen.get(anchor) ?? 0;
			seen.set(anchor, n + 1);
			if (n) anchor = `${anchor}-${n}`;
		}
		let summary = objectString(attrs.rss, 'description');
		if (!summary) {
			const para = [];
			for (const l of body) {
				if (/^#{1,6}\s/.test(l)) continue;
				if (!l.trim()) {
					if (para.length) break;
					continue;
				}
				para.push(l);
			}
			summary = plainText(para);
		}
		if (summary.length > 300) summary = `${summary.slice(0, 297).replace(/\s\S*$/, '')}…`;
		return { date: parseDate(attrs.label), label: String(attrs.label), title, tags: stringsIn(attrs.tags), summary, anchor, order };
	});
	entries.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.order - b.order);
	changelogMemo.set(key, entries);
	if (changelogMemo.size > 4) changelogMemo.delete(changelogMemo.keys().next().value);
	return entries;
}

const changelog = {
	name: 'changelog',
	title: 'Discord API changelog',
	description:
		'List entries of the official Discord developer changelog, newest first, filtered by date, tags or breaking changes. ' +
		'Use it before relying on a recent or changed feature, or to answer "what changed since X".',
	inputSchema: {
		type: 'object',
		properties: {
			since: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Only entries on or after this date (YYYY-MM-DD).' },
			tags: { type: 'array', items: { type: 'string' }, maxItems: 10, description: 'Only entries with any of these tags, e.g. "Breaking Change", "Interactions", "HTTP API", "Gateway".' },
			breaking_only: { type: 'boolean', default: false, description: 'Only entries tagged "Breaking Change".' },
			limit: {
				type: 'integer',
				minimum: 1,
				maximum: 100,
				default: 15,
				description: 'Maximum entries (default 15). Output is also capped by size; an incomplete result says how to continue.',
			},
			offset: { type: 'integer', minimum: 0, default: 0, description: 'Matching entries to skip, to continue an incomplete list.' },
		},
		additionalProperties: false,
	},
	annotations: { readOnlyHint: true, openWorldHint: true },
	async handler(args, ctx) {
		const { since, tags, breaking_only: breakingOnly, limit, offset } = validate(args, changelog.inputSchema);
		const docs = await getDocs(ctx);
		const all = changelogEntries(docs);
		const wantTags = (tags ?? []).map((t) => t.toLowerCase());
		const isBreaking = (e) => e.tags.some((t) => t.toLowerCase() === 'breaking change');
		const matching = all.filter(
			(e) =>
				(!since || (e.date && e.date >= since)) &&
				(!wantTags.length || e.tags.some((t) => wantTags.includes(t.toLowerCase()))) &&
				(!breakingOnly || isBreaking(e)),
		);
		const knownTags = [...new Set(all.flatMap((e) => e.tags))].sort();
		if (!matching.length) {
			const unknown = (tags ?? []).filter((t) => !knownTags.some((k) => k.toLowerCase() === t.toLowerCase()));
			return {
				text:
					`No changelog entries match${since ? ` since ${since}` : ''}${tags ? ` with tags ${tags.join(', ')}` : ''}${breakingOnly ? ' (breaking only)' : ''}. ` +
					`Latest entry: ${all[0]?.date ?? 'unknown'}.${unknown.length ? ` Unknown tags: ${unknown.join(', ')}. Known tags: ${knownTags.join(', ')}.` : ''}${footer(docs)}`,
				data: { entries: [], total: 0, knownTags },
			};
		}
		if (offset >= matching.length) {
			throw new ToolError(`offset ${offset} is past the end: ${matching.length} entries match.`);
		}
		// Keep the output under MAX_CHARS by showing fewer entries if needed, and say so.
		const shown = [];
		const lines = [];
		let used = 0;
		const requested = matching.slice(offset, offset + limit);
		for (const entry of requested) {
			const e = { ...entry, breaking: isBreaking(entry), url: pageUrl('change-log', entry.anchor) };
			const line = `- ${e.breaking ? '**[Breaking]** ' : ''}**${e.date ?? e.label} · ${e.title}**${e.tags.length ? ` · ${e.tags.join(', ')}` : ''}\n  ${e.summary}\n  ${e.url}`;
			if (used + line.length > MAX_CHARS && shown.length) break;
			used += line.length + 1;
			shown.push(e);
			lines.push(line);
		}
		const first = offset + 1;
		const last = offset + shown.length;
		const next = last < matching.length ? last : null;
		let more = '';
		if (next !== null) {
			const filters = [since && `since: "${since}"`, tags && `tags: ${JSON.stringify(tags)}`, breakingOnly && 'breaking_only: true'].filter(Boolean);
			const why =
				shown.length < requested.length
					? `the output size cap stopped at ${shown.length} of the ${requested.length} requested`
					: `limit is ${limit}`;
			more =
				`\n\n**[Incomplete: entries ${first}–${last} of ${matching.length} shown (${why}); ${matching.length - last} more match.** ` +
				`Continue with changelog { ${[...filters, `offset: ${next}`].join(', ')} }.]`;
		}
		const text =
			`Discord changelog: entries ${first}–${last} of ${matching.length} matching, newest first.\n\n${lines.join('\n')}${more}\n\n` +
			`Full entry: read_doc { path: "change-log", section: "<anchor>" }.${footer(docs)}`;
		return {
			text,
			data: {
				total: matching.length,
				offset,
				next_offset: next,
				complete: next === null,
				entries: shown.map(({ order, label, ...e }) => e),
			},
		};
	},
};

// Permissions and intents --------------------------------------------------------------

const permMemo = new Map();
function permissionTable(docs) {
	const key = `${docs.meta.commit}|${docs.root}`;
	if (!permMemo.has(key)) {
		const page = loadPage(docs, 'topics/permissions');
		const parsed = parsePermissions(page);
		const s = page.sections.find((x) => looseKey(x.heading) === 'bitwisepermissionflags');
		permMemo.set(key, { ...parsed, url: pageUrl('topics/permissions', s?.anchor) });
	}
	return permMemo.get(key);
}

function lookupFlags(names, table, kind, extraHint) {
	const byName = new Map(table.map((f) => [f.name, f]));
	const found = [];
	const errors = [];
	for (const raw of names) {
		const name = normalizeFlagName(raw);
		const flag = byName.get(name);
		if (flag) {
			if (!found.includes(flag)) found.push(flag);
			continue;
		}
		const hint = extraHint?.(name);
		const near = closeMatches(name, [...byName.keys()]);
		errors.push(`${raw}${hint ? ` (${hint})` : near.length ? ` (did you mean ${near.join(', ')}?)` : ''}`);
	}
	if (errors.length) throw new ToolError(`Unknown ${kind}: ${errors.join('; ')}.`);
	return found.sort((a, b) => a.bit - b.bit);
}

function splitBits(value, table) {
	const flags = table.filter((f) => (value & f.value) !== 0n).sort((a, b) => a.bit - b.bit);
	let rest = value;
	for (const f of flags) rest &= ~f.value;
	const unknownBits = [];
	for (let bit = 0; rest > 0n; bit++, rest >>= 1n) if (rest & 1n) unknownBits.push(bit);
	return { flags, unknownBits };
}

const fmtFlag = (f) => `${f.name} (1 << ${f.bit})${f.privileged ? ' [privileged]' : ''}`;

const permissions = {
	name: 'permissions',
	title: 'Convert Discord permissions',
	description:
		'Convert Discord permission flag names to a bitfield and back, using the permission table parsed from the docs; also flags permissions that need 2FA. ' +
		'Use it to build invite permissions or decode a permissions string.',
	inputSchema: {
		type: 'object',
		properties: {
			names: { type: 'array', items: { type: 'string' }, maxItems: 64, description: 'Flag names like SEND_MESSAGES (discord.js style SendMessages also works).' },
			bitfield: { type: 'string', maxLength: 42, description: 'Permissions as a decimal string, e.g. "2112".' },
		},
		additionalProperties: false,
	},
	annotations: { readOnlyHint: true, openWorldHint: true },
	async handler(args, ctx) {
		const { names, bitfield } = validate(args, permissions.inputSchema);
		if (!names && !bitfield) throw new ToolError('Pass names (array of flag names), bitfield (decimal string), or both.');
		const docs = await getDocs(ctx);
		const { flags, roleFlags, url } = permissionTable(docs);
		const out = [];
		const data = {};
		const describe = (list) => {
			const twoFa = list.filter((f) => f.twoFactor).map((f) => f.name);
			const notes = list.filter((f) => f.note).map((f) => `${f.name}: ${f.note}`);
			return [
				`- flags (${list.length}): ${list.map(fmtFlag).join(', ') || 'none'}`,
				`- need owner 2FA on guilds that require it: ${twoFa.join(', ') || 'none'}`,
				...notes.map((n) => `- note: ${n}`),
			];
		};
		if (names) {
			const list = lookupFlags(names, flags, 'permission flag(s)', (n) =>
				roleFlags.includes(n) ? `${n} is a role flag (Role Flags table), not a permission` : null,
			);
			const value = list.reduce((acc, f) => acc | f.value, 0n);
			out.push(`**Names → bitfield**`, `- decimal: ${value}`, `- hex: ${hex(value)}`, ...describe(list));
			data.fromNames = { decimal: value.toString(), hex: hex(value), flags: list.map((f) => f.name), twoFactor: list.filter((f) => f.twoFactor).map((f) => f.name) };
		}
		if (bitfield) {
			const value = parseBitfield(bitfield);
			const { flags: list, unknownBits } = splitBits(value, flags);
			if (out.length) out.push('');
			out.push(`**Bitfield ${value} (${hex(value)}) → names**`, ...describe(list));
			if (unknownBits.length) out.push(`- bits not in the docs table: ${unknownBits.join(', ')}`);
			if (list.some((f) => f.name === 'ADMINISTRATOR')) out.push('- ADMINISTRATOR is set: it grants every permission and bypasses channel overwrites.');
			data.fromBitfield = { decimal: value.toString(), hex: hex(value), flags: list.map((f) => f.name), unknownBits, twoFactor: list.filter((f) => f.twoFactor).map((f) => f.name) };
		}
		out.push('', `Table: ${url}`);
		return { text: `${out.join('\n')}${footer(docs)}`, data };
	},
};

const intentMemo = new Map();
function intentTable(docs) {
	const key = `${docs.meta.commit}|${docs.root}`;
	if (!intentMemo.has(key)) {
		const page = loadPage(docs, 'events/gateway');
		const { intents } = parseIntents(page);
		let events = new Set();
		try {
			events = parseEventNames(loadPage(docs, 'events/gateway-events'));
		} catch {
			// Optional: only used to tell unknown events from intent-free ones.
		}
		const anchorOf = (h) => page.sections.find((x) => looseKey(x.heading) === looseKey(h))?.anchor;
		intentMemo.set(key, {
			intents,
			events,
			url: pageUrl('events/gateway', anchorOf('List of Intents')),
			privilegedUrl: pageUrl('events/gateway', anchorOf('Privileged Intents')),
			contentUrl: pageUrl('events/gateway', anchorOf('Message Content Intent')),
		});
	}
	return intentMemo.get(key);
}

const intents = {
	name: 'intents',
	title: 'Convert Discord gateway intents',
	description:
		'Convert Gateway intent names to a bitfield and back, or find which intents deliver given Gateway events (e.g. MESSAGE_CREATE), flagging privileged intents. ' +
		'Uses the intents list parsed from the docs.',
	inputSchema: {
		type: 'object',
		properties: {
			names: { type: 'array', items: { type: 'string' }, maxItems: 32, description: 'Intent names like GUILD_MESSAGES (GuildMessages also works).' },
			bitfield: { type: 'string', maxLength: 42, description: 'Intents as a decimal string, e.g. "33281".' },
			events: { type: 'array', items: { type: 'string' }, maxItems: 64, description: 'Gateway event names like MESSAGE_CREATE or GUILD_MEMBER_ADD.' },
		},
		additionalProperties: false,
	},
	annotations: { readOnlyHint: true, openWorldHint: true },
	async handler(args, ctx) {
		const { names, bitfield, events } = validate(args, intents.inputSchema);
		if (!names && !bitfield && !events) throw new ToolError('Pass names, bitfield, events, or a combination.');
		const docs = await getDocs(ctx);
		const table = intentTable(docs);
		const out = [];
		const data = {};
		let mentionsContent = false;
		const privilegedLine = (list) => {
			const p = list.filter((i) => i.privileged).map((i) => i.name);
			return p.length ? [`- privileged (enable in the Developer Portal; verified apps need approval): ${p.join(', ')} — ${table.privilegedUrl}`] : [];
		};
		if (names) {
			const list = lookupFlags(names, table.intents, 'intent(s)');
			const value = list.reduce((acc, i) => acc | i.value, 0n);
			out.push(`**Names → bitfield**`, `- decimal: ${value}`, `- hex: ${hex(value)}`, `- intents: ${list.map(fmtFlag).join(', ')}`, ...privilegedLine(list));
			mentionsContent ||= list.some((i) => i.name === 'MESSAGE_CONTENT');
			data.fromNames = { decimal: value.toString(), hex: hex(value), intents: list.map((i) => i.name), privileged: list.filter((i) => i.privileged).map((i) => i.name) };
		}
		if (bitfield) {
			const value = parseBitfield(bitfield);
			const { flags: list, unknownBits } = splitBits(value, table.intents);
			if (out.length) out.push('');
			out.push(`**Bitfield ${value} (${hex(value)}) → names**`, `- intents: ${list.map(fmtFlag).join(', ') || 'none'}`, ...privilegedLine(list));
			if (unknownBits.length) out.push(`- bits not in the docs list: ${unknownBits.join(', ')}`);
			mentionsContent ||= list.some((i) => i.name === 'MESSAGE_CONTENT');
			data.fromBitfield = { decimal: value.toString(), hex: hex(value), intents: list.map((i) => i.name), unknownBits };
		}
		if (events) {
			if (out.length) out.push('');
			out.push('**Events → intents**');
			const needed = new Map();
			const mapping = {};
			const knownNames = [...new Set([...table.events, ...table.intents.flatMap((i) => i.events.map((e) => e.name))])];
			for (const raw of events) {
				const ev = normalizeFlagName(raw);
				const by = table.intents.filter((i) => i.events.some((e) => e.name === ev));
				if (by.length) {
					for (const i of by) needed.set(i.name, i);
					const notes = [...new Set(by.flatMap((i) => i.events.filter((e) => e.name === ev && e.note).map((e) => e.note)))];
					out.push(`- ${ev}: ${by.map(fmtFlag).join(' or ')}${notes.length ? ` (note: ${notes.join(' ')})` : ''}`);
					mapping[ev] = by.map((i) => i.name);
					if (by.some((i) => i.name === 'GUILD_MESSAGES' || i.name === 'DIRECT_MESSAGES')) mentionsContent = true;
				} else if (table.events.has(ev)) {
					out.push(`- ${ev}: not tied to an intent; always sent.`);
					mapping[ev] = [];
				} else if (ev === 'MESSAGE_CONTENT') {
					out.push('- MESSAGE_CONTENT is an intent, not an event.');
					mentionsContent = true;
				} else {
					const near = closeMatches(ev, knownNames);
					out.push(`- ${ev}: not a Gateway receive event in the docs${near.length ? ` (did you mean ${near.join(', ')}?)` : ''}.`);
					mapping[ev] = null;
				}
			}
			const list = [...needed.values()].sort((a, b) => a.bit - b.bit);
			if (list.length) {
				const value = list.reduce((acc, i) => acc | i.value, 0n);
				out.push(`- all intents above combined: ${value} (${hex(value)}). Where an event lists "or", pick the guild and/or DM intent you need.`, ...privilegedLine(list));
			}
			data.fromEvents = mapping;
		}
		if (mentionsContent) {
			const mc = table.intents.find((i) => i.name === 'MESSAGE_CONTENT');
			if (mc) out.push('', `MESSAGE_CONTENT (1 << ${mc.bit}) is privileged and delivers no events; it gates message content fields (content, embeds, attachments, components, poll) in events and API responses. See ${table.contentUrl}`);
		}
		out.push('', `Intents list: ${table.url}`);
		return { text: `${out.join('\n')}${footer(docs)}`, data };
	},
};

// Snowflake and refresh -----------------------------------------------------------------

const snowflake = {
	name: 'snowflake',
	title: 'Decode a Discord snowflake',
	description:
		'Decode a Discord snowflake ID into its creation time (ISO and unix ms), worker id, process id and increment. ' +
		'Use it to see when a user, message, guild or other object was created. Works offline.',
	inputSchema: {
		type: 'object',
		properties: { id: { type: 'string', maxLength: 20, description: 'The snowflake as a decimal string, e.g. "175928847299117063".' } },
		required: ['id'],
		additionalProperties: false,
	},
	annotations: { readOnlyHint: true, openWorldHint: false },
	async handler(args) {
		const { id } = validate(args, snowflake.inputSchema);
		const s = decodeSnowflake(id);
		const future = s.timestampMs > Date.now() + 60_000;
		const text = [
			`Snowflake ${s.id}`,
			`- created: ${s.iso} (unix ms ${s.timestampMs})`,
			`- worker id: ${s.workerId}, process id: ${s.processId}, increment: ${s.increment}`,
			...(future ? ['- warning: this timestamp is in the future, so the id is probably not a real snowflake.'] : []),
			'',
			`Format (Discord epoch 1420070400000): ${pageUrl('reference', 'snowflakes')}`,
		].join('\n');
		return { text, data: s };
	},
};

const refreshDocs = {
	name: 'refresh_docs',
	title: 'Refresh the Discord docs cache',
	description:
		'Refresh the local copy of the Discord docs now (normally automatic every 24 h) and report the docs commit, file count, cache folder and age. ' +
		'Use it when the docs seem outdated or after a docs download error.',
	inputSchema: { type: 'object', properties: {}, additionalProperties: false },
	annotations: { readOnlyHint: true, openWorldHint: true },
	async handler(args, ctx) {
		validate(args, refreshDocs.inputSchema);
		const started = Date.now();
		const docs = await getDocs(ctx, { force: true });
		const info = cacheInfo(ctx, docs);
		const r = docs.refreshed;
		const status = docs.local
			? 'Rebuilt the index from the local test copy (DISCORD_DEV_DOCS_DIR); no network used.'
			: r?.unchanged
				? 'Checked GitHub: the docs have not changed since the cached copy, so nothing was downloaded.'
				: `Downloaded ${r?.meta?.downloadBytes ? `${(r.meta.downloadBytes / 1024 ** 2).toFixed(1)} MiB` : 'the docs'} from GitHub and rebuilt the index.`;
		const data = {
			commit: docs.meta.commit,
			fileCount: docs.meta.fileCount ?? docs.index.pages.length,
			sections: docs.index.sections.length,
			folder: info.folder,
			bytes: info.bytes,
			fetchedAt: docs.meta.fetchedAt,
			unchanged: Boolean(r?.unchanged),
			ms: Date.now() - started,
		};
		const text = [
			status,
			`- docs commit: ${data.commit}${docs.local ? '' : ` (https://github.com/discord/discord-api-docs/tree/${data.commit})`}`,
			`- pages: ${data.fileCount}, sections indexed: ${data.sections}`,
			`- cache folder: ${data.folder} (${(data.bytes / 1024 ** 2).toFixed(1)} MiB)`,
			`- fetched: ${data.fetchedAt} (${ageText(data.fetchedAt)}), took ${(data.ms / 1000).toFixed(1)} s`,
		].join('\n');
		return { text, data };
	},
};

export const tools = [searchDocs, readDoc, getObject, changelog, permissions, intents, snowflake, refreshDocs];
