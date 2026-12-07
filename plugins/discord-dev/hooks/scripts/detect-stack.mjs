#!/usr/bin/env node
// SessionStart hook: detects a Discord project and tells Claude which
// discord-dev skills apply. Reads only local manifest files in the project
// directory. Makes no network calls and writes nothing. Prints nothing when no
// Discord library is found.

import { detectStack } from '../../scripts/lib/stack.mjs';

function main(cwd) {
  const { hits, pyDistsWithDiscordPkg, hasAppConfig } = detectStack(cwd);
  if (hits.length === 0 && !hasAppConfig) return null;

  const skills = new Set(['discord-app-architecture', 'discord-security-compliance']);
  const lines = ['Discord project detected (discord-dev plugin):'];
  const seen = new Set();
  for (const h of hits) {
    const key = `${h.label}|${h.where}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`- ${h.label} ${h.spec} (${h.where})`);
    h.skills.forEach((s) => skills.add(s));
    if (h.extras?.includes('voice')) skills.add('discord-voice');
  }
  if (hasAppConfig) lines.push('- discord.app.json (declarative Discord app config)');

  const warnings = [];
  const djs = hits.find((h) => h.npmName === 'discord.js');
  const major = djs ? Number(String(djs.ver).match(/(\d+)/)?.[1]) : NaN;
  if (major && major < 14) warnings.push(`discord.js ${major}.x is outdated; the current stable line is v14. See the discord-js skill's migration notes before changing code.`);
  if (pyDistsWithDiscordPkg.size > 1) warnings.push(`Multiple Python Discord libraries are declared (${[...pyDistsWithDiscordPkg].join(', ')}). Forks can shadow each other's \`discord\` package; keep exactly one installed.`);

  lines.push(`Relevant skills: ${[...skills].join(', ')}. Follow the development rules in discord-app-architecture and verify API details against the official docs (https://docs.discord.com/developers, append .md for markdown).`);
  lines.push('For project structure and whole features (tickets, moderation, leveling, music, Activity games, scaling), follow the organization rules O1-O12 and blueprints in discord-app-blueprints.');
  lines.push('To check this machine for the tools the project needs, run /discord-dev:doctor.');
  for (const w of warnings) lines.push(`Warning: ${w}`);
  return lines.join('\n');
}

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  let cwd = process.cwd();
  try { cwd = JSON.parse(input || '{}').cwd || cwd; } catch { /* use process cwd */ }
  let context = null;
  try { context = main(cwd); } catch { context = null; }
  if (context) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } }));
  }
  process.exit(0);
});
