// Before regenerating android/ or ios/, the lane copies apart what is yours in there, like the key that signs the app,
// and puts it back at the end (with_yours_safe, in the Fastfile). If it was cut in the middle, this finishes it.

import fs from 'node:fs';
import path from 'node:path';

import { readText } from './files.mjs';

/** Whole or not at all: after a power cut, half a key would pass for a good one. A link stays a link. */
function copyWhole(from, to) {
  const partial = `${to}.part`;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.rmSync(partial, { force: true });
  if (fs.lstatSync(from).isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), partial);
  else {
    fs.copyFileSync(from, partial);
    const file = fs.openSync(partial, 'r');
    fs.fsyncSync(file);
    fs.closeSync(file);
  }
  fs.renameSync(partial, to);
}

/** Puts back what was left halfway, without writing over anything but an empty file. Returns the folders with news. */
export function putBack(base) {
  const root = path.join(base, 'rescued');
  const done = [];
  for (const name of fs.existsSync(root) ? fs.readdirSync(root) : []) {
    const safe = path.join(root, name);
    try {
      const { folder, names } = JSON.parse(readText(path.join(safe, 'place.json')));
      for (const file of names) {
        const target = path.join(folder, path.normalize(`/${file}`));
        const there = fs.lstatSync(target, { throwIfNoEntry: false });
        if (there && !(there.isFile() && there.size === 0)) continue;
        copyWhole(path.join(safe, 'files', file), target);
        if (!done.includes(folder)) done.push(folder);
      }
      fs.rmSync(safe, { recursive: true, force: true });
    } catch {
      /* it stays where it is, to try again */
    }
  }
  return done;
}
