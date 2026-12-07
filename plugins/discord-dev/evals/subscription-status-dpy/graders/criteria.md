---
type: llm
focus: last_message
---

PASS if the answer identifies that discord.py's `SubscriptionStatus` enum has the values swapped relative to the API: the API uses INACTIVE = 1 and ENDING = 2 (the docs were corrected in June 2026), while discord.py maps `ending = 1` and `inactive = 2`, so `SubscriptionStatus.ending` actually matches lapsed subscriptions. The fix compares `subscription.status.value` with the documented integers (2 for ENDING), or avoids status logic and relies on entitlements.

FAIL if it blames event timing, intents or caching instead of the enum values.
