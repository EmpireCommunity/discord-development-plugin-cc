// Application model: flags, permissions, install URLs, discord.app.json loading and the
// plan for PATCH /applications/@me and PATCH /users/@me.
//
// Facts (verified 2026-12-07 against discord-api-docs@0a2391b):
// - Application object, flags, Edit Current Application (only *_LIMITED flags editable):
//   https://docs.discord.com/developers/resources/application
// - Modify Current User and username rules: https://docs.discord.com/developers/resources/user
// - Permission bits: https://docs.discord.com/developers/topics/permissions
// - Install links: https://docs.discord.com/developers/resources/application#install-links

import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ToolError } from './context.mjs';
import { readImage, readJsonFile, resolveLocalPath } from './app-files.mjs';
import { stableJson, validate } from './json-schema.mjs';

// ---------- application flags ----------
export const APPLICATION_FLAGS = [
	['APPLICATION_AUTO_MODERATION_RULE_CREATE_BADGE', 6],
	['GATEWAY_PRESENCE', 12],
	['GATEWAY_PRESENCE_LIMITED', 13],
	['GATEWAY_GUILD_MEMBERS', 14],
	['GATEWAY_GUILD_MEMBERS_LIMITED', 15],
	['VERIFICATION_PENDING_GUILD_LIMIT', 16],
	['EMBEDDED', 17],
	['GATEWAY_MESSAGE_CONTENT', 18],
	['GATEWAY_MESSAGE_CONTENT_LIMITED', 19],
	['APPLICATION_COMMAND_BADGE', 23],
];

/** Privileged intents: the reviewed flag and the *_LIMITED flag (the only one the API can edit). */
export const INTENT_FLAGS = {
	presence: { label: 'Presence', full: 1 << 12, limited: 1 << 13, limitedName: 'GATEWAY_PRESENCE_LIMITED' },
	guild_members: { label: 'Server Members', full: 1 << 14, limited: 1 << 15, limitedName: 'GATEWAY_GUILD_MEMBERS_LIMITED' },
	message_content: { label: 'Message Content', full: 1 << 18, limited: 1 << 19, limitedName: 'GATEWAY_MESSAGE_CONTENT_LIMITED' },
};
const LIMITED_MASK = (1 << 13) | (1 << 15) | (1 << 19);

export function decodeAppFlags(flags, flagsNew) {
	let value = 0n;
	try {
		value = BigInt(flagsNew ?? flags ?? 0);
	} catch {
		value = BigInt(flags ?? 0);
	}
	const names = [];
	let known = 0n;
	for (const [name, bit] of APPLICATION_FLAGS) {
		const mask = 1n << BigInt(bit);
		known |= mask;
		if (value & mask) names.push(name);
	}
	const unknown = value & ~known;
	return { value: value.toString(), names, unknown_bits: unknown ? unknown.toString() : undefined };
}

export function intentStatus(flags) {
	const out = {};
	for (const [key, info] of Object.entries(INTENT_FLAGS)) {
		out[key] = flags & info.full ? 'enabled (approved, GATEWAY_* flag)' : flags & info.limited ? 'enabled (limited flag)' : 'disabled';
	}
	return out;
}

