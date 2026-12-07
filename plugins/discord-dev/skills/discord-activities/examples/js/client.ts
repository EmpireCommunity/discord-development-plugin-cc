// Activity client (Vite + TypeScript, ESM).
// Flow: new DiscordSDK -> ready() -> authorize() -> POST /api/token on your backend -> authenticate().
// Outside Discord (plain browser tab) it falls back to DiscordSDKMock so the UI can be developed locally.
//
// .env (project root, read by Vite):
//   VITE_DISCORD_CLIENT_ID=
// Only VITE_-prefixed values reach the browser. Never prefix the client secret with VITE_.

import {
  Common,
  DiscordSDK,
  DiscordSDKMock,
  Events,
  RPCCloseCodes,
  RPCErrorCodes,
  patchUrlMappings,
  type EventPayloadData,
  type IDiscordSDK,
} from '@discord/embedded-app-sdk';

const CLIENT_ID: string = import.meta.env.VITE_DISCORD_CLIENT_ID;

// Discord adds frame_id, instance_id and platform to the iframe URL. Without them,
// new DiscordSDK() throws, so use the mock when the page is opened directly.
const isEmbedded = new URLSearchParams(window.location.search).has('frame_id');

function createSdk(): IDiscordSDK {
  if (isEmbedded) return new DiscordSDK(CLIENT_ID);
  // Mock: ready() resolves at once, commands return canned data (authorize -> 'mock_code').
  return new DiscordSDKMock(CLIENT_ID, null, null, null);
}

export const discordSdk = createSdk();

// Only needed when a third-party library calls an external host directly.
// Pair every entry with a URL Mapping in the Developer Portal (prefix /example-api -> api.example.com).
// Run it before that library makes its first request.
if (isEmbedded) {
  patchUrlMappings([{ prefix: '/example-api', target: 'api.example.com' }]);
}

type Participants = EventPayloadData<'ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE'>['participants'];

async function exchangeCode(code: string): Promise<string> {
  // Relative URL: inside Discord it resolves to https://<client_id>.discordsays.com/api/token,
  // which the proxy forwards through your "/" URL Mapping to your backend.
  const res = await fetch('/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, instance_id: discordSdk.instanceId }),
  });
  if (!res.ok) throw new Error(`Token exchange failed with HTTP ${res.status}`);
  const body = (await res.json()) as { access_token?: unknown };
  if (typeof body.access_token !== 'string') throw new Error('Token exchange returned no access_token');
  return body.access_token;
}

// cdn.discordapp.com/avatars/ is a documented CSP exception, so it loads without a URL Mapping.
function avatarUrl(user: { id: string; avatar?: string | null }): string | null {
  return user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64` : null;
}

function renderParticipants(participants: Participants): void {
  const list = document.querySelector<HTMLUListElement>('#participants');
  if (!list) return;
  list.replaceChildren(
    ...participants.map((p) => {
      const item = document.createElement('li');
      const src = avatarUrl(p);
      if (src) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = '';
        item.append(img);
      }
      const name = document.createElement('span');
      // Names are raw user input: use textContent, never innerHTML.
      name.textContent = p.nickname ?? p.global_name ?? p.username;
      item.append(name);
      return item;
    }),
  );
}

// The change log (2026-10-06) renamed getInstanceConnectedParticipants to
// getActivityInstanceConnectedParticipants, after the 2.5.0 release. Support whichever the installed SDK has.
// Command functions are plain closures, so calling one detached from `commands` is safe.
async function fetchParticipants(): Promise<Participants> {
  type Fn = () => Promise<{ participants: Participants }>;
  const cmds = discordSdk.commands as unknown as Record<string, Fn | undefined>;
  const fn = cmds.getActivityInstanceConnectedParticipants ?? cmds.getInstanceConnectedParticipants;
  if (!fn) throw new Error('This SDK version has no participants command');
  return (await fn()).participants;
}

async function setPresence(playerCount: number): Promise<void> {
  try {
    await discordSdk.commands.setActivity({
      activity: { type: 0, details: 'In the lobby', state: 'Waiting for players', party: { size: [playerCount, 8] } },
    });
  } catch (err) {
    // Older Discord clients answer new commands with INVALID_COMMAND; presence is optional.
    if ((err as { code?: number }).code !== RPCErrorCodes.INVALID_COMMAND) console.warn('setActivity failed', err);
  }
}

async function setup(): Promise<void> {
  await discordSdk.ready();

  // Opens the consent modal only if the user has not granted these scopes yet.
  // No browser redirect happens here, so state: '' is the documented pattern. For PKCE, add
  // code_challenge + code_challenge_method: 'S256' and send the code_verifier to the backend.
  const { code } = await discordSdk.commands.authorize({
    client_id: CLIENT_ID,
    response_type: 'code',
    state: '',
    prompt: 'none',
    scope: ['identify', 'rpc.activities.write'],
  });

  const accessToken = isEmbedded ? await exchangeCode(code) : 'mock_token';
  const auth = await discordSdk.commands.authenticate({ access_token: accessToken });
  console.info(`Authenticated as ${auth.user.username}; instance ${discordSdk.instanceId}`);

  const participants = await fetchParticipants();
  renderParticipants(participants);
  await setPresence(participants.length);

  await discordSdk.subscribe(Events.ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE, (data) => {
    renderParticipants(data.participants);
    void setPresence(data.participants.length);
  });

  await discordSdk.subscribe(Events.ACTIVITY_LAYOUT_MODE_UPDATE, ({ layout_mode }) => {
    // FOCUSED = 0, PIP = 1, GRID = 2: hide secondary UI when the Activity is small.
    document.body.dataset.compact = String(layout_mode !== Common.LayoutModeTypeObject.FOCUSED);
  });
}

setup().catch((err: unknown) => {
  console.error(err);
  // authorize() also rejects when the user dismisses the consent modal. A real app could show a
  // retry button here instead; closing with a code other than CLOSE_NORMAL shows the message to the user.
  if (isEmbedded) discordSdk.close(RPCCloseCodes.CLOSE_ABNORMAL, 'Could not start the Activity');
});
