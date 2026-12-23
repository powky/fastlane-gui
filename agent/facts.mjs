// What the panel shows about each app, read from its folder: versions, git, whether its store keys are in place, icon.
// Of the keys and the .env files it only says what is missing. No value ever leaves this Mac.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { expand } from './config.mjs';
import { readText } from './files.mjs';

const MAX_ICON = 16 * 1024 * 1024;

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 8000, maxBuffer: 8 * 1024 * 1024, ...options }, (error, stdout) => resolve(error ? null : stdout));
  });
}

export function readVersion(folder, source) {
  if (!source) return null;
  try {
    const text = readText(path.join(folder, source.file));
    if (text === null) return null;
    const value = source.json ? source.json.split('.').reduce((at, key) => at?.[key], JSON.parse(text)) : new RegExp(source.pattern, 'm').exec(text)?.[1];
    if (value == null || typeof value === 'object') return null;
    return /^\d{1,15}$/.test(String(value)) ? Number(value) : String(value).slice(0, 40);
  } catch {
    return null;
  }
}

/** `last` is what the recipes left last time: { android: 35, ios: 30 }. */
export function versionsOf(app, last = {}) {
  const folder = expand(app.folder);
  return Object.fromEntries(Object.entries(app.versions).map(([name, source]) => [name, source?.last ? last[name] ?? null : readVersion(folder, source)]));
}

export async function gitOf(folder) {
  const git = (...args) => run('git', ['-c', 'safe.bareRepository=explicit', '-C', folder, '--no-optional-locks', ...args]);
  const [branch, head, status] = await Promise.all([git('rev-parse', '--abbrev-ref', 'HEAD'), git('log', '-1', '--format=%h%x00%s%x00%ct'), git('status', '--porcelain')]);
  if (!branch || !head) return null;
  const [commit, subject, time] = head.trim().split('\0');
  return { branch: branch.trim(), commit, subject: subject.slice(0, 200), committedAt: Number(time) * 1000, changes: status ? status.split('\n').filter(Boolean).length : 0 };
}

const isFile = (file) => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

/** The variables a .env gives a value to, and which of `paths` point to a file that is there. */
function envMissing(folder, env) {
  const text = readText(path.join(folder, env.file));
  if (text === null) return [env.file];
  const valueOf = (name) => {
    const found = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*?)\\s*$`, 'm').exec(text)?.[1] ?? '';
    return /^(["']).*\1$/.test(found) ? found.slice(1, -1) : found.replace(/\s+#.*$/, '');
  };
  return [
    ...env.names.filter((name) => !valueOf(name)),
    ...env.paths.filter((name) => !valueOf(name) || !isFile(path.resolve(folder, expand(valueOf(name))))),
  ];
}

export function keysOf(app, accounts) {
  const folder = expand(app.folder);
  return app.keys.map((key) => {
    if (key.need && key.need !== 'signing') {
      const account = accounts.find((a) => a.type === key.need && a.id === key.account);
      return { id: key.id, ok: account?.ok ?? false, missing: account ? account.missing : ['sin elegir'], ...(account ? { name: account.name, email: account.email } : {}) };
    }
    if (key.need === 'signing' && !key.files.length) return { id: key.id, ok: false, missing: ['sin elegir'] };
    const missing = [...key.files.filter((file) => !isFile(expand(file))), ...(key.env ? envMissing(folder, key.env) : [])];
    return { id: key.id, ok: missing.length === 0, missing };
  });
}

function iconFile(app) {
  if (!app.icon) return null;
  const file = path.join(expand(app.folder), app.icon);
  return isFile(file) && fs.statSync(file).size < MAX_ICON ? file : null;
}

export function iconHash(app) {
  const file = iconFile(app);
  return file ? createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 24) : null;
}

/** The app's icon as a 256px PNG. */
export async function iconImage(app) {
  const file = iconFile(app);
  if (!file) return null;
  if (process.platform !== 'darwin') return fs.readFileSync(file);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fastlane-gui-')), 'icon.png');
  try {
    await run('/usr/bin/sips', ['-s', 'format', 'png', '-Z', '256', file, '--out', out]);
    return isFile(out) ? fs.readFileSync(out) : null;
  } finally {
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  }
}

/**
 * git runs programs that a folder can bring in its own configuration, so nobody asks it about an app until something of
 * that app has been launched from here: adding a folder runs nothing of it.
 */
export async function factsOf(app, { accounts = [], last = {} } = {}) {
  const folder = expand(app.folder);
  if (!fs.existsSync(folder)) return { problem: `No encuentro la carpeta ${app.folder}`, versions: {}, git: null, keys: [], iconHash: null };
  return { versions: versionsOf(app, last), git: last.ran ? await gitOf(folder) : null, keys: keysOf(app, accounts), iconHash: iconHash(app) };
}
