---
type: "llm"
---

The answer explains the 3-second initial response deadline, fixes it with interaction.response.defer() followed by interaction.followup.send() (or edit_original_response), mentions that the follow-up must happen within the 15-minute interaction token lifetime, and avoids blocking the event loop (uses an async DB driver or runs blocking work in an executor). Code is valid discord.py 2.x.
