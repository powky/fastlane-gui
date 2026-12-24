// The program that stays running on this machine: the agent. macOS keeps it with launchd and Linux with systemd. Without
// the page there is no service: background.mjs does it all, and it runs only while it is needed.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { BASE, HOME } from '../agent/config.mjs';
import { readText } from '../agent/files.mjs';

const MAC = process.platform === 'darwin';
export const AGENT = MAC ? 'fastlane-gui.agent' : 'fastlane-gui-agent';
const BACKGROUND = path.join(import.meta.dirname, 'background.mjs');
/** Who it is, while it runs. */
export const PID_FILE = path.join(BASE, 'background.pid');

let headless = false;
export const use = (config) => (headless = Boolean(config?.headless));

const call = (program, ...args) => spawnSync(program, args, { encoding: 'utf8' });
const domain = () => `gui/${process.getuid()}`;
const plist = path.join(HOME, 'Library/LaunchAgents', `${AGENT}.plist`);
const unit = path.join(HOME, '.config/systemd/user', `${AGENT}.service`);

/** The service goes with the usual folder. With another one, like the ones of the tests, it is somebody else's. */
const ours = BASE === path.join(HOME, '.fastlane-gui');

export const isInstalled = () => headless || (ours && fs.existsSync(MAC ? plist : unit));

/** The process of background.mjs, or null. After a restart its number can be of somebody else: its command says it. */
export function background() {
  const pid = readText(PID_FILE)?.trim() ?? '';
  if (!/^\d+$/.test(pid)) return null;
  const command = MAC ? call('ps', '-o', 'command=', '-p', pid).stdout : readCommand(pid);
  return command?.includes(BACKGROUND) ? pid : null;
}

function readCommand(pid) {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8');
  } catch {
    return null;
  }
}

/** The process of the agent, or null when it isn't running. */
export function running() {
  if (headless) return background();
  if (!ours) return null;
  if (MAC) {
    const out = call('launchctl', 'print', `${domain()}/${AGENT}`).stdout ?? '';
    return /state = running/.test(out) ? /\bpid = (\d+)/.exec(out)?.[1] ?? null : null;
  }
  const pid = call('systemctl', '--user', 'show', '-p', 'MainPID', '--value', AGENT).stdout?.trim();
  return pid && pid !== '0' ? pid : null;
}

export function start() {
  if (headless) return spawnSync(process.execPath, [BACKGROUND, 'start'], { stdio: 'ignore' }).status === 0;
  if (!ours) return false;
  if (!MAC) return call('systemctl', '--user', 'start', AGENT).status === 0;
  if (call('launchctl', 'bootstrap', domain(), plist).status === 0) return true;
  return call('launchctl', 'kickstart', `${domain()}/${AGENT}`).status === 0;
}

export function stop() {
  if (!headless && !ours) return;
  if (!headless) return MAC ? call('launchctl', 'bootout', `${domain()}/${AGENT}`) : call('systemctl', '--user', 'stop', AGENT);
  const pid = background();
  if (!pid) return;
  process.kill(Number(pid), 'SIGTERM');
  const still = new Int32Array(new SharedArrayBuffer(4));
  for (const ends = Date.now() + 10_000; background() && Date.now() < ends; ) Atomics.wait(still, 0, 0, 100);
}

export function restart() {
  if (headless) {
    stop();
    return start();
  }
  if (!ours) return false;
  if (!MAC) return call('systemctl', '--user', 'restart', AGENT).status === 0;
  return call('launchctl', 'kickstart', '-k', `${domain()}/${AGENT}`).status === 0 || start();
}

/** The last lines it wrote, or null. */
export function logs(lines = 60) {
  if (!MAC && !headless) return call('journalctl', '--user', '-u', AGENT, '-n', String(lines), '--no-pager', '-o', 'cat').stdout?.trimEnd() || null;
  return readText(path.join(BASE, 'agent.log'))?.trimEnd().split('\n').slice(-lines).join('\n') || null;
}
