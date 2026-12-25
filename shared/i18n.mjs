// What people read, in their language. The code is written in English, and es.mjs has the same texts in Spanish.
//
// A text travels whole, with its data already inside: an error from the agent reaches the browser as a sentence. So a
// translation is found by the sentence, and when it carries data, by its shape: «Can't find {0} on your Mac».

import { ES } from './es.mjs';

export const LANGUAGES = { en: 'English', es: 'Español' };
const LOCALES = { en: 'en-US', es: 'es-DO' };

/** A table ready to search: the fixed texts, and the ones with data as expressions, the most specific first. */
function prepare(table) {
  const fixed = new Map();
  const shapes = [];
  for (const [from, to] of Object.entries(table)) {
    if (!/\{\d\}/.test(from)) {
      fixed.set(from, to);
      continue;
    }
    const order = [];
    const source = from
      .split(/(\{\d\})/)
      .map((part, i, all) => {
        if (!/^\{\d\}$/.test(part)) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        order.push(part[1]);
        // Right before a unit there is only a number: «used 5min ago» isn't one more «{0}min ago».
        return /^[A-Za-z%]/.test(all[i + 1] ?? '') ? '(\\S*?)' : '([\\s\\S]*?)';
      })
      .join('');
    shapes.push({ re: new RegExp(`^${source}$`), order, to, weight: from.replace(/\{\d\}/g, '').length });
  }
  return { fixed, shapes: shapes.sort((a, b) => b.weight - a.weight), known: new Map() };
}

const TABLES = { es: prepare(ES) };
let current = 'en';

/** The texts say «your Mac». When what builds is a Linux machine, they say that instead, in any language. */
const MACHINE = { en: ['machine', 'Machine'], es: ['máquina', 'Máquina'] };
let isMac = true;
export function setMachine(platform) {
  isMac = platform !== 'linux';
}
const machine = (text) => (isMac ? text : text.replace(/(^|[^\w])Mac(?![\w])/g, (_, before) => `${before}${MACHINE[current][before === '' || /[.!?:]\s$/.test(before) ? 1 : 0]}`));

export function setLanguage(language) {
  current = Object.hasOwn(LANGUAGES, language) ? language : 'en';
}
export const language = () => current;
export const locale = () => LOCALES[current];

/** The first language of a list like ['es-DO', 'en'] that there is a translation for. */
export function pickLanguage(wanted) {
  for (const one of wanted) {
    const base = String(one).toLowerCase().split(/[-_.]/)[0];
    if (Object.hasOwn(LANGUAGES, base)) return base;
  }
  return 'en';
}

function search(text, { fixed, shapes }) {
  const exact = fixed.get(text);
  if (exact !== undefined) return exact;
  for (const { re, order, to } of shapes) {
    const found = re.exec(text);
    if (!found) continue;
    const data = Object.fromEntries(order.map((n, i) => [n, t(found[i + 1])]));
    // An hour ends with its own period, «3:42 p. m.», and at the end of a sentence there is only one.
    return to.replace(/\{(\d)\}/g, (_, n) => data[n] ?? '').replace(/([ap]\.\s?m\.)\.(?!\.)/g, '$1');
  }
  // «JSON key: that file isn't the key of a service account»: each half on its own.
  const at = text.indexOf(': ');
  if (at > 0) {
    const [left, right] = [text.slice(0, at), text.slice(at + 2)];
    return `${t(left)}: ${t(right)}`;
  }
  return text;
}

/**
 * The places, inside of one of our texts, of what isn't ours: a branch, a commit, the name that somebody gave to
 * something. Each one is a character that nobody writes, so a text is translated whole and they aren't: see `pieces`.
 */
export const SLOTS = Array.from({ length: 6 }, (_, i) => String.fromCharCode(0xe000 + i));

/** The same text in the language in use, or as it is when it isn't one of ours. */
export function t(text) {
  const table = TABLES[current];
  if (typeof text !== 'string' || !/[A-Za-z]{2}/.test(text)) return text;
  if (!table) return machine(text);
  let found = table.known.get(text);
  if (found === undefined) {
    found = search(text, table);
    // Output lines and counters go through here too: what is remembered doesn't grow for ever.
    if (table.known.size > 3000) table.known.clear();
    table.known.set(text, found);
  }
  return machine(found);
}

/**
 * A text with things inside, `{ text, data }`, in pieces and in the order of the language in use: ours, translated, and
 * each thing as `show` leaves it.
 */
export const pieces = ({ text, data = [] }, show = (one) => one) =>
  t(text).split(/([\ue000-\ue005])/).filter(Boolean).map((part) => (SLOTS.includes(part) ? show(data[SLOTS.indexOf(part)]) : part));
/** The same, as one text. A plain one is only translated. */
export const written = (phrase) => (typeof phrase === 'string' ? t(phrase) : pieces(phrase).join(''));
