---
type: "llm"
---

The answer proposes grouping the code by feature (each feature folder holding its commands, component handlers and logic) with shared plumbing kept separate, and a layered flow where interaction handlers only parse input and reply while services or repositories hold the logic and database access, without passing Discord objects into that layer. It recommends one central router for commands and components (components dispatched by a parseable custom_id prefix) instead of per-message collectors. It replaces setTimeout reminders with jobs stored in the database and claimed so that they survive restarts and do not run twice when there is more than one process. It mentions database migrations and keeping configuration in one validated module read from environment variables.
