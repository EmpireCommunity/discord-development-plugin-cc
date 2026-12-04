// Shared types and loaders for the discord.js v14 examples (ESM + TypeScript, module NodeNext).
import { readdir } from 'node:fs/promises';
import {
	Collection,
	type AutocompleteInteraction,
	type ChatInputCommandInteraction,
	type Client,
	type ClientEvents,
	type RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';

/** A slash command module: `export default { data, execute } satisfies Command`. */
export interface Command {
	/** Plain JSON from `new SlashCommandBuilder()...toJSON()`; also used by deploy-commands.ts. */
	data: RESTPostAPIChatInputApplicationCommandsJSONBody;
	execute(interaction: ChatInputCommandInteraction): Promise<void>;
	autocomplete?(interaction: AutocompleteInteraction): Promise<void>;
}

/** An event listener module: `export default { name, execute } satisfies Event<Events.X>`. */
export interface Event<Name extends keyof ClientEvents = keyof ClientEvents> {
	name: Name;
	once?: boolean;
	execute(...args: ClientEvents[Name]): Promise<void> | void;
}

/** Registry filled by index.ts and read by the interactionCreate listener. */
export const commands = new Collection<string, Command>();

function isCommand(value: unknown): value is Command {
	if (typeof value !== 'object' || value === null) return false;
	const candidate = value as Partial<Command>;
	return typeof candidate.data?.name === 'string' && typeof candidate.execute === 'function';
}

function isEvent(value: unknown): value is Event {
	if (typeof value !== 'object' || value === null) return false;
	const candidate = value as Partial<Event>;
	return typeof candidate.name === 'string' && typeof candidate.execute === 'function';
}

/** Imports the default export of every .js/.ts module in a directory (works under Node, Bun and Deno). */
async function loadModules(directory: URL): Promise<unknown[]> {
	const files = await readdir(directory);
	const modules: unknown[] = [];
	for (const file of files) {
		if (!/\.(?:js|ts)$/.test(file) || file.endsWith('.d.ts')) continue;
		const imported = (await import(new URL(file, directory).href)) as { default?: unknown };
		modules.push(imported.default);
	}
	return modules;
}

export async function loadCommands(directory: URL): Promise<Collection<string, Command>> {
	const loaded = new Collection<string, Command>();
	for (const candidate of await loadModules(directory)) {
		if (!isCommand(candidate)) throw new Error(`Invalid command module in ${directory.href}`);
		if (loaded.has(candidate.data.name)) throw new Error(`Duplicate command name: ${candidate.data.name}`);
		loaded.set(candidate.data.name, candidate);
	}
	return loaded;
}

export async function loadEvents(directory: URL): Promise<Event[]> {
	const loaded: Event[] = [];
	for (const candidate of await loadModules(directory)) {
		if (!isEvent(candidate)) throw new Error(`Invalid event module in ${directory.href}`);
		loaded.push(candidate);
	}
	return loaded;
}

/** Attaches a listener; errors are caught here because the emitter does not await listeners. */
export function registerEvent<Name extends keyof ClientEvents>(client: Client, event: Event<Name>): void {
	const listener = (...args: ClientEvents[Name]): void => {
		Promise.resolve()
			.then(async () => event.execute(...args))
			.catch((error: unknown) => console.error(`Listener for "${event.name}" failed:`, error));
	};
	if (event.once) client.once(event.name, listener);
	else client.on(event.name, listener);
}
