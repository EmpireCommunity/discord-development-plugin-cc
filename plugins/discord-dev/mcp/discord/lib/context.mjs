// Shared context for the toolsets: configuration, logging, redaction and HTTP.
//
// Configuration comes only from the environment Claude Code gives this process (.mcp.json and the plugin host):
//   CLAUDE_PLUGIN_OPTION_BOT_TOKEN      the plugin's sensitive userConfig option `bot_token` (may be unset)
//   CLAUDE_PLUGIN_DATA                  the plugin's persistent data folder, set by Claude Code
//   CLAUDE_PLUGIN_OPTION_TEST_GUILD_ID  the plugin option `test_guild_id`: the private test server (may be unset)
// The server never reads .env files or other ambient credentials.

import { mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export const USER_AGENT = 'DiscordBot (https://github.com/EmpireCommunity/discord-development-plugin-cc, 0.4.1)';
export const API_BASE = 'https://discord.com/api/v10';

/** An expected failure whose message is safe to show to the model and the user. */
export class ToolError extends Error {}

/** A value is "unset" when empty or when the host left a ${...} placeholder unexpanded. */
function configured(value) {
	if (typeof value !== 'string') return undefined;
	const trimmed = value.trim();
	if (!trimmed || /^\$\{[^}]*\}$/.test(trimmed)) return undefined;
	return trimmed;
}

function resolveDataDir() {
	const fromHost = configured(process.env.CLAUDE_PLUGIN_DATA);
	const dir = fromHost ?? join(homedir() || tmpdir(), '.claude', 'plugins', 'data', 'discord-dev-fallback');
	mkdirSync(dir, { recursive: true });
	return dir;
}

export function createContext() {
	const token = configured(process.env.CLAUDE_PLUGIN_OPTION_BOT_TOKEN);
	const dataDir = resolveDataDir();
	const rawTestGuild = configured(process.env.CLAUDE_PLUGIN_OPTION_TEST_GUILD_ID);
	const testGuildId = rawTestGuild && /^[0-9]{17,20}$/.test(rawTestGuild) ? rawTestGuild : undefined;

	const redact = (text) => {
		let out = String(text);
		if (token) out = out.split(token).join('[redacted bot token]');
		// Any other token-shaped or webhook-token-shaped string, defensively.
		out = out.replace(/[\w-]{24,}\.[\w-]{6}\.[\w-]{27,}/g, '[redacted token]');
		out = out.replace(/(webhooks\/\d+\/)[\w-]{20,}/g, '$1[redacted]');
		return out;
	};

	const log = (...parts) => {
		process.stderr.write(`[discord-dev mcp] ${redact(parts.join(' '))}\n`);
	};

	/** fetch with a timeout and the plugin's User-Agent. Throws ToolError on network failure. */
	const http = async (url, { timeoutMs = 20_000, headers = {}, ...init } = {}) => {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			return await fetch(url, { ...init, headers: { 'User-Agent': USER_AGENT, ...headers }, signal: controller.signal });
		} catch (error) {
			const reason = error?.name === 'AbortError' ? `timed out after ${timeoutMs} ms` : (error?.cause?.code ?? error?.message ?? 'network error');
			throw new ToolError(`Request to ${new URL(url).host} failed: ${reason}.`);
		} finally {
			clearTimeout(timer);
		}
	};

	return {
		dataDir,
		hasToken: Boolean(token),
		/** The private test server from the plugin option "test_guild_id", when set and valid. */
		testGuildId,
		/** Returns the test server ID or throws a ToolError that explains how to set one up. */
		requireTestGuild() {
			if (testGuildId) return testGuildId;
			throw new ToolError(
				(rawTestGuild ? `The plugin option "test_guild_id" is not a valid server ID (${rawTestGuild.slice(0, 30)}). ` : 'No test server is configured. ') +
					'Create a private Discord server only for testing, install the app there with an install link (install_url), ' +
					'copy its ID (Developer Mode > right-click the server > Copy Server ID), set the plugin option "test_guild_id" and restart Claude Code.',
			);
		},
		/** Only the application toolset calls this. */
		requireToken() {
			if (!token) {
				throw new ToolError(
					'No bot token is configured for the discord-dev plugin. Set the plugin option "bot_token" ' +
						'(it is stored in your system keychain) and restart Claude Code. Docs tools work without it.',
				);
			}
			return token;
		},
		redact,
		log,
		http,
	};
}
