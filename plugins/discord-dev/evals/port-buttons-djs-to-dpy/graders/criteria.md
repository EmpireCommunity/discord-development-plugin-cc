---
type: llm
focus: last_message
---

PASS if the answer keeps the exact `poll:v1:vote:<index>` custom_id format and handles clicks on old messages with a persistent handler registered at startup (a `discord.ui.DynamicItem` with a template matching the format and `bot.add_dynamic_items`, or a persistent `View` with `timeout=None` registered with `bot.add_view`, typically in `setup_hook`). It must also cover at least three of these:
- the same intents (`guilds` and `members`, where members is privileged and must stay enabled in the Developer Portal);
- the same command names, options and permissions, so commands need no re-registration, ideally checked by comparing the command payloads;
- the same application and token, never running both bots at the same time;
- keeping the existing data (votes) readable by the new bot;
- restricting allowed mentions the way the old bot did.

FAIL if it changes the custom_id format without handling the old one, relies on a View with the default timeout, or tells the user to create a new application or token.
