// A restart-safe button (rule R12): all state lives in the custom_id, and the global
// interactionCreate router finds this handler by its prefix, so buttons posted before a
// restart or deploy keep working. No collectors, nothing kept in memory.
//
// custom_id: counter:v1:<ownerId>:<count>   (at most 100 characters; a snowflake is up to 20 digits)
// Changing the layout? Add a `counter:v2` handler and keep this one for messages already posted.
import {
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
	MessageFlags,
	type InteractionReplyOptions,
	type InteractionUpdateOptions,
	type MessageComponentInteraction,
} from 'discord.js';
import type { Component } from '../structures.ts';

export const COUNTER_PREFIX = 'counter:v1';
export const MAX_COUNT = 999_999;

// ---------- pure logic: no discord.js objects ----------
export function counterCustomId(ownerId: string, count: number): string {
	return `${COUNTER_PREFIX}:${ownerId}:${count}`;
}

/** Parses the args after the prefix. custom_ids come back from old messages: treat them as untrusted. */
export function parseCounterArgs(args: readonly string[]): { ownerId: string; count: number } | null {
	if (args.length !== 2) return null;
	const [ownerId = '', rawCount = ''] = args;
	if (!/^\d{17,20}$/.test(ownerId) || !/^\d{1,6}$/.test(rawCount)) return null;
	const count = Number(rawCount);
	return count <= MAX_COUNT ? { ownerId, count } : null;
}

export function counterRow(ownerId: string, count: number): ActionRowBuilder<ButtonBuilder> {
	return new ActionRowBuilder<ButtonBuilder>().addComponents(
		new ButtonBuilder()
			.setCustomId(counterCustomId(ownerId, count))
			.setLabel(`Count: ${count}`)
			.setStyle(ButtonStyle.Primary)
			.setDisabled(count >= MAX_COUNT),
	);
}

// ---------- the handler ----------
/** Only what the handler uses (see the discord-testing skill). */
export interface CounterButtonInteraction {
	readonly user: { readonly id: string };
	reply(options: InteractionReplyOptions): Promise<unknown>;
	update(options: InteractionUpdateOptions): Promise<unknown>;
}

export const asCounterButtonInteraction = (interaction: MessageComponentInteraction): CounterButtonInteraction => interaction;

export default {
	prefix: COUNTER_PREFIX,

	async execute(interaction: CounterButtonInteraction, args: string[]) {
		const state = parseCounterArgs(args);
		if (!state) {
			await interaction.reply({ content: 'This button is no longer valid. Run /counter again.', flags: MessageFlags.Ephemeral });
			return;
		}
		// Anyone who sees the message can click: re-check ownership on every click.
		if (interaction.user.id !== state.ownerId) {
			await interaction.reply({ content: 'Only the person who ran /counter can press this button.', flags: MessageFlags.Ephemeral });
			return;
		}
		// UPDATE_MESSAGE edits the message the button is on; it is the initial response (no defer needed).
		await interaction.update({ components: [counterRow(state.ownerId, Math.min(state.count + 1, MAX_COUNT))] });
	},
} satisfies Component;
