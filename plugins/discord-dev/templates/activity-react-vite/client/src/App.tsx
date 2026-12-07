import { useEffect, useState } from 'react';
import {
	avatarUrl,
	closeWithError,
	discordSdk,
	displayName,
	getParticipants,
	isEmbedded,
	onCompactChange,
	onParticipantsChange,
	setupDiscord,
	type CurrentUser,
	type Participant,
} from './discord.ts';

type State =
	| { status: 'loading' }
	| { status: 'error'; message: string }
	| { status: 'ready'; user: CurrentUser; participants: Participant[] };

function Avatar({ user }: { user: { id: string; avatar?: string | null } }) {
	const src = avatarUrl(user);
	return src ? <img src={src} alt="" /> : null;
}

export function App() {
	const [state, setState] = useState<State>({ status: 'loading' });

	useEffect(() => {
		const unsubscribers: (() => void)[] = [];
		let cancelled = false;

		(async () => {
			const user = await setupDiscord();
			const participants = await getParticipants();
			if (cancelled) return;
			setState({ status: 'ready', user, participants });
			// State shared by everyone in the session should be keyed by discordSdk.instanceId.
			unsubscribers.push(
				onParticipantsChange((next) =>
					setState((prev) => (prev.status === 'ready' ? { ...prev, participants: next } : prev)),
				),
				// Hide secondary UI (the .secondary class) when the Activity is shown small.
				onCompactChange((compact) => (document.body.dataset.compact = String(compact))),
			);
		})().catch((error: unknown) => {
			console.error(error);
			if (cancelled) return;
			// authorize() also rejects when the user closes the consent modal.
			setState({ status: 'error', message: error instanceof Error ? error.message : 'Could not start' });
			closeWithError('Could not start the Activity');
		});

		return () => {
			cancelled = true;
			for (const unsubscribe of unsubscribers) unsubscribe();
		};
	}, []);

	if (state.status === 'loading') return <main>Connecting to Discord…</main>;
	if (state.status === 'error') return <main role="alert">Something went wrong: {state.message}</main>;

	// React escapes text, so user-controlled names are rendered safely (never use dangerouslySetInnerHTML).
	return (
		<main>
			<h1>
				<Avatar user={state.user} /> Hello, {displayName(state.user)}
			</h1>
			<p className="secondary">
				{isEmbedded ? 'Running inside Discord' : 'Running outside Discord (mock SDK)'} · instance{' '}
				<code>{discordSdk.instanceId}</code>
			</p>
			<h2>In this Activity ({state.participants.length})</h2>
			<ul>
				{state.participants.map((p) => (
					<li key={p.id}>
						<Avatar user={p} />
						<span>{displayName(p)}</span>
					</li>
				))}
			</ul>
		</main>
	);
}
