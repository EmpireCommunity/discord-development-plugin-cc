// Module types, loaders and registries. Slash commands, context menu commands, components, modals
// and events are one file each, loaded from their folders, so adding a feature never touches index.ts.
import { readdir } from 'node:fs/promises';
import {
	ApplicationCommandType,
	Collection,
	type AutocompleteInteraction,
	type ChatInputCommandInteraction,
	type Client,
	type ClientEvents,
	type ContextMenuCommandInteraction,
	type MessageComponentInteraction,
	type ModalSubmitInteraction,
	type RESTPostAPIApplicationCommandsJSONBody,
	type RESTPostAPIChatInputApplicationCommandsJSONBody,
	type RESTPostAPIContextMenuApplicationCommandsJSONBody,
} from 'discord.js';

/** A slash command (src/commands/): `export default { data, execute } satisfies Command`. */
export interface Command {
	/** Plain JSON from `new SlashCommandBuilder()...toJSON()`; deploy-commands.ts registers exactly this. */
	data: RESTPostAPIChatInputApplicationCommandsJSONBody;
	execute(interaction: ChatInputCommandInteraction): Promise<void>;
	autocomplete?(interaction: AutocompleteInteraction): Promise<void>;
}

/**
 * A user or message context menu command (src/context-menus/), shown under Apps when right-clicking
 * a user or a message. `data` comes from `new ContextMenuCommandBuilder()...toJSON()`.
 */
export interface ContextMenu {
	data: RESTPostAPIContextMenuApplicationCommandsJSONBody;
	execute(interaction: ContextMenuCommandInteraction): Promise<void>;
}

/** Routing prefix of a custom_id: `<namespace>:v<version>`. */
export type CustomIdPrefix = `${string}:v${number}`;

/**
 * A button or select handler (src/components/), routed by custom_id prefix (rule R12).
 * custom_id format: `<namespace>:<version>:<args...>`, for example `counter:v1:<ownerId>:<count>`.
 * The prefix is `<namespace>:<version>`; `args` are the remaining `:`-separated parts.
 */
export interface Component {
	prefix: CustomIdPrefix;
	execute(interaction: MessageComponentInteraction, args: string[]): Promise<void>;
}

/** A modal submit handler (src/modals/), routed by the modal's custom_id prefix like components. */
export interface Modal {
	prefix: CustomIdPrefix;
	execute(interaction: ModalSubmitInteraction, args: string[]): Promise<void>;
}

/** An event listener: `export default { name, execute } satisfies Event<Events.X>`. */
export interface Event<Name extends keyof ClientEvents = keyof ClientEvents> {
	name: Name;
	once?: boolean;
	execute(...args: ClientEvents[Name]): Promise<void> | void;
}

/** Registries filled by index.ts and read by events/interaction-create.ts. */
export const commands = new Collection<string, Command>();
/** Keyed by contextMenuKey(type, name): a user and a message command may share a name. */
export const contextMenus = new Collection<string, ContextMenu>();
export const components = new Collection<string, Component>();
export const modals = new Collection<string, Modal>();

export const contextMenuKey = (type: ApplicationCommandType, name: string): string => `${type}:${name}`;

/** Splits a custom_id into its routing prefix and arguments. */
export function splitCustomId(customId: string): { prefix: string; args: string[] } {
	const [namespace = '', version = '', ...args] = customId.split(':');
	return { prefix: `${namespace}:${version}`, args };
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function isCommand(value: unknown): value is Command {
	return (
		isObject(value) &&
		isObject(value.data) &&
		typeof value.data.name === 'string' &&
		(value.data.type === undefined || value.data.type === ApplicationCommandType.ChatInput) &&
		typeof value.execute === 'function'
	);
}

function isContextMenu(value: unknown): value is ContextMenu {
	return (
		isObject(value) &&
		isObject(value.data) &&
		typeof value.data.name === 'string' &&
		(value.data.type === ApplicationCommandType.User || value.data.type === ApplicationCommandType.Message) &&
		typeof value.execute === 'function'
	);
}

function isPrefixed(value: unknown): value is { prefix: CustomIdPrefix; execute: (...args: never[]) => unknown } {
	return isObject(value) && typeof value.prefix === 'string' && /^[^:]+:v\d+$/.test(value.prefix) && typeof value.execute === 'function';
}

function isEvent(value: unknown): value is Event {
	return isObject(value) && typeof value.name === 'string' && typeof value.execute === 'function';
}

/** Imports the default export of every .ts/.js module in a folder (.ts under `npm run dev`, .js in dist/). */
async function loadModules(directory: URL): Promise<unknown[]> {
	const files = (await readdir(directory)).filter((file) => /\.(?:js|ts)$/.test(file) && !file.endsWith('.d.ts')).sort();
	const modules: unknown[] = [];
	for (const file of files) {
		const imported = (await import(new URL(file, directory).href)) as { default?: unknown };
		modules.push(imported.default);
	}
	return modules;
}

async function loadKeyed<T>(directory: URL, guard: (value: unknown) => value is T, key: (value: T) => string, kind: string) {
	const loaded = new Collection<string, T>();
	for (const candidate of await loadModules(directory)) {
		if (!guard(candidate)) throw new Error(`Invalid ${kind} module in ${directory.href}`);
		const id = key(candidate);
		if (loaded.has(id)) throw new Error(`Duplicate ${kind}: ${id}`);
		loaded.set(id, candidate);
	}
	return loaded;
}

export function loadCommands(directory: URL): Promise<Collection<string, Command>> {
	return loadKeyed(directory, isCommand, (command) => command.data.name, 'command');
}

export function loadContextMenus(directory: URL): Promise<Collection<string, ContextMenu>> {
	return loadKeyed(directory, isContextMenu, (menu) => contextMenuKey(menu.data.type, menu.data.name), 'context menu command');
}

export function loadComponents(directory: URL): Promise<Collection<string, Component>> {
	return loadKeyed(directory, (v): v is Component => isPrefixed(v), (component) => component.prefix, 'component prefix');
}

export function loadModals(directory: URL): Promise<Collection<string, Modal>> {
	return loadKeyed(directory, (v): v is Modal => isPrefixed(v), (modal) => modal.prefix, 'modal prefix');
}

/**
 * Every application command payload, slash and context menu, exactly as the bot loads them.
 * deploy-commands.ts registers this list and the tests check it. `src` is the src/ (or dist/) folder.
 */
export async function loadCommandPayloads(src: URL): Promise<RESTPostAPIApplicationCommandsJSONBody[]> {
	const slash = await loadCommands(new URL('./commands/', src));
	const menus = await loadContextMenus(new URL('./context-menus/', src));
	return [...slash.values(), ...menus.values()].map((command) => command.data);
}

export async function loadEvents(directory: URL): Promise<Event[]> {
	const loaded: Event[] = [];
	for (const candidate of await loadModules(directory)) {
		if (!isEvent(candidate)) throw new Error(`Invalid event module in ${directory.href}`);
		loaded.push(candidate);
	}
	return loaded;
}

/** Attaches a listener. Errors are caught here: the event emitter does not await async listeners. */
export function registerEvent<Name extends keyof ClientEvents>(client: Client, event: Event<Name>): void {
	const listener = (...args: ClientEvents[Name]): void => {
		Promise.resolve()
			.then(async () => event.execute(...args))
			.catch((error: unknown) => console.error(`Listener for "${event.name}" failed:`, error));
	};
	if (event.once) client.once(event.name, listener);
	else client.on(event.name, listener);
}
