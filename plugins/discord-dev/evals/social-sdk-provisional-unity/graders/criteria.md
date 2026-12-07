---
type: llm
focus: last_message
---

PASS if the answer explains Social SDK provisional accounts: players without Discord get a provisional account tied to the game's own identity. The game backend requests their tokens and keeps the bot token or client secret server-side, never in the Unity client; the docs recommend the bot-token provisional endpoint. A provisional account can later be merged into a real Discord account when the player links one. The answer should note that provisional accounts have limits compared with full accounts, or point to the docs for what they can do.

FAIL if it says players must create a Discord account, or puts the bot token or client secret in the game client.
