// The panel from the terminal: launch a release, follow it, and set everything up. For you, for your scripts and for
// agents. It talks to the panel through the agent's tunnel, with the token of this machine.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { ADDONS } from '../shared/addons.mjs';
import { askedWith, bytes, duration, isActive, PLATFORM, STATUS, versionOf, when } from '../shared/format.mjs';
import { language, LANGUAGES, setLanguage, setMachine, t } from '../shared/i18n.mjs';
import { plain } from '../shared/phases.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { Client } from '../agent/client.mjs';
import { BASE, expand, readConfig, systemLanguage, tilde, writeFile } from '../agent/config.mjs';
import { pendingQuestion } from '../agent/confirm.mjs';
import { doctor } from './doctor.mjs';
import { HELP } from './help.mjs';
import * as service from './service.mjs';
import { bold, dim, fail, isPerson, MARK, only, parse, say, wait, yellow, yes } from './text.mjs';

const argv = process.argv.slice(2);
const json = argv.includes('--json');
const args = argv.filter((arg) => arg !== '--json');
const command = args.shift() ?? 'status';

let config = null;
let broken = null;
try {
  config = readConfig();
} catch (error) {
  broken = error;
}
setLanguage(config?.language ?? systemLanguage());
setMachine(process.platform);

if (['help', '--help', '-h'].includes(command) || args.includes('--help')) {
  // The guide for agents, for one that works in the folder of an app and doesn't have this repository in front.
  say(args[0] === 'ai' ? fs.readFileSync(path.join(import.meta.dirname, '../AGENTS.md'), 'utf8') : HELP[language()]);
  process.exit(0);
}

const client = config && new Client(config);

/** Changes the configuration of this machine, and the agent starts again with it. */
function saveConfig(changes) {
  const file = path.join(BASE, 'config.json');
  writeFile(file, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...changes }, null, 2)}\n`);
  Object.assign(config, changes);
  if (service.isInstalled()) service.restart();
}
const page = `http://fastlane.localhost:${config?.port ?? 4970}`;

// ── the way there ────────────────────────────────────────────────────────────

const reaches = () => client.get('/api/session', { timeout: 4000 }).then((answer) => answer.ok, (error) => (error.status ? Promise.reject(error) : null));

/** Makes sure the panel answers: starts the agent if it wasn't, and opens the way to the server if you said how. */
async function reach() {
  if (broken) fail(broken.message, 2);
  let answer = await reaches();
  if (answer === null) {
    if (service.isInstalled() && !service.running()) {
      console.error(t("The agent wasn't running; starting it."));
      service.start();
    }
    if (config.reconnect) {
      const [program, ...rest] = config.reconnect;
      const opened = spawnSync(program, rest, { encoding: 'utf8' });
      if (opened.error || opened.status !== 0) fail(`Can't reach the server: ${(opened.stdout || opened.stderr || opened.error?.message || '').trim()}`, 75);
    }
    for (let i = 0; i < 20 && answer === null; i++) {
      await wait(1500);
      answer = await reaches();
    }
  }
  if (answer === null) fail("The panel doesn't answer. Look at: fastlane-gui agent logs", 75);
  if (!answer) fail("The panel doesn't know this Mac: run install.sh again in the fastlane-gui folder", 75);
}

// ── showing things ───────────────────────────────────────────────────────────

let apps = new Map();
const nameOf = (id) => t(apps.get(id)?.name ?? id);

/** What a run was asked with, in words. */
const inputsOf = (run) => askedWith(apps.get(run.app)?.actions.find((a) => a.id === run.action), run.inputs);

function line(run) {
  const details = [inputsOf(run), versionOf(run)].filter(Boolean).join(', ');
  const took = run.startedAt && run.endedAt ? `, ${duration(run.endedAt - run.startedAt)}` : '';
  return `${MARK[run.status]} ${run.id}  ${nameOf(run.app)}: ${t(run.label)}${details ? ` (${details})` : ''}  ${dim(`${t(STATUS[run.status]).toLowerCase()}, ${t(when(run.startedAt ?? run.requestedAt))}${took}`)}`;
}