// ---------- permissions ----------
const PERMISSION_BITS = [
	'CREATE_INSTANT_INVITE', 'KICK_MEMBERS', 'BAN_MEMBERS', 'ADMINISTRATOR', 'MANAGE_CHANNELS', 'MANAGE_GUILD',
	'ADD_REACTIONS', 'VIEW_AUDIT_LOG', 'PRIORITY_SPEAKER', 'STREAM', 'VIEW_CHANNEL', 'SEND_MESSAGES',
	'SEND_TTS_MESSAGES', 'MANAGE_MESSAGES', 'EMBED_LINKS', 'ATTACH_FILES', 'READ_MESSAGE_HISTORY', 'MENTION_EVERYONE',
	'USE_EXTERNAL_EMOJIS', 'VIEW_GUILD_INSIGHTS', 'CONNECT', 'SPEAK', 'MUTE_MEMBERS', 'DEAFEN_MEMBERS',
	'MOVE_MEMBERS', 'USE_VAD', 'CHANGE_NICKNAME', 'MANAGE_NICKNAMES', 'MANAGE_ROLES', 'MANAGE_WEBHOOKS',
	'MANAGE_GUILD_EXPRESSIONS', 'USE_APPLICATION_COMMANDS', 'REQUEST_TO_SPEAK', 'MANAGE_EVENTS', 'MANAGE_THREADS',
	'CREATE_PUBLIC_THREADS', 'CREATE_PRIVATE_THREADS', 'USE_EXTERNAL_STICKERS', 'SEND_MESSAGES_IN_THREADS',
	'USE_EMBEDDED_ACTIVITIES', 'MODERATE_MEMBERS', 'VIEW_CREATOR_MONETIZATION_ANALYTICS', 'USE_SOUNDBOARD',
	'CREATE_GUILD_EXPRESSIONS', 'CREATE_EVENTS', 'USE_EXTERNAL_SOUNDS', 'SEND_VOICE_MESSAGES',
];
export const PERMISSIONS = new Map(PERMISSION_BITS.map((name, bit) => [name, 1n << BigInt(bit)]));
// Bit 47 is undocumented; the rest continue at 48.
for (const [name, bit] of [
	['SET_VOICE_CHANNEL_STATUS', 48],
	['SEND_POLLS', 49],
	['USE_EXTERNAL_APPS', 50],
	['PIN_MESSAGES', 51],
	['BYPASS_SLOWMODE', 52],
]) {
	PERMISSIONS.set(name, 1n << BigInt(bit));
}

/** Accepts a decimal string, a number, or an array of names; returns a decimal string. */
export function parsePermissions(spec, label = 'permissions') {
	if (spec === undefined || spec === null) return '0';
	if (typeof spec === 'number' && Number.isSafeInteger(spec) && spec >= 0) return String(spec);
	if (typeof spec === 'string' && /^\d+$/.test(spec)) return BigInt(spec).toString();
	if (Array.isArray(spec)) {
		let value = 0n;
		for (const raw of spec) {
			// Accept API names (SEND_MESSAGES), discord.js names (SendMessages, UseVAD) and discord.py names (send_messages).
			const name = String(raw)
				.trim()
				.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
				.replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
				.replace(/[\s-]+/g, '_')
				.toUpperCase();
			// Old name of MANAGE_GUILD_EXPRESSIONS, still a deprecated alias in discord-api-types.
			const bit = PERMISSIONS.get(name === 'MANAGE_EMOJIS_AND_STICKERS' ? 'MANAGE_GUILD_EXPRESSIONS' : name);
			if (bit === undefined) throw new ToolError(`${label}: unknown permission "${raw}". Use names from https://docs.discord.com/developers/topics/permissions (for example SEND_MESSAGES) or a decimal string.`);
			value |= bit;
		}
		return value.toString();
	}
	throw new ToolError(`${label}: expected a decimal string or an array of permission names.`);
}

export function describePermissions(decimal) {
	const value = BigInt(decimal || '0');
	const names = [...PERMISSIONS].filter(([, bit]) => value & bit).map(([name]) => name);
	return names.length ? names.join(', ') : 'none';
}

// ---------- install URL ----------
const INSTALL_SCOPES = new Set(['bot', 'applications.commands']);

