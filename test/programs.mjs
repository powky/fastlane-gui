// Stand-ins for the programs that a build needs: each one is there and says a version, and that is all. The machine where
// the tests run may not have them, and without them nothing ready-made starts (shared/lacks.mjs).

import fs from 'node:fs';
import path from 'node:path';

/** Leaves them in a folder and returns the environment that finds them, after the ones that this machine already has. */
export function programsIn(folder, names = ['fastlane', 'flutter', 'node', 'npm', 'pod']) {
  const write = (file, text, mode) => {
    const target = path.join(folder, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text, { mode });
  };
  for (const name of names) write(`bin/${name}`, '#!/bin/sh\necho 9.9.9\n', 0o755);
  write('java/release', 'JAVA_VERSION="17.0.14"\n');
  write('java/bin/javac', '#!/bin/sh\n', 0o755);
  write('sdk/platforms/android-36/x', '');
  write('sdk/licenses/android-sdk-license', 'x');
  return { ...process.env, PATH: `${process.env.PATH}:${path.join(folder, 'bin')}`, JAVA_HOME: path.join(folder, 'java'), ANDROID_HOME: path.join(folder, 'sdk') };
}
