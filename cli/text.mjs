// What the terminal shows: the colors, the questions, and every text in the language of this machine.

import fs from 'node:fs';
import { createInterface } from 'node:readline/promises';

import { t } from '../shared/i18n.mjs';

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (color ? `\u001b[${code}m${text}\u001b[0m` : text);
export const bold = (text) => paint(1, text);
export const dim = (text) => paint(2, text);
export const green = (text) => paint(32, text);
export const red = (text) => paint(31, text);
export const yellow = (text) => paint(33, text);

export const MARK = { ok: green('✓'), failed: red('✗'), running: paint(34, '●'), queued: '○', waiting: yellow('!'), cancelled: '■', interrupted: red('–'), expired: '–' };

export const say = (text = '') => console.log(text);
export function fail(text, code = 1) {
  console.error(t(text));
  process.exit(code);
}
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Somebody at the keyboard, and not a program that reads. */
export const isPerson = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

/** A yes or no question. Without an answer it is `usual`. */
export async function yes(question, usual = true) {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await lines.question(`${t(question)} ${usual ? '[Y/n]' : '[y/N]'} `)).trim().toLowerCase();
    return answer ? /^(y|yes|s|si|sí)$/.test(answer) : usual;
  } finally {
    lines.close();
  }
}

/**
 * «a b --name value --flag --other=x» → { words: ['a', 'b'], options: { name: 'value', flag: true, other: 'x' } }.
 * `flags` are the options that never take a value.
 */
export function parse(args, flags = []) {
  const words = [];
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const found = /^--([a-z][\w-]*)(?:=([\s\S]*))?$/.exec(args[i]);
    if (!found) words.push(args[i]);
    else if (found[2] !== undefined) options[found[1]] = found[2];
    else if (flags.includes(found[1]) || i + 1 >= args.length || args[i + 1].startsWith('--')) options[found[1]] = true;
    else options[found[1]] = args[++i];
  }
  return { words, options };
}

/** Which options a command takes. Anything else is a mistake worth saying. */
export function only(options, known, command) {
  for (const name of Object.keys(options)) if (!known.includes(name)) fail(`“--${name}” is unknown. See: fastlane-gui ${command} --help`, 2);
  return options;
}

export const exists = (file) => fs.existsSync(file);
