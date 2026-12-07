// Application toolset ("Developer Portal" through the official API), docs/ARCHITECTURE.md §5.
//
// Every tool acts only on the application whose bot token the user configured in the plugin
// (userConfig "bot_token" → env CLAUDE_PLUGIN_OPTION_BOT_TOKEN), through https://discord.com/api/v10 with
// "Authorization: Bot <token>". No user accounts, no portal UI, no Bearer tokens.
//
// Write tools are dry runs by default: they return the exact plan (method, path, body, field diff)
// and only write when called with confirm: true. Plans are recomputed from the live state at confirm time.
// All returned text and data pass through ctx.redact.

import { ToolError } from './context.mjs';
import { createRest } from './discord-rest.mjs';
import { EMOJI_KINDS, EMOJI_MAX_BYTES, imageState, readImage, readJsonFile, resolveLocalPath } from './app-files.mjs';
import {
	appConfigSchema,
	buildInstallUrl,
	decodeAppFlags,
	describePermissions,
	displayBody,
	formatChanges,
	intentStatus,
	loadConfig,
	PERMISSIONS,
	planApplication,
	planBotProfile,
	truncate,
} from './app-model.mjs';
import { diffCommands, extractCommands, forGuildScope, toPayload, validateCommands } from './commands-sync.mjs';
import { CHECKLIST_NEEDS, buildChecklist, renderChecklist } from './portal-checklist.mjs';
import { stableJson, validate } from './json-schema.mjs';

const TEXT_CAP = 24_000;
const DATA_CAP = 200_000;
const MAX_GUILDS_IN_DIFF = 10;
const MAX_APP_EMOJIS = 2000;

// ---------- shared schema pieces ----------
const SNOWFLAKE = { type: 'string', pattern: '^[0-9]{17,20}$' };
const CONFIRM = { type: 'boolean', description: 'Omit or false: dry run that returns the exact plan and changes nothing. true: perform the writes.' };
const CONFIG_PATH = { type: 'string', minLength: 1, description: 'Absolute path to discord.app.json (relative image paths inside it resolve from its folder).' };
const CONFIG = { type: 'object', description: 'Inline discord.app.json object (image paths must then be absolute). Use instead of config_path.' };
const SCOPE = { type: 'string', enum: ['global', 'guild'], description: 'global = all installs; guild = one server (updates immediately, best for development).' };

const READ = { readOnlyHint: true, openWorldHint: true };
const WRITE = (destructive, idempotent) => ({ readOnlyHint: false, destructiveHint: destructive, idempotentHint: idempotent, openWorldHint: true });

const DRY_RUN_FOOTER = '\n\n**Dry run: nothing was changed.** Call again with `confirm: true` to apply exactly this plan (it is recomputed from the live state first).';

// ---------- helpers ----------
function capText(text) {
	return text.length > TEXT_CAP ? `${text.slice(0, TEXT_CAP - 80)}\n\n… output truncated (${text.length} characters); see structured data.` : text;
}

function finish(ctx, text, data, isError = false) {
	const out = { text: ctx.redact(capText(text)) };
	if (data !== undefined) {
		let json = ctx.redact(JSON.stringify(data));
		if (json.length > DATA_CAP) json = JSON.stringify({ truncated: true, note: `structured data exceeded ${DATA_CAP} characters` });
		out.data = JSON.parse(json);
	}
	if (isError) out.isError = true;
	return out;
}

function defineTool({ name, title, description, inputSchema, annotations, handler }) {
	const schema = { type: 'object', additionalProperties: false, properties: {}, ...inputSchema };
	return {
		name,
		title,
		description,
		inputSchema: schema,
		annotations,
		async handler(args, ctx) {
			const errors = validate(schema, args ?? {}, 'arguments');
			if (errors.length) throw new ToolError(`Invalid arguments for ${name}:\n${errors.map((e) => `- ${e}`).join('\n')}`);
			return handler(args ?? {}, ctx);
		},
	};
}

const appIds = new WeakMap();
async function getApp(rest, ctx) {
	const app = await rest.get('/applications/@me');
	appIds.set(ctx, app.id);
	return app;
}
async function getAppId(rest, ctx) {
	return appIds.get(ctx) ?? (await getApp(rest, ctx)).id;
}

function json(value, max = 4000) {
	return truncate(JSON.stringify(value, null, 2), max);
}

function requestBlock(method, path, body) {
	return `\`${method} ${path}\`${body === undefined ? '' : `\n\`\`\`json\n${json(body, 6000)}\n\`\`\``}`;
}

function commandDefsSchema() {
	return { $defs: appConfigSchema().$defs, type: 'array', items: { $ref: '#/$defs/command' } };
}

function bulletList(items, max = 50) {
	const shown = items.slice(0, max).map((item) => `- ${item}`);
	if (items.length > max) shown.push(`- … ${items.length - max} more`);
	return shown.join('\n');
}

// ---------- app_get ----------
function summarizeApp(app, user) {
	const flags = decodeAppFlags(app.flags, app.flags_new);
	return {
		id: app.id,
		name: app.name,
		description: app.description,
		icon: app.icon ?? null,
		cover_image: app.cover_image ?? null,
		verify_key: app.verify_key,
		bot_public: app.bot_public,
		bot_require_code_grant: app.bot_require_code_grant,
		flags,
		privileged_intents: intentStatus(Number(app.flags ?? 0)),
		install_params: app.install_params ?? null,
		integration_types_config: app.integration_types_config ?? null,
		custom_install_url: app.custom_install_url ?? null,
		interactions_endpoint_url: app.interactions_endpoint_url ?? null,
		event_webhooks_url: app.event_webhooks_url ?? null,
		event_webhooks_status: app.event_webhooks_status ?? null,
		event_webhooks_types: app.event_webhooks_types ?? [],
		role_connections_verification_url: app.role_connections_verification_url ?? null,
		tags: app.tags ?? [],
		redirect_uris: app.redirect_uris ?? [],
		terms_of_service_url: app.terms_of_service_url ?? null,
		privacy_policy_url: app.privacy_policy_url ?? null,
		approximate_guild_count: app.approximate_guild_count ?? null,
		approximate_user_install_count: app.approximate_user_install_count ?? null,
		approximate_user_authorization_count: app.approximate_user_authorization_count ?? null,
		owner: app.team ? { team_id: app.team.id, team_name: app.team.name, team_owner_user_id: app.team.owner_user_id } : app.owner ? { user_id: app.owner.id, username: app.owner.username } : null,
		guild_id: app.guild_id ?? null,
		primary_sku_id: app.primary_sku_id ?? null,
		bot_user: user ? { id: user.id, username: user.username, avatar: user.avatar ?? null, banner: user.banner ?? null, bot: user.bot ?? true } : null,
	};
}

const WEBHOOK_STATUS = { 1: 'disabled', 2: 'enabled', 3: 'disabled by Discord' };

function installLine(params) {
	if (!params) return 'not set';
	return `scopes ${(params.scopes ?? []).join(' ') || '(none)'}, permissions ${params.permissions ?? '0'} (${describePermissions(params.permissions ?? '0')})`;
}

const appGet = defineTool({
	name: 'app_get',
	title: 'Get the configured Discord application',
	description:
		'Reads the Discord application of the configured bot token (GET /applications/@me and GET /users/@me): id, name, public key (verify_key, not a secret), decoded flags and privileged intent status, install settings, interactions endpoint, webhook events, Linked Roles URL, tags, redirect URIs (read-only) and approximate counts. Use it to validate the token and before app_diff.',
	inputSchema: {},
	annotations: READ,
	async handler(_args, ctx) {
		const rest = createRest(ctx);
		const [app, user] = await Promise.all([getApp(rest, ctx), rest.get('/users/@me')]);
		const s = summarizeApp(app, user);
		const itc = s.integration_types_config ?? {};
		const lines = [
			`# ${s.name} (application ${s.id})`,
			`Bot user: ${s.bot_user ? `${s.bot_user.username} (${s.bot_user.id})` : 'none'}`,
			'',
			`- Public key (verify_key, used to verify interaction signatures; not a secret): \`${s.verify_key}\``,
			`- Description: ${s.description ? truncate(JSON.stringify(s.description), 300) : '(empty)'}`,
			`- Tags: ${s.tags.length ? s.tags.join(', ') : '(none)'}`,
			`- Flags (${s.flags.value}): ${s.flags.names.join(', ') || 'none'}${s.flags.unknown_bits ? ` + undocumented bits ${s.flags.unknown_bits}` : ''}`,
			`- Privileged intents: ${Object.entries(s.privileged_intents).map(([k, v]) => `${k} ${v}`).join('; ')}`,
			`- Public Bot: ${s.bot_public}; Requires OAuth2 Code Grant: ${s.bot_require_code_grant}`,
			`- install_params: ${installLine(s.install_params)}`,
			`- integration_types_config: guild (0) ${installLine(itc['0']?.oauth2_install_params)}; user (1) ${itc['1'] ? installLine(itc['1'].oauth2_install_params) : 'not enabled'}`,
			`- custom_install_url: ${s.custom_install_url ?? 'not set'}`,
			`- Interactions endpoint URL: ${s.interactions_endpoint_url ?? 'not set (interactions arrive over the Gateway)'}`,
			`- Webhook events: URL ${s.event_webhooks_url ?? 'not set'}, status ${s.event_webhooks_status == null ? 'not set' : `${s.event_webhooks_status} (${WEBHOOK_STATUS[s.event_webhooks_status] ?? 'unknown'})`}, types ${s.event_webhooks_types.join(', ') || '(none)'}`,
			`- Linked Roles verification URL: ${s.role_connections_verification_url ?? 'not set'}`,
			`- Redirect URIs (read-only here; edit on the portal's OAuth2 page): ${s.redirect_uris.length ? s.redirect_uris.join(', ') : '(none)'}`,
			`- Approximate counts: ${s.approximate_guild_count ?? '?'} servers, ${s.approximate_user_install_count ?? '?'} user installs, ${s.approximate_user_authorization_count ?? '?'} user authorizations`,
			`- Test server (plugin option test_guild_id): ${ctx.testGuildId ?? 'not set. Recommended: create a private server for testing and set the option (see test_server_status)'}`,
			`- Owner: ${s.owner?.team_id ? `team ${s.owner.team_name} (${s.owner.team_id})` : s.owner ? `${s.owner.username} (${s.owner.user_id})` : 'unknown'}`,
		];
		return finish(ctx, lines.join('\n'), { ...s, test_guild_id: ctx.testGuildId ?? null });
	},
});

