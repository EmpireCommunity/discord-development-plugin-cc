// Turn the Discord docs' Mintlify MDX into clean markdown, split into heading-level sections.
//
// What is handled: frontmatter, import/export lines, MDX comments, <ManualAnchor> (kept as
// section anchors), <Route> (rendered as "GET /path"), callouts (<Info>, <Warning>, ...)
// turned into blockquotes, <Update> changelog blocks, cards, accordions, tabs, steps,
// icons and embeds (dropped), relative links made absolute, images dropped, and
// padded tables compacted. Code blocks are copied verbatim.

export const DOCS_BASE = 'https://docs.discord.com/developers/';

const ANCHOR_MARK = '\u0001anchor:';
const ANCHOR_END = '\u0002';
const CALLOUTS = new Set(['Info', 'Warning', 'Tip', 'Note', 'Danger', 'Check', 'Callout']);
const TITLED = new Set(['Accordion', 'Tab', 'Step', 'Expandable', 'ParamField', 'ResponseField']);

/** Official URL for a page path such as "interactions/overview", with an optional anchor. */
export function pageUrl(path, anchor) {
	return `${DOCS_BASE}${path}${anchor ? `#${anchor}` : ''}`;
}

/** Heading text to anchor id like the docs site: lowercase, punctuation except & _ - dropped, spaces to hyphens. */
export function slugify(text) {
	return stripInline(text)
		.toLowerCase()
		.trim()
		.replace(/[^\p{L}\p{N}\s_&-]/gu, '')
		.replace(/\s/g, '-');
}