async function loadState() {
  const state = await client.get('/api/state');
  apps = new Map(state.apps.map((app) => [app.id, app]));
  return state;
}

const listed = () => [...apps.values()].filter((app) => !app.system);

function theApp(id) {
  const app = apps.get(id) ?? listed().find((a) => a.name.toLowerCase() === String(id).toLowerCase());
  const all = listed().map((a) => a.id).join(', ') || t('none');
  if (!app) fail(id ? `There is no app “${id}”. There are: ${all}` : `Which app? ${all}`, 2);
  return app;
}

/** The id of a run, or the last one of all when it isn't given. */
async function theRun(id) {
  if (!id || id === 'last') {
    const state = await loadState();
    const run = state.active.find((one) => one.status === 'running') ?? state.active.at(-1) ?? state.recent[0];
    if (!run) fail('There are no jobs yet', 2);
    return run;
  }
  const { run } = await client.get(`/api/runs/${encodeURIComponent(id)}`).catch((error) => fail(error.status === 404 || error.status === 405 ? `Job ${id} doesn't exist` : error.message, 2));
  return run;
}

// ── following a run ──────────────────────────────────────────────────────────

async function follow(id, { log = false } = {}) {
  let run = await theRun(id);
  let sent = 0;
  let shown = 0;
  let note = null;
  let queued = false;
  const decoder = new TextDecoder();

  const output = async () => {
    if (!log) return;
    const response = await client.request('GET', `/api/runs/${run.id}/log?from=${sent}`);
    const data = new Uint8Array(await response.arrayBuffer());
    sent += data.length;
    process.stdout.write(decoder.decode(data, { stream: true }));
  };
  const steps = () => {
    if (log || json) return;
    if (run.status === 'queued' && !queued) {
      queued = true;
      say(dim(`  ${t('in the queue…')}`));
    }
    if (run.note && run.note !== note) say(dim(`  ${t(run.note)}`));
    note = run.note;
    const over = run.phases.filter((p) => !['pending', 'active'].includes(p.state)).length;
    for (const phase of run.phases.slice(shown, over)) if (phase.state !== 'skipped') say(`  ${phase.state === 'done' ? MARK.ok : MARK.failed} ${t(phase.label)}`);
    shown = Math.max(shown, over);
  };

  process.on('SIGINT', () => {
    console.error(`\n${t(`Stopped following it, but it goes on. To see it: fastlane-gui follow ${run.id}. To cancel it: fastlane-gui cancel ${run.id}`)}`);
    process.exit(130);
  });

  let lost = 0;
  while (isActive(run) && run.status !== 'waiting') {
    steps();
    await output().catch(() => {});
    await wait(1500);
    try {
      ({ run } = await client.get(`/api/runs/${run.id}`));
      lost = 0;
    } catch (error) {
      if (error.status) throw error;
      if (++lost === 1) console.error(t('Lost the connection to the panel; the job goes on and I am reconnecting…'));
      if (lost > 200) fail(`No connection to the panel. It goes on: fastlane-gui follow ${run.id}`, 75);
    }
  }
  steps();
  await output();
  return report(run);
}

function report(run) {
  if (json) say(JSON.stringify(run, null, 1));
  else if (run.status === 'waiting') say(t(`It reaches everyone, so it waits for your permission in the panel: ${page}/#/run/${run.id}`));
  else {
    const version = versionOf(run);
    const took = run.startedAt && run.endedAt ? ` ${dim(duration(run.endedAt - run.startedAt))}` : '';
    say(`${MARK[run.status]} ${bold(t(STATUS[run.status]))}${took}${version ? `  ${version}` : ''}`);
    if (run.error) say(run.error.split('\n').map((one) => `  ${t(one)}`).join('\n'));
    if (run.status === 'failed') say(dim(t(`All the output: fastlane-gui logs ${run.id} 300`)));
    for (const file of run.artifacts) say(`  ${file.name}, ${bytes(file.size)}`);
  }
  process.exitCode = { ok: 0, waiting: 3, cancelled: 130 }[run.status] ?? 1;
}

