// Embedded App SDK setup: new DiscordSDK -> ready() -> authorize() -> POST /api/token -> authenticate().
// Opened in a plain browser tab (no frame_id in the URL) it uses DiscordSDKMock, so the UI can be
// developed outside Discord. Docs: https://docs.discord.com/developers/activities/how-activities-work
//       https://docs.discord.com/developers/developer-tools/embedded-app-sdk

import {
	Common,
	DiscordSDK,
	DiscordSDKMock,
	Events,
	RPCCloseCodes,
	type EventPayloadData,
	type IDiscordSDK,
} from '@discord/embedded-app-sdk';

// Public application ID. Only VITE_* variables are bundled: the client secret never comes here (R1).
const CLIENT_ID: string = import.meta.env.VITE_DISCORD_CLIENT_ID ?? '';

// Discord adds frame_id, instance_id and platform to the iframe URL; without them DiscordSDK throws.
export const isEmbedded = new URLSearchParams(window.location.search).has('frame_id');

export const discordSdk: IDiscordSDK = isEmbedded
	? new DiscordSDK(CLIENT_ID)
	: new DiscordSDKMock(CLIENT_ID, null, null, null);

// No patchUrlMappings() call: this app only uses relative URLs (/api/token) and the Discord CDN
// avatar path, a documented CSP exception. Call it early only if a third-party library hard-codes an
// external host, and add the same prefix -> target pair under Activities > URL Mappings.

export type Participant = EventPayloadData<'ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE'>['participants'][number];

export interface CurrentUser {
	id: string;
	username: string;
	global_name?: string | null;
	avatar?: string | null;
}

async function exchangeCode(code: string): Promise<string> {
	// Relative URL: inside Discord it resolves to https://<client_id>.discordsays.com/api/token, which the
	// proxy forwards through the "/" URL Mapping. In development Vite proxies /api to the token server.
	const res = await fetch('/api/token', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ code, instance_id: discordSdk.instanceId }),
	});
	if (!res.ok) throw new Error(`Token exchange failed (HTTP ${res.status})`);
	const body = (await res.json()) as { access_token?: unknown };
	if (typeof body.access_token !== 'string') throw new Error('Token exchange returned no access token');
	return body.access_token;
}

async function authenticate(): Promise<CurrentUser> {
	if (!CLIENT_ID) throw new Error('VITE_DISCORD_CLIENT_ID is not set (see .env.example)');
	await discordSdk.ready();

	// Minimal scopes (R3): identify is enough for the user and the participant list. The consent modal
	// only appears if the user has not granted these scopes yet. authorize() involves no browser
	// redirect, so state: '' is the documented pattern (R19).
	const { code } = await discordSdk.commands.authorize({
		client_id: CLIENT_ID,
		response_type: 'code',
		state: '',
		prompt: 'none',
		scope: ['identify'],
	});

	// The mock's code is not valid at Discord, so skip the real exchange outside Discord.
	const accessToken = isEmbedded ? await exchangeCode(code) : 'mock_token';
	const auth = await discordSdk.commands.authenticate({ access_token: accessToken });
	return auth.user;
}

let session: Promise<CurrentUser> | undefined;

/** Runs the auth flow once per page load (React StrictMode runs effects twice in development). */
export function setupDiscord(): Promise<CurrentUser> {
	session ??= authenticate();
	return session;
}

/** Everyone connected to this Activity instance. Needs no OAuth scope. */
export async function getParticipants(): Promise<Participant[]> {
	// Older samples call getInstanceConnectedParticipants; SDK 2.5.0 keeps it as an alias of this name.
	const { participants } = await discordSdk.commands.getActivityInstanceConnectedParticipants();
	return participants;
}

// Subscriptions are RPC commands: call these only after ready() (setupDiscord() has resolved).

/** Calls the listener whenever someone joins or leaves the instance. Returns an unsubscribe function. */
export function onParticipantsChange(listener: (participants: Participant[]) => void): () => void {
	const handler = (data: { participants: Participant[] }) => listener(data.participants);
	void discordSdk.subscribe(Events.ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE, handler);
	return () => void discordSdk.unsubscribe(Events.ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE, handler);
}

/** Calls the listener with true when the Activity is small (picture-in-picture or grid), false when focused. */
export function onCompactChange(listener: (compact: boolean) => void): () => void {
	const handler = ({ layout_mode }: { layout_mode: number }) =>
		listener(layout_mode !== Common.LayoutModeTypeObject.FOCUSED);
	void discordSdk.subscribe(Events.ACTIVITY_LAYOUT_MODE_UPDATE, handler);
	return () => void discordSdk.unsubscribe(Events.ACTIVITY_LAYOUT_MODE_UPDATE, handler);
}

/** Ends the Activity with a message the user sees (any code other than CLOSE_NORMAL shows it). */
export function closeWithError(message: string): void {
	if (isEmbedded) discordSdk.close(RPCCloseCodes.CLOSE_ABNORMAL, message);
}

/** Discord CDN avatars (/avatars/) are a CSP exception, so they load without a URL Mapping. */
export function avatarUrl(user: { id: string; avatar?: string | null }): string | undefined {
	return user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64` : undefined;
}

export function displayName(user: { username: string; global_name?: string | null; nickname?: string | null }) {
	return user.nickname ?? user.global_name ?? user.username;
}
