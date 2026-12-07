#!/usr/bin/env node
// Project inventory for /discord-dev:migrate.
//
// Statically scans a discord.js or discord.py project and prints a JSON
// inventory: dependencies, entry points, environment variable NAMES, intents,
// partials, commands, events, components and custom_id patterns, background
// tasks, data stores, sharding, voice and command registration. Every finding
// carries file:line evidence. It is a starting point for the migration plan,
// not a parser: the agent must confirm and complete it by reading the code.
//
// It reads files only, never .env values, makes no network calls and writes
// nothing unless --out is given.
//
// Usage: node inventory.mjs [--cwd <dir>] [--out <file.json>]

import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { detectStack, isFile, readJson, readText, PY_MANIFESTS } from './lib/stack.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.venv', 'venv', 'env', '__pycache__', '.next', 'out', 'coverage', '.turbo', '.cache', '.wrangler']);
const JS_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx']);
const PY_EXT = new Set(['.py']);
const MAX_FILES = 3000;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_PER_KIND = 300;

// ---------- file walk ----------
function sourceFiles(root) {
  const files = [];
  const stack = [root];
  while (stack.length && files.length < MAX_FILES) {
    const dir = stack.pop();
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) stack.push(p);
      } else if (JS_EXT.has(extname(e.name)) || PY_EXT.has(extname(e.name))) {
        if (e.name.endsWith('.d.ts') || /\.min\.[cm]?js$/.test(e.name)) continue;
        try { if (statSync(p).size <= MAX_FILE_BYTES) files.push(p); } catch { /* skip */ }
      }
    }
  }
  return files.sort();
}

// ---------- scanning helpers ----------
function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function makeLineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
}

