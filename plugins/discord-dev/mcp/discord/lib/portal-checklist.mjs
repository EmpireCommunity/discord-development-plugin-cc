// Manual Developer Portal steps for what the public API cannot set (docs/ARCHITECTURE.md §5.1).
// The plugin never automates the portal UI or a user account; it prints exact steps and values.
//
// Page names and links follow the official docs (verified 2026-12-07 against discord-api-docs@0a2391b):
// events/gateway.mdx (privileged intents), topics/oauth2.mdx (Public Bot, redirects),
// resources/application.mdx (installation contexts, install link), activities/* (Enable Activities,
// URL mappings), monetization/enabling-monetization.mdx, interactions/application-commands.mdx (permissions),
// change-log.mdx 2026-06-10 (privileged intent review threshold of 10,000 users).

import { INTENT_FLAGS } from './app-model.mjs';

const PORTAL = 'https://discord.com/developers/applications';
const page = (path) => `${PORTAL}/select/${path}`;

export const CHECKLIST_NEEDS = [
	'bot_token',
	'privileged_intents',
	'public_bot',
	'oauth2_redirects',
	'installation_contexts',
	'install_link',
	'activities',
	'monetization',
	'command_permissions',
];

const code = (value) => `\`${value}\``;

/** Warns when a shorter prefix shadows a longer one listed after it (the docs say longer first). */
function mappingOrderProblems(mappings) {
	const problems = [];
	mappings.forEach((a, i) => {
		mappings.slice(i + 1).forEach((b) => {
			const base = a.prefix.endsWith('/') ? a.prefix : `${a.prefix}/`;
			if (a.prefix !== b.prefix && (a.prefix === '/' || b.prefix.startsWith(base))) {
				problems.push(`${code(b.prefix)} must come before ${code(a.prefix)}, otherwise requests to ${code(b.prefix)} go to ${code(a.target)}.`);
			}
		});
	});
	return problems;
}

/**
 * Builds the checklist. `live` is the application object when a token is configured, else undefined.
 * Returns { items: [{ id, title, status, steps, values? }], notes }.
 */
