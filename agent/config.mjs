// Where the Mac's side keeps its things, and how it reaches the panel. install.sh writes ~/.fastlane-gui/config.json.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME = os.homedir();
export const BASE = process.env.FASTLANE_GUI_HOME || path.join(HOME, '.fastlane-gui');

const DEFAULTS = {
  port: 4970,
  /** user@host of the machine with the panel. Without it, the panel is on this same Mac. */
  server: null,
  /** user@host to go through when the server can't be reached directly, and the name its key has in known_hosts. */
  jump: null,
  jumpAlias: null,
  /** The file where the panel answers on the server. install.sh finds it out. */
  serverSocket: null,
  /** A command that opens the way to the server when there isn't one: turning a VPN on, for instance. */
  reconnect: null,
  /** Where «Agregar app» looks for projects. */
  projects: ['~/dev'],
  /** A job queue of your own for the heavy work. See «Tu propia cola» in the README. */
  queue: null,
};

export function readConfig() {
  let own;
  try {
    own = JSON.parse(fs.readFileSync(path.join(BASE, 'config.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`falta ${tilde(path.join(BASE, 'config.json'))}: corre install.sh en la carpeta de fastlane-gui`);
    throw new Error(`${tilde(path.join(BASE, 'config.json'))} no se entiende: ${error.message}`);
  }
  const config = { ...DEFAULTS, ...own };
  config.socket = path.join(BASE, 'panel.sock');
  config.tunnel ??= Boolean(config.server);
  return config;
}

export const expand = (file) => file.replace(/^~(?=\/|$)/, HOME);
export const tilde = (file) => (file === HOME || file.startsWith(`${HOME}/`) ? `~${file.slice(HOME.length)}` : file);

/** Writes a file whole or not at all. */
export function writeFile(file, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const partial = `${file}.${randomBytes(4).toString('hex')}`;
  fs.writeFileSync(partial, data, { mode });
  fs.renameSync(partial, file);
}

/**
 * The variables of a terminal of yours (PATH, JAVA_HOME, ANDROID_HOME…), which something started by macOS doesn't get.
 * They go to the actions and nowhere else.
 */
export function terminalEnv() {
  if (process.platform !== 'darwin') return { ...process.env };
  const mark = randomBytes(8).toString('hex');
  const shell = process.env.SHELL || '/bin/zsh';
  const out = spawnSync(shell, ['-ilc', `printf %s ${mark}; /usr/bin/env -0; printf %s ${mark}`], {
    timeout: 15_000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, TERM: 'dumb' },
  }).stdout?.toString('utf8');
  const body = out?.split(mark)[1];
  if (!body) return { ...process.env, PATH: ['/opt/homebrew/bin', '/opt/homebrew/sbin', path.join(HOME, '.local/bin'), process.env.PATH].join(':') };
  const env = {};
  for (const pair of body.split('\0')) {
    const at = pair.indexOf('=');
    if (at > 0) env[pair.slice(0, at)] = pair.slice(at + 1);
  }
  for (const name of ['PWD', 'OLDPWD', 'SHLVL', '_', 'TERM']) delete env[name];
  return env;
}
