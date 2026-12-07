---
type: llm
focus: last_message
---

PASS if the answer recommends the Get Channel Member Permissions endpoint (`GET /channels/{channel.id}/permissions/member/{user.id}`, added in October 2026), says it returns the member's computed permissions including roles and overwrites, mentions the `implicit` query parameter (implicit masking is on by default) and that the bot itself needs VIEW_CHANNEL on the channel to call it, and shows how to test the SEND_MESSAGES bit (plus VIEW_CHANNEL) in the returned value.

FAIL if it only explains how to compute overwrites manually, or invents an endpoint path that differs from the one above.