/** What a change that the machine has to allow says while it waits. */
async function change(work) {
  const hint = setTimeout(() => console.error(yellow(t('Waiting for a yes on this machine: on its screen, or in another terminal with fastlane-gui allow'))), 2500);
  try {
    return await work();
  } finally {
    clearTimeout(hint);
  }
}

/** The folders where projects are looked for. */
function searchIn(what, folder) {
  if (!['add', 'remove'].includes(what) || !folder) fail('fastlane-gui projects add|remove <folder>', 2);
  const place = tilde(path.resolve(expand(folder)));
  if (what === 'add' && !fs.statSync(expand(place), { throwIfNoEntry: false })?.isDirectory()) fail(`Can't find ${place}`, 2);
  const projects = config.projects.filter((one) => tilde(path.resolve(expand(one))) !== place);
  saveConfig({ projects: what === 'add' ? [...projects, place] : projects });
  say(`${MARK.ok} ${t('Now it looks for projects in')}: ${config.projects.join(', ')}`);
}

// ── commands ─────────────────────────────────────────────────────────────────

const COMMANDS = {
  async status() {
    const state = await loadState();
    if (json) return say(JSON.stringify(state, null, 1));
    say(state.agent.online ? t(`Mac connected (${state.agent.host})`) : t(state.agent.seenAt ? `Mac offline, last seen ${when(state.agent.seenAt)}` : 'Your Mac has never connected'));
    if (state.active.length) say(`\n${bold(t('Running'))}\n${state.active.map((run) => `  ${line(run)}`).join('\n')}`);
    say(`\n${bold(t('Apps'))}`);
    if (!listed().length) say(`  ${t('None yet. Add the first one with: fastlane-gui add ~/dev/my-app')}`);
    for (const app of listed()) {
      const v = app.versions;
      const codes = [v.android != null && `Android ${v.android}`, v.ios != null && `iOS ${v.ios}`].filter(Boolean).join(', ');
      const missing = [...app.keys.filter((k) => !k.ok).map((k) => t(k.label)), ...app.tools.filter((tool) => tool.missing).map((tool) => tool.label)];
      say(`  ${bold(app.id)}  ${v.version ?? ''}${codes ? ` (${codes})` : ''}${missing.length ? `  ${yellow(t(`Missing ${missing.join(', ')}`))}` : ''}${app.problem ? `  ${t(app.problem)}` : ''}`);
    }
    if (state.recent.length) say(`\n${bold(t('Latest'))}\n${state.recent.slice(0, 5).map((run) => `  ${line(run)}`).join('\n')}`);
    say(`\nPanel: ${page}`);
  },

  async open() {
    const { code } = await client.post('/mac/code');
    const address = `${page}/#/enter/${code}`;
    if (process.platform !== 'darwin') {
      if (!isPerson()) fail('This opens a session: run it in a terminal of yours', 2);
      return say(`${t('Open this address in the next 2 minutes, from this machine:')}\n${address}`);
    }
    // Not as an argument of `open`: every account of this Mac can see those, and the code opens a session.
    const { status } = spawnSync('/usr/bin/osascript', ['-'], { input: `open location "${address}"` });
    if (status !== 0) fail("Couldn't open the browser");
    say(t(`Open: ${page}`));
  },

  async actions([id]) {
    await loadState();
    const app = theApp(id);
    if (json) return say(JSON.stringify(app.actions, null, 1));
    for (const action of app.actions) {
      if (action.hidden) continue;
      const missing = app.keys.filter((k) => action.keys.includes(k.id) && !k.ok).map((k) => t(k.label));
      const tags = [
        action.platform && t(PLATFORM[action.platform]), action.audience && t({ testers: 'reaches testers', everyone: 'reaches everyone: asks for your permission in the panel' }[action.audience]), action.estimateMs && `~${duration(action.estimateMs)}`,
        missing.length && t(`Missing ${missing.join(', ')}`),
      ].filter(Boolean);
      say(`${bold(action.id)}  ${t(action.label)}${tags.length ? dim(`  (${tags.join('; ')})`) : ''}`);
      if (action.description) say(`    ${t(action.description)}`);
      for (const input of action.inputs) {
        if (input.type === 'branch') say(`    --branch ${dim(t(`one of ${input.options.length}: fastlane-gui branches ${app.id}`))}`);
        else if (input.type === 'choice') say(`    --${input.id} ${input.options.map((o) => o.value || '""').join('|')} ${dim(t(`(default ${input.default || '""'})`))}`);
        else say(`    --${input.id} "${t(input.label)}"${input.required ? '' : dim(` (${t('optional')})`)}`);
      }
    }
  },

  async run(rest) {
    const { words, options } = parse(rest, ['detach', 'log']);
    const { detach, log, ...inputs } = options;
    await loadState();
    const app = theApp(words[0]);
    const action = app.actions.find((a) => a.id === words[1]);
    // Without its value, or with an empty variable of a script, --branch would build the folder as it is: just what it
    // was there to avoid.
    for (const [name, value] of Object.entries(inputs)) if ((value === true && action?.inputs.find((one) => one.id === name)?.type !== 'text') || (name === 'branch' && !value)) fail(`--${name} needs a value`, 2);
    if (!action) fail(`${app.name} doesn't have “${words[1] ?? ''}”. It has: ${app.actions.filter((a) => !a.hidden).map((a) => a.id).join(', ')}`, 2);
    if (words.length > 2) fail(`“${words[2]}” is not needed. Inputs go as options: fastlane-gui actions ${app.id}`, 2);
    let run;
    try {
      ({ run } = await client.post('/api/runs', { app: app.id, action: action.id, inputs: Object.fromEntries(Object.entries(inputs).map(([name, value]) => [name, value === true ? '' : value])) }));
    } catch (error) {
      if (error.body?.run) console.error(t(`To follow it: fastlane-gui follow ${error.body.run}`));
      fail(error.message, error.status === 400 ? 2 : 1);
    }
    if (detach) {
      say(json ? JSON.stringify(run, null, 1) : `${run.id}  ${page}/#/run/${run.id}`);
      if (run.status === 'waiting') process.exitCode = 3;
      return;
    }
    if (!json) say(`${bold(nameOf(app.id))}: ${t(run.label)}${inputsOf(run) ? ` (${inputsOf(run)})` : ''}  ${dim(run.id)}\n${dim(`${page}/#/run/${run.id}`)}`);
    return follow(run.id, { log: Boolean(log) });
  },

  async follow(rest) {
    const { words, options } = parse(rest, ['log']);
    await loadState();
    return follow(words[0], { log: Boolean(options.log) });
  },

  async logs([id, lines = '80']) {
    const run = await theRun(id);
    const text = await (await client.request('GET', `/api/runs/${run.id}/log`)).text();
    const all = (process.stdout.isTTY ? text : plain(text)).replace(/\n$/, '').split('\n');
    say(all.slice(-Math.max(1, Number(lines) || 80)).join('\n'));
  },

  async history([id]) {
    await loadState();
    const { runs } = await client.get(`/api/runs?limit=20${id ? `&app=${theApp(id).id}` : ''}`);
    if (json) return say(JSON.stringify(runs, null, 1));
    say(runs.length ? runs.map(line).join('\n') : t('Nothing yet'));
  },

  async files([id, folder = '.']) {
    const run = await theRun(id);
    const ready = run.artifacts.filter((file) => file.state === 'ready');
    if (!ready.length) fail(`${run.id} has no files kept`);
    fs.mkdirSync(expand(folder), { recursive: true });
    for (const file of ready) {
      // The name comes from the panel and becomes a path here.
      if (!/^[\w()+ -][\w.()+ -]*$/.test(file.name)) fail(`Not downloading “${file.name}”: that name isn't valid`);
      const { url } = await client.post(`/api/runs/${run.id}/files/${encodeURIComponent(file.name)}`);
      const target = path.join(expand(folder), file.name);
      if (fs.existsSync(target)) fail(`${tilde(path.resolve(target))} already exists; I won't overwrite it`);
      const response = await client.request('GET', url, { timeout: 30 * 60e3 });
      fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()));
      say(`${tilde(path.resolve(target))}, ${bytes(file.size)}`);
    }
  },

  async cancel([id]) {
    if (!id) fail('Which one? fastlane-gui cancel <id>', 2);
    const { run } = await client.post(`/api/runs/${encodeURIComponent(id)}/cancel`).catch((error) => fail(error.message));
    say(t(run.status === 'cancelled' ? 'Cancelled' : 'Cancelling…'));
  },

  // ── setting up ─────────────────────────────────────────────────────────────

  async projects([what, folder]) {
    if (what) return searchIn(what, folder);
    const { projects } = await client.get('/api/projects', { timeout: 40_000 });
    if (json) return say(JSON.stringify(projects, null, 1));
    for (const project of projects) say(`${bold(project.name)}  ${project.kind}  ${project.folder}  ${dim(project.added ? t(`already there (${project.added})`) : project.platforms.join(' + '))}`);
    say(dim(`\n${t('To add one: fastlane-gui add <folder>')}`));
  },

  async add(rest) {
    const { words, options } = parse(rest);
    only(options, ['name', 'actions', 'android', 'ios', 'google', 'apple', 'signing'], 'add');
    if (!words[0]) fail('Which folder? fastlane-gui add ~/dev/my-app', 2);
    const folder = tilde(path.resolve(expand(words[0])));
    const { project } = await change(() => client.post('/api/projects/inspect', { folder }, { timeout: 130_000 }));
    if (project.added) fail(`That app is already in the panel: ${project.added}`);
    if (!project.kind || project.kind === 'fastlane') fail("I don't recognize this kind of project. Add it from the panel, with its own commands", 2);
    const possible = Object.entries(RECIPES).filter(([, recipe]) => project.platforms.includes(recipe.platform)).map(([id]) => id);
    // Without saying which, the ones that need no key: the app is there from the start, and the rest can wait.
    const recipes = options.actions ? String(options.actions).split(',') : possible.filter((id) => !RECIPES[id].needs.length || (options.signing && id === 'android-build'));
    for (const id of recipes) if (!possible.includes(id)) fail(`“${id}” doesn't go with this project. It can have: ${possible.join(', ')}`, 2);
    const packages = { ...project.packages, ...(options.android ? { android: options.android } : {}), ...(options.ios ? { ios: options.ios } : {}) };
    const { accounts } = await loadState();
    const account = (type) => options[type] ?? accounts.filter((one) => one.type === type)[0]?.id ?? null;
    let signing = options.signing && options.signing !== 'new' ? tilde(path.resolve(expand(options.signing))) : project.setup.signing ?? null;
    if (options.signing === 'new') ({ path: signing } = await client.post('/api/signing', { name: options.name ?? project.name, android: packages.android }, { timeout: 130_000 }));
    const needs = new Set(recipes.flatMap((id) => RECIPES[id].needs));
    const setup = Object.fromEntries(Object.entries({ google: needs.has('google') && account('google'), apple: needs.has('apple') && account('apple'), signing: needs.has('signing') && signing }).filter(([, value]) => value));
    const { id } = await client.post('/api/apps', { folder: project.folder, name: options.name ?? project.name, packages, recipes, setup }, { timeout: 130_000 });
    await loadState();
    const app = apps.get(id);
    if (json) return say(JSON.stringify(app, null, 1));
    say(`${MARK.ok} ${t(`${app.name} is in the panel now`)}: ${page}/#/app/${id}`);
    for (const key of app.keys.filter((one) => !one.ok)) say(`${yellow('!')} ${t(`Missing: ${key.label}`)}`);
    if (app.tools.some((tool) => tool.missing)) say(`${yellow('!')} ${t(`Missing: ${app.tools.filter((tool) => tool.missing).map((tool) => tool.label).join(', ')}`)}. fastlane-gui doctor --fix`);
    say(dim(`${t('What it can do')}: fastlane-gui actions ${id}`));
  },

  async accounts([what, ...rest]) {
    const { words, options } = parse(rest);
    if (what === 'add') {
      const [type] = words;
      if (!['google', 'apple'].includes(type)) fail('Which store? fastlane-gui accounts add google|apple', 2);
      only(options, type === 'google' ? ['name', 'key'] : ['name', 'key', 'team', 'key-id', 'issuer-id'], 'accounts');
      const { id } = await client.post('/api/accounts', { type, name: options.name, key: options.key && tilde(path.resolve(expand(String(options.key)))), team: options.team, keyId: options['key-id'], issuerId: options['issuer-id'] });
      const { accounts } = await loadState();
      const made = accounts.find((one) => one.type === type && one.id === id);
      if (json) return say(JSON.stringify(made, null, 1));
      say(`${MARK.ok} ${t('Account saved')}: ${id}`);
      if (made?.email) say(t(`Invite it in Play Console → Users and permissions, only with “Release apps to testing tracks”: ${made.email}`));
      return;
    }
    if (what === 'remove') {
      await client.request('DELETE', `/api/accounts/${encodeURIComponent(words[0] ?? '')}/${encodeURIComponent(words[1] ?? '')}`);
      return say(t('Account removed. Its file is still on your Mac.'));
    }
    if (what) fail(`“${what}” is unknown: add or remove`, 2);
    const { accounts } = await loadState();
    if (json) return say(JSON.stringify(accounts, null, 1));
    if (!accounts.length) return say(t('There are no store accounts yet'));
    for (const one of accounts) say(`${one.ok ? MARK.ok : MARK.failed} ${bold(one.id)}  ${one.name}  ${one.type === 'google' ? 'Google Play' : 'App Store Connect'}  ${dim(one.ok ? one.email ?? one.team ?? '' : t(`Can't find ${one.missing.join(', ')}`))}`);
  },

  async addons([id, what, addon]) {
    await loadState();
    const app = theApp(id);
    if (what) {
      if (!['on', 'off'].includes(what) || !app.addons.some((one) => one.id === addon)) fail(`fastlane-gui addons ${app.id} on|off ${app.addons.map((one) => one.id).join('|')}`, 2);
      await client.request('PATCH', `/api/apps/${app.id}`, { json: { addons: { [addon]: what === 'on' } }, timeout: 130_000 });
      const needs = what === 'on' && app.addons.find((one) => one.id === addon).missing;
      return say(`${MARK.ok} ${t(ADDONS[addon].label)}: ${t(what)}${needs ? `. ${t('It still has to be installed')}: fastlane-gui doctor --fix --only ${needs}` : ''}`);
    }
    if (json) return say(JSON.stringify(app.addons, null, 1));
    for (const one of app.addons) say(`${one.on ? MARK.ok : MARK.queued} ${bold(one.id)}  ${t(ADDONS[one.id].description)}\n    ${dim(t(ADDONS[one.id].gain))}`);
  },

  async branches(rest) {
    const { words, options } = parse(rest, ['fetch']);
    await loadState();
    const app = theApp(words[0]);
    const branches = options.fetch ? (await change(() => client.post(`/api/apps/${app.id}/branches`, {}, { timeout: 130_000 }))).branches : app.options.branches ?? [];
    if (json) return say(JSON.stringify(branches, null, 1));
    if (!branches.length) return say(t('This project has no branches to choose'));
    for (const one of branches) say(`${bold(one.label)}  ${dim([one.commit, one.at && t(when(one.at)), one.subject].filter(Boolean).join('  '))}`);
  },

  async 'reset-password'() {
    await client.post('/mac/reset-password');
    say(t('Password removed and sessions closed. Create another one with: fastlane-gui open, in “Settings”.'));
  },
};