// ---------- app_diff ----------
async function planRoleMetadata(rest, appId, desired) {
	const live = (await rest.get(`/applications/${appId}/role-connections/metadata`)) ?? [];
	const liveByKey = new Map(live.map((r) => [r.key, r]));
	const desiredKeys = new Set(desired.map((r) => r.key));
	const norm = (r) => stableJson({ ...r, name_localizations: r.name_localizations ?? undefined, description_localizations: r.description_localizations ?? undefined });
	const plan = { create: [], update: [], delete: [], unchanged: [], reordered: false };
	for (const record of desired) {
		const current = liveByKey.get(record.key);
		if (!current) plan.create.push(record.key);
		else if (norm(current) !== norm(record)) plan.update.push(record.key);
		else plan.unchanged.push(record.key);
	}
	for (const record of live) if (!desiredKeys.has(record.key)) plan.delete.push(record.key);
	const changed = plan.create.length + plan.update.length + plan.delete.length > 0;
	plan.reordered = !changed && stableJson(live.map((r) => r.key)) !== stableJson(desired.map((r) => r.key));
	return { live, plan, changed: changed || plan.reordered };
}

async function readEmojiImages(list, baseDir) {
	const seen = new Set();
	const out = [];
	for (const [index, emoji] of list.entries()) {
		if (seen.has(emoji.name)) throw new ToolError(`emojis[${index}]: duplicate emoji name "${emoji.name}".`);
		seen.add(emoji.name);
		const path = resolveLocalPath(emoji.path, baseDir, `emojis[${index}].path`);
		out.push({ name: emoji.name, image: await readImage(path, { kinds: EMOJI_KINDS, maxBytes: EMOJI_MAX_BYTES, label: `emoji "${emoji.name}"` }) });
	}
	return out;
}

async function planEmojis(rest, appId, desired, cachedEmojis = {}) {
	const live = (await rest.get(`/applications/${appId}/emojis`))?.items ?? [];
	const liveByName = new Map(live.map((e) => [e.name, e]));
	const desiredNames = new Set(desired.map((e) => e.name));
	const plan = { create: [], replace: [], delete: [], unchanged: [] };
	for (const emoji of desired) {
		const current = liveByName.get(emoji.name);
		if (!current) plan.create.push(emoji);
		else if (cachedEmojis[current.id] && cachedEmojis[current.id] !== emoji.image.sha256) plan.replace.push({ ...emoji, id: current.id });
		else plan.unchanged.push({ name: emoji.name, id: current.id, compared: Boolean(cachedEmojis[current.id]) });
	}
	for (const emoji of live) if (!desiredNames.has(emoji.name)) plan.delete.push({ name: emoji.name, id: emoji.id });
	return { live, plan };
}

const appDiff = defineTool({
	name: 'app_diff',
	title: 'Diff discord.app.json against the live app',
	description:
		'Compares a declarative discord.app.json with the live Discord application and lists field-level changes per section, with the tool that applies each: app_apply (profile, install settings, endpoint URLs, webhook events, Linked Roles URL, limited intents), bot_profile_update, commands_sync (per scope), emojis_sync, role_metadata_sync. Portal-only items (redirect URIs, Activity URL mappings, privileged intents, Public Bot…) are listed for portal_checklist. Read-only.',
	inputSchema: { properties: { config_path: CONFIG_PATH, config: CONFIG } },
	annotations: READ,
	async handler(args, ctx) {
		const { config, baseDir, source } = await loadConfig(args);
		const rest = createRest(ctx);
		const app = await getApp(rest, ctx);
		const cached = await imageState(ctx.dataDir).get(app.id);
		const sections = [`# app_diff: ${source} vs ${app.name} (${app.id})`];
		const data = { app_id: app.id, source };
		let pending = 0;

		const appPlan = await planApplication(config, baseDir, app, cached);
		data.application = { changes: appPlan.changes, notes: appPlan.notes };
		pending += appPlan.changes.length;
		sections.push(`## Application → \`app_apply\`\n${appPlan.changes.length ? formatChanges(appPlan.changes) : 'No changes.'}${appPlan.notes.length ? `\n${appPlan.notes.map((n) => `> ${n}`).join('\n')}` : ''}`);

		if (config.bot) {
			const user = await rest.get('/users/@me');
			const botPlan = await planBotProfile(config.bot, baseDir, user, cached);
			data.bot = { changes: botPlan.changes };
			pending += botPlan.changes.length;
			sections.push(`## Bot profile → \`bot_profile_update\` (config_path)\n${botPlan.changes.length ? formatChanges(botPlan.changes) : 'No changes.'}`);
		}

		if (config.commands) {
			const scopes = [];
			if (config.commands.global) scopes.push({ scope: 'global', list: config.commands.global });
			const guildIds = Object.keys(config.commands.guilds ?? {});
			for (const guildId of guildIds.slice(0, MAX_GUILDS_IN_DIFF)) scopes.push({ scope: 'guild', guildId, list: config.commands.guilds[guildId] });
			const parts = [];
			data.commands = [];
			for (const { scope, guildId, list: rawList } of scopes) {
				const list = scope === 'guild' ? forGuildScope(rawList).list : rawList;
				const path = scope === 'global' ? `/applications/${app.id}/commands` : `/applications/${app.id}/guilds/${guildId}/commands`;
				const problems = validateCommands(list, scope);
				const live = await rest.get(path, { with_localizations: true });
				const diff = diffCommands(list, live);
				const count = diff.create.length + diff.update.length + diff.delete.length;
				pending += count;
				data.commands.push({ scope, guild_id: guildId, problems, create: diff.create.map((c) => c.label), update: diff.update.map((c) => ({ command: c.label, fields: c.fields })), delete: diff.delete.map((c) => c.label), unchanged: diff.unchanged.length });
				parts.push(
					[
						`**${scope === 'global' ? 'Global' : `Guild ${guildId}`}**: ${diff.create.length} to create, ${diff.update.length} to update, ${diff.delete.length} to delete, ${diff.unchanged.length} unchanged.`,
						...diff.create.map((c) => `- create ${c.label}`),
						...diff.update.map((c) => `- update ${c.label}: ${c.fields.join(', ')}`),
						...diff.delete.map((c) => `- delete ${c.label}${c.entry_point ? ' (the Activity Entry Point command)' : ''}`),
						...problems.map((p) => `- problem: ${p}`),
					].join('\n'),
				);
			}
			if (guildIds.length > MAX_GUILDS_IN_DIFF) parts.push(`(${guildIds.length - MAX_GUILDS_IN_DIFF} more guild scopes not checked; run commands_sync per guild.)`);
			sections.push(`## Commands → \`commands_sync\` (one scope per call)\n${parts.join('\n\n')}`);
		}

		if (config.emojis) {
			const desired = await readEmojiImages(config.emojis, baseDir);
			const { plan } = await planEmojis(rest, app.id, desired, cached.emojis);
			pending += plan.create.length + plan.replace.length + plan.delete.length;
			data.emojis = { create: plan.create.map((e) => e.name), replace: plan.replace.map((e) => e.name), delete: plan.delete.map((e) => e.name), unchanged: plan.unchanged.length };
			sections.push(
				`## Emojis → \`emojis_sync\` (config_path)\n${[
					`${plan.create.length} to create, ${plan.replace.length} to replace, ${plan.delete.length} not in config (deleted only with allow_delete), ${plan.unchanged.length} unchanged by name.`,
					...plan.create.map((e) => `- create :${e.name}:`),
					...plan.replace.map((e) => `- replace :${e.name}: (local image changed since the last upload)`),
					...plan.delete.map((e) => `- delete :${e.name}: (${e.id})`),
				].join('\n')}`,
			);
		}

		if (config.role_connection_metadata) {
			const { plan, changed } = await planRoleMetadata(rest, app.id, config.role_connection_metadata);
			if (changed) pending += 1;
			data.role_connection_metadata = plan;
			sections.push(
				`## Linked Roles metadata → \`role_metadata_sync\` (config_path)\n${changed ? [...plan.create.map((k) => `- create \`${k}\``), ...plan.update.map((k) => `- update \`${k}\``), ...plan.delete.map((k) => `- delete \`${k}\``), plan.reordered ? '- order differs' : ''].filter(Boolean).join('\n') : 'No changes.'}`,
			);
		}

		if (config.portal) {
			const checklist = buildChecklist({ config: { portal: config.portal }, live: app, hasToken: true });
			data.portal = checklist.items.map(({ id, title, status }) => ({ id, title, status }));
			sections.push(`## Portal-only (manual) → \`portal_checklist\`\n${bulletList(checklist.items.map((i) => `${i.title}: ${i.status}`))}`);
		}

		data.pending_changes = pending;
		sections.push(pending ? `**${pending} change(s) pending.** Nothing was written.` : '**The live app matches the config** for every API-managed section.');
		return finish(ctx, sections.join('\n\n'), data);
	},
});

