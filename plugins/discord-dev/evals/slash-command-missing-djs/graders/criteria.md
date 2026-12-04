---
type: "llm"
---

The answer explains that commands must be registered through the API (not just defined in code), recommends guild-scoped registration during development and global registration for production, uses a separate deploy script with a bulk overwrite (REST + Routes.applicationGuildCommands / applicationCommands) instead of re-registering on every start, and lists checks such as the applications.commands scope and refreshing the Discord client. Code is valid discord.js v14.
