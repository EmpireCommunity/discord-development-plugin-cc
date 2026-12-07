---
type: llm
focus: last_message
---

PASS if the answer points to Game Stats Widgets: the backend writes the player's stats through the Application Identity Profile API with the app's bot token, never from the game client. It must say the prerequisites: the game claimed on Discord, a widget configured, and players who linked their account with the `application_identities.write` scope (through the Social SDK or OAuth2). A strong answer adds that each write replaces the whole stats object, so the backend sends the full object every time.

FAIL if it says this is only possible through Rich Presence `details`/`state` text, or invents a client-side API for profile stats.
