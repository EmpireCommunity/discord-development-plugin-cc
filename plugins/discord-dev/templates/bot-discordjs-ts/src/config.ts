// Environment loading and validation, shared by index.ts and deploy-commands.ts.
// Secrets come only from the environment (rule R1); IDs are strings, never literals in code (R16).
import { existsSync } from 'node:fs';
import process from 'node:process';

/**
 * Loads ./.env when it exists, with Node's built-in parser (no dotenv dependency).
 * Variables already set in the environment win, so production hosts can skip the file.
 */
export function loadEnv(path = '.env'): void {
	if (existsSync(path)) process.loadEnvFile(path);
}

/** Returns a trimmed variable or throws a message that says how to fix it. */
export function requireEnv(name: string): string {
	const value = process.env[name]?.trim();
	if (!value) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in.`);
	return value;
}

export function optionalEnv(name: string): string | undefined {
	return process.env[name]?.trim() || undefined;
}
