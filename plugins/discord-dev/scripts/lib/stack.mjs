// Shared project-stack detection for the discord-dev plugin.
// Used by hooks/scripts/detect-stack.mjs and scripts/env-check.mjs.
// Reads only local manifest files. Makes no network calls and writes nothing.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const MAX_DIRS = 60;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.venv', 'venv', '__pycache__', '.next', 'out', 'coverage']);

// npm package -> label and skills
export const NPM = {
  'discord.js': { label: 'discord.js', skills: ['discord-js', 'discord-interactions', 'discord-components', 'discord-gateway'] },
  '@discordjs/core': { label: '@discordjs/core', skills: ['discord-js', 'discord-interactions'] },
  '@discordjs/rest': { label: '@discordjs/rest', skills: ['discord-js', 'discord-interactions'] },
  '@discordjs/ws': { label: '@discordjs/ws', skills: ['discord-js', 'discord-gateway'] },
  '@discordjs/voice': { label: '@discordjs/voice', skills: ['discord-js', 'discord-voice'] },
  'shoukaku': { label: 'shoukaku (Lavalink client)', skills: ['discord-voice'] },
  'lavalink-client': { label: 'lavalink-client (Lavalink client)', skills: ['discord-voice'] },
  'moonlink.js': { label: 'moonlink.js (Lavalink client)', skills: ['discord-voice'] },
  'discord-interactions': { label: 'discord-interactions (HTTP interactions)', skills: ['discord-interactions', 'discord-components'] },
  'discord-api-types': { label: 'discord-api-types', skills: ['discord-interactions'] },
  '@discord/embedded-app-sdk': { label: '@discord/embedded-app-sdk (Activity)', skills: ['discord-activities'] },
  '@sapphire/framework': { label: '@sapphire/framework (discord.js)', skills: ['discord-js'] },
  'necord': { label: 'necord (discord.js + NestJS)', skills: ['discord-js'] },
  'eris': { label: 'eris', skills: ['discord-interactions', 'discord-gateway'] },
  'oceanic.js': { label: 'oceanic.js', skills: ['discord-interactions', 'discord-gateway'] },
};

// Python distribution -> label and skills. `providesDiscordPkg` marks
// distributions that install the top-level `discord` import package, so two of
// them in one environment overwrite each other.
export const PY = {
  'discord.py': { label: 'discord.py', skills: ['discord-py', 'discord-interactions', 'discord-components', 'discord-gateway'], providesDiscordPkg: true },
  'discord-py': { label: 'discord.py', skills: ['discord-py', 'discord-interactions', 'discord-components', 'discord-gateway'], providesDiscordPkg: true },
  'py-cord': { label: 'py-cord (fork)', skills: ['discord-interactions', 'discord-components', 'discord-gateway'], providesDiscordPkg: true },
  'nextcord': { label: 'nextcord (fork)', skills: ['discord-interactions', 'discord-components', 'discord-gateway'] },
  'disnake': { label: 'disnake (fork)', skills: ['discord-py', 'discord-interactions', 'discord-components', 'discord-gateway'] },
  'wavelink': { label: 'wavelink (Lavalink client)', skills: ['discord-voice'] },
  'lavalink': { label: 'Lavalink.py (Lavalink client)', skills: ['discord-voice'] },
  'mafic': { label: 'mafic (Lavalink client)', skills: ['discord-voice'] },
  'hikari': { label: 'hikari', skills: ['discord-interactions', 'discord-gateway'] },
  'discord-py-interactions': { label: 'interactions.py', skills: ['discord-interactions', 'discord-components'] },
};

export const PY_MANIFESTS = ['pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'Pipfile', 'setup.cfg'];

export function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

export function readText(path) {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}

export function isFile(path) {
  try { return statSync(path).isFile(); } catch { return false; }
}

// Project root plus its direct children and grandchildren (covers apps/*, packages/*).
export function candidateDirs(root) {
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

export function installedVersion(dir, pkg) {
  const p = join(dir, 'node_modules', ...pkg.split('/'), 'package.json');
  return existsSync(p) ? readJson(p)?.version ?? null : null;
}

// Matches a requirement line or TOML array entry such as `discord.py>=2.4`,
// "py-cord==2.6" or `discord.py[voice]`. Returns name -> { spec, extras }.
export function findPythonDeps(text) {
  const found = new Map();
  for (const name of Object.keys(PY)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|["'\\s,\\[])${escaped}(\\[[^\\]]*\\])?\\s*(?:([<>=!~]=?\\s*[\\w.*]+))?`, 'im');
    const m = text.match(re);
    if (m) found.set(name, { spec: (m[2] ?? '').replace(/\s+/g, ''), extras: (m[1] ?? '').replace(/[[\]\s]/g, '').split(',').filter(Boolean) });
  }
  return found;
}

// Scans the project and returns every Discord library it declares.
// hits: { label, spec, where, dir, skills, npmName?, pyName?, ver?, extras? }
export function detectStack(cwd) {
  const hits = [];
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
          hits.push({ label: info.label, spec: ver ? `${ver} installed` : deps[name], where: `${where}/package.json`, dir, skills: info.skills, npmName: name, ver: ver ?? deps[name] });
        }
      }
    }
    for (const f of PY_MANIFESTS) {
      const p = join(dir, f);
      if (!isFile(p)) continue;
      for (const [name, { spec, extras }] of findPythonDeps(readText(p))) {
        const info = PY[name];
        hits.push({ label: info.label, spec: spec || 'any version', where: `${where}/${f}`, dir, skills: info.skills, pyName: name, extras });
        if (info.providesDiscordPkg) pyDistsWithDiscordPkg.add(info.label);
      }
    }
  }

  return { hits, pyDistsWithDiscordPkg, hasAppConfig: existsSync(join(cwd, 'discord.app.json')) };
}
