// Asking on this Mac's own screen before taking something new from the panel: a command written there, or a folder
// that the search doesn't show. Whoever gets into the panel can ask, but can't answer.

import { execFile } from 'node:child_process';

import { DefinitionError } from '../shared/definition.mjs';

const SCRIPT = `on run argv
  tell current application to activate
  set answer to display dialog (item 2 of argv) with title (item 1 of argv) buttons {"No", "Permitir"} default button "No" with icon caution giving up after (item 3 of argv as integer)
  if gave up of answer then return "late"
  return button returned of answer
end run`;

/** True when the person says yes before the time runs out. Without a screen to ask on, the answer is no. */
export function confirmOnMac(title, text, seconds) {
  if (process.platform !== 'darwin') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-e', SCRIPT, title, text, String(seconds)], { timeout: (seconds + 5) * 1000 }, (error, stdout) => resolve(!error && stdout.trim() === 'Permitir'));
  });
}

/**
 * A text that goes in a question. It has to be seen whole and as it is: in one line, not too long, and without
 * characters that hide or turn around what comes next. If not, the question could show something else.
 */
export function shown(value, label, max) {
  const text = String(value ?? '').trim();
  // Letters, numbers, punctuation, symbols and plain spaces. The ones that Unicode draws as nothing, and the empty
  // braille cell, would leave a gap where the rest gets lost.
  if (!/^[\p{L}\p{M}\p{N}\p{P}\p{S} ]*$/u.test(text) || /[\p{DI}\u2800]/u.test(text)) throw new DefinitionError(`${label}: tiene saltos de línea o caracteres que no se ven`);
  if (/ {3}/.test(text)) throw new DefinitionError(`${label}: tiene demasiados espacios seguidos`);
  if (text.length > max) throw new DefinitionError(`${label}: pasa de ${max} caracteres`);
  return text;
}

/** Splits a command as a terminal would, without doing anything else a shell does. */
export function parseCommand(text) {
  const line = String(text ?? '').trim();
  if (!line) throw new Error('Escribe el comando');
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
      throw new Error(`El comando no pasa por un shell, así que «${char}» no hace nada ahí. Ponlo en un script y escribe aquí cómo se llama el script.`);
    } else if (char === '\\') part = (part ?? '') + (line[++i] ?? '');
    else part = (part ?? '') + char;
  }
  if (quote) throw new Error('Falta cerrar unas comillas');
  if (part !== null) parts.push(part);
  return parts;
}