/** Loose key for comparing anchors and headings: letters and digits only. */
export function looseKey(text) {
	return String(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** Markdown inline text to plain text (links to their text, no emphasis or code marks). */
export function stripInline(text) {
	return String(text)
		.replace(new RegExp(`${ANCHOR_MARK}[^${ANCHOR_END}]*${ANCHOR_END}`, 'g'), '')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\\([\\`*_{}[\]()#+\-.!|<>])/g, '$1')
		.replace(/[`*]|(^|\s)_+|_+(\s|$)/g, '$1$2')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Parse "---\nkey: value\n---" frontmatter. Values are unquoted; nested YAML is ignored. */
function splitFrontmatter(raw) {
	const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
	const meta = {};
	if (!text.startsWith('---\n')) return { meta, body: text };
	const end = text.indexOf('\n---', 4);
	if (end === -1) return { meta, body: text };
	for (const line of text.slice(4, end).split('\n')) {
		const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
		if (m) meta[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
	}
	return { meta, body: text.slice(text.indexOf('\n', end + 1) + 1) };
}

// ---------------------------------------------------------------------------------------
// JSX tag scanning

const isComponentName = (name) => /^[A-Z]/.test(name) && /[a-z]/.test(name);

/**
 * Read a JSX opening tag that starts at lines[li][col] === '<'. The tag may span lines
 * (attributes such as rss={{ ... }}). Returns null when it is not a well-formed tag.
 */
function readTag(lines, li, col) {
	const m = lines[li].slice(col).match(/^<([A-Za-z][\w.]*)/);
	if (!m) return null;
	let attrs = '';
	let quote = null;
	let depth = 0;
	let l = li;
	let c = col + m[0].length;
	while (l < lines.length && l < li + 40) {
		const line = lines[l];
		for (; c < line.length; c++) {
			const ch = line[c];
			if (quote) {
				if (ch === quote) quote = null;
			} else if (ch === '"' || ch === "'" || (ch === '`' && depth > 0)) quote = ch;
			else if (ch === '{') depth++;
			else if (ch === '}') depth--;
			else if (ch === '>' && depth === 0) {
				const selfClosing = attrs.trimEnd().endsWith('/');
				return {
					name: m[1],
					attrs: parseAttrs(selfClosing ? attrs.trimEnd().slice(0, -1) : attrs),
					selfClosing,
					endLine: l,
					endCol: c + 1,
				};
			}
			attrs += ch;
		}
		attrs += '\n';
		l++;
		c = 0;
	}
	return null;
}

/** Parse JSX attributes: key="v", key='v', key={expr} (kept as raw text), bare key. */
export function parseAttrs(text) {
	const out = {};
	let i = 0;
	while (i < text.length) {
		const m = text.slice(i).match(/^\s*([A-Za-z_][\w-]*)/);
		if (!m) {
			i++;
			continue;
		}
		const key = m[1];
		i += m[0].length;
		const eq = text.slice(i).match(/^\s*=\s*/);
		if (!eq) {
			out[key] = true;
			continue;
		}
		i += eq[0].length;
		const q = text[i];
		if (q === '"' || q === "'") {
			const end = text.indexOf(q, i + 1);
			out[key] = text.slice(i + 1, end === -1 ? text.length : end);
			i = end === -1 ? text.length : end + 1;
		} else if (q === '{') {
			let depth = 0;
			let j = i;
			let quote = null;
			for (; j < text.length; j++) {
				const ch = text[j];
				if (quote) {
					if (ch === quote) quote = null;
				} else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
				else if (ch === '{') depth++;
				else if (ch === '}' && --depth === 0) break;
			}
			out[key] = text.slice(i + 1, j);
			i = j + 1;
		} else {
			const v = text.slice(i).match(/^\S+/);
			out[key] = v ? v[0] : '';
			i += v ? v[0].length : 1;
		}
	}
	return out;
}

/** String literals inside a JSX expression, e.g. tags={["A", "B"]} -> ["A", "B"]. */
export function stringsIn(expr) {
	return [...String(expr ?? '').matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);
}

/** Value of `key: "..."` inside an object expression such as rss={{ title: "..." }}. */
export function objectString(expr, key) {
	const m = String(expr ?? '').match(new RegExp(`\\b${key}\\s*:\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|'((?:[^'\\\\]|\\\\.)*)')`));
	return m ? (m[1] ?? m[2]).replace(/\\(.)/g, '$1') : undefined;
}

/** Find the matching </Name> after an opening tag, counting nested <Name> openings. */
function findClose(lines, name, li, col) {
	const open = new RegExp(`<${name}(?=[\\s>/])`, 'g');
	const close = `</${name}>`;
	let depth = 1;
	for (let l = li; l < lines.length; l++) {
		const line = l === li ? lines[l].slice(col) : lines[l];
		const offset = l === li ? col : 0;
		// Walk events on this line in order.
		const events = [];
		for (const m of line.matchAll(open)) {
			const selfClose = /^[^>]*\/>/.test(line.slice(m.index));
			if (!selfClose) events.push({ at: m.index, d: 1 });
		}
		let k = line.indexOf(close);
		while (k !== -1) {
			events.push({ at: k, d: -1 });
			k = line.indexOf(close, k + 1);
		}
		events.sort((a, b) => a.at - b.at);
		for (const e of events) {
			depth += e.d;
			if (depth === 0) return { line: l, col: offset + e.at, endCol: offset + e.at + close.length };
		}
	}
	return null;
}

function dedent(lines) {
	let min = Infinity;
	for (const line of lines) {
		if (!line.trim()) continue;
		min = Math.min(min, line.match(/^[ \t]*/)[0].length);
	}
	return min === Infinity || min === 0 ? lines : lines.map((line) => line.slice(min));
}

// ---------------------------------------------------------------------------------------
// Inline transforms (text outside code spans)

function absolutize(url, path) {
	if (url.startsWith('/developers/')) return `https://docs.discord.com${url}`;
	if (url.startsWith('#')) return `${pageUrl(path)}${url}`;
	if (url.startsWith('/')) return `https://docs.discord.com${url}`;
	return url;
}

function routeText(method, inner) {
	const route = stripInline(inner.replace(/\\([{}])/g, '$1')).replace(/\s+/g, '');
	return `\`${method ? `${method} ` : ''}${route}\``;
}

function transformText(text, path, inTable) {
	let out = text;
	out = out.replace(/<Route\s+method=["'](\w+)["']\s*>([\s\S]*?)<\/Route>/g, (_, method, inner) => routeText(method, inner));
	out = out.replace(/<!--[\s\S]*?-->/g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
	out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
	out = out.replace(/<(?:img|video|iframe)\b[^>]*>(?:<\/(?:video|iframe)>)?/gi, '');
	out = out.replace(/<\/?(?:u|span|div|p|center|small)\b[^>]*>/gi, '');
	out = out.replace(/<br\s*\/?>/gi, inTable ? '<br>' : ' ');
	// Remaining JSX tags: drop the tag, keep the text between tags.
	out = out.replace(/<\/?([A-Z][\w.]*)(?:\s(?:[^<>{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)?\/?>/g, (tag, name) =>
		isComponentName(name) ? '' : tag,
	);
	out = out.replace(/\]\(([^)\s]+)\)/g, (_, url) => `](${absolutize(url, path)})`);
	out = out.replace(/^(\s*\[[^\]]+\]:\s*)(\S+)/, (_, lead, url) => `${lead}${absolutize(url, path)}`);
	return out;
}

/** Apply transformText to the parts of a line that are not inline code. */
function transformLine(line, path) {
	const inTable = /^\s*\|/.test(line);
	// Anchors first: some ids contain backticks, which would confuse the code-span split.
	// Media tags too, since their alt text may contain backticks.
	const anchored = line
		.replace(
			/<ManualAnchor\s+id=["']([^"']+)["']\s*\/>|<a\s+id=["']([^"']+)["']\s*\/?>(?:<\/a>)?/g,
			(_, a, b) => `${ANCHOR_MARK}${a ?? b}${ANCHOR_END}`,
		)
		.replace(/<(?:img|video|iframe)\b(?:[^>{}]|\{\{[^}]*\}\}|\{[^}]*\})*>(?:<\/(?:video|iframe)>)?/gi, '');
	const parts = anchored.split(/(`+[^`]*?`+)/);
	let out = parts.map((part, i) => (i % 2 ? part : transformText(part, path, inTable))).join('');
	if (inTable) out = out.replace(/[ \t]{2,}/g, ' ').replace(/-{4,}/g, '---');
	return out;
}

// ---------------------------------------------------------------------------------------
// Block rendering

function renderComponent(name, attrs, inner, path) {
	const body = renderLines(dedent(inner), path);
	const title = typeof attrs.title === 'string' ? transformText(attrs.title, path, false) : '';
	if (name === 'Route') return [routeText(attrs.method, inner.join(' '))];
	if (CALLOUTS.has(name)) {
		const lines = [`> **${name}**`, ...body.map((l) => (l.trim() ? `> ${l}` : '>'))];
		while (lines.length > 1 && lines.at(-1) === '>') lines.pop();
		return ['', ...lines, ''];
	}
	if (name === 'Update') {
		// Changelog entry: put "date · tags" right under the entry's first heading.
		const tags = stringsIn(attrs.tags);
		const stamp = `*${attrs.label ?? ''}${tags.length ? ` · ${tags.join(', ')}` : ''}*`;
		const h = body.findIndex((l) => /^#{1,6}\s/.test(l));
		if (h === -1) return ['', stamp, '', ...body, ''];
		return ['', ...body.slice(0, h + 1), '', stamp, ...body.slice(h + 1), ''];
	}
	if (name === 'Card' || name === 'ImageCard') {
		const text = body.map((l) => l.trim()).filter(Boolean).join(' ');
		const label = attrs.href ? `[${title}](${absolutize(attrs.href, path)})` : `**${title}**`;
		return [`- ${label}${text ? `: ${text}` : ''}`];
	}
	if (TITLED.has(name) && title) return ['', `**${title}**`, '', ...body, ''];
	return body;
}

function renderSelfClosing(name, attrs, path) {
	if (name === 'ManualAnchor' && attrs.id) return [`${ANCHOR_MARK}${attrs.id}${ANCHOR_END}`];
	if (name === 'ImageCard' && attrs.href) return [`- [${attrs.title ?? attrs.href}](${absolutize(attrs.href, path)})`];
	return [];
}

/** Render MDX lines to markdown lines. Recursive for component bodies. */
function renderLines(input, path) {
	const lines = [...input];
	const out = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];

		// Fenced code: copy verbatim until the closing fence.
		const fence = line.match(/^\s*(`{3,}|~{3,})/);
		if (fence) {
			const marker = fence[1];
			out.push(line);
			while (++i < lines.length) {
				out.push(lines[i]);
				const t = lines[i].trim();
				if (t.startsWith(marker) && /^[`~]+$/.test(t)) break;
			}
			continue;
		}

		// MDX module syntax at column 0: import lines, export blocks.
		if (/^import\s.+from\s|^import\s+['"]/.test(line)) continue;
		if (/^export\s/.test(line)) {
			let depth = 0;
			for (; i < lines.length; i++) {
				depth += (lines[i].match(/[{([]/g) ?? []).length - (lines[i].match(/[})\]]/g) ?? []).length;
				if (depth <= 0) break;
			}
			continue;
		}

		// MDX and HTML comments that span lines, and media tags (dropped).
		const trimmed = line.trim();
		if (/^<(?:img|video|iframe)\b/i.test(trimmed) && !trimmed.includes('>')) {
			while (i < lines.length && !lines[i].includes('>')) i++;
			continue;
		}
		if ((trimmed.startsWith('{/*') && !trimmed.includes('*/}')) || (trimmed.startsWith('<!--') && !trimmed.includes('-->'))) {
			const end = trimmed.startsWith('{/*') ? '*/}' : '-->';
			while (i < lines.length && !lines[i].includes(end)) i++;
			continue;
		}

		// A component that starts the line.
		const start = line.search(/\S/);
		const tagName = line.slice(start).match(/^<([A-Z][\w.]*)(?=[\s/>]|$)/)?.[1];
		if (tagName && isComponentName(tagName) && tagName !== 'ManualAnchor') {
			const tag = readTag(lines, i, start);
			if (tag) {
				if (tag.selfClosing) {
					out.push(...renderSelfClosing(tag.name, tag.attrs, path));
					const rest = lines[tag.endLine].slice(tag.endCol);
					if (rest.trim()) {
						lines[tag.endLine] = rest;
						i = tag.endLine - 1;
					} else i = tag.endLine;
					continue;
				}
				const close = findClose(lines, tag.name, tag.endLine, tag.endCol);
				if (close) {
					const inner = [];
					if (close.line === tag.endLine) {
						inner.push(lines[tag.endLine].slice(tag.endCol, close.col));
					} else {
						const first = lines[tag.endLine].slice(tag.endCol);
						if (first.trim()) inner.push(first);
						inner.push(...lines.slice(tag.endLine + 1, close.line));
						const last = lines[close.line].slice(0, close.col);
						if (last.trim()) inner.push(last);
					}
					out.push(...renderComponent(tag.name, tag.attrs, inner, path));
					const rest = lines[close.line].slice(close.endCol);
					if (rest.trim()) {
						lines[close.line] = rest;
						i = close.line - 1;
					} else i = close.line;
					continue;
				}
			}
		}

		out.push(transformLine(line, path));
	}
	return out;
}

// ---------------------------------------------------------------------------------------
// Pages and sections

/**
 * Parse one docs page.
 * @returns {{ path, title, description, externalUrl, lines: string[], sections: Section[] }}
 * externalUrl is the frontmatter `url` of stub pages whose text lives on another site (policies).
 * Section: { level, heading, anchor, anchors, start, end } where start/end are line indexes
 * of the section's own content (heading line included, next heading excluded).
 */
export function parsePage(raw, path) {
	const { meta, body } = splitFrontmatter(raw);
	const rendered = renderLines(body.split('\n'), path);

	const title = meta.title || meta.sidebarTitle || path.split('/').pop();
	const lines = [];
	const sections = [{ level: 0, heading: title, anchor: '', anchors: [slugify(title)], start: 0, end: 0 }];
	const seen = new Map();
	let pending = [];
	let fence = null;
	let blank = false;

	const markRe = new RegExp(`${ANCHOR_MARK}([^${ANCHOR_END}]*)${ANCHOR_END}`, 'g');
	for (const rawLine of rendered) {
		const t = rawLine.trim();
		if (fence) {
			lines.push(rawLine);
			if (t.startsWith(fence) && /^[`~]+$/.test(t)) fence = null;
			continue;
		}
		const f = t.match(/^(`{3,}|~{3,})/);
		if (f) fence = f[1];

		const marks = [...rawLine.matchAll(markRe)].map((m) => m[1]);
		const line = marks.length ? rawLine.replace(markRe, '').trimEnd() : rawLine;
		const h = !f && line.match(/^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
		if (h) {
			const heading = stripInline(h[2]);
			let slug = slugify(heading);
			const n = seen.get(slug) ?? 0;
			seen.set(slug, n + 1);
			if (n) slug = `${slug}-${n}`;
			const anchors = [...pending, ...marks, slug].filter(Boolean);
			pending = [];
			sections.at(-1).end = lines.length;
			sections.push({ level: h[1].length, heading, anchor: anchors[0] ?? '', anchors, start: lines.length, end: 0 });
		} else if (marks.length) {
			// An anchor not attached to a heading (e.g. before a bold title): note it as an
			// alias of the section it lives in, unless a heading follows right away.
			pending.push(...marks);
			if (!line.trim()) continue;
		} else if (pending.length && line.trim()) {
			sections.at(-1).anchors.push(...pending);
			pending = [];
		}
		// Collapse runs of blank lines.
		const isBlank = !line.trim();
		if (isBlank && (blank || !lines.length)) continue;
		blank = isBlank;
		lines.push(line);
	}
	sections.at(-1).end = lines.length;
	if (pending.length) sections.at(-1).anchors.push(...pending);
	if (sections[0].end === 0 && sections.length > 1) sections.shift();
	return { path, title, description: meta.description ?? '', externalUrl: String(meta.url ?? '').startsWith('https://') ? meta.url : null, lines, sections };
}

/** Lines of a section, optionally including its subsections (until a heading of the same or higher level). */
export function sectionLines(page, index, withChildren = true) {
	const s = page.sections[index];
	let end = s.end;
	if (withChildren && s.level > 0) {
		let j = index + 1;
		while (j < page.sections.length && page.sections[j].level > s.level) j++;
		end = j < page.sections.length ? page.sections[j].start : page.lines.length;
	}
	return page.lines.slice(s.start, end);
}

/** Plain text of markdown lines, for indexing and snippets. */
export function plainText(lines) {
	return lines
		.filter((l) => !/^\s*\|?\s*:?-{3,}/.test(l) && !/^\s*(`{3,}|~{3,})/.test(l))
		.map((l) => stripInline(l.replace(/^\s*>\s?/, '').replace(/^#{1,6}\s+/, '').replace(/\|/g, ' ')))
		.filter(Boolean)
		.join(' ');
}

/** Markdown table rows in a list of lines, as arrays of trimmed cells. */
export function tableRows(lines) {
	const rows = [];
	for (const line of lines) {
		if (!/^\s*\|/.test(line)) continue;
		const cells = line
			.trim()
			.replace(/^\||\|$/g, '')
			.split(/(?<!\\)\|/)
			.map((c) => c.trim());
		if (cells.every((c) => /^:?-{3,}:?$/.test(c))) continue;
		rows.push(cells);
	}
	return rows;
}

/** Extract all <Name ...>...</Name> blocks from raw MDX, with attributes and dedented inner lines. */
export function extractBlocks(raw, name) {
	const { body } = splitFrontmatter(raw);
	const lines = body.split('\n');
	const blocks = [];
	for (let i = 0; i < lines.length; i++) {
		const col = lines[i].indexOf(`<${name}`);
		if (col === -1 || !/[\s>]/.test(lines[i][col + name.length + 1] ?? '\n')) continue;
		const tag = readTag(lines, i, col);
		if (!tag || tag.selfClosing) continue;
		const close = findClose(lines, name, tag.endLine, tag.endCol);
		if (!close) continue;
		const inner = close.line === tag.endLine
			? [lines[tag.endLine].slice(tag.endCol, close.col)]
			: [lines[tag.endLine].slice(tag.endCol), ...lines.slice(tag.endLine + 1, close.line), lines[close.line].slice(0, close.col)];
		blocks.push({ attrs: tag.attrs, inner: dedent(inner.filter((l, k) => k > 0 && k < inner.length - 1 ? true : l.trim())) });
		i = close.line;
	}
	return blocks;
}

/** Render raw MDX lines (for example an extracted block) to markdown lines. */
export function renderMarkdown(lines, path) {
	return renderLines(lines, path);
}
