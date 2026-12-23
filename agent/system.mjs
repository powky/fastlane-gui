// This Mac, as one more app of the panel: its actions install the programs that are missing. That way an installation
// waits its turn, shows its output and stays in the history like everything else, and the panel can only ask for what
// is in this list. Accepting the licenses of the Android SDK isn't: that is done in a terminal of this Mac, by whoever
// reads them.

import path from 'node:path';

import { checkDefinition } from '../shared/definition.mjs';
import { tilde } from './config.mjs';
import { canInstall, TOOLS } from './tools.mjs';

export const SYSTEM = 'this-mac';
const COMMAND = path.join(import.meta.dirname, '../bin/fastlane-gui');

export function systemApp(base) {
  const doctor = [process.execPath, COMMAND, 'doctor', '--fix', '--yes'];
  return checkDefinition({
    id: SYSTEM, name: 'This Mac', folder: tilde(base), system: true,
    actions: [
      { id: 'install-missing', group: 'other', label: 'Install what is missing', description: 'Every program that your apps need and is not on this Mac.', where: 'mac', command: doctor },
      ...Object.keys(TOOLS).filter(canInstall).map((id) => ({ id: `install-${id}`, group: 'other', label: `Install ${TOOLS[id].label}`, description: TOOLS[id].what, where: 'mac', command: [...doctor, '--only', id] })),
    ],
  });
}
