// Environment loading and validation, shared by index.ts and deploy-commands.ts.
// Secrets never live in code or in the repository (rule R1); IDs are strings, never literals in code (R16).
import { existsSync, readFileSync } from 'node:fs';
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
	if (!value) throw new Error(`${name} is not set. Copy .env.example to .env and fill it in, or set ${name}_FILE.`);
	return value;
}

export function optionalEnv(name: string): string | undefined {
	return process.env[name]?.trim() || undefined;
}

/**
 * Reads a secret from the file named by `<NAME>_FILE`, or else from the `<NAME>` variable.
 * Use the file form with a secret store that mounts files instead of setting variables: Docker and
 * Compose secrets (/run/secrets/<name>), Kubernetes secret volumes, or systemd credentials
 * (LoadCredential=, then <NAME>_FILE=%d/<name> in the unit). Files keep the token out of the process
 * environment, which child processes inherit and crash reporters often dump.
 */
export function requireSecret(name: string): string {
	const file = optionalEnv(`${name}_FILE`);
	if (!file) return requireEnv(name);
	if (optionalEnv(name)) throw new Error(`Set either ${name} or ${name}_FILE, not both.`);
	let value: string;
	try {
		value = readFileSync(file, 'utf8').trim();
	} catch (error) {
		throw new Error(`${name}_FILE: cannot read ${file} (${(error as NodeJS.ErrnoException).code ?? 'error'}).`);
	}
	if (!value) throw new Error(`${name}_FILE: ${file} is empty.`);
	return value;
}