// ---------- app_apply ----------
const appApply = defineTool({
	name: 'app_apply',
	title: 'Apply discord.app.json to the application',
	description:
		'Applies the PATCH /applications/@me part of discord.app.json: description, tags, icon and cover image (local PNG/JPEG/GIF), install_params, integration_types_config, custom_install_url, interactions_endpoint_url (Discord validates it with a signed PING; the call fails if the endpoint does not answer correctly), event webhooks URL/status/types, Linked Roles verification URL, and the *_LIMITED privileged intent flags (the only flags the API can edit). Dry run by default; writes only with confirm: true. Bot profile, commands, emojis and role metadata have their own tools.',
	inputSchema: { properties: { config_path: CONFIG_PATH, config: CONFIG, confirm: CONFIRM } },
	annotations: WRITE(true, true),
	async handler(args, ctx) {
		const { config, baseDir, source } = await loadConfig(args);
		const rest = createRest(ctx);
		const app = await getApp(rest, ctx);
		const state = imageState(ctx.dataDir);
		const plan = await planApplication(config, baseDir, app, await state.get(app.id));
		const shownBody = displayBody(plan.body, plan.images);
		const header = `# app_apply: ${source} → ${app.name} (${app.id})`;
		if (!plan.changes.length) return finish(ctx, `${header}\n\nNothing to apply: the application already matches the config.`, { app_id: app.id, changes: [] });
		const planText = `${header}\n\n## Changes\n${formatChanges(plan.changes)}\n\n## Request\n${requestBlock('PATCH', '/applications/@me', shownBody)}${plan.notes.length ? `\n\n${plan.notes.map((n) => `> ${n}`).join('\n')}` : ''}`;
		const data = { app_id: app.id, changes: plan.changes, request: { method: 'PATCH', path: '/applications/@me', body: shownBody }, notes: plan.notes };
		if (args.confirm !== true) return finish(ctx, planText + DRY_RUN_FOOTER, { ...data, dry_run: true });

		const updated = await rest.patch('/applications/@me', plan.body);
		const fieldToHash = { icon: updated?.icon, cover_image: updated?.cover_image };
		if (plan.images.length) {
			await state.update(app.id, (entry) => {
				for (const { field, image } of plan.images) entry[field] = { sha256: image.sha256, hash: fieldToHash[field] ?? null };
			});
		}
		return finish(ctx, `${planText.replace('## Changes', '## Applied')}\n\n**Applied.** ${plan.changes.length} field(s) updated.`, { ...data, dry_run: false, applied: true });
	},
});

// ---------- bot_profile_update ----------
const botProfileUpdate = defineTool({
	name: 'bot_profile_update',
	title: 'Update the bot user profile',
	description:
		'Changes the bot user\'s username, avatar or banner with PATCH /users/@me. Images are local PNG/JPEG/GIF files (absolute paths) sent as data URIs. Pass the fields directly, or config_path to use the "bot" section of discord.app.json. Dry run by default; writes only with confirm: true.',
	inputSchema: {
		properties: {
			username: { type: 'string', minLength: 2, maxLength: 32, description: '2-32 characters; no @, #, :, ``` or "discord"; not "everyone" or "here".' },
			avatar_path: { type: 'string', minLength: 1, description: 'Absolute path to a PNG, JPEG or GIF.' },
			banner_path: { type: 'string', minLength: 1, description: 'Absolute path to a PNG, JPEG or GIF.' },
			remove_avatar: { type: 'boolean', description: 'Remove the avatar (sends null).' },
			remove_banner: { type: 'boolean', description: 'Remove the banner (sends null).' },
			config_path: CONFIG_PATH,
			confirm: CONFIRM,
		},
	},
	annotations: WRITE(true, true),
	async handler(args, ctx) {
		let desired;
		let baseDir;
		const direct = ['username', 'avatar_path', 'banner_path', 'remove_avatar', 'remove_banner'].filter((k) => args[k] !== undefined);
		if (args.config_path !== undefined) {
			if (direct.length) throw new ToolError(`Pass either config_path or the fields (${direct.join(', ')}), not both.`);
			const loaded = await loadConfig({ config_path: args.config_path });
			if (!loaded.config.bot) throw new ToolError('discord.app.json has no "bot" section.');
			desired = loaded.config.bot;
			baseDir = loaded.baseDir;
		} else {
			if (!direct.length) throw new ToolError('Nothing to change: pass username, avatar_path, banner_path, remove_avatar, remove_banner or config_path.');
			if (args.avatar_path && args.remove_avatar) throw new ToolError('Pass avatar_path or remove_avatar, not both.');
			if (args.banner_path && args.remove_banner) throw new ToolError('Pass banner_path or remove_banner, not both.');
			desired = {
				username: args.username,
				avatar_path: args.remove_avatar ? null : args.avatar_path,
				banner_path: args.remove_banner ? null : args.banner_path,
			};
		}
		const rest = createRest(ctx);
		const [user, appId] = await Promise.all([rest.get('/users/@me'), getAppId(rest, ctx)]);
		const state = imageState(ctx.dataDir);
		const plan = await planBotProfile(desired, baseDir, user, await state.get(appId));
		const header = `# bot_profile_update: ${user.username} (${user.id})`;
		if (!plan.changes.length) return finish(ctx, `${header}\n\nNothing to change: the bot profile already matches.`, { changes: [] });
		const shownBody = displayBody(plan.body, plan.images);
		const planText = `${header}\n\n## Changes\n${formatChanges(plan.changes)}\n\n## Request\n${requestBlock('PATCH', '/users/@me', shownBody)}${plan.body.username ? '\n\n> Discord may refuse a username that is taken, too frequent to change, or against its naming rules; the error is shown as returned.' : ''}`;
		const data = { changes: plan.changes, request: { method: 'PATCH', path: '/users/@me', body: shownBody } };
		if (args.confirm !== true) return finish(ctx, planText + DRY_RUN_FOOTER, { ...data, dry_run: true });
		const updated = await rest.patch('/users/@me', plan.body);
		if (plan.images.length) {
			await state.update(appId, (entry) => {
				for (const { field, image } of plan.images) entry[field] = { sha256: image.sha256, hash: field === 'bot_avatar' ? updated?.avatar : updated?.banner };
			});
		}
		return finish(ctx, `${planText.replace('## Changes', '## Applied')}\n\n**Applied.**`, { ...data, dry_run: false, applied: true });
	},
});

