// Hides secrets in what a run prints, before it leaves this Mac: the values of the .env files of the app and the
// passwords of its signing file. It is there for accidents. A program that wants to disguise a value still can.

import fs from 'node:fs';
import path from 'node:path';

import { readText } from './files.mjs';
import { repositoryOf } from './git.mjs';

const PUBLIC = /^(VITE_|NEXT_PUBLIC_|NUXT_PUBLIC_|EXPO_PUBLIC_|REACT_APP_|PUBLIC_|GATSBY_)/;
const SENSITIVE = /PASS|SECRET|TOKEN|KEY|PIN$|PWD|CREDENTIAL|AUTH|DSN/i;
const PLAIN = new Set(['true', 'false', 'null', 'none', 'development', 'production', 'staging', 'localhost', 'debug', 'error', 'upload', 'release']);
const LOCAL_URL = /^(https?|wss?):\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/[\w./-]*)?$/;

/** name → value of a .env or .properties file, with quotes and values over several lines. */
export function parseEnv(text) {
  const out = {};
  for (const [, name, raw] of text.matchAll(/^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*[=:][ \t]*("(?:\\.|[^"\\])*"|'[^']*'|`[^`]*`|[^\n]*)/gm)) {
    const value = raw.trim();
    out[name] = value.length > 1 && /^["'`]/.test(value) && value.at(-1) === value[0] ? value.slice(1, -1) : value.replace(/\s+#.*$/, '').trim();
  }
  return out;
}

function isSecret(name, value) {
  if (PUBLIC.test(name) || PLAIN.has(value.toLowerCase()) || LOCAL_URL.test(value)) return false;
  if (value.length < 6 && !(value.length >= 4 && SENSITIVE.test(name))) return false;
  return !(/^\d{1,5}$/.test(value) && !SENSITIVE.test(name));
}

/** The login that an address of git can have inside: https://user:token@example.com/repo.git. */
function loginsIn(folder) {
  const repository = repositoryOf(folder);
  const config = (repository && readText(path.join(repository.dir, 'config'))) ?? '';
  return [...config.matchAll(/\/\/([^/@\s]+)@/g)].flatMap(([, login]) => [login, ...login.split(':')]).filter((part) => part.length >= 8);
}

const FILES = ['.env*', '*/.env*', '*/*/.env*', 'key.properties', 'keystore.properties', 'android/key.properties', 'android/keystore.properties'];

/**
 * Every value to hide for an app: its .env files, up to two folders down, its signing, the files given apart, and the
 * login of its repository.
 */
export function secretsOf(folder, extra = []) {
  const found = fs.globSync(FILES, { cwd: folder, exclude: (name) => /(^|\/)(node_modules|Pods|build|\.git)$/.test(name) });
  const files = [...found.filter((file) => !/example|sample|template/.test(path.basename(file))).map((file) => path.join(folder, file)), ...extra];
  const values = new Set(loginsIn(folder));
  for (const file of files) {
    let text;
    try {
      const stat = fs.statSync(file);
      text = stat.isFile() && stat.size < 1024 * 1024 ? fs.readFileSync(file, 'utf8') : '';
    } catch {
      continue;
    }
    for (const [name, value] of Object.entries(parseEnv(text))) {
      if (!isSecret(name, value)) continue;
      const real = value.replaceAll('\\n', '\n');
      for (const line of [value, ...real.split('\n').filter((part) => part.length >= 12)]) if (!line.includes('\n')) values.add(line);
    }
  }
  return [...values].sort((a, b) => b.length - a.length).map((value) => Buffer.from(value));
}

/** The same bytes with every secret turned into asterisks. The length stays, so the positions in the log do too. */
export function mask(data, secrets) {
  let out = data;
  for (const secret of secrets) {
    for (let at = out.indexOf(secret); at !== -1; at = out.indexOf(secret, at + secret.length)) {
      if (out === data) out = Buffer.from(data);
      out.fill(0x2a, at, at + secret.length);
    }
  }
  return out;
}
