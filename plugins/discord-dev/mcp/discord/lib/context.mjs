// Shared context for the toolsets: configuration, logging, redaction and HTTP.
//
// Configuration comes only from the environment that .mcp.json sets for this process:
//   DISCORD_DEV_BOT_TOKEN  the plugin's sensitive userConfig option `bot_token` (may be unset)
//   DISCORD_DEV_DATA_DIR   ${CLAUDE_PLUGIN_DATA}, the plugin's persistent data folder
// The server never reads .env files or other ambient credentials.

import { mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export const USER_AGENT = 'DiscordBot (https://github.com/Or4cu1o/discord-development-plugin-cc, 0.2.0)';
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
	const fromHost = configured(process.env.DISCORD_DEV_DATA_DIR);
	const dir = fromHost ?? join(homedir() || tmpdir(), '.claude', 'plugins', 'data', 'discord-dev-fallback');
	mkdirSync(dir, { recursive: true });
	return dir;
}

export function createContext() {
	const token = configured(process.env.DISCORD_DEV_BOT_TOKEN);
	const dataDir = resolveDataDir();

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
