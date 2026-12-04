#!/usr/bin/env node
// SessionStart hook: detects a Discord project and tells Claude which
// discord-dev skills apply. Reads only local manifest files in the project
// directory. Makes no network calls and writes nothing. Prints nothing when no
// Discord library is found.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const MAX_DIRS = 60;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.venv', 'venv', '__pycache__', '.next', 'out', 'coverage']);

// npm package -> label and skills
const NPM = {
  'discord.js': { label: 'discord.js', skills: ['discord-js', 'discord-interactions', 'discord-components', 'discord-gateway'] },
  '@discordjs/core': { label: '@discordjs/core', skills: ['discord-js', 'discord-interactions'] },
  '@discordjs/rest': { label: '@discordjs/rest', skills: ['discord-js', 'discord-interactions'] },
  '@discordjs/ws': { label: '@discordjs/ws', skills: ['discord-js', 'discord-gateway'] },
  '@discordjs/voice': { label: '@discordjs/voice', skills: ['discord-js'] },
  'discord-interactions': { label: 'discord-interactions (HTTP interactions)', skills: ['discord-interactions', 'discord-components'] },
  'discord-api-types': { label: 'discord-api-types', skills: ['discord-interactions'] },
  '@discord/embedded-app-sdk': { label: '@discord/embedded-app-sdk (Activity)', skills: ['discord-app-architecture'] },
  '@sapphire/framework': { label: '@sapphire/framework (discord.js)', skills: ['discord-js'] },
  'necord': { label: 'necord (discord.js + NestJS)', skills: ['discord-js'] },
  'eris': { label: 'eris', skills: ['discord-interactions', 'discord-gateway'] },
  'oceanic.js': { label: 'oceanic.js', skills: ['discord-interactions', 'discord-gateway'] },
};

// Python distribution -> label and skills. `providesDiscordPkg` marks
// distributions that install the top-level `discord` import package, so two of
// them in one environment overwrite each other.
const PY = {
  'discord.py': { label: 'discord.py', skills: ['discord-py', 'discord-interactions', 'discord-components', 'discord-gateway'], providesDiscordPkg: true },
  'discord-py': { label: 'discord.py', skills: ['discord-py', 'discord-interactions', 'discord-components', 'discord-gateway'], providesDiscordPkg: true },
  'py-cord': { label: 'py-cord (fork)', skills: ['discord-interactions', 'discord-components', 'discord-gateway'], providesDiscordPkg: true },
  'nextcord': { label: 'nextcord (fork)', skills: ['discord-interactions', 'discord-components', 'discord-gateway'] },
  'disnake': { label: 'disnake (fork)', skills: ['discord-interactions', 'discord-components', 'discord-gateway'] },
  'hikari': { label: 'hikari', skills: ['discord-interactions', 'discord-gateway'] },
  'discord-py-interactions': { label: 'interactions.py', skills: ['discord-interactions', 'discord-components'] },
};

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

function readText(path) {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}

// Project root plus its direct children and grandchildren (covers apps/*, packages/*).
function candidateDirs(root) {
  const dirs = [root];
  for (let i = 0; i < dirs.length && dirs.length < MAX_DIRS; i++) {
    const dir = dirs[i];
    if (relative(root, dir).split(/[\\/]/).filter(Boolean).length >= 2) continue;
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      dirs.push(join(dir, e.name));
      if (dirs.length >= MAX_DIRS) break;
    }
  }
  return dirs;
}

function installedVersion(dir, pkg) {
  const p = join(dir, 'node_modules', ...pkg.split('/'), 'package.json');
  return existsSync(p) ? readJson(p)?.version ?? null : null;
}

// Matches a requirement line or TOML array entry such as `discord.py>=2.4` or "py-cord==2.6".
function findPythonDeps(text) {
  const found = new Map();
  for (const name of Object.keys(PY)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|["'\\s,\\[])${escaped}(?:\\[[^\\]]*\\])?\\s*(?:([<>=!~]=?\\s*[\\w.*]+))?`, 'im');
    const m = text.match(re);
    if (m) found.set(name, (m[1] ?? '').replace(/\s+/g, ''));
  }
  return found;
}

function main(cwd) {
  const hits = []; // { label, spec, where, skills }
  const pyDistsWithDiscordPkg = new Set();

  for (const dir of candidateDirs(cwd)) {
    const where = relative(cwd, dir).replace(/\\/g, '/') || '.';
    const pkgJsonPath = join(dir, 'package.json');
    if (existsSync(pkgJsonPath)) {
      const pkg = readJson(pkgJsonPath) ?? {};
      const deps = { ...pkg.devDependencies, ...pkg.dependencies };
      for (const [name, info] of Object.entries(NPM)) {
        if (deps[name]) {
          const ver = installedVersion(dir, name);
          hits.push({ label: info.label, spec: ver ? `${ver} installed` : deps[name], where: `${where}/package.json`, skills: info.skills, npmName: name, ver: ver ?? deps[name] });
        }
      }
    }
    for (const f of ['pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'Pipfile', 'setup.cfg']) {
      const p = join(dir, f);
      if (!existsSync(p) || !statSync(p).isFile()) continue;
      for (const [name, spec] of findPythonDeps(readText(p))) {
        const info = PY[name];
        hits.push({ label: info.label, spec: spec || 'any version', where: `${where}/${f}`, skills: info.skills });
        if (info.providesDiscordPkg) pyDistsWithDiscordPkg.add(info.label);
      }
    }
  }

  const hasAppConfig = existsSync(join(cwd, 'discord.app.json'));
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
  }
  if (hasAppConfig) lines.push('- discord.app.json (declarative Discord app config)');

  const warnings = [];
  const djs = hits.find((h) => h.npmName === 'discord.js');
  const major = djs ? Number(String(djs.ver).match(/(\d+)/)?.[1]) : NaN;
  if (major && major < 14) warnings.push(`discord.js ${major}.x is outdated; the current stable line is v14. See the discord-js skill's migration notes before changing code.`);
  if (pyDistsWithDiscordPkg.size > 1) warnings.push(`Multiple Python Discord libraries are declared (${[...pyDistsWithDiscordPkg].join(', ')}). Forks can shadow each other's \`discord\` package; keep exactly one installed.`);

  lines.push(`Relevant skills: ${[...skills].join(', ')}. Follow the development rules in discord-app-architecture and verify API details against the official docs (https://docs.discord.com/developers, append .md for markdown).`);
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
