// The version numbers written in a project: reading them, and raising one without touching anything else of its file.

import fs from 'node:fs';
import path from 'node:path';

import { readText } from './files.mjs';

const reach = (object, at) => at.split('.').reduce((value, key) => value?.[key], object);

export function readVersion(folder, source, text = undefined) {
  if (!source) return null;
  try {
    const content = text === undefined ? readText(path.join(folder, source.file)) : text;
    if (content === null) return null;
    const value = source.json ? reach(JSON.parse(content), source.json) : new RegExp(source.pattern, 'm').exec(content)?.[1];
    if (value == null || typeof value === 'object') return null;
    return /^\d{1,15}$/.test(String(value)) ? Number(value) : String(value).replace(/\p{Cc}+/gu, ' ').slice(0, 40);
  } catch {
    return null;
  }
}

/** Writes a higher number where the old one was. False when it can't tell which one it is. */
export function raiseVersion(folder, source, value) {
  const file = path.join(folder, source.file);
  // Byte by byte: a number is the only thing that changes, whatever the rest of the file is written in.
  const text = readText(file, 'latin1');
  const old = readVersion(folder, source, text);
  if (text === null || !Number.isSafeInteger(old) || old >= value) return false;
  const expression = source.json ? new RegExp(`("${source.json.split('.').at(-1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*:\\s*"?)${old}(?!\\d)`, 'gd') : new RegExp(source.pattern, 'gmd');
  const found = [...text.matchAll(expression)];
  if (source.json && found.length !== 1) return false;
  let out = text;
  for (const one of found.reverse()) {
    const [from, to] = source.json ? [one.index + one[1].length, one.index + one[0].length] : one.indices[1];
    if (Number(text.slice(from, to)) === old) out = out.slice(0, from) + value + out.slice(to);
  }
  if (readVersion(folder, source, out) !== value) return false;
  fs.writeFileSync(file, out, 'latin1');
  return true;
}
