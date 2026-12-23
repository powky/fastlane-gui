// Asking here, on this Mac, before taking something new from the panel: a command written there, or a folder that the
// search doesn't show. Whoever gets into the panel can ask, but can't answer: the answer comes from this screen, or
// from a terminal of this machine with `fastlane-gui allow`, for one that has no screen. Neither goes through the panel.

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { DefinitionError } from '../shared/definition.mjs';
import { t } from '../shared/i18n.mjs';
import { writeFile } from './config.mjs';
import { readText } from './files.mjs';

const SCRIPT = `on run argv
  tell current application to activate
  set answer to display dialog (item 2 of argv) with title (item 1 of argv) buttons {item 4 of argv, item 5 of argv} default button 1 with icon caution giving up after (item 3 of argv as integer)
  if gave up of answer then return "late"
  if button returned of answer is item 5 of argv then return "yes"
  return "no"
end run`;

const questionFile = (base) => path.join(base, 'question.json');
const answerFile = (base) => path.join(base, 'answer.json');
const readJson = (file) => {
  try {
    return JSON.parse(readText(file));
  } catch {
    return null;
  }
};

/** Asks in both places. True when somebody says yes in one of them before the time runs out. */
export const asker = (base) => (title, text, seconds) =>
  new Promise((resolve) => {
    const id = randomBytes(8).toString('hex');
    const ends = Date.now() + seconds * 1000;
    let screen = null;
    const end = (yes) => {
      clearInterval(timer);
      screen?.kill();
      for (const file of [questionFile(base), answerFile(base)]) fs.rmSync(file, { force: true });
      resolve(yes);
    };
    fs.rmSync(answerFile(base), { force: true });
    writeFile(questionFile(base), JSON.stringify({ id, title, text, ends }));
    const timer = setInterval(() => {
      const given = readJson(answerFile(base));
      if (given?.id === id) end(given.allow === true);
      else if (Date.now() > ends) end(false);
    }, 250);
    if (process.platform !== 'darwin') return;
    // Without anybody signed in on the screen it fails at once, and the terminal is still there.
    screen = execFile('/usr/bin/osascript', ['-e', SCRIPT, title, text, String(seconds), 'No', t('Allow')], { timeout: (seconds + 5) * 1000 }, (error, stdout) => {
      const said = error ? null : stdout.trim();
      if (said === 'yes' || said === 'no') end(said === 'yes');
    });
  });

/** The question that waits for an answer, for `fastlane-gui allow`, and the way to give it. */
export function pendingQuestion(base) {
  const question = readJson(questionFile(base));
  if (!question || question.ends < Date.now()) return null;
  return { ...question, answer: (allow) => writeFile(answerFile(base), JSON.stringify({ id: question.id, allow })) };
}

/**
 * A text that goes in a question. It has to be seen whole and as it is: in one line, not too long, and without
 * characters that hide or turn around what comes next. If not, the question could show something else.
 */
export function shown(value, label, max) {
  const text = String(value ?? '').trim();
  // Letters, numbers, punctuation, symbols and plain spaces. The ones that Unicode draws as nothing, and the empty
  // braille cell, would leave a gap where the rest gets lost.
  if (!/^[\p{L}\p{M}\p{N}\p{P}\p{S} ]*$/u.test(text) || /[\p{DI}\u2800]/u.test(text)) throw new DefinitionError(`${label}: has line breaks or invisible characters`);
  if (/ {3}/.test(text)) throw new DefinitionError(`${label}: has too many spaces in a row`);
  if (text.length > max) throw new DefinitionError(`${label}: is longer than ${max} characters`);
  return text;
}

/** The name of an app in a question. An emoji brings characters that can't be seen: they are left out. */
export const shownName = (name) => shown(String(name ?? '').replace(/[\p{DI}\u2800]/gu, ''), 'Name', 40);

/** Splits a command as a terminal would, without doing anything else a shell does. */
export function parseCommand(text) {
  const line = String(text ?? '').trim();
  if (!line) throw new Error('Write the command');
  const parts = [];
  let part = null;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quote) {
      if (char === quote) quote = null;
      else if (char === '\\' && quote === '"' && /["\\]/.test(line[i + 1] ?? '')) part += line[++i];
      else part += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      part ??= '';
    } else if (/\s/.test(char)) {
      if (part !== null) parts.push(part);
      part = null;
    } else if (/[|&;<>`$(){}*?\n]/.test(char)) {
      throw new Error(`The command doesn't go through a shell, so “${char}” does nothing there. Put it in a script and write the name of the script here.`);
    } else if (char === '\\') part = (part ?? '') + (line[++i] ?? '');
    else part = (part ?? '') + char;
  }
  if (quote) throw new Error('A quote is not closed');
  if (part !== null) parts.push(part);
  return parts;
}