// Strips the quotes of a JS/Python string literal, keeps template slots as {…}.
function unquote(s) {
  return s.replace(/^[rRbBfFuU]*(['"`])/, '').replace(/(['"`])$/, '').replace(/\$\{[^}]*\}/g, '{…}');
}

const STR = String.raw`(?:[rRbBfF]?"(?:[^"\\\n]|\\.)*"|[rRbBfF]?'(?:[^'\\\n]|\\.)*'|` + '`' + String.raw`(?:[^` + '`' + String.raw`\\]|\\.)*` + '`)';

class Collector {
  constructor() { this.data = {}; }
  add(kind, item) {
    const list = (this.data[kind] ??= []);
    if (list.length < MAX_PER_KIND) list.push(item);
    else if (list.length === MAX_PER_KIND) list.push({ truncated: true });
  }
}

function scanAll(text, re, fn) {
  const at = makeLineIndex(text);
  for (const m of text.matchAll(re)) fn(m, at(m.index));
}

// ---------- JavaScript / TypeScript ----------
function scanJs(c, file, text) {
  const ev = (line) => `${file}:${line}`;

  scanAll(text, /\b(?:GatewayIntentBits|IntentsBitField\.Flags|Intents\.FLAGS)\.(\w+)/g, (m, l) => c.add('intents', { name: m[1], evidence: ev(l) }));
  scanAll(text, /\bPartials\.(\w+)/g, (m, l) => c.add('partials', { name: m[1], evidence: ev(l) }));

  // Events: client.on(Events.X / 'x'), and event modules exporting name: Events.X
  // Node objects (process, http responses, streams) also have .on(); skip them.
  const NON_DISCORD_EMITTERS = /^(process|res|response|req|request|server|socket|stream|child|proc|ws|app)$/;
  scanAll(text, /([\w$]+)\.(on|once)\(\s*(?:Events\.(\w+)|(['"])(\w+)\4)/g, (m, l) => {
    if (NON_DISCORD_EMITTERS.test(m[1])) return;
    c.add('events', { name: m[3] ?? m[5], once: m[2] === 'once', receiver: m[1], evidence: ev(l) });
  });
  scanAll(text, /\bname\s*[:=]\s*Events\.(\w+)/g, (m, l) => c.add('events', { name: m[1], module: true, evidence: ev(l) }));

  // Slash and context-menu commands built with builders: first setName after the builder.
  scanAll(text, new RegExp(String.raw`new\s+(SlashCommandBuilder|ContextMenuCommandBuilder)\s*\(\s*\)[\s\S]{0,400}?\.setName\(\s*(${STR})`, 'g'), (m, l) => {
    const item = { name: unquote(m[2]), kind: m[1] === 'SlashCommandBuilder' ? 'chat_input' : 'context_menu', evidence: ev(l) };
    c.add('commands', item);
  });
  // Options and subcommands declared in the same file (names only).
  scanAll(text, new RegExp(String.raw`\.add(\w*?)(Option|Subcommand|SubcommandGroup)\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*\3[\s\S]{0,120}?\.setName\(\s*(${STR})`, 'g'), (m, l) => {
    c.add('commandOptions', { kind: `${m[1] || ''}${m[2]}`, name: unquote(m[4]), evidence: ev(l) });
  });
  scanAll(text, /\.setContexts\(([^)]*)\)|\.setIntegrationTypes\(([^)]*)\)|\.setDefaultMemberPermissions\(([^)]*)\)/g, (m, l) => {
    const kind = m[1] !== undefined ? 'contexts' : m[2] !== undefined ? 'integrationTypes' : 'defaultMemberPermissions';
    c.add('commandSettings', { kind, value: (m[1] ?? m[2] ?? m[3]).trim(), evidence: ev(l) });
  });
  // Raw JSON command definitions (type 1/2/3 with a name) in arrays.
  scanAll(text, new RegExp(String.raw`\{\s*name\s*:\s*(${STR})\s*,[^{}]{0,300}?\bdescription\s*:`, 'g'), (m, l) => {
    if (/SlashCommandBuilder/.test(text)) return;
    c.add('commands', { name: unquote(m[1]), kind: 'raw-json', evidence: ev(l) });
  });

  // Prefix commands (message-content based).
  scanAll(text, /\.content\.(?:startsWith|split)\(|\bprefix\s*[:=]\s*['"`]/g, (m, l) => c.add('prefixCommands', { hint: m[0].trim(), evidence: ev(l) }));

  // Components and custom ids.
  scanAll(text, new RegExp(String.raw`\.setCustomId\(\s*(${STR})|\bcustom_?[iI]d\s*:\s*(${STR})`, 'g'), (m, l) => c.add('customIds', { value: unquote(m[1] ?? m[2]), evidence: ev(l) }));
  // Ids built from constants or helpers: record the expression so the agent resolves it.
  scanAll(text, /\.setCustomId\(\s*([A-Za-z_$][\w$.]*(?:\([^)]*\))?)\s*\)/g, (m, l) => c.add('customIds', { expression: m[1], evidence: ev(l) }));
  // Versioned id literals defined elsewhere (for example in an ID constants object).
  scanAll(text, new RegExp(String.raw`(${STR})`, 'g'), (m, l) => {
    const v = unquote(m[1]);
    if (/^[a-z][\w-]*:v\d+(?::[^\s/]*)?$/i.test(v) && !/\.setCustomId\(\s*$/.test(text.slice(Math.max(0, m.index - 20), m.index))) c.add('customIds', { value: v, literal: true, evidence: ev(l) });
  });
  scanAll(text, /\bnew\s+(ButtonBuilder|StringSelectMenuBuilder|UserSelectMenuBuilder|RoleSelectMenuBuilder|ChannelSelectMenuBuilder|MentionableSelectMenuBuilder|ModalBuilder|TextInputBuilder|LabelBuilder|ContainerBuilder|SectionBuilder|TextDisplayBuilder|MediaGalleryBuilder|FileBuilder|SeparatorBuilder|ThumbnailBuilder|FileUploadBuilder|EmbedBuilder)\b/g, (m, l) => c.add('components', { kind: m[1], evidence: ev(l) }));
  scanAll(text, /\bMessageFlags\.IsComponentsV2\b/g, (m, l) => c.add('components', { kind: 'IsComponentsV2 flag', evidence: ev(l) }));
  scanAll(text, /\bcreateMessageComponentCollector\(|\bawaitMessageComponent\(|\bawaitModalSubmit\(|\bcreateMessageCollector\(|\bawaitReactions\(/g, (m, l) => c.add('collectors', { kind: m[0].replace(/\($/, ''), evidence: ev(l) }));

  // Background work.
  scanAll(text, /\bset(Interval|Timeout)\(|\bcron\.schedule\(|\bnew\s+CronJob\(|\bschedule\.scheduleJob\(/g, (m, l) => c.add('backgroundTasks', { kind: m[0].replace(/\($/, ''), evidence: ev(l) }));

  // Sharding and registration.
  scanAll(text, /\bnew\s+ShardingManager\(|\bshards\s*:\s*['"]auto['"]|\bshardCount\s*:/g, (m, l) => c.add('sharding', { hint: m[0], evidence: ev(l) }));
  scanAll(text, /Routes\.(applicationCommands|applicationGuildCommands)\(|\.bulkOverwrite(Global|Guild)Commands\(|\bapplication(?:\?)?\.commands\.set\(|\bguild(?:\?)?\.commands\.set\(/g, (m, l) => c.add('commandRegistration', { hint: m[0].replace(/\($/, ''), evidence: ev(l) }));

  // HTTP surface (interactions endpoint, webhooks, dashboards).
  scanAll(text, /\bverifyKey(?:Middleware)?\(|\bx-signature-ed25519\b|\bcreateServer\(|\bexpress\(\)|\bFastify\(|\bfetch\s*\(\s*request|export\s+default\s*\{\s*(?:async\s+)?fetch/gi, (m, l) => c.add('httpSurface', { hint: m[0], evidence: ev(l) }));

  // Voice.
  scanAll(text, /\bjoinVoiceChannel\(|\bcreateAudioPlayer\(|\bcreateAudioResource\(/g, (m, l) => c.add('voice', { hint: m[0].replace(/\($/, ''), evidence: ev(l) }));

  // Environment variable names (never values).
  scanAll(text, /\b(?:process\.env|Bun\.env|import\.meta\.env)(?:\.([A-Z_][A-Z0-9_]*)|\[\s*['"]([A-Z_][A-Z0-9_]*)['"]\s*\])/g, (m, l) => c.add('envVars', { name: m[1] ?? m[2], evidence: ev(l) }));
  scanAll(text, /\bconst\s*\{([^}]+)\}\s*=\s*process\.env\b/g, (m, l) => {
    for (const name of m[1].split(',').map((s) => s.trim().split(/[\s:=]/)[0]).filter((s) => /^[A-Z_][A-Z0-9_]*$/.test(s))) c.add('envVars', { name, evidence: ev(l) });
  });
}

// ---------- Python ----------
function scanPy(c, file, text) {
  const ev = (line) => `${file}:${line}`;

  scanAll(text, /\bIntents\.(default|all|none)\(\)/g, (m, l) => c.add('intents', { name: `Intents.${m[1]}()`, evidence: ev(l) }));
  scanAll(text, /\bintents\.(\w+)\s*=\s*(True|False)/g, (m, l) => c.add('intents', { name: m[1], enabled: m[2] === 'True', evidence: ev(l) }));
  scanAll(text, /\bIntents\(([^)]*)\)/g, (m, l) => {
    for (const kv of m[1].matchAll(/(\w+)\s*=\s*(True|False)/g)) c.add('intents', { name: kv[1], enabled: kv[2] === 'True', evidence: ev(l) });
  });
  scanAll(text, /\bmember_cache_flags\s*=|\bchunk_guilds_at_startup\s*=|\bmax_messages\s*=/g, (m, l) => c.add('cacheSettings', { hint: m[0].replace(/\s*=$/, ''), evidence: ev(l) }));

  // GroupCog classes are slash command groups: group_name=, else name=, else the class name in
  // kebab case (discord.py ext/commands/cog.py, utils._to_kebab_case).
  const groupCogs = new Map();
  scanAll(text, /^class\s+(\w+)\s*\(([^)]*\bGroupCog\b[^)]*)\)\s*:/gm, (m, l) => {
    const arg = (key) => m[2].match(new RegExp(String.raw`\b${key}\s*=\s*(${STR})`))?.[1];
    const raw = arg('group_name') ?? arg('name');
    const name = raw ? unquote(raw) : m[1].replace(/(?<!^)(?=[A-Z])/g, '-').toLowerCase();
    groupCogs.set(m[1], name);
    c.add('commands', { name, class: m[1], kind: 'chat_input-group', decorator: 'commands.GroupCog', evidence: ev(l) });
  });
  const enclosingClass = (index) => [...text.slice(0, index).matchAll(/^class\s+(\w+)/gm)].pop()?.[1];

  // Commands: decorators followed by the function definition.
  const decoRe =/^([ \t]*)@([\w.]+?)\.(command|hybrid_command|group|hybrid_group|context_menu)\(([^)]*)\)\s*\n(?:\1@[^\n]*\n)*\1async\s+def\s+(\w+)/gm;
  scanAll(text, decoRe, (m, l) => {
    const target = m[2];
    const deco = m[3];
    const nameArg = m[4].match(new RegExp(String.raw`\bname\s*=\s*(${STR})`))?.[1];
    const kind = deco === 'context_menu' ? 'context_menu'
      : deco.startsWith('hybrid') ? 'hybrid'
        : /(^|\.)(tree|app_commands)$/.test(target) || /^app_commands$/.test(target) ? 'chat_input'
          : /commands$/.test(target) && !/app_commands/.test(target) ? 'prefix'
            : 'chat_input_or_prefix';
    const cls = m[1] ? enclosingClass(m.index) : undefined;
    const parent = target === 'app_commands' && deco === 'command' && cls && groupCogs.has(cls) ? groupCogs.get(cls) : undefined;
    c.add('commands', { name: nameArg ? unquote(nameArg) : m[5], function: m[5], kind: deco.includes('group') ? `${kind}-group` : kind, ...(parent ? { parent } : {}), decorator: `@${target}.${deco}`, evidence: ev(l) });
  });
  scanAll(text, new RegExp(String.raw`\bapp_commands\.Group\(([^)]*)\)`, 'g'), (m, l) => {
    const n = m[1].match(new RegExp(String.raw`\bname\s*=\s*(${STR})`))?.[1];
    c.add('commands', { name: n ? unquote(n) : '(group)', kind: 'chat_input-group', evidence: ev(l) });
  });
  scanAll(text, /@app_commands\.(describe|choices|autocomplete|rename|default_permissions|guild_only|allowed_installs|allowed_contexts|user_install|guild_install|checks\.has_permissions)\(/g, (m, l) => c.add('commandSettings', { kind: m[1], evidence: ev(l) }));
  scanAll(text, /\bapp_commands\.(Range|Transform)\[/g, (m, l) => c.add('commandSettings', { kind: m[1], evidence: ev(l) }));

  // Events.
  scanAll(text, /^([ \t]*)@(?:[\w.]+\.event|commands\.Cog\.listener\(\s*(?:['"](\w+)['"])?\s*\)|[\w.]+\.listen\(\s*(?:['"](\w+)['"])?\s*\))\s*\n\1async\s+def\s+(\w+)/gm, (m, l) => {
    c.add('events', { name: m[2] ?? m[3] ?? m[4], evidence: ev(l) });
  });
  // Event handlers overridden as methods of a Bot/Client subclass (on_ready, on_message…).
  scanAll(text, /^[ \t]+async\s+def\s+(on_\w+)\s*\(\s*self\b/gm, (m, l) => {
    const before = text.slice(0, m.index);
    const cls = [...before.matchAll(/^class\s+(\w+)\s*\(([^)]*)\)/gm)].pop();
    if (cls && /\b(Bot|Client|AutoShardedBot|AutoShardedClient)\b/.test(cls[2])) c.add('events', { name: m[1], method: `${cls[1]}.${m[1]}`, evidence: ev(l) });
  });

  // Components.
  scanAll(text, new RegExp(String.raw`\bcustom_id\s*=\s*(${STR})`, 'g'), (m, l) => c.add('customIds', { value: unquote(m[1]), evidence: ev(l) }));
  scanAll(text, new RegExp(String.raw`\btemplate\s*=\s*(${STR})`, 'g'), (m, l) => c.add('customIds', { value: unquote(m[1]), dynamicTemplate: true, evidence: ev(l) }));
  scanAll(text, /\b(?:discord\.)?ui\.(View|LayoutView|Modal|Button|Select|UserSelect|RoleSelect|ChannelSelect|MentionableSelect|TextInput|Label|Container|Section|TextDisplay|MediaGallery|File|Separator|Thumbnail|ActionRow|DynamicItem|FileUpload|RadioGroup|CheckboxGroup|Checkbox)\b/g, (m, l) => c.add('components', { kind: `ui.${m[1]}`, evidence: ev(l) }));
  scanAll(text, /@(?:discord\.)?ui\.(button|select)\(/g, (m, l) => c.add('components', { kind: `@ui.${m[1]}`, evidence: ev(l) }));
  scanAll(text, /\b(?:discord\.)?Embed\(/g, (m, l) => c.add('components', { kind: 'Embed', evidence: ev(l) }));
  scanAll(text, /\.add_view\(|\.add_dynamic_items\(|\btimeout\s*=\s*None\b/g, (m, l) => c.add('persistentViews', { hint: m[0].replace(/\($/, ''), evidence: ev(l) }));
  scanAll(text, /\.wait_for\(\s*['"](\w+)['"]/g, (m, l) => c.add('collectors', { kind: `wait_for(${m[1]})`, evidence: ev(l) }));

  // Background work.
  scanAll(text, /@tasks\.loop\(([^)]*)\)/g, (m, l) => c.add('backgroundTasks', { kind: 'tasks.loop', args: m[1].trim(), evidence: ev(l) }));
  scanAll(text, /\b(?:asyncio\.create_task|loop\.create_task|bot\.loop\.create_task)\(/g, (m, l) => c.add('backgroundTasks', { kind: m[0].replace(/\($/, ''), evidence: ev(l) }));

  // Sharding and registration.
  scanAll(text, /\bAutoSharded(?:Bot|Client)\b|\bshard_count\s*=|\bshard_ids\s*=/g, (m, l) => c.add('sharding', { hint: m[0], evidence: ev(l) }));
  scanAll(text, /\.tree\.sync\(|\btree\.sync\(|\.copy_global_to\(|\.clear_commands\(/g, (m, l) => {
    // Nearest def above the call, at any indentation (methods such as setup_hook included).
    const inFn = [...text.slice(0, m.index).matchAll(/^[ \t]*(?:async[ \t]+)?def[ \t]+(\w+)/gm)].pop()?.[1] ?? null;
    c.add('commandRegistration', { hint: m[0].replace(/\($/, ''), inFunction: inFn, evidence: ev(l) });
  });
  scanAll(text, /\bsetup_hook\b|\bload_extension\(\s*(['"][^'"]+['"])?/g, (m, l) => c.add('structure', { hint: m[0], evidence: ev(l) }));

  // HTTP surface and voice.
  scanAll(text, /\bfrom\s+aiohttp\s+import\s+web\b|\bFastAPI\(|\bFlask\(|\bVerifyKey\(|X-Signature-Ed25519/gi, (m, l) => c.add('httpSurface', { hint: m[0], evidence: ev(l) }));
  scanAll(text, /\.connect\(\s*(?:self_deaf|reconnect|timeout|cls)?[^)]*\)\s*(?:#.*)?$|\bFFmpeg(?:PCM|Opus)Audio\(|\bVoiceClient\b/gm, (m, l) => {
    if (/FFmpeg|VoiceClient/.test(m[0]) || /voice/i.test(text.slice(Math.max(0, m.index - 80), m.index))) c.add('voice', { hint: m[0].trim().slice(0, 40), evidence: ev(l) });
  });

  // Environment variable names (never values).
  scanAll(text, /\bos\.(?:environ(?:\.get)?|getenv)\s*(?:\[|\()\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g, (m, l) => c.add('envVars', { name: m[1], evidence: ev(l) }));
  scanAll(text, /\b(?:config|env)\(\s*['"]([A-Z_][A-Z0-9_]*)['"]/g, (m, l) => c.add('envVars', { name: m[1], evidence: ev(l) }));
}

// ---------- dependencies and manifests ----------
const DATA_STORES = {
  npm: ['pg', 'postgres', 'mysql2', 'mysql', 'mongodb', 'mongoose', '@prisma/client', 'prisma', 'drizzle-orm', 'sequelize', 'typeorm', 'knex', 'sqlite3', 'better-sqlite3', 'redis', 'ioredis', 'keyv', 'quick.db', 'lowdb', '@libsql/client'],
  py: ['asyncpg', 'psycopg', 'psycopg2', 'psycopg2-binary', 'aiomysql', 'motor', 'pymongo', 'sqlalchemy', 'tortoise-orm', 'peewee', 'aiosqlite', 'redis', 'prisma', 'databases'],
};

function pythonRequirementNames(text) {
  const names = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^["']?([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*([<>=!~][^;"'#]*)?/);
    if (m && !line.trim().startsWith('#') && !/^(name|version|requires-python|description|readme|license|authors|dependencies|\[)/.test(line.trim())) names.add(m[1].toLowerCase() + (m[2] ?? ''));
  }
  return [...names];
}

function dependencies(cwd) {
  const pkg = readJson(join(cwd, 'package.json'));
  const npm = pkg ? { dependencies: pkg.dependencies ?? {}, devDependencies: pkg.devDependencies ?? {}, scripts: pkg.scripts ?? {}, main: pkg.main ?? null, type: pkg.type ?? 'commonjs', engines: pkg.engines ?? null } : null;
  const py = {};
  for (const f of PY_MANIFESTS) {
    if (isFile(join(cwd, f))) py[f] = pythonRequirementNames(readText(join(cwd, f)));
  }
  const allNpm = npm ? Object.keys({ ...npm.dependencies, ...npm.devDependencies }) : [];
  const allPy = Object.values(py).flat().map((n) => n.replace(/\[.*$/, ''));
  const dataStores = [
    ...DATA_STORES.npm.filter((d) => allNpm.includes(d)).map((d) => ({ name: d, ecosystem: 'npm' })),
    ...DATA_STORES.py.filter((d) => allPy.includes(d)).map((d) => ({ name: d, ecosystem: 'pypi' })),
  ];
  return { npm, python: Object.keys(py).length ? py : null, dataStores };
}

function envExampleNames(cwd) {
  const names = [];
  for (const f of ['.env.example', '.env.sample', '.env.template', 'example.env']) {
    for (const line of readText(join(cwd, f)).split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
      if (m) names.push({ name: m[1], evidence: `${f}` });
    }
  }
  return names;
}

function entryPoints(cwd, files, npm) {
  const out = [];
  if (npm?.main) out.push({ kind: 'package.json main', value: npm.main });
  for (const [k, v] of Object.entries(npm?.scripts ?? {})) if (/^(start|dev|deploy|register|deploy-commands|build)$/.test(k)) out.push({ kind: `npm script ${k}`, value: v });
  for (const f of files) {
    if (!f.endsWith('.py')) continue;
    const t = readText(join(cwd, f));
    if (/\.run\(\s*(?:os\.|TOKEN|token|config)/.test(t) || /asyncio\.run\(\s*main\(\)/.test(t) || (/__name__\s*==\s*['"]__main__['"]/.test(t) && /\bdiscord\b/.test(t))) out.push({ kind: 'python entry', value: f });
  }
  for (const f of files) {
    if (!/\.[cm]?[jt]s$/.test(f)) continue;
    if (/\.login\(/.test(readText(join(cwd, f)))) out.push({ kind: 'client.login()', value: f });
  }
  return out;
}

// ---------- summary ----------
function uniqueBy(list = [], key) {
  const seen = new Map();
  for (const item of list) {
    if (item.truncated) continue;
    const k = key(item);
    if (!seen.has(k)) seen.set(k, { ...item, occurrences: 1 });
    else seen.get(k).occurrences++;
  }
  return [...seen.values()];
}

export function buildInventory(cwd) {
  const stack = detectStack(cwd);
  const files = sourceFiles(cwd).map((p) => relative(cwd, p).replace(/\\/g, '/'));
  const c = new Collector();
  const fileStats = [];
  for (const f of files) {
    const text = readText(join(cwd, f));
    fileStats.push({ file: f, lines: text ? text.split('\n').length : 0 });
    if (f.endsWith('.py')) scanPy(c, f, text); else scanJs(c, f, text);
  }
  const deps = dependencies(cwd);
  const d = c.data;
  const envNames = [...new Set([...(d.envVars ?? []).map((e) => e.name), ...envExampleNames(cwd).map((e) => e.name)])].sort();

  return {
    schema: 1,
    cwd,
    note: 'Static scan. Confirm every item by reading the code before planning; dynamic names, loops and generated commands are not detected.',
    stack: {
      libraries: stack.hits.map(({ label, spec, where }) => ({ label, spec, where })),
      languages: [...new Set(files.map((f) => (f.endsWith('.py') ? 'python' : 'javascript/typescript')))],
      typescript: isFile(join(cwd, 'tsconfig.json')),
      hasAppConfig: stack.hasAppConfig,
    },
    files: { count: files.length, totalLines: fileStats.reduce((a, b) => a + b.lines, 0), list: fileStats },
    entryPoints: entryPoints(cwd, files, deps.npm),
    dependencies: deps,
    envVarNames: envNames,
    envVarReferences: d.envVars ?? [],
    intents: uniqueBy(d.intents, (i) => `${i.name}|${i.enabled ?? ''}`),
    partials: uniqueBy(d.partials, (i) => i.name),
    cacheSettings: d.cacheSettings ?? [],
    commands: d.commands ?? [],
    commandOptions: d.commandOptions ?? [],
    commandSettings: d.commandSettings ?? [],
    prefixCommands: d.prefixCommands ?? [],
    commandRegistration: d.commandRegistration ?? [],
    events: uniqueBy(d.events, (e) => e.name),
    customIds: d.customIds ?? [],
    components: uniqueBy(d.components, (x) => x.kind),
    persistentViews: d.persistentViews ?? [],
    collectors: d.collectors ?? [],
    backgroundTasks: d.backgroundTasks ?? [],
    sharding: d.sharding ?? [],
    voice: d.voice ?? [],
    httpSurface: d.httpSurface ?? [],
    structure: d.structure ?? [],
  };
}

function main() {
  const argv = process.argv.slice(2);
  let cwd = process.cwd();
  let out = null;
  const usage = 'Usage: node inventory.mjs [--cwd <dir>] [--out <file.json>]';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--cwd' && argv[i + 1]) cwd = argv[++i];
    else if (argv[i] === '--out' && argv[i + 1]) out = argv[++i];
    else if (argv[i] === '--help' || argv[i] === '-h') { process.stdout.write(`${usage}\n`); return; }
    else { process.stderr.write(`Unknown or incomplete argument "${argv[i]}".\n${usage}\n`); process.exitCode = 2; return; }
  }
  const inventory = buildInventory(cwd);
  const json = `${JSON.stringify(inventory, null, 2)}\n`;
  if (out) {
    writeFileSync(out, json);
    process.stdout.write(`${JSON.stringify({ written: out, files: inventory.files.count, commands: inventory.commands.length, events: inventory.events.length, customIds: inventory.customIds.length, envVarNames: inventory.envVarNames })}\n`);
  } else {
    process.stdout.write(json);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (err) {
    process.stdout.write(`${JSON.stringify({ schema: 1, error: String(err?.message ?? err) })}\n`);
  }
}

// Exported for tests.
export { lineOf, unquote };
