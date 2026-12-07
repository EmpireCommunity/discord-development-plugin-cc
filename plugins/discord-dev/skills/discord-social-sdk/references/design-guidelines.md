> Verified: 2026-12-07 against discord-api-docs@0a2391b.

# Design guidelines and branding

Sources: https://docs.discord.com/developers/discord-social-sdk/design-guidelines and its subpages (principles, branding-guidelines, signing-in, connection-points, unified-friends-list, game-friends, status-rich-presence, provisional-accounts, direct-messages, chat-history, linked-channels, social-settings, consoles), https://docs.discord.com/developers/discord-social-sdk/how-to/market-your-integration. Paraphrased; open the live pages for the mockups.

The SDK ships no UI, so these guidelines are how Discord expects the game's own screens to behave. They also feed the Comms Access review ("what great looks like").

## Branding
- Use Discord's official logo and button styles without changes (no recoloring, stretching, effects or redrawing). Assets: https://discord.com/branding.
- Buttons come in four sets: Blurple, Light and Dark are pre-styled for contrast; Flexible may be restyled to the game's look, but the Discord logo and its colors stay as provided. Keep spacing around the logo and align the typeface baseline with it.

## Signing in (account linking)
- Start every flow from a Discord-styled button, and let the player skip linking and keep playing.
- Show a one-time **education modal** in context (first launch after the integration ships, first visit to the friends list, or when the connection point is used) that says what linking gives them (friends, presence, chat).
- After authorization, show a **success state**; on denial or failure, show an **error state** with a retry path.
- Connection points: a Blurple "sign in with Discord" button where social features live, plus a **persistent call to action in the friends list** for unlinked players. Comms Access requires that linking can start within two clicks or button presses of social features becoming available.

## Unified friends list
- Sections in this order: **Online - <Game title>**, **Online - Elsewhere**, **Offline** (matches `RelationshipGroupType`).
- Show the Discord badge only for linked friends who are online elsewhere.
- Name priority: game username, then Discord display name, then the provisional account name.
- Keep status colors and symbols consistent with Discord's (online, idle, do not disturb, offline).

## Adding friends
- When a player adds someone, present **Game Friend** and **Discord Friend** as equal choices, Game Friend first, with neither preselected.

## Provisional accounts
- Show no Discord badge for provisional players; to players they are ordinary game accounts. Inside Discord they appear with branded avatars and hints, and they cannot be called by voice or video from Discord.

## Direct messages and chat history
- Badge a DM partner with the Discord logo only while they are online elsewhere (same rule as the friends list). Color the logo like the user's name so it reads as part of their identity, not the message.
- Pair rich media the game cannot render with an external-link icon (only when it is clickable).
- When opening a conversation, show about 10-15 recent messages.

## Linked channels
- Call the feature "Linked Channels".
- Warn before linking a private channel, since every lobby member will read it.
- Keep a persistent entry point to manage the link.

## Social settings
- Social settings are global and live in the Discord client. Give linked players an in-game entry point (for example `OpenConnectedGamesSettingsInDiscord`) labeled **Discord Social Experience**; unlinked players should not see it.

## Consoles
- Link through a **secondary device**: show the code and a QR code for `verification_uri_complete`; never open or show browser links that the console cannot follow.
- On PlayStation, follow Sony's restrictions listed in `setup-limits-and-changelog.md`.

## Marketing the integration
- Lead with the benefit: the key message is about linking Discord to play with friends more easily.
- The full product name "Discord Social SDK" is optional in player-facing copy; follow the branding page for logo use.
