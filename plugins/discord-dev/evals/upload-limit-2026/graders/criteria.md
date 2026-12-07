---
type: llm
focus: last_message
---

PASS if the answer states that the default per-file upload limit is 20 MiB (raised from 10 MiB in September 2026, for users, bots, webhooks and interaction responses), that servers with boosts can allow more, and that the bot should read the effective limit instead of hard-coding it: the interaction's `attachment_size_limit` (discord.py exposes it as `Interaction.filesize_limit`) for interaction responses. A strong answer also warns that discord.py's `Guild.filesize_limit` is a hard-coded table that still reports 10 MiB for unboosted servers, so it is out of date. It should name the "request entity too large" error (HTTP 413 or JSON code 40005).

FAIL if it gives 8 MB, 10 MB or 25 MB as the current default.