export function buildChecklist({ config, needs, live, hasToken }) {
	const portal = config?.portal ?? {};
	// Without a config there is nothing to match against: show the live state for review.
	const compared = (isPending) => (!live ? 'check' : !config ? 'review' : isPending ? 'todo' : 'matches config');
	const wanted = new Set(needs ?? []);
	if (!config && !needs) for (const need of CHECKLIST_NEEDS) wanted.add(need);
	if (!hasToken) wanted.add('bot_token');
	if (portal.privileged_intents) wanted.add('privileged_intents');
	if (portal.public_bot !== undefined || portal.require_code_grant !== undefined) wanted.add('public_bot');
	if (portal.redirect_uris) wanted.add('oauth2_redirects');
	if (portal.installation_contexts) wanted.add('installation_contexts');
	if (portal.install_link) wanted.add('install_link');
	if (portal.activity_url_mappings || portal.activities_enabled) wanted.add('activities');
	if (config?.commands) wanted.add('command_permissions');
	if ((config?.commands?.global ?? []).some((c) => c?.type === 4)) wanted.add('activities');

	const items = [];
	const notes = [];

	if (wanted.has('bot_token')) {
		items.push({
			id: 'bot_token',
			title: 'Create the application and configure the bot token',
			status: hasToken ? 'done (a token is configured)' : 'todo',
			steps: [
				`Open ${PORTAL} and click **New Application** (skip if the app exists).`,
				`Open the **Bot** page (${page('bot')}) and click **Reset Token**; copy the token once.`,
				'Store it in the plugin option `bot_token` (/plugin in Claude Code, or `claude plugin configure discord-dev --values-stdin` with a JSON object on stdin); sensitive options are kept in the system keychain. Restart Claude Code.',
				'For the bot runtime, also put it in the project\'s own `.env` (git-ignored). Never paste it into chat or commit it.',
			],
		});
	}

	if (wanted.has('privileged_intents')) {
		const desired = portal.privileged_intents ?? {};
		const flags = Number(live?.flags ?? 0);
		const rows = Object.entries(INTENT_FLAGS).map(([key, info]) => {
			const liveOn = live ? Boolean(flags & (info.full | info.limited)) : undefined;
			const want = desired[key];
			const state = liveOn === undefined ? '' : ` (live: ${liveOn ? 'on' : 'off'})`;
			return `${info.label} Intent → ${want === undefined ? 'only if your code needs it' : want ? '**ON**' : '**OFF**'}${state}`;
		});
		const pending = live && Object.entries(INTENT_FLAGS).some(([key, info]) => desired[key] !== undefined && desired[key] !== Boolean(flags & (info.full | info.limited)));
		items.push({
			id: 'privileged_intents',
			title: 'Privileged Gateway Intents',
			status: compared(pending),
			steps: [
				`Open the **Bot** page (${page('bot')}) → **Privileged Gateway Intents**.`,
				...rows.map((row) => `Set ${row}.`),
				'Click **Save Changes**, then request the same intents in the bot code (identify intents), or the Gateway closes with 4014.',
				'Apps under 10,000 users toggle them directly; the same *_LIMITED flags can be set by `app_apply` with `limited_intents`. At 10,000 users or more the intent needs review: https://docs.discord.com/developers/gateway/getting-started-with-privileged-intent-review',
			],
		});
	}

	if (wanted.has('public_bot')) {
		const steps = [`Open the **Bot** page (${page('bot')}).`];
		if (portal.public_bot !== undefined) steps.push(`Set **Public Bot** → **${portal.public_bot ? 'ON' : 'OFF'}**${live ? ` (live: ${live.bot_public ? 'on' : 'off'})` : ''}. OFF means only the owner can add the bot to servers.`);
		else steps.push('Decide **Public Bot**: ON lets anyone with the install link add the bot; OFF limits it to the owner.');
		if (portal.require_code_grant !== undefined) {
			steps.push(`Set **Requires OAuth2 Code Grant** → **${portal.require_code_grant ? 'ON' : 'OFF'}**${live ? ` (live: ${live.bot_require_code_grant ? 'on' : 'off'})` : ''}.`);
		}
		steps.push('Click **Save Changes**.');
		const matches =
			live && (portal.public_bot === undefined || portal.public_bot === live.bot_public) && (portal.require_code_grant === undefined || portal.require_code_grant === live.bot_require_code_grant);
		items.push({ id: 'public_bot', title: 'Public Bot', status: compared(!matches), steps });
	}

	if (wanted.has('oauth2_redirects')) {
		const desired = portal.redirect_uris ?? [];
		const current = live?.redirect_uris ?? [];
		const missing = live ? desired.filter((uri) => !current.includes(uri)) : desired;
		const extra = live ? current.filter((uri) => !desired.includes(uri)) : [];
		const steps = [`Open the **OAuth2** page (${page('oauth2')}) → **Redirects**.`];
		if (missing.length) steps.push(...missing.map((uri) => `Click **Add Redirect** and paste exactly: ${code(uri)}`));
		else if (!desired.length) steps.push('Add the exact callback URL of your OAuth2 flow. An Activity that only uses the Embedded App SDK can use the placeholder `https://127.0.0.1`.');
		if (extra.length && portal.redirect_uris) steps.push(`Not in your config (remove only if unused): ${extra.map(code).join(', ')}`);
		steps.push('Click **Save Changes**. The redirect_uri sent in the OAuth2 flow must match one of these exactly.');
		items.push({
			id: 'oauth2_redirects',
			title: 'OAuth2 redirect URIs',
			status: compared(missing.length > 0),
			steps,
			values: desired.length ? desired : undefined,
		});
	}

	if (wanted.has('installation_contexts')) {
		const ctxs = portal.installation_contexts ?? {};
		const fmt = (v) => (v === undefined ? 'as needed' : v ? '**checked**' : '**unchecked**');
		items.push({
			id: 'installation_contexts',
			title: 'Installation contexts',
			status: 'check',
			steps: [
				`Open the **Installation** page (${page('installation')}) → **Installation Contexts**.`,
				`Guild Install → ${fmt(ctxs.guild_install)}; User Install → ${fmt(ctxs.user_install)}.`,
				'Click **Save Changes**. After enabling a new context, update each command\'s `integration_types` and `contexts` (then run `commands_sync`).',
				'The API has no field to enable a context; the default scopes and permissions per context are set by `app_apply` (`install.integration_types_config`).',
			],
		});
	}

	if (wanted.has('install_link')) {
		const type = portal.install_link;
		const label = { discord_provided: 'Discord Provided Link', custom: 'Custom URL', none: 'None' }[type];
		items.push({
			id: 'install_link',
			title: 'Install link type',
			status: 'check',
			steps: [
				`Open the **Installation** page (${page('installation')}) → **Install Link**.`,
				label ? `Select **${label}**.` : 'Select **Discord Provided Link** (recommended), **Custom URL**, or **None**.',
				type === 'none'
					? 'With None there is no Add App button and the app is not eligible for the App Directory.'
					: 'The default install settings (scopes, permissions) and custom_install_url are then set by `app_apply`.',
				'Click **Save Changes**.',
			],
		});
	}

	if (wanted.has('activities')) {
		const mappings = portal.activity_url_mappings ?? [];
		const steps = [
			`Open **Activities → Settings** (${page('embedded/settings')}) and turn on **Enable Activities**. This creates the default Entry Point command "Launch"; keep it in your global command list or \`commands_sync\` will plan to delete it.`,
			`Open **Activities → URL Mappings** (${page('embedded/url-mappings')}).`,
		];
		if (mappings.length) {
			mappings.forEach((m, i) => steps.push(`Mapping ${i + 1}: PREFIX ${code(m.prefix)} → TARGET ${code(m.target)}`));
			const problems = mappingOrderProblems(mappings);
			if (problems.length) steps.push(`Order problem: ${problems.join(' ')}`);
		} else {
			steps.push('Add PREFIX `/` → TARGET your public host without protocol (for example `abc.trycloudflare.com` during development).');
		}
		steps.push('Targets have no protocol and must point to a directory, not a file. Click **Save Changes**.');
		steps.push(`Add a redirect URI on the **OAuth2** page (${page('oauth2')}); the Activity guides use \`https://127.0.0.1\` as a placeholder when only the Embedded App SDK authorizes.`);
		items.push({ id: 'activities', title: 'Activities', status: 'check', steps, values: mappings.length ? mappings : undefined });
	}

	if (wanted.has('monetization')) {
		items.push({
			id: 'monetization',
			title: 'Monetization',
			status: 'check',
			steps: [
				'The app must be owned by a developer team (create one at https://discord.com/developers/teams) and be verified.',
				'The team owner enables monetization in the app settings and completes the eligibility checklist (owner 18+, team members with verified email and 2FA, among others).',
				'The team owner sets up Team Payouts (Stripe onboarding).',
				'Create SKUs in the portal: the API can only list them (`skus_list`) and create or delete test entitlements (`test_entitlement_create`, `test_entitlement_delete`).',
				'Guide: https://docs.discord.com/developers/monetization/enabling-monetization',
			],
		});
	}

	if (wanted.has('command_permissions')) {
		items.push({
			id: 'command_permissions',
			title: 'Per-server command permissions (not automated)',
			status: 'info',
			steps: [
				'Writing per-guild command permissions needs a user OAuth2 Bearer token with `applications.commands.permissions.update`, so this plugin does not do it.',
				'Set defaults in code instead: `default_member_permissions` and `contexts` in each command (then `commands_sync`).',
				'Server admins adjust them in Server Settings → Integrations → your app.',
			],
		});
	}

	if (config) {
		const automated = [];
		if (config.profile || config.install || config.interactions_endpoint_url || config.event_webhooks || config.role_connections_verification_url || config.limited_intents) automated.push('`app_apply` (profile, install settings, endpoint URLs, webhook events, Linked Roles URL, limited intents)');
		if (config.bot) automated.push('`bot_profile_update` (bot username, avatar, banner)');
		if (config.commands) automated.push('`commands_sync` (one scope per call)');
		if (config.emojis) automated.push('`emojis_sync`');
		if (config.role_connection_metadata) automated.push('`role_metadata_sync`');
		if (automated.length) notes.push(`Handled by tools, not by hand: ${automated.join('; ')}. Run \`app_diff\` first.`);
	}
	return { items, notes };
}

export function renderChecklist({ items, notes }) {
	const lines = ['# Developer Portal checklist', '', 'Manual steps: the public API cannot change these. Nothing below is done automatically.', ''];
	items.forEach((item, index) => {
		lines.push(`## ${index + 1}. ${item.title} — ${item.status}`);
		item.steps.forEach((step, i) => lines.push(`${i + 1}. ${step}`));
		lines.push('');
	});
	if (notes.length) lines.push(...notes.map((n) => `> ${n}`));
	return lines.join('\n').trimEnd();
}