/** The ones that don't need the panel. */
const LOCAL = {
  async doctor(rest) {
    const { options } = parse(rest, ['fix', 'yes']);
    await doctor({ options: only(options, ['fix', 'yes', 'only', 'android-licenses'], 'doctor'), json, projects: config?.projects ?? ['~/dev'] });
  },

  async allow() {
    const question = pendingQuestion(BASE);
    if (!question) return say(t('The panel is not asking anything'));
    // A program could answer what a person has to read.
    if (!isPerson()) fail('A person has to answer this, in a terminal', 2);
    say(`${question.text}\n`);
    const allowed = await yes('Allow it?', false);
    question.answer(allowed);
    say(t(allowed ? 'Allowed' : "It wasn't allowed"));
  },

  language([wanted]) {
    if (!wanted) return say(`${language()}  ${dim(Object.entries(LANGUAGES).map(([id, name]) => `${id}: ${name}`).join(', '))}`);
    if (!LANGUAGES[wanted]) fail(`“${wanted}” is unknown: ${Object.keys(LANGUAGES).join(', ')}`, 2);
    if (broken) fail(broken.message, 2);
    saveConfig({ language: wanted });
    setLanguage(wanted);
    say(`${MARK.ok} ${LANGUAGES[wanted]}`);
  },

  update() {
    const source = config?.source && expand(config.source);
    if (!source || !fs.existsSync(path.join(source, 'install.sh'))) fail("I don't know where the fastlane-gui folder is. Run its install.sh once", 2);
    for (const [program, ...rest] of [['git', '-C', source, 'pull', '--ff-only'], [path.join(source, 'install.sh')]]) {
      const { status } = spawnSync(program, rest, { stdio: 'inherit' });
      if (status !== 0) process.exit(status ?? 1);
    }
  },

  clean() {
    const folder = path.join(BASE, 'checkouts');
    const runs = path.join(BASE, 'runs');
    // The ones that something is being built in stay.
    const inUse = new Set((fs.existsSync(runs) ? fs.readdirSync(runs) : []).map((id) => {
      try {
        return path.basename(JSON.parse(fs.readFileSync(path.join(runs, id, 'run.json'), 'utf8')).checkout ?? '');
      } catch {
        return '';
      }
    }));
    const names = (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter((name) => !name.endsWith('.json'));
    const free = names.filter((name) => !inUse.has(name));
    for (const name of names) if (inUse.has(name)) say(t(`Something is being built in the one of ${name}: it stays`));
    if (!free.length) return names.length ? undefined : say(t('There are no copies of other branches'));
    const size = free.reduce((sum, name) => sum + Number(spawnSync('du', ['-sk', path.join(folder, name)], { encoding: 'utf8' }).stdout?.split('\t')[0]) * 1024, 0);
    for (const name of free) for (const one of [name, `${name}.json`]) fs.rmSync(path.join(folder, one), { recursive: true, force: true });
    say(t(`Deleted: ${free.join(', ')}, ${bytes(size || 0)}`));
  },

  agent([what = 'status']) {
    const work = {
      status() {
        const pid = service.running();
        say(t(pid ? `Running (process ${pid})` : 'Stopped'));
        process.exitCode = pid ? 0 : 1;
      },
      start() {
        if (!service.isInstalled()) fail("The agent isn't installed: run install.sh in the fastlane-gui folder", 2);
        service.start();
        say(t("It's running now"));
      },
      stop() {
        service.stop();
        say(t('Stopped. Whatever was building goes on; bring it back with: fastlane-gui agent start'));
      },
      restart() {
        service.restart();
        say(t('Restarted. Whatever was building goes on.'));
      },
      logs: () => say(service.logs() ?? t('It has written nothing yet')),
    }[what];
    if (!work) fail(`“agent ${what}” is unknown: status, start, stop, restart or logs`, 2);
    work();
  },
};

if (LOCAL[command]) await LOCAL[command](args);
else {
  const work = COMMANDS[command];
  if (!work) fail(`“${command}” is unknown. See: fastlane-gui help`, 2);
  await reach();
  try {
    await work(args);
  } catch (error) {
    const offline = error.syscall === 'connect' || ['ECONNRESET', 'EPIPE'].includes(error.code) || error.name === 'TimeoutError';
    // Neither the panel nor the connection nor a file: it's a mistake of this program, and it says where.
    if (!offline && !error.status && !error.code) console.error(error.stack);
    fail(error.message, offline ? 75 : 1);
  }
}