// ---------- commands_list ----------
function commandsPath(appId, scope, guildId) {
	if (scope === 'guild') return `/applications/${appId}/guilds/${guildId}/commands`;
	return `/applications/${appId}/commands`;
}

/** The guild for scope "guild": the explicit guild_id, else the configured test server. */
function resolveGuildScope(args, ctx) {
	if (args.scope !== 'guild') {
		if (args.guild_id) throw new ToolError('guild_id is only valid with scope "guild".');
		return undefined;
	}
	return args.guild_id ?? ctx.requireTestGuild();
}

const GUILD_ID_ARG = { ...SNOWFLAKE, description: 'Server for scope "guild". Defaults to the test server from the plugin option test_guild_id.' };

const COMMAND_TYPES = { 1: 'slash', 2: 'user', 3: 'message', 4: 'entry point' };

const commandsList = defineTool({
	name: 'commands_list',
	title: 'List registered application commands',
	description: 'Lists the application commands registered globally or in one guild (GET /applications/{id}/commands or .../guilds/{guild_id}/commands). Set full: true to get complete payloads in the structured data (for example to seed discord.app.json).',
	inputSchema: {
		required: ['scope'],
		properties: {
			scope: SCOPE,
			guild_id: GUILD_ID_ARG,
			with_localizations: { type: 'boolean', description: 'Include full localization dictionaries (default: true when full is true).' },
			full: { type: 'boolean', description: 'Return complete payloads (read-only fields removed) in the structured data.' },
		},
	},
	annotations: READ,
	async handler(args, ctx) {
		const guildId = resolveGuildScope(args, ctx);
		const rest = createRest(ctx);
		const appId = await getAppId(rest, ctx);
		const path = commandsPath(appId, args.scope, guildId);
		// Full payloads include localizations by default, so they can be fed back to commands_sync without wiping them.
		const withLocalizations = args.with_localizations ?? Boolean(args.full);
		const live = (await rest.get(path, withLocalizations ? { with_localizations: true } : undefined)) ?? [];
		const rows = live.map(
			(c) =>
				`${COMMAND_TYPES[c.type ?? 1] ?? c.type} \`${c.name}\` (${c.id})${c.description ? ` — ${truncate(c.description, 80)}` : ''}${c.options?.length ? `; ${c.options.length} option(s)` : ''}${c.contexts ? `; contexts ${c.contexts.join(',')}` : ''}${c.integration_types ? `; integration_types ${c.integration_types.join(',')}` : ''}${c.default_member_permissions != null ? `; default_member_permissions ${c.default_member_permissions}` : ''}`,
		);
		const where = args.scope === 'global' ? 'global' : `guild ${guildId}`;
		const text = `# ${live.length} ${where} command(s)\n${rows.length ? bulletList(rows, 200) : '(none)'}`;
		const commands = args.full ? live.map(toPayload) : live.map((c) => ({ id: c.id, type: c.type ?? 1, name: c.name, description: c.description, options: c.options?.length ?? 0 }));
		return finish(ctx, text, { scope: args.scope, guild_id: guildId, count: live.length, commands });
	},
});

// ---------- commands_sync ----------
const commandsSync = defineTool({
	name: 'commands_sync',
	title: 'Sync application commands (bulk overwrite)',
	description:
		'Makes the commands of one scope (global, or one guild) match a desired list: computes create/update/delete by (type, name) with default-value normalisation, then applies it with one bulk overwrite (PUT) when confirm is true. Source: commands (array of API payloads) or commands_path (JSON file: a command dump array such as the discord-stack-migration dump output, or discord.app.json, read by scope). Refuses plans that delete commands unless allow_delete is true. Dry run by default.',
	inputSchema: {
		required: ['scope'],
		properties: {
			scope: SCOPE,
			guild_id: GUILD_ID_ARG,
			commands: { type: 'array', maxItems: 200, items: { type: 'object' }, description: 'Complete desired command list for the scope (raw API payloads).' },
			commands_path: { type: 'string', minLength: 1, description: 'Absolute path to a JSON file: an array of payloads, { "commands": [...] }, or discord.app.json.' },
			allow_delete: { type: 'boolean', description: 'Allow deleting live commands that are not in the desired list (default false).' },
			confirm: CONFIRM,
		},
	},
	annotations: WRITE(true, true),
	async handler(args, ctx) {
		const guildId = resolveGuildScope(args, ctx);
		if ((args.commands === undefined) === (args.commands_path === undefined)) throw new ToolError('Pass exactly one of commands or commands_path.');
		let desired = args.commands;
		let sourceNote;
		if (args.commands_path !== undefined) {
			const file = await readJsonFile(args.commands_path, 'commands_path');
			desired = extractCommands(file, args.scope, guildId);
			if (args.scope === 'guild' && Array.isArray(file?.commands?.global) && !file.commands.guilds?.[guildId]) {
				sourceNote = 'The config has no commands for this guild, so its global commands are used here (a development mirror).';
			}
			if (!Array.isArray(desired)) {
				throw new ToolError(
					`commands_path: no command list for ${args.scope === 'global' ? 'the global scope (commands.global)' : `guild ${guildId ?? '?'} (commands.guilds["${guildId ?? '?'}"])`} in ${args.commands_path}.`,
				);
			}
		}
		const schemaErrors = validate(commandDefsSchema(), desired, 'commands');
		let guildNote;
		if (args.scope === 'guild' && !schemaErrors.length) {
			const { list, stripped } = forGuildScope(desired);
			desired = list;
			if (stripped) guildNote = 'integration_types, contexts and dm_permission only apply to global commands, so they were left out of this guild payload.';
		}
		const problems = [...schemaErrors, ...validateCommands(desired, args.scope)];
		if (problems.length) throw new ToolError(`The desired command list is invalid:\n${problems.map((p) => `- ${p}`).join('\n')}`);

		const rest = createRest(ctx);
		const appId = await getAppId(rest, ctx);
		const path = commandsPath(appId, args.scope, guildId);
		const live = (await rest.get(path, { with_localizations: true })) ?? [];
		const diff = diffCommands(desired, live);
		const where = args.scope === 'global' ? 'global scope' : `guild ${guildId}`;
		const lines = [
			`# commands_sync: ${where}`,
			`${diff.create.length} to create, ${diff.update.length} to update, ${diff.delete.length} to delete, ${diff.unchanged.length} unchanged (live: ${live.length}, desired: ${desired.length}).`,
			...diff.create.map((c) => `- create ${c.label}`),
			...diff.update.map((c) => `- update ${c.label}: ${c.fields.map((f) => `\`${f}\` ${truncate(JSON.stringify(c.from[f]) ?? 'unset', 120)} → ${truncate(JSON.stringify(c.to[f]) ?? 'unset', 120)}`).join('; ')}`),
			...diff.delete.map((c) => `- **delete** ${c.label} (${c.id})`),
		];
		const warnings = [];
		if (diff.delete.some((c) => c.entry_point)) warnings.push('The plan deletes the PRIMARY_ENTRY_POINT command (the Activity "Launch" command created when Activities are enabled). Add it to the desired list to keep it.');
		if (diff.delete.length && !args.allow_delete) warnings.push(`${diff.delete.length} live command(s) are missing from the desired list. A bulk overwrite deletes them, so this sync is refused unless allow_delete is true.`);
		if (diff.create.length) warnings.push(`${diff.create.length} new command(s) count toward Discord's limit of 200 application command creates per day, per guild (error 30034 when reached). Renaming a command creates a new one.`);
		if (sourceNote) warnings.push(sourceNote);
		if (guildNote) warnings.push(guildNote);
		if (args.scope === 'global') warnings.push('Global commands: the docs give no propagation time; clients with an outdated version are refreshed on use (read-repair). Test changes in a guild scope first, where updates are immediate.');
		else warnings.push('Guild commands update immediately.');
		const body = desired.map(toPayload);
		const bodyJson = JSON.stringify(body);
		const data = {
			scope: args.scope,
			guild_id: guildId,
			create: diff.create.map((c) => c.label),
			update: diff.update.map((c) => ({ command: c.label, fields: c.fields })),
			delete: diff.delete.map((c) => ({ command: c.label, id: c.id })),
			unchanged: diff.unchanged.map((c) => c.label),
			request: { method: 'PUT', path, body: bodyJson.length <= 60_000 ? body : `(${desired.length} payloads, ${bodyJson.length} bytes)` },
			warnings,
		};
		const changes = diff.create.length + diff.update.length + diff.delete.length;
		if (!changes) return finish(ctx, `${lines.join('\n')}\n\nNothing to sync: the live commands already match.`, { ...data, request: undefined });
		const text = `${lines.join('\n')}\n\n## Request\n\`PUT ${path}\` with the ${desired.length} desired payload(s) (bulk overwrite: replaces every command type in this scope).\n\n${warnings.map((w) => `> ${w}`).join('\n')}`;
		if (args.confirm !== true) return finish(ctx, text + DRY_RUN_FOOTER, { ...data, dry_run: true });
		if (diff.delete.length && !args.allow_delete) {
			return finish(ctx, `${text}\n\n**Refused:** the plan deletes ${diff.delete.length} command(s). Nothing was changed. Add them to the desired list, or call again with allow_delete: true.`, { ...data, refused: true }, true);
		}
		const result = (await rest.put(path, body)) ?? [];
		return finish(ctx, `${text}\n\n**Applied.** Discord now lists ${result.length} command(s) in this scope.`, { ...data, dry_run: false, applied: true, registered: result.map((c) => ({ id: c.id, type: c.type, name: c.name })) });
	},
});