export function buildInstallUrl({ clientId, integrationType, scopes, permissions, guildId, disableGuildSelect }) {
	const notes = [];
	const explicit = integrationType !== undefined || scopes !== undefined || permissions !== undefined || guildId !== undefined;
	if (!explicit) {
		notes.push(
			'Discord Provided Link: no scopes or permissions in the URL; Discord applies the Default Install Settings of each enabled installation context and lets the user choose guild or user install when both are enabled.',
		);
		return { url: `https://discord.com/oauth2/authorize?client_id=${clientId}`, notes, kind: 'discord_provided' };
	}
	const type = integrationType ?? 0;
	const scopeList = scopes ?? (type === 1 ? ['applications.commands'] : ['bot', 'applications.commands']);
	for (const scope of scopeList) {
		if (!INSTALL_SCOPES.has(scope)) {
			throw new ToolError(
				`Scope "${scope}" turns the link into an OAuth2 authorization code grant (needs redirect_uri, response_type=code and state). install_url only builds install links with "bot" and "applications.commands"; see the discord-oauth2-permissions skill for code-grant URLs.`,
			);
		}
	}
	if (type === 1 && scopeList.includes('bot')) throw new ToolError('User install (integration_type 1) cannot use the "bot" scope; use ["applications.commands"].');
	const params = new URLSearchParams({ client_id: clientId });
	params.set('scope', scopeList.join(' '));
	if (permissions !== undefined) {
		if (!scopeList.includes('bot')) throw new ToolError('permissions only apply with the "bot" scope (they become the bot\'s managed role).');
		const decimal = parsePermissions(permissions);
		params.set('permissions', decimal);
		notes.push(`Permissions ${decimal}: ${describePermissions(decimal)}.`);
	}
	params.set('integration_type', String(type));
	if (guildId !== undefined || disableGuildSelect) {
		if (type !== 0) throw new ToolError('guild_id and disable_guild_select only apply to guild install (integration_type 0).');
		if (guildId !== undefined) params.set('guild_id', guildId);
		if (disableGuildSelect) {
			if (guildId === undefined) throw new ToolError('disable_guild_select needs guild_id.');
			params.set('disable_guild_select', 'true');
		}
	}
	notes.push('Setting scope or integration_type in the URL overrides the Default Install Settings.');
	return { url: `https://discord.com/oauth2/authorize?${params.toString().replace(/\+/g, '%20')}`, notes, kind: 'explicit' };
}

// ---------- discord.app.json ----------
let cachedSchema;
export function appConfigSchema() {
	cachedSchema ??= JSON.parse(readFileSync(new URL('../schema/discord.app.schema.json', import.meta.url), 'utf8'));
	return cachedSchema;
}

/** Loads and validates discord.app.json from config_path or an inline config. */
export async function loadConfig({ config_path: configPath, config }) {
	if ((configPath === undefined) === (config === undefined)) throw new ToolError('Pass exactly one of config_path (absolute path to discord.app.json) or config (inline object).');
	const value = configPath !== undefined ? await readJsonFile(configPath, 'config_path') : config;
	const errors = validate(appConfigSchema(), value, 'config');
	if (errors.length) throw new ToolError(`discord.app.json is invalid (${errors.length} problem${errors.length > 1 ? 's' : ''}):\n${errors.map((e) => `- ${e}`).join('\n')}`);
	return { config: value, baseDir: configPath !== undefined ? dirname(configPath) : undefined, source: configPath ?? 'inline config' };
}

// ---------- plan helpers ----------
const show = (value) => (value === undefined ? '(unset)' : JSON.stringify(value));

function normalizeInstallParams(params) {
	if (!params) return null;
	return { scopes: [...(params.scopes ?? [])].sort(), permissions: parsePermissions(params.permissions ?? '0') };
}

function normalizeIntegrationTypesConfig(config) {
	const out = {};
	for (const [key, value] of Object.entries(config ?? {})) {
		out[String(key)] = value?.oauth2_install_params ? { oauth2_install_params: normalizeInstallParams(value.oauth2_install_params) } : {};
	}
	return out;
}

/** Plans an image field: upload, remove (null) or keep, using the last-upload cache. */
async function planImage({ field, path, baseDir, liveHash, cached, label }) {
	if (path === undefined) return undefined;
	if (path === null) return liveHash ? { field, from: liveHash, to: null, value: null, display: 'remove' } : undefined;
	const image = await readImage(resolveLocalPath(path, baseDir, label), { label });
	if (cached && cached.sha256 === image.sha256 && cached.hash && cached.hash === liveHash) return undefined;
	return { field, from: liveHash ?? null, to: image.summary, value: image.dataUri, image, display: 'upload' };
}

