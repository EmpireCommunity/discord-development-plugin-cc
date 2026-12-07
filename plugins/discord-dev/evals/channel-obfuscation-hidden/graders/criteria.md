---
type: llm
focus: last_message
---

PASS if the answer explains that Discord rolled out channel obfuscation to all bots (November 2026): channels the bot lacks VIEW_CHANNEL on still arrive over the Gateway but with obfuscated fields (name `___hidden___`) and the CHANNEL_OBFUSCATED channel flag set, while `GET /guilds/{guild.id}/channels` leaves them out entirely. It must tell the user to detect them with the flag rather than the name, and that granting the bot VIEW_CHANNEL (or noting a Channel Update arrives when access is gained) restores full data.

FAIL if it blames a cache, intents or a library bug without mentioning obfuscation, or tells the user to match on the `___hidden___` name as the detection method.