// ---------- emojis_sync ----------
const emojisSync = defineTool({
	name: 'emojis_sync',
	title: 'Sync application emojis',
	description:
		'Makes the application-owned emojis match a list of { name, path } (local PNG/JPEG/GIF/WebP/AVIF, at most 256 KiB, absolute paths) or the "emojis" section of discord.app.json (config_path). Emojis are matched by name: missing ones are created; emojis not in the list are deleted only with allow_delete; an emoji whose local file changed since this plugin uploaded it is replaced (delete + create, new ID) only with allow_delete. To delete specific emojis without touching the others, pass delete_names (alone or with a list); allow_delete is not needed for those. Dry run by default.',
	inputSchema: {
		properties: {
			emojis: {
				type: 'array',
				maxItems: MAX_APP_EMOJIS,
				items: { type: 'object', additionalProperties: false, required: ['name', 'path'], properties: { name: { type: 'string', minLength: 1 }, path: { type: 'string', minLength: 1 } } },
			},
			config_path: CONFIG_PATH,
			allow_delete: { type: 'boolean', description: 'Allow deleting (and replacing) emojis that are not in the list (default false).' },
			delete_names: {
				type: 'array',
				maxItems: MAX_APP_EMOJIS,
				items: { type: 'string', minLength: 1 },
				description: 'Names of emojis to delete. Only these are deleted; every other emoji is left alone. Needs confirm: true, not allow_delete.',
			},
			confirm: CONFIRM,
		},
	},
	annotations: WRITE(true, true),
	async handler(args, ctx) {
		const hasList = args.emojis !== undefined || args.config_path !== undefined;
		if (args.emojis !== undefined && args.config_path !== undefined) throw new ToolError('Pass emojis or config_path, not both.');
		if (!hasList && !args.delete_names?.length) throw new ToolError('Pass emojis, config_path or delete_names.');
		const deleteNames = new Set(args.delete_names ?? []);
		let list = args.emojis ?? [];
		let baseDir;
		if (args.config_path !== undefined) {
			const loaded = await loadConfig({ config_path: args.config_path });
			if (!loaded.config.emojis) throw new ToolError('discord.app.json has no "emojis" section.');
			list = loaded.config.emojis;
			baseDir = loaded.baseDir;
		}
		const conflicts = list.filter((e) => deleteNames.has(e.name)).map((e) => e.name);
		if (conflicts.length) throw new ToolError(`These emojis are both in the list and in delete_names: ${conflicts.join(', ')}.`);
		const desired = await readEmojiImages(list, baseDir);
		const rest = createRest(ctx);
		const appId = await getAppId(rest, ctx);
		const state = imageState(ctx.dataDir);
		const { live, plan } = await planEmojis(rest, appId, desired, (await state.get(appId)).emojis);
		// Deletions requested by name are explicit; the rest of "not in the list" only counts when a list was given.
		const byName = plan.delete.filter((e) => deleteNames.has(e.name));
		const notFound = [...deleteNames].filter((name) => !live.some((e) => e.name === name));
		plan.delete = hasList ? plan.delete.filter((e) => !deleteNames.has(e.name)) : [];
		const deleting = plan.delete.length + plan.replace.length;
		const finalCount = live.length + plan.create.length - byName.length - (args.allow_delete ? plan.delete.length : 0);
		const lines = [
			`# emojis_sync: application ${appId}`,
			hasList
				? `${plan.create.length} to create, ${plan.replace.length} to replace, ${byName.length} to delete by name, ${plan.delete.length} not in the list, ${plan.unchanged.length} unchanged (live: ${live.length}).`
				: `${byName.length} to delete by name; the other ${live.length - byName.length} emoji(s) are left alone (live: ${live.length}).`,
			...byName.map((e) => `- delete :${e.name}: (${e.id}) (\`DELETE /applications/${appId}/emojis/${e.id}\`) — requested in delete_names`),
			...(notFound.length ? [`- not found, nothing to delete: ${notFound.map((n) => `:${n}:`).join(', ')}`] : []),
			...plan.create.map((e) => `- create :${e.name}: ← ${e.image.summary} (\`POST /applications/${appId}/emojis\`)`),
			...plan.replace.map((e) => `- replace :${e.name}: (${e.id}) ← ${e.image.summary} (DELETE then POST; the emoji ID changes)`),
			...plan.delete.slice(0, 20).map((e) => `- delete :${e.name}: (${e.id}) (\`DELETE /applications/${appId}/emojis/${e.id}\`)${args.allow_delete ? '' : ' — skipped without allow_delete'}`),
		];
		if (plan.delete.length > 20) {
			lines.push(`- … ${plan.delete.length - 20} more not in the list (all are in the structured data)${args.allow_delete ? '' : ', skipped without allow_delete'}`);
		}
		if (plan.unchanged.some((e) => !e.compared)) lines.push('> Existing emojis are matched by name; their images are compared only when this plugin uploaded them.');
		if (finalCount > MAX_APP_EMOJIS) throw new ToolError(`${lines.join('\n')}\n\nAn application can own at most ${MAX_APP_EMOJIS} emojis; this plan would end with ${finalCount}.`);
		const data = {
			app_id: appId,
			create: plan.create.map((e) => e.name),
			replace: plan.replace.map((e) => ({ name: e.name, id: e.id })),
			delete: plan.delete.map((e) => ({ name: e.name, id: e.id })),
			delete_by_name: byName.map((e) => ({ name: e.name, id: e.id })),
			not_found: notFound,
			unchanged: plan.unchanged.map((e) => e.name),
		};
		const work = plan.create.length + byName.length + (args.allow_delete ? deleting : 0);
		if (!work) {
			const why = deleting ? ` ${deleting} deletion(s)/replacement(s) need allow_delete: true.` : '';
			const summary = deleting ? `Nothing to do without deleting.${why}` : 'Nothing to do.';
			return finish(ctx, `${lines.join('\n')}\n\n${summary}`, { ...data, dry_run: args.confirm !== true });
		}
		if (args.confirm !== true) return finish(ctx, lines.join('\n') + DRY_RUN_FOOTER, { ...data, dry_run: true });

		const done = [];
		const record = {};
		try {
			// Explicit deletions first, so creates never hit the emoji cap because of them.
			for (const emoji of byName) {
				await rest.delete(`/applications/${appId}/emojis/${emoji.id}`);
				record[emoji.id] = undefined;
				done.push(`deleted :${emoji.name}: (${emoji.id})`);
			}
			for (const emoji of plan.create) {
				const created = await rest.post(`/applications/${appId}/emojis`, { name: emoji.name, image: emoji.image.dataUri });
				record[created.id] = emoji.image.sha256;
				done.push(`created :${emoji.name}: (${created.id})`);
			}
			if (args.allow_delete) {
				for (const emoji of plan.replace) {
					await rest.delete(`/applications/${appId}/emojis/${emoji.id}`);
					record[emoji.id] = undefined;
					const created = await rest.post(`/applications/${appId}/emojis`, { name: emoji.name, image: emoji.image.dataUri });
					record[created.id] = emoji.image.sha256;
					done.push(`replaced :${emoji.name}: (${emoji.id} → ${created.id})`);
				}
				for (const emoji of plan.delete) {
					await rest.delete(`/applications/${appId}/emojis/${emoji.id}`);
					record[emoji.id] = undefined;
					done.push(`deleted :${emoji.name}: (${emoji.id})`);
				}
			}
		} catch (error) {
			if (!(error instanceof ToolError)) throw error;
			await saveEmojiState(state, appId, record);
			return finish(ctx, `${lines.join('\n')}\n\n**Stopped after an error.** Done so far:\n${done.length ? bulletList(done) : '(nothing)'}\n\nError: ${error.message}`, { ...data, done, error: error.message }, true);
		}
		await saveEmojiState(state, appId, record);
		return finish(ctx, `${lines.join('\n')}\n\n**Applied:**\n${bulletList(done)}`, { ...data, dry_run: false, applied: true, done });
	},
});

