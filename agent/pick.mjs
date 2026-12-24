// The window of macOS to choose the file of a key, on the screen of this Mac. What comes out of here is where the file
// is and what its name says. Nobody opens it.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { DefinitionError } from '../shared/definition.mjs';
import { tilde } from './config.mjs';

/** What can be asked for: how its file ends, and what the window says. */
export const KEY_FILES = {
  google: { ends: 'json', says: 'Choose the JSON key that you downloaded from Google Cloud' },
  apple: { ends: 'p8', says: 'Choose the .p8 key that you downloaded from App Store Connect' },
  signing: { ends: 'properties', says: 'Choose the key.properties of the app' },
};

const SCRIPT = `on run argv
  tell current application to activate
  set begin to item 3 of argv
  if begin is "" then return POSIX path of (choose file with prompt (item 1 of argv) of type {item 2 of argv})
  return POSIX path of (choose file with prompt (item 1 of argv) of type {item 2 of argv} default location (POSIX file begin))
end run`;

/** What somebody picks, or null. `from` is the folder where the window opens. */
export function pickFile({ says, ends, from = null, patience = 110_000 }) {
  if (process.platform !== 'darwin') throw new DefinitionError('This machine has no window to choose it: write where the file is');
  return new Promise((resolve) => execFile('/usr/bin/osascript', ['-e', SCRIPT, says, ends, from ?? ''], { timeout: patience }, (error, stdout) => resolve(error ? null : stdout.replace(/\n$/, '') || null)));
}

/** What goes to the panel of a file that somebody picked: { file, keyId }. */
export function chosenFile(what, picked) {
  const { ends } = KEY_FILES[what];
  // The window only lets files like this be chosen. It is looked at again, because the panel trusts what comes from here.
  if (path.extname(picked).toLowerCase() !== `.${ends}`) throw new DefinitionError(`It has to be a .${ends} file`);
  if (!fs.statSync(picked, { throwIfNoEntry: false })?.isFile()) throw new DefinitionError("That isn't a file");
  return { file: tilde(picked), keyId: what === 'apple' ? /^AuthKey_([A-Z0-9]{8,14})\.p8$/.exec(path.basename(picked))?.[1] ?? null : null };
}
