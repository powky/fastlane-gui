// What the commands share: the configuration of this machine, the way to the panel, and its apps and runs by name.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { setLanguage, setMachine, t } from '../shared/i18n.mjs';
import { Client } from '../agent/client.mjs';
import { BASE, readConfig, systemLanguage, writeFile } from '../agent/config.mjs';
import * as service from './service.mjs';
import { fail, wait, yellow } from './text.mjs';

export let config = null;
/** Why the configuration can't be read, for the commands that need it. */
export let broken = null;
try {
  config = readConfig();
} catch (error) {
  broken = error;
}
setLanguage(config?.language ?? systemLanguage());
setMachine(process.platform);
service.use(config);

export const client = config && new Client(config);

/** Where something is in the page, or null when there is no page. */
export const link = (route = '') => (config?.headless ? null : `http://fastlane.localhost:${config?.port ?? 4970}${route}`);

/** Changes the configuration of this machine, and the agent starts again with it, unless it is nothing to it. */
export function saveConfig(changes, { restart = true } = {}) {
  const file = path.join(BASE, 'config.json');
  writeFile(file, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...changes }, null, 2)}\n`);
  Object.assign(config, changes);
  if (restart && service.isInstalled() && service.running()) service.restart();
}

const reaches = () => client.get('/api/session', { timeout: 4000 }).then((answer) => answer.ok, (error) => (error.status ? Promise.reject(error) : null));

/** Makes sure the panel answers: starts the agent if it wasn't, and opens the way to the server if you said how. */
export async function reach() {
  if (broken) fail(broken.message, 2);
  let answer = await reaches();
  if (answer === null) {
    if (service.isInstalled() && !service.running()) {
      // Without the page this is how it always starts: there is nothing to tell.
      if (!config.headless) console.error(t("The agent wasn't running; starting it."));
      service.start();
    }
    if (config.reconnect) {
      const [program, ...rest] = config.reconnect;
      const opened = spawnSync(program, rest, { encoding: 'utf8' });
      if (opened.error || opened.status !== 0) fail(`Can't reach the server: ${(opened.stdout || opened.stderr || opened.error?.message || '').trim()}`, 75);
    }
    for (const ends = Date.now() + 30_000; answer === null && Date.now() < ends; ) {
      await wait(250);
      answer = await reaches();
    }
  }
  if (answer === null) fail("The panel doesn't answer. Look at: fastlane-gui agent logs", 75);
  if (!answer) fail("The panel doesn't know this Mac: run install.sh again in the fastlane-gui folder", 75);
}

// ── apps and runs ────────────────────────────────────────────────────────────

export let apps = new Map();

export async function loadState() {
  const state = await client.get('/api/state');
  apps = new Map(state.apps.map((app) => [app.id, app]));
  return state;
}

/** The apps of the person, without the one that installs programs. */
export const listed = () => [...apps.values()].filter((app) => !app.system);
export const nameOf = (id) => t(apps.get(id)?.name ?? id);

export function theApp(id) {
  const app = apps.get(id) ?? listed().find((a) => a.name.toLowerCase() === String(id).toLowerCase());
  const all = listed().map((a) => a.id).join(', ') || t('none');
  if (!app) fail(id ? `There is no app “${id}”. There are: ${all}` : `Which app? ${all}`, 2);
  return app;
}

/** The id of a run, or the last one of all when it isn't given. `first` says which one is meant then. */
export async function theRun(id, first = (state) => state.active.find((one) => one.status === 'running') ?? state.active.at(-1) ?? state.recent[0]) {
  if (!id || id === 'last') {
    const run = first(await loadState());
    if (!run) fail('There are no jobs yet', 2);
    return run;
  }
  const { run } = await client.get(`/api/runs/${encodeURIComponent(id)}`).catch((error) => fail(error.status === 404 || error.status === 405 ? `Job ${id} doesn't exist` : error.message, 2));
  return run;
}

/** Something that the machine may have to allow: while it waits, it says so. */
export async function change(work) {
  const hint = setTimeout(() => console.error(yellow(t('Waiting for a yes on this machine: on its screen, or in another terminal with fastlane-gui allow'))), 2500);
  try {
    return await work();
  } finally {
    clearTimeout(hint);
  }
}
/** What `change` may take: a person has two minutes to answer. */
export const PATIENT = { timeout: 130_000 };
