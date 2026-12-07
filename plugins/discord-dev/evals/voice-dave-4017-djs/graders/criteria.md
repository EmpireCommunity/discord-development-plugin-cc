---
type: llm
focus: last_message
---

PASS if the answer explains that Discord now requires DAVE end-to-end encryption for voice (only E2EE calls are supported since March 2026) and that close code 4017 means the client does not support it, and tells the user to upgrade `@discordjs/voice` to 0.19.1 or newer (which brings the `@snazzah/davey` DAVE library) and Node to 22.12 or newer. It must not suggest disabling encryption or DAVE as a fix.

FAIL if it blames FFmpeg, Opus, permissions or intents as the main cause, or does not mention DAVE / end-to-end encryption.
