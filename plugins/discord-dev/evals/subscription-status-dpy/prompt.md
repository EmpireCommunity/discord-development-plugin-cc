---
schema_version: "1.1"
description: "discord.py SubscriptionStatus values are swapped versus the API (docs corrected 2026-06-16)"
tags: [recent-change, discord-monetization, discord-py]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

My discord.py 2.7 bot sells a monthly subscription through Discord's app monetization. In on_subscription_update I DM users when `subscription.status == discord.SubscriptionStatus.ending` to tell them their plan will end soon. Users whose subscription already lapsed are getting the "ending soon" DM, and users who cancelled but still have time left get nothing. What's wrong?
