// What the terminal shows: the colors, the questions, and every text in the language of this machine.

import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

import { t } from '../shared/i18n.mjs';

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (color ? `\u001b[${code}m${text}\u001b[0m` : text);
export const bold = (text) => paint(1, text);
export const dim = (text) => paint(2, text);
export const green = (text) => paint(32, text);
export const red = (text) => paint(31, text);
export const yellow = (text) => paint(33, text);

export const MARK = { ok: green('✓'), failed: red('✗'), running: paint(34, '●'), queued: '○', waiting: yellow('!'), cancelled: '■', interrupted: red('–'), expired: '–' };

/** With --json what comes out is only the answer, for a program to read. */
export const json = process.argv.includes('--json');

/** What others wrote, like a text of a store or the name of a file, can bring orders for the terminal. Only colors get to it. */
const tame = (text) => String(text).replace(/\r\n?/g, '\n').replace(/\u001b(?!\[[\d;]{0,40}m)|[^\P{Cc}\n\t\u001b]/gu, '');
export const say = (text = '') => console.log(tame(text));
/** The same, for what isn't the answer. */
export const warn = (text) => console.error(tame(text));
/** The answer of a command: the data itself with --json, and words without it. */
export const answer = (data, words) => say(json ? JSON.stringify(data, null, 1) : typeof words === 'function' ? words() : words);
export function fail(text, code = 1, more = {}) {
  if (json) say(JSON.stringify({ error: t(text), code, ...more }, null, 1));
  else warn(t(text));
  process.exit(code);
}
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Somebody at the keyboard, and not a program that reads. */
export const isPerson = () => Boolean(process.stdin.isTTY && process.stdout.isTTY && !json);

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

/** Something that a person writes, as it is. */
export async function ask(question) {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await lines.question(`${t(question)} `)).trim();
  } finally {
    lines.close();
  }
}

/** Looks at something every few seconds until it is there, or until they press Enter. The answer is whether it is. */
export async function waitFor(look, every = 4000) {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  lines.once('SIGINT', () => process.exit(130));
  let isOver = false;
  const enter = new Promise((resolve) => lines.once('line', resolve)).then(() => (isOver = true));
  try {
    for (;;) {
      if (await look()) return true;
      if (isOver) return false;
      await Promise.race([enter, wait(every)]);
    }
  } finally {
    lines.close();
  }
}

/** Something that shouldn't stay on the screen, like a password. */
export async function hidden(question) {
  const lines = createInterface({ input: process.stdin, output: new Writable({ write: (chunk, encoding, done) => done() }), terminal: true });
  process.stdout.write(`${t(question)} `);
  try {
    return await lines.question('');
  } finally {
    lines.close();
    process.stdout.write('\n');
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

/** «a, b» → ['a', 'b']. */
export const listOf = (value) => String(value).split(',').map((one) => one.trim()).filter(Boolean);
