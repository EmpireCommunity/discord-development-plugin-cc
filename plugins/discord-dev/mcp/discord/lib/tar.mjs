// Minimal streaming tar reader (ustar + pax + GNU long names), enough for GitHub tarballs.
//
// Feed it decompressed chunks with push(). For each regular file whose path passes `want`,
// it calls onFile(path, data). Other entries are skipped without buffering their data.
// The pax global header "comment" (GitHub puts the commit id there) is exposed as `comment`.

const BLOCK = 512;

/** Read a NUL-terminated string field from a header. */
function field(buf, start, length) {
	const end = buf.indexOf(0, start);
	return buf.toString('utf8', start, end === -1 || end > start + length ? start + length : end);
}

/** Numeric header fields are octal text, or big-endian base-256 when the high bit is set. */
function numeric(buf, start, length) {
	if (buf[start] & 0x80) {
		let value = 0;
		for (let i = start + 1; i < start + length; i++) value = value * 256 + buf[i];
		return value;
	}
	const text = field(buf, start, length).trim();
	return text ? Number.parseInt(text, 8) : 0;
}

/** Parse pax records: "<len> <key>=<value>\n", where len counts the whole record in bytes. */
function parsePax(data) {
	const out = {};
	let pos = 0;
	while (pos < data.length) {
		const space = data.indexOf(0x20, pos);
		if (space === -1) break;
		const len = Number.parseInt(data.toString('utf8', pos, space), 10);
		if (!Number.isFinite(len) || len <= 0) break;
		const record = data.toString('utf8', space + 1, pos + len - 1); // drop the trailing \n
		const eq = record.indexOf('=');
		if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
		pos += len;
	}
	return out;
}

export class TarReader {
	/**
	 * @param {(path: string) => boolean} want  which regular files to keep
	 * @param {(path: string, data: Buffer) => void} onFile
	 */
	constructor(want, onFile) {
		this.want = want;
		this.onFile = onFile;
		this.pending = Buffer.alloc(0);
		this.dataLeft = 0;
		this.padLeft = 0;
		this.parts = null; // Buffer[] while collecting an entry, null while skipping
		this.entry = null;
		this.nextPax = null;
		this.nextLongName = null;
		this.comment = null;
		this.ended = false;
		this.bytes = 0;
	}

	push(chunk) {
		this.bytes += chunk.length;
		const buf = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
		let off = 0;
		while (off < buf.length) {
			const avail = buf.length - off;
			if (this.dataLeft > 0) {
				const n = Math.min(this.dataLeft, avail);
				if (this.parts) this.parts.push(Buffer.from(buf.subarray(off, off + n)));
				off += n;
				this.dataLeft -= n;
				if (this.dataLeft === 0) this.finishEntry();
				continue;
			}
			if (this.padLeft > 0) {
				const n = Math.min(this.padLeft, avail);
				off += n;
				this.padLeft -= n;
				continue;
			}
			if (avail < BLOCK) break;
			this.readHeader(buf.subarray(off, off + BLOCK));
			off += BLOCK;
		}
		this.pending = Buffer.from(buf.subarray(off));
	}

	readHeader(header) {
		if (header.every((b) => b === 0)) {
			this.ended = true; // end-of-archive marker (two zero blocks)
			return;
		}
		// Checksum: sum of all header bytes with the checksum field counted as spaces.
		let sum = 0;
		for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : header[i];
		if (sum !== numeric(header, 148, 8)) throw new Error('corrupt tar header (bad checksum)');

		const type = String.fromCharCode(header[156] || 0x30);
		const size = numeric(header, 124, 12);
		let path = field(header, 0, 100);
		if (field(header, 257, 6).startsWith('ustar')) {
			const prefix = field(header, 345, 155);
			if (prefix) path = `${prefix}/${path}`;
		}
		if (this.nextLongName) path = this.nextLongName;
		if (this.nextPax?.path) path = this.nextPax.path;
		const isMeta = type === 'x' || type === 'g' || type === 'L';
		if (!isMeta) {
			this.nextPax = null;
			this.nextLongName = null;
		}

		const isFile = type === '0' || type === '7';
		this.entry = { type, path };
		this.parts = isMeta || (isFile && this.want(path)) ? [] : null;
		this.dataLeft = size;
		this.padLeft = (BLOCK - (size % BLOCK)) % BLOCK;
		if (size === 0) this.finishEntry();
	}

	finishEntry() {
		const { type, path } = this.entry;
		const data = this.parts ? Buffer.concat(this.parts) : null;
		this.parts = null;
		if (!data) return;
		if (type === 'x') this.nextPax = parsePax(data);
		else if (type === 'g') this.comment = parsePax(data).comment ?? this.comment;
		else if (type === 'L') this.nextLongName = data.toString('utf8').replace(/\0+$/, '');
		else this.onFile(path, data);
	}
}
