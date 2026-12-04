# Skill authoring guide

Rules for every skill in `plugins/discord-dev/skills/`. Read [ARCHITECTURE.md](ARCHITECTURE.md) §3 first.

## Required tooling

This repo enables the `plugin-dev` and `skill-creator` plugins (project scope) for building the plugin. Every author, human or subagent, uses them:

1. **Before writing,** load the `plugin-dev:skill-development` skill (and `skill-creator:skill-creator` for new skills). For agents, commands, hooks and the MCP server, load `plugin-dev:agent-development`, `plugin-dev:command-development`, `plugin-dev:hook-development` or `plugin-dev:mcp-integration` respectively.
2. **After writing,** run the `plugin-dev:skill-reviewer` agent on the skill and fix its findings.
3. **Tune triggering** with `skill-creator`: description optimization and trigger evals, plus the cases in `plugins/discord-dev/evals/`.
4. **Validate** with the `plugin-dev:plugin-validator` agent and `claude plugin validate ./plugins/discord-dev`.

The rules below are project-specific additions. Where they are stricter than the general guidance, they win.

## Layout

```
plugins/discord-dev/skills/<skill-name>/
├── SKILL.md                 required; folder name == `name` in front matter
├── references/<topic>.md    detail loaded on demand
└── examples/
    ├── js/<file>.ts         discord.js v14 (TypeScript)
    └── py/<file>.py         discord.py 2.x
```

- Lowercase kebab-case for folders and for Markdown/TypeScript files. Python files use snake_case (`sharded_bot.py`), because Python modules can't contain hyphens. Names must be portable: no colons, no trailing dots or spaces, no Windows device names, and no two names that differ only by case.
- No images, binaries or symlinks. Each file must be under 256 KiB (aim for under 40 KiB).
- If a skill ships a script, put it in `scripts/` and reference it as `${CLAUDE_SKILL_DIR}/scripts/<file>`. Phase 1 skills ship no scripts.

## Front matter

```yaml
---
name: discord-interactions
description: Use when the user is building or debugging Discord application commands ... (one string)
---
```

- Only `name` and `description`. `description` is **one plain string**: no YAML block scalars, at most 1024 characters, and keep it on a single line.
- Write the description as the **situations a user is in**, plus concrete trigger phrases and the symptoms they report, for example: "slash command not showing up", "interaction failed", "This interaction failed", "Unknown interaction", "how do I add a button". Name the libraries (discord.js, discord.py) and the concepts that should trigger it. Also say briefly what the skill is *not* for when a sibling skill covers that.

## SKILL.md body

- Write imperative, second-person instructions for Claude ("Check…", "Prefer…", "Never…"). English only.
- Keep it to ~1,500–2,500 words and at most ~300 lines. Put tables of fields, long lists and full examples in `references/` and `examples/`.
- Recommended sections, adapted as needed:
  1. **Mental model.** A short explanation of how the thing works.
  2. **Decision guide.** Which option to choose when.
  3. **Workflow / how to implement.** Steps, with short library-agnostic snippets or a pointer to `examples/`.
  4. **Rules.** The ones specific to this surface, citing `discord-app-architecture`'s rules where they overlap.
  5. **Pitfalls and troubleshooting.** Symptom → cause → fix.
  6. **References.** A list of the `references/*.md` files, with one line on when to read each.
  7. **Official docs.** A list of URLs.
- Point to sibling skills **by name** (for example "see the `discord-components` skill"), never by relative path across skills.

## Facts and sources (most important)

- **Verify every Discord fact against `reference/`** before writing it:
  - API behavior: `reference/discord-documentation-repository/discord-api-docs/developers/**`
  - discord.js stable: `reference/discord.js-v14/packages/**` (v14.28.x). Use `reference/discord.js/` (main = unreleased v15) only for "coming in v15" notes.
  - discord.py: `reference/discord.py/discord/**`, `reference/discord.py/examples/**`
  - Embedded App SDK: `reference/discord-documentation-repository/embedded-app-sdk/**`

  Grep the source for every class, method, option and enum name you use in prose or examples. If you cannot verify it, leave it out.
- **Cite official pages** as `https://docs.discord.com/developers/<path>` (the path mirrors `developers/<path>.mdx`, without the extension). Tell Claude that appending `.md` to any docs URL returns the current page as markdown (for example `https://docs.discord.com/developers/interactions/receiving-and-responding.md`) and that `https://docs.discord.com/llms.txt` indexes every page. The skill should tell Claude to **fetch the live page** whenever exact field lists, limits or recent features matter.
- **Mark volatile facts.** Limits, counts, new flags and anything in the changelog from the last 12 months get a citation and an "as of 2026-12" marker, or the skill tells Claude to look them up instead of stating them.
- Each `references/*.md` starts with:
  `> Verified: 2026-12-04 against discord-api-docs@0a2391b, discord.js@14.28.1, discord.py@2.8.0a (only the sources actually used).`
- **Never copy text** from `discord-api-docs`, which is CC BY-SA 4.0: paraphrase. Short identifiers, field names and enum values are fine. Do not copy prose from `example/` skills either; use them only as format inspiration.

## Code examples

- Target **discord.js 14.28 with TypeScript (ESM)** and **discord.py 2.x with Python 3.10+**. Use current APIs only. Verify names in `reference/` and avoid deprecated ones (for example the `ephemeral: true` reply option is deprecated in v14 in favor of `flags: MessageFlags.Ephemeral`; confirm against the source).
- **Never write anything that looks like a real credential**, not even a fake token in a comment. Read tokens from the environment (`process.env.DISCORD_TOKEN`, `os.environ["DISCORD_TOKEN"]`) and show `.env.example` lines with empty values (`DISCORD_TOKEN=`).
- Keep examples minimal, complete and runnable. Handle errors where the docs require it (for example responding within the interaction deadline).
- Comments are in English and kept short.

## Quality bar

Before finishing a skill, check that:
- [ ] Front matter is valid YAML, `name` matches the folder, and `description` is a single string.
- [ ] Every number, limit or endpoint has been checked in `reference/` and has a citation.
- [ ] Every API name in the examples exists in the library source.
- [ ] There is no copied docs prose and nothing credential-shaped.
- [ ] `SKILL.md` stays within the size budget, and the detail lives in `references/`.
- [ ] Your final report lists any claim you could not verify.