async function saveEmojiState(state, appId, record) {
	if (!Object.keys(record).length) return;
	await state.update(appId, (entry) => {
		entry.emojis ??= {};
		for (const [id, sha] of Object.entries(record)) {
			if (sha === undefined) delete entry.emojis[id];
			else entry.emojis[id] = sha;
		}
	});
}

// ---------- role_metadata_sync ----------
const roleMetadataSync = defineTool({
	name: 'role_metadata_sync',
	title: 'Sync Linked Roles metadata records',
	description:
		'Makes the application\'s role connection metadata (Linked Roles, at most 5 records) match records or the "role_connection_metadata" section of discord.app.json, with PUT /applications/{id}/role-connections/metadata (replaces the whole list). Removing records is refused unless allow_delete is true. Dry run by default.',
	inputSchema: {
		properties: {
			records: { type: 'array', maxItems: 5, items: { type: 'object' }, description: 'Records: { type (1-8), key (a-z, 0-9, _; 1-50), name (1-100), description (1-200), name_localizations?, description_localizations? }.' },
			config_path: CONFIG_PATH,
			allow_delete: { type: 'boolean', description: 'Allow removing live records that are not in the list (default false).' },
			confirm: CONFIRM,
		},
	},
	annotations: WRITE(true, true),
	async handler(args, ctx) {
		if ((args.records === undefined) === (args.config_path === undefined)) throw new ToolError('Pass exactly one of records or config_path.');
		let records = args.records;
		if (args.config_path !== undefined) {
			const loaded = await loadConfig({ config_path: args.config_path });
			if (!loaded.config.role_connection_metadata) throw new ToolError('discord.app.json has no "role_connection_metadata" section.');
			records = loaded.config.role_connection_metadata;
		}
		const schema = { $defs: appConfigSchema().$defs, type: 'array', maxItems: 5, items: { $ref: '#/$defs/roleConnectionMetadata' } };
		const errors = validate(schema, records, 'records');
		const keys = records.map((r) => r.key);
		const dup = keys.find((k, i) => keys.indexOf(k) !== i);
		if (dup) errors.push(`records: duplicate key "${dup}"`);
		if (errors.length) throw new ToolError(`Invalid role connection metadata:\n${errors.map((e) => `- ${e}`).join('\n')}`);

		const rest = createRest(ctx);
		const appId = await getAppId(rest, ctx);
		const path = `/applications/${appId}/role-connections/metadata`;
		const { live, plan, changed } = await planRoleMetadata(rest, appId, records);
		const lines = [
			`# role_metadata_sync: application ${appId}`,
			...plan.create.map((k) => `- create \`${k}\``),
			...plan.update.map((k) => `- update \`${k}\``),
			...plan.delete.map((k) => `- **delete** \`${k}\` (users' stored values for it stop counting)`),
			...(plan.reordered ? ['- reorder records'] : []),
		];
		const data = { app_id: appId, plan, live_count: live.length, request: { method: 'PUT', path, body: records } };
		if (!changed) return finish(ctx, `${lines[0]}\n\nNothing to sync: ${live.length} record(s) already match.`, { ...data, request: undefined });
		const text = `${lines.join('\n')}\n\n## Request\n${requestBlock('PUT', path, records)}`;
		if (args.confirm !== true) return finish(ctx, text + DRY_RUN_FOOTER, { ...data, dry_run: true });
		if (plan.delete.length && !args.allow_delete) {
			return finish(ctx, `${text}\n\n**Refused:** the plan removes ${plan.delete.length} record(s). Nothing was changed. Call again with allow_delete: true to remove them.`, { ...data, refused: true }, true);
		}
		const result = (await rest.put(path, records)) ?? [];
		return finish(ctx, `${text}\n\n**Applied.** ${result.length} record(s) registered.`, { ...data, dry_run: false, applied: true });
	},
});

// ---------- SKUs and test entitlements ----------
const SKU_TYPES = { 2: 'DURABLE', 3: 'CONSUMABLE', 5: 'SUBSCRIPTION', 6: 'SUBSCRIPTION_GROUP' };
const SKU_FLAGS = [
	['AVAILABLE', 1 << 2],
	['GUILD_SUBSCRIPTION', 1 << 7],
	['USER_SUBSCRIPTION', 1 << 8],
];
const ENTITLEMENT_TYPES = { 1: 'PURCHASE', 2: 'PREMIUM_SUBSCRIPTION', 3: 'DEVELOPER_GIFT', 4: 'TEST_MODE_PURCHASE', 5: 'FREE_PURCHASE', 6: 'USER_GIFT', 7: 'PREMIUM_PURCHASE', 8: 'APPLICATION_SUBSCRIPTION' };

const skusList = defineTool({
	name: 'skus_list',
	title: 'List SKUs',
	description: 'Lists the application\'s SKUs (GET /applications/{id}/skus) with type and flags. SKUs are created in the Developer Portal; use the SKU id with test_entitlement_create.',
	inputSchema: {},
	annotations: READ,
	async handler(_args, ctx) {
		const rest = createRest(ctx);
		const appId = await getAppId(rest, ctx);
		const skus = (await rest.get(`/applications/${appId}/skus`)) ?? [];
		const rows = skus.map((s) => {
			const flags = SKU_FLAGS.filter(([, bit]) => (s.flags ?? 0) & bit).map(([n]) => n);
			return { id: s.id, name: s.name, slug: s.slug, type: s.type, type_name: SKU_TYPES[s.type] ?? 'unknown', flags: s.flags, flag_names: flags };
		});
		const text = `# ${rows.length} SKU(s)\n${rows.length ? bulletList(rows.map((r) => `\`${r.id}\` ${r.name} — ${r.type_name}${r.flag_names.length ? ` (${r.flag_names.join(', ')})` : ''}`)) : '(none: create SKUs in the Developer Portal after enabling monetization)'}`;
		return finish(ctx, text, { app_id: appId, skus: rows });
	},
});

const testEntitlementCreate = defineTool({
	name: 'test_entitlement_create',
	title: 'Create a test entitlement',
	description:
		'Grants a test entitlement for one SKU to a guild (owner_type 1) or a user (owner_type 2) with POST /applications/{id}/entitlements, so Discord treats them as having the premium offering. Reload the Discord client afterwards. Dry run by default; writes only with confirm: true.',
	inputSchema: {
		required: ['sku_id', 'owner_id', 'owner_type'],
		properties: {
			sku_id: SNOWFLAKE,
			owner_id: { ...SNOWFLAKE, description: 'Guild ID (owner_type 1) or user ID (owner_type 2).' },
			owner_type: { type: 'integer', enum: [1, 2], description: '1 = guild subscription, 2 = user subscription.' },
			confirm: CONFIRM,
		},
	},
	annotations: WRITE(false, false),
	async handler(args, ctx) {
		const rest = createRest(ctx);
		const appId = await getAppId(rest, ctx);
		const skus = (await rest.get(`/applications/${appId}/skus`)) ?? [];
		const sku = skus.find((s) => s.id === args.sku_id);
		if (!sku) throw new ToolError(`SKU ${args.sku_id} is not one of this application's SKUs (${skus.length} listed by skus_list).`);
		const path = `/applications/${appId}/entitlements`;
		const body = { sku_id: args.sku_id, owner_id: args.owner_id, owner_type: args.owner_type };
		const text = `# test_entitlement_create\nGrant **${sku.name}** (${SKU_TYPES[sku.type] ?? sku.type}) to ${args.owner_type === 1 ? 'guild' : 'user'} ${args.owner_id}.\n\n## Request\n${requestBlock('POST', path, body)}`;
		if (args.confirm !== true) return finish(ctx, text + DRY_RUN_FOOTER, { request: { method: 'POST', path, body }, dry_run: true });
		const created = await rest.post(path, body);
		return finish(ctx, `${text}\n\n**Created** test entitlement \`${created?.id}\`. Reload the Discord client to see premium access. Delete it with test_entitlement_delete.`, { entitlement: created, dry_run: false });
	},
});

