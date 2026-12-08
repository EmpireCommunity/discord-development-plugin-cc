#!/usr/bin/env node
// Recreates the git-ignored study material in example/ and reference/.
// Usage: node tools/fetch-sources.mjs [--force] [--only <text>]
//   --only fetches just the sources whose folder contains <text> (combine with --force to refresh one).
// Requires git on PATH. Each source is a shallow clone with its .git removed.
// See SOURCES.md for what each folder is and its license.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const force = process.argv.includes('--force');
const onlyIndex = process.argv.indexOf('--only');
const only = onlyIndex >= 0 ? process.argv[onlyIndex + 1] : undefined;
const unknown = process.argv.slice(2).filter((a, i, all) => a !== '--force' && a !== '--only' && all[i - 1] !== '--only');
if (unknown.length) {
  console.error(`Unknown argument(s): ${unknown.join(' ')}. Usage: node tools/fetch-sources.mjs [--force] [--only <text>]`);
  process.exit(2);
}
if (onlyIndex >= 0 && (!only || only.startsWith('--'))) {
  console.error('--only needs a text to match, for example --only discord-examples');
  process.exit(2);
}

/** @type {{dest: string, repo: string, branch?: string, subdir?: string, drop?: string[]}[]} */
const sources = [
  // example/
  { dest: 'example/cc-discord-framework', repo: 'CHACCHAN/cc-discord-framework', drop: ['.github', '.devcontainer'] },
  { dest: 'example/discord-bot-architect', repo: 'sickn33/agentic-awesome-skills', subdir: 'skills/discord-bot-architect' },
  { dest: 'example/discord-py', repo: 'frizzle-chan/mudd', subdir: '.claude/skills/discord-py' },
  // reference/
  { dest: 'reference/discord.py', repo: 'Rapptz/discord.py' },
  { dest: 'reference/disnake', repo: 'DisnakeDev/disnake' },
  { dest: 'reference/discord.js', repo: 'discordjs/discord.js' },
  { dest: 'reference/discord.js-v14', repo: 'discordjs/discord.js', branch: 'v14' },
  { dest: 'reference/discordjs-docs', repo: 'discordjs/docs' },
  { dest: 'reference/discord-documentation-repository/discord-api-docs', repo: 'discord/discord-api-docs' },
  { dest: 'reference/discord-documentation-repository/embedded-app-sdk', repo: 'discord/embedded-app-sdk' },
  { dest: 'reference/discord-documentation-repository/embedded-app-sdk-examples', repo: 'discord/embedded-app-sdk-examples' },
  { dest: 'reference/discord-documentation-repository/getting-started-activity', repo: 'discord/getting-started-activity' },
  // reference/discord-examples: Discord's own example apps and bots (study material for the blueprints skill)
  { dest: 'reference/discord-examples/discord-example-app', repo: 'discord/discord-example-app' },
  { dest: 'reference/discord-examples/cloudflare-sample-app', repo: 'discord/cloudflare-sample-app' },
  { dest: 'reference/discord-examples/linked-roles-sample', repo: 'discord/linked-roles-sample' },
  { dest: 'reference/discord-examples/airhornbot', repo: 'discord/airhornbot' },
  { dest: 'reference/discord-examples/pronoun-bot', repo: 'discord/pronoun-bot' },
  { dest: 'reference/discord-examples/avatar-remix-bot', repo: 'discord/avatar-remix-bot' },
  { dest: 'reference/discord-examples/discord-interactions-js', repo: 'discord/discord-interactions-js' },
];

if (only && !sources.some((s) => s.dest.includes(only))) {
  console.error(`No source folder contains "${only}". Folders: ${sources.map((s) => s.dest).join(', ')}`);
  process.exit(2);
}

const git = (args, cwd) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();

for (const s of sources) {
  if (only && !s.dest.includes(only)) continue;
  const dest = join(root, s.dest);
  if (existsSync(dest) && !force) {
    console.log(`skip  ${s.dest} (exists; use --force to refetch)`);
    continue;
  }
  const tmp = mkdtempSync(join(tmpdir(), 'discord-src-'));
  try {
    const args = ['clone', '-q', '--depth', '1'];
    if (s.branch) args.push('--branch', s.branch);
    args.push(`https://github.com/${s.repo}.git`, 'repo');
    git(args, tmp);
    const clone = join(tmp, 'repo');
    const commit = git(['rev-parse', '--short', 'HEAD'], clone);
    const from = s.subdir ? join(clone, s.subdir) : clone;
    rmSync(join(clone, '.git'), { recursive: true, force: true });
    for (const d of s.drop ?? []) rmSync(join(clone, d), { recursive: true, force: true });
    rmSync(dest, { recursive: true, force: true });
    cpSync(from, dest, { recursive: true });
    console.log(`ok    ${s.dest} <- ${s.repo}${s.branch ? `@${s.branch}` : ''} ${commit}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
