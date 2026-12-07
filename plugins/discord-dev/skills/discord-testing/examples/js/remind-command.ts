// A /remind slash command written to be testable without a Gateway connection (discord.js 14.28, TS, ESM).
// - Pure logic (parseDuration) is exported and unit-tested on its own.
// - The handler depends on RemindInteraction, a narrow interface with only what it uses,
//   so tests pass a small typed fake instead of casting to ChatInputCommandInteraction.
// - The store is injected, so tests never touch a real database.
// Tested by remind-command.test.ts; the payload snapshot lives in command-payloads.test.ts.

import {
	MessageFlags,
	SlashCommandBuilder,
	type ChatInputCommandInteraction,
	type InteractionDeferReplyOptions,
	type InteractionEditReplyOptions,
	type InteractionReplyOptions,
} from 'discord.js';

export const data = new SlashCommandBuilder()
	.setName('remind')
	.setDescription('Set a reminder')
	.addStringOption((o) => o.setName('when').setDescription('When, e.g. 10m, 2h, 1d').setRequired(true).setMinLength(1).setMaxLength(10))
	.addStringOption((o) => o.setName('text').setDescription('What to remind you about').setRequired(true).setMinLength(1).setMaxLength(200));

// ---------- pure logic: no discord.js objects involved ----------
const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000 } as const;
export const MAX_DELAY_MS = 30 * UNIT_MS.d;

/** "10m" | "2h" | "1d" -> milliseconds, or null when invalid or out of range. */
export function parseDuration(input: string): number | null {
	const match = /^(\d{1,4})([mhd])$/.exec(input.trim().toLowerCase());
	if (!match) return null;
	const ms = Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
	return ms > 0 && ms <= MAX_DELAY_MS ? ms : null;
}

// ---------- the seam: only what the handler touches ----------
export interface RemindInteraction {
	readonly user: { readonly id: string };
	readonly options: { getString(name: string, required: true): string };
	reply(options: InteractionReplyOptions): Promise<unknown>;
	deferReply(options?: InteractionDeferReplyOptions): Promise<unknown>;
	editReply(options: InteractionEditReplyOptions): Promise<unknown>;
}

// Compile-time proof that the real interaction satisfies the seam. If discord.js changes a
// signature the handler relies on, this line stops compiling instead of tests silently drifting.
export const asRemindInteraction = (interaction: ChatInputCommandInteraction): RemindInteraction => interaction;

export interface ReminderStore {
	save(reminder: { userId: string; dueAt: Date; text: string }): Promise<{ id: string }>;
}

export interface RemindDeps {
	store: ReminderStore;
	now?: () => Date;
}

export async function execute(interaction: RemindInteraction, deps: RemindDeps): Promise<void> {
	const delay = parseDuration(interaction.options.getString('when', true));
	const text = interaction.options.getString('text', true);

	// Validation is synchronous and fast: answer directly.
	if (delay === null) {
		await interaction.reply({ content: 'Use a duration like `10m`, `2h` or `1d` (max 30d).', flags: MessageFlags.Ephemeral });
		return;
	}

	// Storage is I/O and may be slow: acknowledge first to stay inside the 3 s window (R5).
	await interaction.deferReply({ flags: MessageFlags.Ephemeral });
	const dueAt = new Date((deps.now?.() ?? new Date()).getTime() + delay);
	try {
		const { id } = await deps.store.save({ userId: interaction.user.id, dueAt, text });
		const unix = Math.floor(dueAt.getTime() / 1000);
		await interaction.editReply({
			// User text is echoed back, so never let it ping anyone (R8).
			content: `Reminder #${id} set for <t:${unix}:R>: ${text}`,
			allowedMentions: { parse: [] },
		});
	} catch (error) {
		console.error('remind: store failed', error);
		await interaction.editReply({ content: 'Could not save the reminder. Try again later.', allowedMentions: { parse: [] } });
	}
}

// Wiring in the real bot (the handler never sees more than the seam):
//   client.on(Events.InteractionCreate, async (i) => {
//     if (i.isChatInputCommand() && i.commandName === data.name) await execute(i, { store });
//   });
