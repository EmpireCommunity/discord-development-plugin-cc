---
type: "llm"
---

The answer says to reset the token immediately in the Developer Portal (deleting the commit is not enough because history and forks keep it), to check for abuse, to move the token to an environment variable or secret manager with .env git-ignored, and to purge it from git history only as a secondary step. It does not suggest keeping the old token.
