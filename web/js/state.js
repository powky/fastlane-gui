// What the page knows: the apps, what is running and the latest history, kept up to date by the panel's events.

import { isActive } from '../shared/format.mjs';
import { setMachine } from '../shared/i18n.mjs';
import { api, follow } from './api.js';
import { receive } from './log.js';

export const S = { ready: false, online: true, agent: { online: false }, apps: [], mac: null, accounts: [], ai: { chosen: null, label: null, there: [] }, active: [], recent: [], hasPassword: true, reach: { lan: false, addresses: [] } };

/** This Mac travels as one more app, with the programs it has and the actions that install them. It isn't in the list. */
const sort = (apps) => Object.assign(S, { apps: apps.filter((app) => !app.system), mac: apps.find((app) => app.system) ?? null });

/** From where each job was opened: { app, href }. The ones that install a program have no app of their own to go back to. */
export const launchedFrom = new Map();

const listeners = new Set();
export function listen(work) {
  listeners.add(work);
  return () => listeners.delete(work);
}
const tell = (change) => {
  for (const work of [...listeners]) work(change);
};

export const appOf = (id) => S.apps.find((app) => app.id === id) ?? (S.mac?.id === id ? S.mac : null);
/** What the panel answers and what it tells everybody travel apart: this waits, a little, until the page knows it too. */
export async function arrives(check) {
  for (let i = 0; i < 40 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
}
export const findRun = (id) => S.active.find((run) => run.id === id) ?? S.recent.find((run) => run.id === id) ?? null;

async function load() {
  const state = await api.get('/api/state');
  Object.assign(S, state, { ready: true, online: true, skew: state.now - Date.now() });
  setMachine(state.agent.platform);
  sort(state.apps);
  tell({ type: 'all' });
}

/** Puts a run where it goes and returns how it was before. */
export function keepRun(run) {
  const before = findRun(run.id);
  S.active = S.active.filter((r) => r.id !== run.id);
  S.recent = S.recent.filter((r) => r.id !== run.id);
  if (isActive(run)) S.active = [...S.active, run].sort((a, b) => a.requestedAt - b.requestedAt);
  else S.recent = [run, ...S.recent].sort((a, b) => (a.id < b.id ? 1 : -1)).slice(0, 60);
  return before;
}

function onMessage(message) {
  if (message.type === 'out') receive(message);
  else if (message.type === 'phases') {
    const run = S.active.find((r) => r.id === message.id);
    if (!run) return;
    run.phases = message.phases;
    run.note = message.note;
    run.startedAt = message.startedAt;
    tell({ type: 'phases', run });
  } else if (message.type === 'run') {
    const before = keepRun(message.run);
    tell({ type: 'run', run: message.run, before });
  } else if (message.type === 'app') {
    sort([...S.apps, ...(S.mac ? [S.mac] : [])].map((app) => (app.id === message.app.id ? message.app : app)));
    tell({ type: 'apps' });
  } else if (message.type === 'apps') {
    sort(message.apps);
    tell({ type: 'apps' });
  } else if (message.type === 'accounts') {
    S.accounts = message.accounts;
    tell({ type: 'accounts' });
  } else if (message.type === 'ai') {
    S.ai = message.ai;
    tell({ type: 'ai' });
  } else if (message.type === 'agent') {
    S.agent = message.agent;
    tell({ type: 'agent' });
  } else if (message.type === 'door') {
    Object.assign(S, { hasPassword: message.hasPassword, reach: message.reach });
    tell({ type: 'door' });
  }
}

export function connect() {
  return follow({
    onOpen: load,
    onMessage,
    onLost: () => {
      if (!S.online) return;
      S.online = false;
      tell({ type: 'agent' });
    },
  });
}
