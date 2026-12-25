// What stays running for the way in from outside, on the machine where the panel lives: a service of its user, or a container
// where that is better. Each one has a name of its own, which is how it is found to take it down.

import fs from 'node:fs';
import path from 'node:path';

const template = (kind) => fs.readFileSync(path.join(import.meta.dirname, `../server/way-in.${kind}.template`), 'utf8');
/** «fastlane-gui-tunnel» is «fastlane-gui.tunnel» for launchd. */
const labelOf = (name) => name.replace('fastlane-gui-', 'fastlane-gui.');
const domain = () => `gui/${process.getuid()}`;
const plistOf = (there, name) => `${there.about().home}/Library/LaunchAgents/${labelOf(name)}.plist`;
const unitOf = (there, name) => `${there.about().home}/.config/systemd/user/${name}.service`;
const logOf = (there, name) => `${there.about().home}/.fastlane-gui/${name.replace('fastlane-gui-', '')}.log`;

export const hasServices = (there) => there.about().mac || there.run(['systemctl', '--user', 'show-environment']).ok;
export const hasDocker = (there) => there.run(['docker', 'info']).ok;
/** Who it runs as in a container: the one of that machine, whose files it uses. */
export const userOf = (there) => there.run(['sh', '-c', 'echo "$(id -u):$(id -g)"']).out;

/** Leaves a program running with that name, now and each time that the machine starts. */
export function keepUp(there, name, argv) {
  if (!there.about().mac) {
    there.write(unitOf(there, name), template('service').replace('__COMMAND__', argv.join(' ')));
    return ['daemon-reload', 'enable', 'restart'].every((verb) => there.run(['systemctl', '--user', verb, ...(verb === 'daemon-reload' ? [] : [name])]).ok);
  }
  const [label, plist] = [labelOf(name), plistOf(there, name)];
  there.write(plist, template('plist').replace('__LABEL__', label).replaceAll('__LOG__', logOf(there, name)).replace('__ARGUMENTS__', argv.map((one) => `    <string>${one}</string>`).join('\n')));
  there.run(['launchctl', 'bootout', `${domain()}/${label}`]);
  // The one of before takes a moment to go away.
  for (let i = 0; i < 5; i++) if (there.run(['sh', '-c', '[ "$3" = 0 ] || sleep 1; launchctl bootstrap "$1" "$2"', 'sh', domain(), plist, String(i)]).ok) return true;
  return false;
}

/** Takes it out, and says whether it is really gone. */
export function takeOut(there, name, { docker = false } = {}) {
  if (docker) {
    there.run(['docker', 'rm', '-f', name]);
    const { ok, out } = there.run(['docker', 'ps', '-aq', '--filter', `name=^/${name}$`]);
    return ok && !out;
  }
  if (there.about().mac) {
    there.run(['launchctl', 'bootout', `${domain()}/${labelOf(name)}`]);
    there.run(['rm', '-f', plistOf(there, name)]);
    return !there.run(['launchctl', 'print', `${domain()}/${labelOf(name)}`]).ok;
  }
  there.run(['systemctl', '--user', 'disable', '--now', name]);
  there.run(['rm', '-f', unitOf(there, name)]);
  return there.run(['systemctl', '--user', 'show', '--property=ActiveState', name]).out !== 'ActiveState=active';
}

/** The same by hand, for when it couldn't. */
export const byHand = (name, { docker = false, mac = false } = {}) => (docker ? `docker rm -f ${name}` : mac ? `launchctl bootout ${domain()}/${labelOf(name)}` : `systemctl --user disable --now ${name}`);

/** The last lines that it wrote. */
export function saidBy(there, name, { docker = false, lines = 200 } = {}) {
  if (docker) return there.run(['docker', 'logs', '--tail', String(lines), name]).said;
  return there.run(there.about().mac ? ['tail', '-n', String(lines), logOf(there, name)] : ['journalctl', '--user', '-u', name, '-n', String(lines), '--no-pager', '-o', 'cat']).said;
}
/** Where a person reads them. */
export const whereItSays = (there, name, { docker = false } = {}) => (docker ? `docker logs ${name}` : there.about().mac ? logOf(there, name).replace(there.about().home, '~') : `journalctl --user -u ${name}`);