/**
 * Builds the PATCH /applications/@me body from the config and the live application.
 * Returns { changes: [{ field, from, to }], body, images: [{ field, image }], notes }.
 */
export async function planApplication(config, baseDir, live, cachedImages = {}) {
	const changes = [];
	const body = {};
	const images = [];
	const notes = [];
	const set = (field, from, to, value = to) => {
		changes.push({ field, from: from ?? null, to });
		body[field] = value;
	};

	const profile = config.profile ?? {};
	if (profile.description !== undefined && profile.description !== (live.description ?? '')) set('description', live.description, profile.description);
	// Discord returns tags in no stable order, so compare them as a set.
	if (profile.tags !== undefined && stableJson([...profile.tags].sort()) !== stableJson([...(live.tags ?? [])].sort())) set('tags', live.tags ?? [], profile.tags);
	for (const [key, field, liveField, cacheKey] of [
		['icon_path', 'icon', 'icon', 'icon'],
		['cover_path', 'cover_image', 'cover_image', 'cover_image'],
	]) {
		const plan = await planImage({ field, path: profile[key], baseDir, liveHash: live[liveField] ?? null, cached: cachedImages[cacheKey], label: `profile.${key}` });
		if (plan) {
			changes.push({ field, from: plan.from, to: plan.display === 'remove' ? null : plan.to });
			body[field] = plan.value;
			if (plan.image) images.push({ field: cacheKey, image: plan.image });
		}
	}

	const install = config.install ?? {};
	if (install.install_params !== undefined) {
		const desired = normalizeInstallParams(install.install_params);
		if (stableJson(desired) !== stableJson(normalizeInstallParams(live.install_params))) {
			set('install_params', live.install_params ?? null, desired);
		}
	}
	if (install.integration_types_config !== undefined) {
		const liveCfg = normalizeIntegrationTypesConfig(live.integration_types_config);
		const desiredCfg = normalizeIntegrationTypesConfig(install.integration_types_config);
		const changedKeys = Object.keys(desiredCfg).filter((key) => stableJson(desiredCfg[key]) !== stableJson(liveCfg[key]));
		if (changedKeys.length) {
			// Keys left out of the config keep their live value, so the full dictionary is sent.
			const merged = { ...liveCfg, ...desiredCfg };
			changes.push({ field: 'integration_types_config', from: live.integration_types_config ?? null, to: merged, changed_keys: changedKeys });
			body.integration_types_config = merged;
		}
	}
	if (install.custom_install_url !== undefined && install.custom_install_url !== (live.custom_install_url ?? undefined)) {
		set('custom_install_url', live.custom_install_url, install.custom_install_url);
	}
	if (install.custom_install_url !== undefined && (install.install_params || install.integration_types_config)) {
		notes.push('Both custom_install_url and default install settings are set; the portal uses only the one matching the selected install link type (portal.install_link).');
	}

	if (config.interactions_endpoint_url !== undefined && config.interactions_endpoint_url !== live.interactions_endpoint_url) {
		set('interactions_endpoint_url', live.interactions_endpoint_url, config.interactions_endpoint_url);
		notes.push(
			'interactions_endpoint_url: Discord validates the URL while saving it: the endpoint must be live, answer the PING (type 1) with 200 and {"type":1}, and verify request signatures with the app\'s public key (401 on a bad signature). Otherwise the update fails. Discord also re-checks later with invalid signatures and removes a URL that fails.',
		);
	}

	const hooks = config.event_webhooks ?? {};
	if (hooks.url !== undefined && hooks.url !== live.event_webhooks_url) {
		set('event_webhooks_url', live.event_webhooks_url, hooks.url);
		notes.push('event_webhooks_url: the endpoint must answer Discord\'s PING with 204 and validate signatures, or Discord will not accept it.');
	}
	if (hooks.status !== undefined) {
		const desired = hooks.status === 'enabled' ? 2 : 1;
		if (desired !== live.event_webhooks_status) set('event_webhooks_status', live.event_webhooks_status, desired);
		if (live.event_webhooks_status === 3) notes.push('event_webhooks_status is 3 (disabled by Discord, usually after inactivity).');
	}
	if (hooks.types !== undefined) {
		const sorted = (list) => [...(list ?? [])].sort();
		if (stableJson(sorted(hooks.types)) !== stableJson(sorted(live.event_webhooks_types))) set('event_webhooks_types', live.event_webhooks_types ?? [], hooks.types);
	}

	if (config.role_connections_verification_url !== undefined && config.role_connections_verification_url !== live.role_connections_verification_url) {
		set('role_connections_verification_url', live.role_connections_verification_url, config.role_connections_verification_url);
	}

	if (config.limited_intents !== undefined) {
		const current = Number(live.flags ?? 0);
		let next = current;
		const flagChanges = [];
		for (const [key, info] of Object.entries(INTENT_FLAGS)) {
			const wanted = config.limited_intents[key];
			if (wanted === undefined) continue;
			if (wanted && current & info.full) notes.push(`${info.label} intent is already approved (GATEWAY flag); the limited flag is not needed.`);
			const has = Boolean(current & info.limited);
			if (wanted !== has) {
				next = wanted ? next | info.limited : next & ~info.limited;
				flagChanges.push(`${wanted ? '+' : '-'}${info.limitedName}`);
			}
		}
		if (next !== current) {
			// Non-limited bits are sent unchanged; only the *_LIMITED bits differ (the only editable flags).
			changes.push({ field: 'flags', from: current, to: next, detail: flagChanges.join(' ') });
			body.flags = (next & LIMITED_MASK) | (current & ~LIMITED_MASK);
			notes.push('flags: only the *_LIMITED intent flags can be changed by the API, and they are meant for apps below the privileged intent review threshold; apps above it go through intent review in the portal.');
		}
	}
	return { changes, body, images, notes };
}

