---
type: "llm"
---

The answer builds a persistent view: a View with timeout=None, every component with an explicit stable custom_id, and bot.add_view(...) registered at startup (for example in setup_hook) so the view handles clicks after a restart. The code is valid discord.py 2.x.
