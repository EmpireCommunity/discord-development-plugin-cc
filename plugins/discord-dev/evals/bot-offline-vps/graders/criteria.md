---
type: llm
focus: last_message
---

PASS if the answer runs the bot under a process manager (a systemd service, pm2 or Docker with a restart policy) so it survives logout and restarts after crashes. It must also cover each of these:
- keep the token in an environment file or secret store outside the repo;
- start the service at boot;
- read the logs;
- avoid restarting in a loop when the token is invalid or intents are disallowed (fatal Gateway close codes).

FAIL if it only suggests leaving a terminal open, nohup or screen without a restart mechanism, or puts the token in the unit file contents shown.