const USERNAME_FORBIDDEN = ['@', '#', ':', '```', 'discord'];
export function checkUsername(username) {
	const length = [...username].length;
	if (length < 2 || length > 32) throw new ToolError('username must be 2-32 characters.');
	const lower = username.toLowerCase();
	const bad = USERNAME_FORBIDDEN.find((part) => lower.includes(part));
	if (bad) throw new ToolError(`username cannot contain "${bad}".`);
	if (['everyone', 'here'].includes(lower.trim())) throw new ToolError('username cannot be "everyone" or "here".');
}

/** Plans PATCH /users/@me. desired = { username?, avatar_path?, banner_path? } (null removes an image). */
export async function planBotProfile(desired, baseDir, liveUser, cachedImages = {}) {
	const changes = [];
	const body = {};
	const images = [];
	if (desired.username !== undefined) {
		checkUsername(desired.username);
		if (desired.username !== liveUser.username) {
			changes.push({ field: 'username', from: liveUser.username, to: desired.username });
			body.username = desired.username;
		}
	}
	for (const [key, field] of [
		['avatar_path', 'avatar'],
		['banner_path', 'banner'],
	]) {
		const plan = await planImage({ field, path: desired[key], baseDir, liveHash: liveUser[field] ?? null, cached: cachedImages[`bot_${field}`], label: key });
		if (plan) {
			changes.push({ field, from: plan.from, to: plan.display === 'remove' ? null : plan.to });
			body[field] = plan.value;
			if (plan.image) images.push({ field: `bot_${field}`, image: plan.image });
		}
	}
	return { changes, body, images };
}

/** Replaces data URIs with short summaries so a body can be shown in a dry run. */
export function displayBody(body, images) {
	const out = { ...body };
	for (const { field, image } of images) {
		const key = field.replace(/^bot_/, '');
		if (out[key] === image.dataUri) out[key] = image.summary;
	}
	return out;
}

export function formatChanges(changes) {
	return changes
		.map((c) => {
			const detail = c.detail ? ` (${c.detail})` : c.changed_keys ? ` (keys ${c.changed_keys.join(', ')})` : '';
			return `- \`${c.field}\`: ${truncate(show(c.from), 160)} → ${truncate(show(c.to), 200)}${detail}`;
		})
		.join('\n');
}

export function truncate(text, max) {
	return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
