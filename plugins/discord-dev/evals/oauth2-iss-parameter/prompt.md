---
schema_version: "1.1"
description: "Oct 2026: OAuth2 authorization responses include iss (RFC 9207)"
tags: [recent-change, discord-oauth2-permissions]
runs: 2
max_turns: 12
allowed_tools: [Read, Glob, Grep, Skill]
---

My "Login with Discord" callback has a strict query-string validator that only allows `code` and `state`. Since October 2026 it rejects every Discord redirect because there is an extra `iss` parameter. Should I just strip `iss` and move on, or does it matter?
