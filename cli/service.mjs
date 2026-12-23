// The programs that stay running: the agent, and the panel when it lives on this same machine. macOS keeps them with
// launchd, and Linux with systemd.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { BASE, HOME } from '../agent/config.mjs';

const MAC = process.platform === 'darwin';
export const AGENT = MAC ? 'fastlane-gui.agent' : 'fastlane-gui-agent';

const call = (program, ...args) => spawnSync(program, args, { encoding: 'utf8' });
const domain = () => `gui/${process.getuid()}`;
const plist = path.join(HOME, 'Library/LaunchAgents', `${AGENT}.plist`);
const unit = path.join(HOME, '.config/systemd/user', `${AGENT}.service`);

export const isInstalled = () => fs.existsSync(MAC ? plist : unit);

/** The process of the agent, or null when it isn't running. */
export function running() {
  if (MAC) {
    const out = call('launchctl', 'print', `${domain()}/${AGENT}`).stdout ?? '';
    return /state = running/.test(out) ? /\bpid = (\d+)/.exec(out)?.[1] ?? null : null;
  }
  const pid = call('systemctl', '--user', 'show', '-p', 'MainPID', '--value', AGENT).stdout?.trim();
  return pid && pid !== '0' ? pid : null;
}

export function start() {
  if (!MAC) return call('systemctl', '--user', 'start', AGENT).status === 0;
  if (call('launchctl', 'bootstrap', domain(), plist).status === 0) return true;
  return call('launchctl', 'kickstart', `${domain()}/${AGENT}`).status === 0;
}

export const stop = () => (MAC ? call('launchctl', 'bootout', `${domain()}/${AGENT}`) : call('systemctl', '--user', 'stop', AGENT));

export function restart() {
  if (!MAC) return call('systemctl', '--user', 'restart', AGENT).status === 0;
  return call('launchctl', 'kickstart', '-k', `${domain()}/${AGENT}`).status === 0 || start();
}

/** The last lines it wrote, or null. */
export function logs(lines = 60) {
  if (!MAC) return call('journalctl', '--user', '-u', AGENT, '-n', String(lines), '--no-pager', '-o', 'cat').stdout?.trimEnd() || null;
  const file = path.join(BASE, 'agent.log');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trimEnd().split('\n').slice(-lines).join('\n') : null;
}
