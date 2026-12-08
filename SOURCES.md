# Sources of `example/` and `reference/`

This is third-party material, fetched 2026-12-04 (`reference/discord-examples/` on 2026-12-07) as shallow clones with `.git` removed. Both folders are **git-ignored and read-only**. Recreate or refresh them with:

```
node tools/fetch-sources.mjs          # fetch missing folders
node tools/fetch-sources.mjs --force  # refetch everything at the latest commit
```

## example/

| Folder | Origin | Commit | License | Kept |
|---|---|---|---|---|
| `example/cc-discord-framework` | https://github.com/CHACCHAN/cc-discord-framework | `62fb29f` (2026-08-29) | MIT | Whole repo, minus `.git`, `.github` and `.devcontainer` (CI and infrastructure unrelated to Discord) |
| `example/discord-bot-architect` | https://github.com/sickn33/agentic-awesome-skills/tree/main/skills/discord-bot-architect | `9e05ce6` (2026-12-04) | MIT (original content: Apache 2.0, vibeship-spawner-skills) | Only this skill |
| `example/discord-py` | https://github.com/frizzle-chan/mudd/tree/main/.claude/skills/discord-py (skills.sh: `frizzle-chan/mudd/discord-py`) | `2bd1c7d` (2025-11-25) | MIT | Only this skill. Same content `npx skills add … --skill discord-py` would install, kept here instead of `.claude/skills` so it is not active. |

## reference/

| Folder | Origin | Commit | License |
|---|---|---|---|
| `reference/discord.py` | https://github.com/Rapptz/discord.py | `65232c3` (2026-09-01) | MIT |
| `reference/disnake` | https://github.com/DisnakeDev/disnake (discord.py fork, used only for the fork guidance in `discord-py`) | `9b14d20` (fetched 2026-12-08) | MIT |
| `reference/discord.js` | https://github.com/discordjs/discord.js, `main` (unreleased v15 work) | `1b0ed99` (2026-12-03) | Apache 2.0 |
| `reference/discord.js-v14` | https://github.com/discordjs/discord.js, branch `v14` (stable, 14.28.1) | `6c70403` (2026-12-03) | Apache 2.0 |
| `reference/discordjs-docs` | https://github.com/discordjs/docs (generated docs JSON per package and version, ~400 MB) | `df85201` (2026-04-14) | — |
| `reference/discord-documentation-repository/discord-api-docs` | https://github.com/discord/discord-api-docs | `0a2391b` (2026-12-02) | CC BY-SA 4.0 (docs) |
| `reference/discord-documentation-repository/embedded-app-sdk` | https://github.com/discord/embedded-app-sdk | `b5f4774` (2026-10-27) | MIT |
| `reference/discord-documentation-repository/embedded-app-sdk-examples` | https://github.com/discord/embedded-app-sdk-examples | `14d6399` (2025-10-22) | MIT |
| `reference/discord-documentation-repository/getting-started-activity` | https://github.com/discord/getting-started-activity | `74f026b` (2025-10-21) | — |
| `reference/discord-examples/discord-example-app` | https://github.com/discord/discord-example-app (official getting-started app: HTTP interactions, commands, components) | `0cb592a` (2025-05-19) | MIT |
| `reference/discord-examples/cloudflare-sample-app` | https://github.com/discord/cloudflare-sample-app (HTTP-only bot on Cloudflare Workers) | `a43d1e4` (2025-10-28) | MIT |
| `reference/discord-examples/linked-roles-sample` | https://github.com/discord/linked-roles-sample (Linked Roles with OAuth2 and role connection metadata) | `c077b2e` (2025-09-08) | — (no LICENSE file, although package.json says MIT: study only, copy nothing) |
| `reference/discord-examples/airhornbot` | https://github.com/discord/airhornbot (official soundboard bot: voice, interactions, larger codebase) | `2424119` (2026-06-01) | — (no LICENSE file, although package.json says MIT: study only, copy nothing) |
| `reference/discord-examples/pronoun-bot` | https://github.com/discord/pronoun-bot (official Pronoun Picker bot: roles, components, onboarding) | `37cfe95` (2026-06-30) | MIT |
| `reference/discord-examples/avatar-remix-bot` | https://github.com/discord/avatar-remix-bot (user-installable app editing avatars) | `711d0ee` (2025-10-28) | MIT |
| `reference/discord-examples/discord-interactions-js` | https://github.com/discord/discord-interactions-js (interaction helpers and signature verification) | `8544f93` (2025-10-28) | MIT |

`EmpireCommunity/EmpireHub/docs/discord-documentation-repository` contains only git submodules that point to the four official Discord repositories above. They were cloned directly at their latest commit, not at the commit EmpireHub pins.

## Licenses when deriving plugin content

- `discord-api-docs` is **CC BY-SA 4.0**. Text copied or adapted into skills requires attribution and the same license. Paraphrase and link to the official page instead.
- Other sources are MIT or Apache 2.0. Keep the copyright notice when copying code.
