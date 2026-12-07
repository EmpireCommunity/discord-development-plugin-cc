---
type: llm
focus: last_message
---

PASS if the answer explains that Discord now adds `iss=https://discord.com` to authorization responses (RFC 9207 issuer identification, October 2026), recommends accepting it and checking that it equals `https://discord.com` (protection against authorization-server mix-up), and keeps the existing `state` check and the server-side code exchange.

FAIL if it says the parameter is unexpected or suspicious and should be rejected, or recommends silently dropping it without validating it, or says nothing about what value to expect.
