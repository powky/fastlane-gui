// Where the Mac's side keeps its things, and how it reaches the panel. install.sh writes ~/.fastlane-gui/config.json.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { pickLanguage } from '../shared/i18n.mjs';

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
  /** Where projects are looked for. */
  projects: ['~/dev'],
  /** 'en' or 'es': what this Mac says, in the terminal, in its questions and in the output of the runs. */
  language: null,
  /** The folder of the repository this was installed from, for `fastlane-gui update`. */
  source: null,
  /** A job queue of your own for the heavy work. See docs/reference.md. */
  queue: null,
  /** The AI that writes the notes of a version: the id of one of writer.mjs, 'own' for the command below, or 'none'. */
  ai: null,
  /** A command of yours that reads the request from its input and writes the text: ['my-ai', '--fast']. */
  aiCommand: null,
  /** Without a page, a port or a service: only the command, which starts what it needs (cli/background.mjs). */
  headless: false,
};

/** Where a panel that lives on this same machine keeps its database and its files. */
export const PANEL_DATA = process.env.FASTLANE_GUI_DATA || (process.platform === 'darwin' || process.env.FASTLANE_GUI_HOME ? path.join(BASE, 'panel') : path.join(HOME, '.local/share/fastlane-gui'));

export function readConfig() {
  let own;
  try {
    own = JSON.parse(fs.readFileSync(path.join(BASE, 'config.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`${tilde(path.join(BASE, 'config.json'))} is missing: run install.sh in the fastlane-gui folder`);
    throw new Error(`${tilde(path.join(BASE, 'config.json'))} can't be read: ${error.message}`);
  }
  const config = { ...DEFAULTS, ...own };
  config.socket = path.join(BASE, 'panel.sock');
  config.tunnel ??= Boolean(config.server);
  config.language ??= systemLanguage();
  return config;
}

/** The language of this machine: what macOS shows its menus in, or what the terminal says. */
export function systemLanguage() {
  const apple = process.platform === 'darwin' ? spawnSync('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8' }).stdout ?? '' : '';
  return pickLanguage([...[...apple.matchAll(/"?([a-z]{2,3}(?:-[\w-]+)?)"?,?\n/g)].map(([, one]) => one), process.env.LC_ALL, process.env.LC_MESSAGES, process.env.LANG].filter(Boolean));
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
