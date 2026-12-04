#!/usr/bin/env node
// Recreates the git-ignored study material in example/ and reference/.
// Usage: node tools/fetch-sources.mjs [--force]
// Requires git on PATH. Each source is a shallow clone with its .git removed.
// See SOURCES.md for what each folder is and its license.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const force = process.argv.includes('--force');

/** @type {{dest: string, repo: string, branch?: string, subdir?: string, drop?: string[]}[]} */
const sources = [
  // example/
  { dest: 'example/cc-discord-framework', repo: 'CHACCHAN/cc-discord-framework', drop: ['.github', '.devcontainer'] },
  { dest: 'example/discord-bot-architect', repo: 'sickn33/agentic-awesome-skills', subdir: 'skills/discord-bot-architect' },
  { dest: 'example/discord-py', repo: 'frizzle-chan/mudd', subdir: '.claude/skills/discord-py' },
  // reference/
  { dest: 'reference/discord.py', repo: 'Rapptz/discord.py' },
  { dest: 'reference/discord.js', repo: 'discordjs/discord.js' },
  { dest: 'reference/discord.js-v14', repo: 'discordjs/discord.js', branch: 'v14' },
  { dest: 'reference/discordjs-docs', repo: 'discordjs/docs' },
  { dest: 'reference/discord-documentation-repository/discord-api-docs', repo: 'discord/discord-api-docs' },
  { dest: 'reference/discord-documentation-repository/embedded-app-sdk', repo: 'discord/embedded-app-sdk' },
  { dest: 'reference/discord-documentation-repository/embedded-app-sdk-examples', repo: 'discord/embedded-app-sdk-examples' },
  { dest: 'reference/discord-documentation-repository/getting-started-activity', repo: 'discord/getting-started-activity' },
];

const git = (args, cwd) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();

for (const s of sources) {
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