const testEntitlementDelete = defineTool({
	name: 'test_entitlement_delete',
	title: 'Delete a test entitlement',
	description: 'Deletes a currently-active test entitlement (DELETE /applications/{id}/entitlements/{entitlement_id}). The dry run fetches and shows the entitlement first. Writes only with confirm: true.',
	inputSchema: { required: ['entitlement_id'], properties: { entitlement_id: SNOWFLAKE, confirm: CONFIRM } },
	annotations: WRITE(true, true),
	async handler(args, ctx) {
		const rest = createRest(ctx);
		const appId = await getAppId(rest, ctx);
		const path = `/applications/${appId}/entitlements/${args.entitlement_id}`;
		const entitlement = await rest.get(path);
		const owner = entitlement?.guild_id ? `guild ${entitlement.guild_id}` : entitlement?.user_id ? `user ${entitlement.user_id}` : 'unknown owner';
		const type = ENTITLEMENT_TYPES[entitlement?.type] ?? entitlement?.type;
		const text = `# test_entitlement_delete\nEntitlement \`${args.entitlement_id}\`: SKU ${entitlement?.sku_id}, ${owner}, type ${type}${entitlement?.deleted ? ', already deleted' : ''}.\n\n## Request\n\`DELETE ${path}\``;
		const data = { entitlement, request: { method: 'DELETE', path } };
		if (args.confirm !== true) return finish(ctx, text + DRY_RUN_FOOTER, { ...data, dry_run: true });
		await rest.delete(path);
		return finish(ctx, `${text}\n\n**Deleted.**`, { ...data, dry_run: false, deleted: true });
	},
});

// ---------- install_url ----------
const installUrl = defineTool({
	name: 'install_url',
	title: 'Build an install (invite) URL',
	description:
		'Builds the OAuth2 install URL for the app. With only client_id it returns the Discord Provided Link (Default Install Settings apply). With integration_type (0 guild, 1 user), scopes (bot, applications.commands), permissions (names like SEND_MESSAGES or a decimal string), guild_id and disable_guild_select it builds an explicit link. Works without a bot token when client_id is given; otherwise reads the app id from the configured app.',
	inputSchema: {
		properties: {
			client_id: { ...SNOWFLAKE, description: 'Application ID. Defaults to the configured app.' },
			integration_type: { type: 'integer', enum: [0, 1], description: '0 = guild install (default), 1 = user install.' },
			scopes: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', enum: ['bot', 'applications.commands'] } },
			permissions: {
				anyOf: [
					{ type: 'string', pattern: '^[0-9]+$' },
					{ type: 'array', uniqueItems: true, items: { type: 'string', pattern: '^[A-Za-z_]+$' } },
				],
				description: 'Bot permissions: decimal string or permission names. Only with the bot scope.',
			},
			guild_id: { ...SNOWFLAKE, description: 'Preselect a server (guild install only).' },
			disable_guild_select: { type: 'boolean', description: 'Lock the server picker to guild_id.' },
			test_server: { type: 'boolean', description: 'Preselect and lock the test server from the plugin option test_guild_id (guild install).' },
		},
	},
	annotations: { readOnlyHint: true, openWorldHint: false },
	async handler(args, ctx) {
		if (args.test_server) {
			if (args.guild_id) throw new ToolError('Pass guild_id or test_server, not both.');
			if (args.integration_type === 1) throw new ToolError('test_server is for a guild install (integration_type 0).');
			args = { ...args, guild_id: ctx.requireTestGuild(), disable_guild_select: true };
		}
		let clientId = args.client_id;
		if (!clientId) {
			if (!ctx.hasToken) throw new ToolError('Pass client_id (the application ID from the portal\'s General Information page), or configure the plugin option "bot_token".');
			clientId = await getAppId(createRest(ctx), ctx);
		}
		const built = buildInstallUrl({
			clientId,
			integrationType: args.integration_type,
			scopes: args.scopes,
			permissions: args.permissions,
			guildId: args.guild_id,
			disableGuildSelect: args.disable_guild_select,
		});
		return finish(ctx, `${built.url}\n\n${built.notes.map((n) => `- ${n}`).join('\n')}`, { url: built.url, kind: built.kind, notes: built.notes });
	},
});

// ---------- portal_checklist ----------
const portalChecklist = defineTool({
	name: 'portal_checklist',
	title: 'Developer Portal checklist',
	description:
		'Prints the exact manual Developer Portal steps, with the values to paste, for what the public API cannot set: creating the app and token, privileged intents, Public Bot, OAuth2 redirect URIs, installation contexts, install link type, Activities (enable, URL mappings), monetization, and per-server command permissions. Uses the "portal" section of discord.app.json and/or needs; compares with the live app when a token is configured. Works without a token. Never changes anything.',
	inputSchema: {
		properties: {
			config_path: CONFIG_PATH,
			config: CONFIG,
			needs: { type: 'array', uniqueItems: true, items: { type: 'string', enum: CHECKLIST_NEEDS }, description: `Topics to include: ${CHECKLIST_NEEDS.join(', ')}.` },
		},
	},
	annotations: { readOnlyHint: true, openWorldHint: true },
	async handler(args, ctx) {
		let config;
		if (args.config_path !== undefined || args.config !== undefined) config = (await loadConfig(args)).config;
		let live;
		const notes = [];
		if (ctx.hasToken) {
			try {
				live = await getApp(createRest(ctx), ctx);
			} catch (error) {
				if (!(error instanceof ToolError)) throw error;
				notes.push(`Could not read the live app, so nothing is compared: ${error.message}`);
			}
		}
		const checklist = buildChecklist({ config, needs: args.needs, live, hasToken: ctx.hasToken });
		checklist.notes.push(...notes);
		return finish(ctx, renderChecklist(checklist), { items: checklist.items, notes: checklist.notes, compared_with_live: Boolean(live) });
	},
});

// ---------- test server tools ----------
// These act only inside the private test server from the plugin option test_guild_id, so the agent can
// check its work against the real API while developing (render a Components V2 message, read what the
// running bot posted, clean up). They need no confirm, and they refuse any channel outside that server.

const CHANNEL_TYPES = { 0: 'text', 2: 'voice', 4: 'category', 5: 'announcement', 10: 'thread', 11: 'thread', 12: 'private thread', 13: 'stage', 15: 'forum', 16: 'media' };
const CHANNEL_OBFUSCATED = 1 << 17; // resources/channel.mdx, channel flags (2026-11-16 change log)
const ADMINISTRATOR = 1n << 3n;
const ALL_PERMISSIONS = [...PERMISSIONS.values()].reduce((a, b) => a | b, 0n);
const TEST_SEND = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

const botUsers = new WeakMap();
async function getBotUser(rest, ctx) {
	if (!botUsers.has(ctx)) botUsers.set(ctx, await rest.get('/users/@me'));
	return botUsers.get(ctx);
}

/** Loads a channel and refuses it unless it belongs to the test server. */
async function testChannel(rest, ctx, channelId) {
	const guildId = ctx.requireTestGuild();
	const channel = await rest.get(`/channels/${channelId}`);
	if (channel.guild_id !== guildId) {
		throw new ToolError(`Channel ${channelId} is not in the test server ${guildId}. Test tools only work inside the server set in the plugin option test_guild_id.`);
	}
	return { guildId, channel };
}

