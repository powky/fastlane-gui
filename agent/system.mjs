// This Mac, as one more app of the panel: its actions install the programs that are missing, and make room. That way it
// waits its turn, shows its output and stays in the history like everything else, and the panel can only ask for what
// is in this list. Accepting the licenses of the Android SDK isn't: that is done in a terminal of this Mac, by whoever
// reads them.

import path from 'node:path';

import { checkDefinition } from '../shared/definition.mjs';
import { tilde } from './config.mjs';
import { canInstall, installSteps, TOOLS } from './tools.mjs';

export const SYSTEM = 'this-mac';
const COMMAND = path.join(import.meta.dirname, '../bin/fastlane-gui');

/** The ones that weigh gigabytes, or bring others along. */
const BIG = new Set(['flutter', 'android-sdk', 'java']);

/** What installing one does, to read it before saying yes. */
function warningOf(id) {
  const [first] = installSteps(id, { known: { tools: { brew: { path: 'brew' } } } }) ?? [];
  const command = first?.argv.join(' ');
  return command && (BIG.has(id) ? `Homebrew installs it on your Mac, and it is big: it can take several minutes. It runs: ${command}` : `Homebrew installs it on your Mac. It runs: ${command}`);
}

export function systemApp(base) {
  const doctor = [process.execPath, COMMAND, 'doctor', '--fix', '--yes'];
  return checkDefinition({
    id: SYSTEM, name: 'This Mac', folder: tilde(base), system: true,
    actions: [
      { id: 'install-missing', group: 'other', label: 'Install what is missing', description: 'Every program that your apps need and is not on this Mac.', confirm: 'Homebrew installs them on your Mac, one after another. Several can take many minutes.', where: 'mac', command: doctor },
      {
        id: 'free-space', group: 'other', label: 'Delete the copies of other branches', description: 'They are made to build a branch without touching your folder, and can weigh gigabytes.',
        confirm: 'The copies of other branches are deleted. Your folders are not touched, and the next build of another branch takes longer, because its copy is made again.', where: 'mac', command: [process.execPath, COMMAND, 'clean'],
      },
      ...Object.keys(TOOLS).filter(canInstall).map((id) => ({ id: `install-${id}`, group: 'other', label: `Install ${TOOLS[id].label}`, description: TOOLS[id].what, confirm: warningOf(id), where: 'mac', command: [...doctor, '--only', id] })),
    ],
  });
}
