// Bitfield helpers parsed from the docs: permission flags, gateway intents, snowflakes.
// Tables are read from the cached docs every time the docs change, never hard-coded,
// except the Discord epoch (developers/reference.mdx, "Snowflakes").

import { ToolError } from './context.mjs';
import { looseKey, sectionLines, stripInline, tableRows } from './mdx.mjs';

export const DISCORD_EPOCH = 1420070400000n;

/** "SendMessages", "send messages", "send-messages" -> "SEND_MESSAGES". */
export function normalizeFlagName(name) {
	return String(name)
		.trim()
		.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
		.replace(/[\s.-]+/g, '_')
		.toUpperCase();
}

function levenshtein(a, b) {
	const row = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		let prev = row[0];
		row[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const tmp = row[j];
			row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = tmp;
		}
	}
	return row[b.length];
}

/** Up to `max` candidates close to `name` (substring or small edit distance). */
export function closeMatches(name, candidates, max = 5) {
	const q = String(name).toLowerCase();
	return candidates
		.map((c) => {
			const l = c.toLowerCase();
			const d = levenshtein(q, l);
			const score = l.includes(q) || q.includes(l) ? Math.min(d, 1) : d;
			return { c, score };
		})
		.filter((x) => x.score <= Math.max(2, Math.floor(q.length / 3)))
		.sort((x, y) => x.score - y.score)
		.slice(0, max)
		.map((x) => x.c);
}

/** Parse "123", "0x7b" or a bigint into a non-negative BigInt. */
export function parseBitfield(value) {
	const text = String(value).trim();
	if (/^\d{1,40}$/.test(text)) return BigInt(text);
	if (/^0x[0-9a-f]{1,32}$/i.test(text)) return BigInt(text);
	throw new ToolError(`bitfield must be a non-negative decimal string such as "2048" (or hex like "0x800"), got "${text.slice(0, 40)}".`);
}

function findSection(page, heading) {
	const key = looseKey(heading);
	const idx = page.sections.findIndex((s) => looseKey(s.heading) === key);
	if (idx === -1) throw new ToolError(`Could not find "${heading}" in docs page ${page.path}; the docs format may have changed.`);
	return idx;
}

/** Footnotes such as "\* text" or "**\*\* text**": star count -> plain text. */
function footnotes(lines) {
	const out = new Map();
	for (const line of lines) {
		const m = line.replace(/^\s*\*\*(?=\\\*)/, '').match(/^\s*((?:\\\*)+)\s+(.*)$/);
		if (m) out.set(m[1].length / 2, stripInline(m[2]).replace(/\*+$/, '').trim());
	}
	return out;
}

/**
 * Permission flags from topics/permissions ("Bitwise Permission Flags").
 * @returns {{ flags: { name, bit, value: bigint, description, channels, twoFactor, note }[], roleFlags: string[] }}
 */
export function parsePermissions(page) {
	const lines = sectionLines(page, findSection(page, 'Bitwise Permission Flags'), false);
	const notes = footnotes(lines);
	const flags = [];
	for (const cells of tableRows(lines)) {
		const shift = cells[1]?.match(/1\s*<<\s*(\d+)/);
		if (!shift) continue;
		const stars = (cells[0].match(/\\\*/g) ?? []).length;
		const name = cells[0].replace(/\\\*/g, '').trim();
		if (!/^[A-Z][A-Z0-9_]*$/.test(name)) continue;
		const note = stars ? notes.get(stars) : undefined;
		flags.push({
			name,
			bit: Number(shift[1]),
			value: 1n << BigInt(shift[1]),
			description: stripInline(cells[2] ?? ''),
			channels: stripInline(cells[3] ?? ''),
			twoFactor: Boolean(note && /two-factor|2fa/i.test(note)),
			note: note && !/two-factor|2fa/i.test(note) ? note : undefined,
		});
	}
	if (flags.length < 20) throw new ToolError(`Parsed only ${flags.length} permission flags from ${page.path}; the docs format may have changed.`);
	let roleFlags = [];
	try {
		roleFlags = tableRows(sectionLines(page, findSection(page, 'Role Flags'), false))
			.map((c) => c[0])
			.filter((n) => /^[A-Z][A-Z0-9_]*$/.test(n));
	} catch {
		// Optional: only used for a better error message.
	}
	return { flags, roleFlags };
}

/**
 * Gateway intents from events/gateway ("List of Intents" code block, "Privileged Intents" list).
 * @returns {{ intents: { name, bit, value: bigint, privileged, events: { name, note? }[], note? }[] }}
 */
export function parseIntents(page) {
	const lines = sectionLines(page, findSection(page, 'List of Intents'), false);
	const notes = footnotes(lines);
	const intents = [];
	let current = null;
	for (const line of lines) {
		const head = line.match(/^([A-Z][A-Z0-9_]+)\s*\(1\s*<<\s*(\d+)\)\s*(\**)\s*$/);
		if (head) {
			current = { name: head[1], bit: Number(head[2]), value: 1n << BigInt(head[2]), stars: head[3].length, events: [] };
			intents.push(current);
			continue;
		}
		const ev = line.match(/^\s+-\s*([A-Z][A-Z0-9_]+)\s*(\**)\s*$/);
		if (ev && current) current.events.push({ name: ev[1], note: ev[2] ? notes.get(ev[2].length) : undefined });
	}
	if (intents.length < 10) throw new ToolError(`Parsed only ${intents.length} intents from ${page.path}; the docs format may have changed.`);

	// Privileged intents: the bullet list under "Privileged Intents"; fall back to ** markers.
	let privileged = new Set();
	try {
		for (const line of sectionLines(page, findSection(page, 'Privileged Intents'), false)) {
			const m = line.match(/^\s*-\s*\[?`([A-Z][A-Z0-9_]+)`/);
			if (m) privileged.add(m[1]);
		}
	} catch {
		// handled below
	}
	if (!privileged.size) privileged = new Set(intents.filter((i) => i.stars >= 2).map((i) => i.name));
	for (const intent of intents) {
		intent.privileged = privileged.has(intent.name);
		intent.note = intent.stars ? notes.get(intent.stars) : undefined;
		delete intent.stars;
	}
	return { intents };
}

/** Dispatch event names (UPPER_SNAKE) from the "Receive Events" part of events/gateway-events. */
export function parseEventNames(page) {
	const names = new Set();
	let inReceive = false;
	for (const s of page.sections) {
		if (s.level === 2) inReceive = looseKey(s.heading) === 'receiveevents';
		else if (inReceive && s.level === 4) names.add(s.heading.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, ''));
	}
	return names;
}

/** Decode a snowflake id. */
export function decodeSnowflake(id) {
	const text = String(id).trim();
	if (!/^\d{1,20}$/.test(text)) throw new ToolError(`id must be a snowflake: a decimal string of up to 20 digits, got "${text.slice(0, 40)}".`);
	const value = BigInt(text);
	if (value >= 1n << 64n) throw new ToolError('id is larger than 64 bits, so it is not a snowflake.');
	const ms = (value >> 22n) + DISCORD_EPOCH;
	return {
		id: text,
		timestampMs: Number(ms),
		iso: new Date(Number(ms)).toISOString(),
		workerId: Number((value & 0x3e0000n) >> 17n),
		processId: Number((value & 0x1f000n) >> 12n),
		increment: Number(value & 0xfffn),
	};
}

/** Hex string of a BigInt, like 0x800. */
export const hex = (v) => `0x${v.toString(16)}`;
