// Local file helpers for the application toolset: JSON files, images as data URIs,
// and a small state file that remembers which local image was last uploaded.
//
// Image data: https://docs.discord.com/developers/reference#image-data (JPG, GIF, PNG data URIs).
// Emoji uploads also accept WebP and AVIF and are limited to 256 KiB:
// https://docs.discord.com/developers/resources/emoji#create-application-emoji

import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { ToolError } from './context.mjs';

export const MAX_JSON_BYTES = 2 * 1024 * 1024;
export const EMOJI_MAX_BYTES = 256 * 1024; // documented emoji limit
// Discord documents no upload size for icons, covers, avatars or banners; this is the plugin's own sanity cap.
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const IMAGE_KINDS = ['png', 'jpeg', 'gif'];
export const EMOJI_KINDS = ['png', 'jpeg', 'gif', 'webp', 'avif'];

const MIME = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };

/** Resolves a path from a config (relative to its folder) or from tool input (must be absolute). */
export function resolveLocalPath(path, baseDir, label) {
	if (typeof path !== 'string' || !path.trim()) throw new ToolError(`${label}: path is empty.`);
	if (isAbsolute(path)) return resolve(path);
	if (!baseDir) throw new ToolError(`${label}: "${path}" must be an absolute path (relative paths are only allowed inside a config file).`);
	return resolve(baseDir, path);
}

export async function readJsonFile(path, label = 'file') {
	if (!isAbsolute(path)) throw new ToolError(`${label}: "${path}" must be an absolute path.`);
	let info;
	try {
		info = await stat(path);
	} catch {
		throw new ToolError(`${label}: ${path} does not exist.`);
	}
	if (!info.isFile()) throw new ToolError(`${label}: ${path} is not a file.`);
	if (info.size > MAX_JSON_BYTES) throw new ToolError(`${label}: ${path} is larger than ${MAX_JSON_BYTES} bytes.`);
	const text = (await readFile(path, 'utf8')).replace(/^﻿/, '');
	try {
		return JSON.parse(text);
	} catch (error) {
		throw new ToolError(`${label}: ${path} is not valid JSON (${error.message}).`);
	}
}

function sniff(buffer) {
	const ascii = (start, end) => buffer.subarray(start, end).toString('latin1');
	if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
	if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg';
	if (buffer.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'gif';
	if (buffer.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
	if (buffer.length >= 12 && ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) return 'avif';
	return undefined;
}

/**
 * Reads a local image, checks its real format (magic bytes) and size, and returns a data URI.
 * Only image files are ever read for upload; anything else is refused.
 */
export async function readImage(path, { kinds = IMAGE_KINDS, maxBytes = IMAGE_MAX_BYTES, label = 'image' } = {}) {
	let info;
	try {
		info = await stat(path);
	} catch {
		throw new ToolError(`${label}: ${path} does not exist.`);
	}
	if (!info.isFile()) throw new ToolError(`${label}: ${path} is not a file.`);
	if (info.size > maxBytes) throw new ToolError(`${label}: ${path} is ${info.size} bytes; the limit is ${maxBytes} bytes.`);
	const buffer = await readFile(path);
	const kind = sniff(buffer);
	if (!kind || !kinds.includes(kind)) {
		throw new ToolError(`${label}: ${path} is not a ${kinds.map((k) => k.toUpperCase()).join('/')} image${kind ? ` (it is ${kind.toUpperCase()})` : ''}.`);
	}
	const sha256 = createHash('sha256').update(buffer).digest('hex');
	return {
		path,
		kind,
		mime: MIME[kind],
		bytes: buffer.length,
		sha256,
		dataUri: `data:${MIME[kind]};base64,${buffer.toString('base64')}`,
		summary: `<${MIME[kind]} image, ${formatBytes(buffer.length)}, sha256 ${sha256.slice(0, 12)}…, from ${path}>`,
	};
}

export function formatBytes(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}

/**
 * Remembers, per application, the sha256 of the last uploaded local image and the hash Discord returned,
 * so an unchanged icon/avatar is not uploaded again. Stored in the plugin data folder; no secrets.
 */
export function imageState(dataDir) {
	const file = join(dataDir, 'app-image-state.json');
	async function load() {
		try {
			const parsed = JSON.parse(await readFile(file, 'utf8'));
			return parsed && typeof parsed === 'object' ? parsed : {};
		} catch {
			return {};
		}
	}
	return {
		file,
		async get(appId) {
			return (await load())[appId] ?? {};
		},
		async update(appId, mutate) {
			const all = await load();
			const entry = all[appId] ?? {};
			mutate(entry);
			all[appId] = entry;
			try {
				await writeFile(file, `${JSON.stringify(all, null, 2)}\n`, 'utf8');
			} catch {
				// Best effort: losing this cache only means an image may be uploaded again.
			}
		},
	};
}

export { dirname };
