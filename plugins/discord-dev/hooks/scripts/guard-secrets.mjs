#!/usr/bin/env node
// PreToolUse hook for Write/Edit/MultiEdit: when new file content contains a
// Discord bot token or a webhook URL that embeds its token, asks the user to
// confirm before the write. Writes to git-ignored env files are allowed
// silently. Reads only the tool input, plus `git check-ignore` for that path.
// Makes no network calls.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';

// Bot tokens: base64url(user id) . timestamp . HMAC. The first segment must
// decode to a numeric snowflake, which keeps false positives (JWTs, hashes) out.
const TOKEN_RE = /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]{23,32})\.([A-Za-z0-9_-]{6,7})\.([A-Za-z0-9_-]{27,})(?![A-Za-z0-9_-])/g;
const WEBHOOK_RE = /https?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d{17,20}\/[A-Za-z0-9_-]{30,}/i;
const ENV_TEMPLATE_RE = /\.(example|sample|template|dist)$/i;

function looksLikeBotToken(text) {
  for (const m of text.matchAll(TOKEN_RE)) {
    try {
      const id = Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      if (/^\d{17,20}$/.test(id)) return true;
    } catch { /* not base64 */ }
  }
  return false;
}

function isIgnoredEnvFile(filePath, cwd) {
  const name = basename(filePath);
  if (!name.startsWith('.env') || ENV_TEMPLATE_RE.test(name)) return false;
  const abs = isAbsolute(filePath) ? filePath : join(cwd, filePath);
  try {
    // The target folder may not exist yet: run git from the nearest existing parent.
    let dir = dirname(abs);
    while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
    execFileSync('git', ['check-ignore', '-q', abs], { cwd: dir, stdio: 'ignore' });
    return true; // exit 0 = ignored
  } catch {
    return false; // not ignored, or not a git repo
  }
}

function newContent(toolName, input) {
  if (toolName === 'Write') return input.content ?? '';
  if (toolName === 'Edit') return input.new_string ?? '';
  if (toolName === 'MultiEdit') return (input.edits ?? []).map((e) => e.new_string ?? '').join('\n');
  return '';
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  let payload;
  try { payload = JSON.parse(raw || '{}'); } catch { process.exit(0); }
  const input = payload.tool_input ?? {};
  const text = newContent(payload.tool_name, input);
  if (!text) process.exit(0);

  const found = [];
  if (looksLikeBotToken(text)) found.push('a Discord bot token');
  if (WEBHOOK_RE.test(text)) found.push('a Discord webhook URL with its secret token');
  if (found.length === 0) process.exit(0);

  const filePath = input.file_path ?? '';
  if (filePath && isIgnoredEnvFile(filePath, payload.cwd ?? process.cwd())) process.exit(0);

  const reason = `discord-dev: this write puts ${found.join(' and ')} into ${filePath || 'a file'}, which is not a git-ignored .env file. Secrets in source files leak through commits, logs and screenshots. Prefer reading it from an environment variable (e.g. DISCORD_TOKEN in a git-ignored .env). If a real token was exposed, reset it in the Developer Portal.`;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason },
  }));
  process.exit(0);
});