function messageLink(guildId, channelId, messageId) {
	return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

function summarizeMessage(m, botId) {
	const parts = [`${m.id} ${m.timestamp?.slice(0, 19) ?? ''} ${m.author?.id === botId ? '(this bot)' : `${m.author?.bot ? 'bot ' : ''}${m.author?.username ?? '?'}`}`];
	if (m.content) parts.push(`content: ${JSON.stringify(truncate(m.content, 300))}`);
	if (m.embeds?.length) parts.push(`${m.embeds.length} embed(s)`);
	if (m.components?.length) parts.push(`${m.components.length} top-level component(s)`);
	if (m.attachments?.length) parts.push(`${m.attachments.length} attachment(s)`);
	if (m.flags) parts.push(`flags ${m.flags}`);
	if (m.interaction_metadata) parts.push(`reply to an interaction`);
	return parts.join(' · ');
}

const testServerStatus = defineTool({
	name: 'test_server_status',
	title: 'Test server status',
	description:
		'Checks the private test server from the plugin option test_guild_id: whether the bot is in it, its server-level permissions, the channels it can use (with IDs for the other test tools), and the commands registered there. If no test server is set, or the bot is not in it, explains how to create one and returns the install link. Read-only.',
	inputSchema: { properties: {} },
	annotations: READ,
	async handler(_args, ctx) {
		const guildId = ctx.requireTestGuild();
		const rest = createRest(ctx);
		const appId = await getAppId(rest, ctx);
		const bot = await getBotUser(rest, ctx);
		let guild;
		try {
			guild = await rest.get(`/guilds/${guildId}`);
		} catch (error) {
			if (!(error instanceof ToolError) || !/\b(50001|10004)\b/.test(error.message)) throw error;
			const link = buildInstallUrl({ clientId: appId, scopes: ['bot', 'applications.commands'], permissions: ['ADMINISTRATOR'], guildId, disableGuildSelect: true });
			return finish(
				ctx,
				`# Test server ${guildId}\nThe bot is **not in this server** (or the ID is wrong). Install it there with:\n${link.url}\n\nAdministrator is fine for a private test server only; production install links should ask for the minimal permissions.`,
				{ guild_id: guildId, bot_is_member: false, install_url: link.url },
			);
		}
		const member = await rest.get(`/guilds/${guildId}/members/${bot.id}`);
		const roles = new Map((guild.roles ?? []).map((r) => [r.id, r]));
		let perms = BigInt(roles.get(guildId)?.permissions ?? '0'); // @everyone has the guild's ID
		for (const id of member.roles ?? []) perms |= BigInt(roles.get(id)?.permissions ?? '0');
		const admin = (perms & ADMINISTRATOR) !== 0n;
		if (admin) perms = ALL_PERMISSIONS;
		const channels = (await rest.get(`/guilds/${guildId}/channels`)) ?? [];
		const usable = channels
			.filter((c) => c.type !== 4)
			.sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
			.map((c) => `${CHANNEL_TYPES[c.type] ?? `type ${c.type}`} ${(c.flags ?? 0) & CHANNEL_OBFUSCATED ? '(hidden from the bot)' : `#${c.name}`} (${c.id})`);
		const commands = (await rest.get(`/applications/${appId}/guilds/${guildId}/commands`)) ?? [];
		const lines = [
			`# Test server: ${guild.name} (${guildId})`,
			`- Bot: ${bot.username} (${bot.id}) is a member${admin ? ' with Administrator' : ''}.`,
			admin
				? '- Server-level permissions: all (Administrator also bypasses channel overwrites).'
				: `- Server-level permissions: ${describePermissions(perms.toString())}. Channel overwrites can still deny some of them per channel.`,
			`- Guild commands registered here: ${commands.length}${commands.length ? ` (${commands.map((c) => c.name).join(', ')})` : ''}`,
			`- Channels (${usable.length}):`,
			bulletList(usable, 60),
			'',
			'Use test_message_send to post a payload in one of these channels, test_messages_read to see what a running bot posted, and test_message_delete to clean up.',
		];
		return finish(ctx, lines.join('\n'), {
			guild_id: guildId,
			guild_name: guild.name,
			bot_is_member: true,
			administrator: admin,
			permissions: perms.toString(),
			channels: channels.map((c) => ({ id: c.id, type: c.type, name: (c.flags ?? 0) & CHANNEL_OBFUSCATED ? null : c.name, hidden: Boolean((c.flags ?? 0) & CHANNEL_OBFUSCATED) })),
			commands: commands.map((c) => ({ id: c.id, type: c.type ?? 1, name: c.name })),
		});
	},
});

const testMessageSend = defineTool({
	name: 'test_message_send',
	title: 'Send a test message in the test server',
	description:
		'Posts a message as the bot in a channel of the test server (plugin option test_guild_id), to check that a payload is accepted and see how it renders: content, embeds, components (v1 or Components V2 with flags 32768), polls. Discord validates the payload, so errors come back as field-level 50035 messages. allowed_mentions defaults to none. Only works in the test server; no confirm needed. JSON only (no file uploads).',
	inputSchema: {
		required: ['channel_id', 'message'],
		properties: {
			channel_id: { ...SNOWFLAKE, description: 'A channel of the test server (see test_server_status).' },
			message: { type: 'object', description: 'Raw Create Message body, e.g. { "content": "hi" } or { "flags": 32768, "components": [...] }.' },
		},
	},
	annotations: TEST_SEND,
	async handler(args, ctx) {
		const rest = createRest(ctx);
		const { guildId, channel } = await testChannel(rest, ctx, args.channel_id);
		const body = { allowed_mentions: { parse: [] }, ...args.message };
		const sent = await rest.post(`/channels/${channel.id}/messages`, body);
		const link = messageLink(guildId, channel.id, sent.id);
		return finish(ctx, `Sent message ${sent.id} in #${channel.name}.\n${link}\n\n${summarizeMessage(sent, sent.author?.id)}`, {
			message_id: sent.id,
			channel_id: channel.id,
			url: link,
			flags: sent.flags ?? 0,
			components: sent.components?.length ?? 0,
			embeds: sent.embeds?.length ?? 0,
		});
	},
});

const testMessagesRead = defineTool({
	name: 'test_messages_read',
	title: 'Read recent messages in a test channel',
	description:
		'Reads the latest messages of a channel in the test server (plugin option test_guild_id), for example to check what a running bot posted after a manual test. Shows author, content (empty for other users unless the app has the Message Content intent), embeds, components and flags. Only works in the test server. Read-only.',
	inputSchema: {
		required: ['channel_id'],
		properties: {
			channel_id: { ...SNOWFLAKE, description: 'A channel of the test server.' },
			limit: { type: 'integer', minimum: 1, maximum: 50, description: 'How many messages (default 10).' },
			full: { type: 'boolean', description: 'Return the raw message objects in the structured data.' },
		},
	},
	annotations: READ,
	async handler(args, ctx) {
		const rest = createRest(ctx);
		const { guildId, channel } = await testChannel(rest, ctx, args.channel_id);
		const bot = await getBotUser(rest, ctx);
		const messages = (await rest.get(`/channels/${channel.id}/messages`, { limit: args.limit ?? 10 })) ?? [];
		const text = `# Last ${messages.length} message(s) in #${channel.name} (test server ${guildId})\n${messages.length ? bulletList(messages.map((m) => summarizeMessage(m, bot.id)), 50) : '(none)'}`;
		return finish(ctx, text, {
			channel_id: channel.id,
			messages: args.full ? messages : messages.map((m) => ({ id: m.id, author_id: m.author?.id, by_this_bot: m.author?.id === bot.id, content: m.content, embeds: m.embeds?.length ?? 0, components: m.components?.length ?? 0, flags: m.flags ?? 0 })),
		});
	},
});

const testMessageDelete = defineTool({
	name: 'test_message_delete',
	title: 'Delete a test message',
	description: "Deletes a message that this bot posted in a channel of the test server (plugin option test_guild_id), to clean up after test_message_send or a manual test. Refuses other users' messages and channels outside the test server.",
	inputSchema: {
		required: ['channel_id', 'message_id'],
		properties: {
			channel_id: { ...SNOWFLAKE, description: 'A channel of the test server.' },
			message_id: SNOWFLAKE,
		},
	},
	annotations: WRITE(true, true),
	async handler(args, ctx) {
		const rest = createRest(ctx);
		const { channel } = await testChannel(rest, ctx, args.channel_id);
		const bot = await getBotUser(rest, ctx);
		const message = await rest.get(`/channels/${channel.id}/messages/${args.message_id}`);
		if (message.author?.id !== bot.id) throw new ToolError(`Message ${args.message_id} was not posted by this bot, so it is left alone.`);
		await rest.delete(`/channels/${channel.id}/messages/${args.message_id}`);
		return finish(ctx, `Deleted message ${args.message_id} in #${channel.name}.`, { deleted: args.message_id, channel_id: channel.id });
	},
});

export const tools = [
	appGet,
	appDiff,
	appApply,
	botProfileUpdate,
	commandsList,
	commandsSync,
	emojisSync,
	roleMetadataSync,
	skusList,
	testEntitlementCreate,
	testEntitlementDelete,
	installUrl,
	portalChecklist,
	testServerStatus,
	testMessageSend,
	testMessagesRead,
	testMessageDelete,
];
