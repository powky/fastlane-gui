#!/usr/bin/env node
// fastlane-gui's side on the Mac: it stays connected to the panel, runs what it asks for, and tells it how each app is.
// macOS starts it at login and again if it falls (install.sh leaves it as a LaunchAgent).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DefinitionError, trimDefinition } from '../shared/definition.mjs';
import { setLanguage, setMachine, t } from '../shared/i18n.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { Accounts } from './accounts.mjs';
import { Apps } from './apps.mjs';
import { Client } from './client.mjs';
import { BASE, expand, HOME, readConfig, terminalEnv, tilde, writeFile } from './config.mjs';
import { asker, parseCommand, shown, shownName } from './confirm.mjs';
import { actionFor, customAction, freeId, scan } from './detect.mjs';
import { factsOf, iconImage, versionsIn } from './facts.mjs';
import { sha256File } from './files.mjs';
import { branchesOf, fetchBranches, hasServer, headOf } from './git.mjs';
import { planRun, shell } from './plan.mjs';
import { Reader } from './reader.mjs';
import { putBack } from './rescue.mjs';
import { Run } from './run.mjs';
import { createSigning } from './signing.mjs';
import { SYSTEM, systemApp } from './system.mjs';
import { Toolbox } from './tools.mjs';
import { Tunnel } from './tunnel.mjs';

const KEEP_BACKUPS = 7;
const FACTS_EVERY = 60_000;
const CLAIM_EVERY = 20_000;

const QUIET = { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', FORCE_COLOR: '1', FASTLANE_HIDE_CHANGELOG: '1', FASTLANE_SKIP_UPDATE_CHECK: '1', FASTLANE_OPT_OUT_USAGE: '1', NPM_CONFIG_UPDATE_NOTIFIER: 'false' };

const RUN_ID = /^\d{14}-[0-9a-f]{4}$/;
/** What the panel can bring back to this Mac: files that run nothing when somebody opens them. */
const HARMLESS = /\.(aab|apk|ipa|zip)$/;
/** How long a question of the panel can take, with somebody answering on this Mac. The panel waits a bit longer. */
const PATIENCE = 110_000;
const MAX_COMMANDS = 5;
/** After a «No», how long the panel has to wait to ask again: insisting is how somebody gets a tired yes. */
const AFTER_A_NO = 30_000;

const wait = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

export class Agent {
  constructor({ config, base = BASE, env = null, confirm = asker(base), log = (line) => console.log(`${new Date().toISOString().slice(0, 19).replace('T', ' ')} ${t(line)}`) }) {
    setLanguage(config.language);
    setMachine(process.platform);
    this.config = config;
    this.base = base;
    this.log = log;
    this.env = env;
    this.confirm = confirm;
    this.client = new Client(config);
    this.apps = new Apps(path.join(base, 'apps'), log);
    this.accounts = new Accounts(path.join(base, 'accounts.json'));
    this.system = systemApp(base);
    this.reader = new Reader();
    this.toolbox = null;
    this.runs = new Map();
    this.connected = false;
    this.stopping = new AbortController();
    this.lastSync = '';
  }

  async start() {
    this.env ??= { ...terminalEnv(), ...QUIET };
    this.toolbox = new Toolbox(path.join(this.base, 'tools.json'), this.env);
    this.apps.load();
    this.apps.watch(() => {
      this.apps.load();
      this.sync();
    });
    this.pickUp();
    this.putBack();
    if (this.config.tunnel) {
      this.tunnel = new Tunnel(this.config, this.log);
      this.tunnel.keep();
    }
    this.timers = [setInterval(() => this.sync(), FACTS_EVERY), setInterval(() => this.claim(), CLAIM_EVERY)];
    this.loop = this.keepConnected();
    this.look();
  }

  async stop() {
    // From here on it takes no more work from the queue.
    this.connected = false;
    this.stopping.abort();
    this.timers?.forEach(clearInterval);
    this.apps.close();
    this.tunnel?.stop();
    for (const run of this.runs.values()) run.stop();
    await this.loop;
    this.reader.close();
  }

  // ── the connection ────────────────────────────────────────────────────────

  async keepConnected() {
    let tries = 0;
    let told = '';
    while (!this.stopping.signal.aborted) {
      try {
        const facts = await this.collect();
        const answer = await this.client.post('/agent/hello', { host: os.hostname().replace(/\.local$/, ''), language: this.config.language, platform: process.platform, ...facts, runs: [...this.runs.keys()] });
        this.lastSync = JSON.stringify(facts);
        for (const [id, known] of Object.entries(answer.runs)) {
          const run = this.runs.get(id);
          if (!run) continue;
          run.retryAt = 0;
          if (known.end !== undefined) run.sent = known.end;
          if (known.cancel) run.cancel();
          if (known.closed && run.info.stage === 'running') run.forget();
        }
        this.sendIcons(answer.icons);
        await this.client.follow('/agent/events', (message) => this.onMessage(message), {
          signal: this.stopping.signal,
          onOpen: () => {
            this.connected = true;
            tries = 0;
            told = '';
            this.log('connected to the panel');
            this.fetchBackup();
          },
        });
      } catch (error) {
        if (this.stopping.signal.aborted) return;
        const reason = error.code ?? error.message;
        if (this.connected || reason !== told) this.log(`no connection to the panel: ${reason}`);
        told = reason;
      }
      this.connected = false;
      await wait(Math.min(10_000, 500 * 2 ** tries++), this.stopping.signal);
    }
  }

  onMessage(message) {
    if (message.type === 'wake') this.claim();
    else if (message.type === 'cancel') this.runs.get(message.id)?.cancel();
    else if (message.type === 'refresh') this.sync();
    else if (message.type === 'backup') this.fetchBackup();
    else if (message.type === 'ask') this.answer(message);
  }

  /** Every app with how it is, the ones whose file can't be read, and the store accounts, without their secrets. */
  async collect() {
    this.toolbox.refresh();
    const accounts = this.accounts.facts();
    const apps = await Promise.all(
      [...this.apps.list(), this.system].map(async (definition) => {
        // One that can't be read doesn't leave the others without news.
        const facts = await factsOf(definition, { accounts, last: this.last(definition.id), toolbox: this.toolbox, reader: this.reader }).catch((error) => ({ problem: `Couldn't read its folder: ${error.message}`, versions: {}, git: null, keys: [], iconHash: null }));
        const problem = this.apps.problems.get(definition.id);
        return { definition: trimDefinition(definition), facts: problem ? { ...facts, problem } : facts };
      }),
    );
    return { apps, accounts, broken: Object.fromEntries([...this.apps.problems].filter(([id]) => !this.apps.get(id))) };
  }

  /** Looks for the programs again. What it finds is what the next runs start with. */
  async look() {
    await this.toolbox.look().catch((error) => this.log(`couldn't look for the programs of this Mac: ${error.message}`));
    await this.sync();
  }

  state() {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.base, 'state.json'), 'utf8')) ?? {};
    } catch {
      return {};
    }
  }

  /**
   * What this Mac remembers of an app: the last version numbers its recipes left, whether it ever ran anything, and
   * whether the branches of its server are allowed. All of it is of that folder: another one that gets its id one day
   * starts from nothing.
   */
  last(id) {
    const known = this.state()[id];
    return known && known.folder === this.apps.get(id)?.folder ? known : {};
  }

  /** `folder` is the one that the news are about. If the app is no longer there, there is nobody to remember them for. */
  remember(id, values, folder = this.apps.get(id)?.folder) {
    if (!folder || this.apps.get(id)?.folder !== folder) return;
    const known = Object.fromEntries(Object.entries(values).filter(([name, value]) => (['android', 'ios'].includes(name) && Number.isSafeInteger(value)) || (['ran', 'server'].includes(name) && value === true)));
    this.keep({ [id]: { ...this.last(id), folder, ...known } });
  }

  keep(changes) {
    writeFile(path.join(this.base, 'state.json'), `${JSON.stringify({ ...this.state(), ...changes }, null, 2)}\n`);
  }

  /** Tells the panel how the apps are, when something changed. */
  async sync() {
    if (this.syncing) {
      this.syncAgain = true;
      return this.syncing;
    }
    this.syncing = (async () => {
      do {
        this.syncAgain = false;
        const facts = await this.collect();
        const text = JSON.stringify(facts);
        if (text === this.lastSync || !this.connected) continue;
        const { icons } = await this.client.post('/agent/apps', facts);
        this.lastSync = text;
        this.sendIcons(icons);
      } while (this.syncAgain);
    })()
      .catch((error) => this.log(`couldn't tell the panel how the apps are: ${error.message}`))
      .finally(() => (this.syncing = null));
    return this.syncing;
  }

  async sendIcons(ids) {
    for (const id of ids) {
      const app = this.apps.get(id);
      if (!app) continue;
      try {
        const image = await iconImage(app);
        const { facts } = JSON.parse(this.lastSync || '{"apps":[]}').apps.find((item) => item.definition.id === id) ?? {};
        if (image) await this.client.request('PUT', `/agent/apps/${id}/icon`, { body: image, headers: { 'X-Icon': facts?.iconHash ?? '' } });
      } catch (error) {
        this.log(`icon of ${id}: ${error.message}`);
      }
    }
  }

  // ── runs ──────────────────────────────────────────────────────────────────

  /** What a build that was cut left out of its place. While another one is going, that one is still at it. */
  putBack(ended = null) {
    if ([...this.runs.values()].some((run) => run !== ended && run.info?.stage === 'running' && run.info.where === 'mac')) return;
    for (const folder of putBack(this.base)) this.log(`put back in ${tilde(folder)} what was yours`);
  }

  track(id) {
    const run = new Run(path.join(this.base, 'runs', id), {
      client: this.client,
      log: this.log,
      queue: this.config.queue,
      grace: this.config.grace,
      last: (app) => this.last(app),
      onResult: (app, values, folder) => this.remember(app, values, folder),
      onEnd: () => {
        this.log(`${id} ended: ${run.info.result.status}`);
        this.putBack(run);
        // It may have installed something.
        if (run.info.app === SYSTEM) this.look();
        else this.sync();
      },
      onDone: () => {
        this.runs.delete(id);
        this.claim();
      },
    });
    this.runs.set(id, run);
    return run;
  }

  /** Runs that were going when the agent stopped. */
  pickUp() {
    const folder = path.join(this.base, 'runs');
    for (const id of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
      if (!RUN_ID.test(id)) continue;
      try {
        const info = JSON.parse(fs.readFileSync(path.join(folder, id, 'run.json'), 'utf8'));
        this.track(id).resume(info);
        this.log(`resuming ${id} (${info.label})`);
      } catch (error) {
        this.log(`couldn't resume ${id}: ${error.message}`);
        fs.rmSync(path.join(folder, id), { recursive: true, force: true });
      }
    }
  }

  /** Takes from the queue whatever can start now. */
  async claim() {
    if (!this.connected || this.claiming) {
      this.claimAgain = this.connected;
      return;
    }
    this.claiming = true;
    try {
      do {
        this.claimAgain = false;
        for (;;) {
          const { run } = await this.client.post('/agent/claim');
          if (!run) break;
          await this.launch(run);
        }
      } while (this.claimAgain);
    } catch (error) {
      this.log(`couldn't take work from the queue: ${error.message}`);
    } finally {
      this.claiming = false;
    }
  }

  /** A folder for the copy of a branch. Each app has its own, and another one while that one is in use. */
  freeCheckout(id) {
    const taken = new Set([...this.runs.values()].map((run) => run.info?.checkout).filter(Boolean));
    for (let n = 1; ; n++) {
      const folder = path.join(this.base, 'checkouts', n === 1 ? id : `${id}-${n}`);
      if (!taken.has(folder)) return folder;
    }
  }

  async launch(asked) {
    // Its id becomes a folder here, and the answer to a claim can cross with a reconnection and arrive twice.
    if (!RUN_ID.test(asked.id)) throw new Error('the panel sent a job with an invalid id');
    if (this.runs.has(asked.id)) return;
    const app = asked.app === SYSTEM ? this.system : this.apps.get(asked.app);
    const action = app?.actions.find((a) => a.id === asked.action);
    const tracked = this.track(asked.id);
    try {
      if (!action) throw new Error('That action is no longer on this Mac.');
      // Checked here again: what runs on this Mac is decided on this Mac.
      const plan = await planRun({
        app, action, given: asked.inputs, dir: tracked.dir, base: this.base, env: this.env, queue: this.config.queue, accounts: this.accounts, toolbox: this.toolbox, reader: this.reader, last: this.last(app.id), freeCheckout: (id) => this.freeCheckout(id),
      });
      if (plan.own) this.remember(app.id, { ran: true }, app.folder);
      this.log(`${asked.id} starts: ${app.name}, ${action.label}`);
      tracked.begin({ run: asked, app, action, ...plan });
    } catch (error) {
      this.runs.delete(asked.id);
      fs.rmSync(tracked.dir, { recursive: true, force: true });
      this.log(`${asked.id} didn't start: ${error.message}`);
      await this.client.post(`/agent/runs/${asked.id}/started`, { startedAt: Date.now(), command: '—', phases: [] });
      await this.client.post(`/agent/runs/${asked.id}/finish`, { status: 'failed', logSize: 0, error: error.message, endedAt: Date.now() });
    }
  }

  // ── what the panel asks ───────────────────────────────────────────────────

  async answer({ id, kind, app, changes, folder, account, signing, file, branch }) {
    const ends = Date.now() + PATIENCE;
    let body;
    try {
      const work = {
        scan: () => this.scan(),
        inspect: () => this.inspect(folder, ends),
        add: () => this.add(app ?? {}, ends),
        edit: () => this.edit(app, changes ?? {}, ends),
        remove: () => this.remove(app),
        'add-account': () => this.addAccount(account),
        'remove-account': () => this.removeAccount(account),
        'create-signing': () => createSigning(this.base, signing ?? {}, this.env),
        reveal: () => this.reveal(file),
        branches: () => this.branches(app, ends),
        branch: () => this.branch(app, branch),
        look: () => this.look().then(() => ({ ok: true })),
        sync: () => this.sync().then(() => ({ ok: true })),
      }[kind];
      if (!work) throw new Error("I don't know how to do that; update fastlane-gui on the Mac");
      body = { ok: true, result: await work() };
    } catch (error) {
      if (!(error instanceof DefinitionError)) this.log(`${kind}: ${error.stack}`);
      body = { ok: false, error: error.message };
    }
    await this.client.post(`/agent/replies/${id}`, body).catch((error) => this.log(`answer to ${kind}: ${error.message}`));
  }

  /** An app whose repository can be asked: something of it already ran from here. */
  launched(id) {
    const app = this.apps.get(id);
    if (!app) throw new DefinitionError('That app is gone');
    if (!this.last(id).ran) throw new DefinitionError('Run something of this app first: until then nobody asks git about it');
    return app;
  }

  /**
   * Brings the latest branches of the server. Their code isn't on this Mac yet, and whoever can write in that repository
   * decides what it is: so the first time, for each app, this Mac has to say yes.
   */
  async branches(id, ends) {
    const app = this.launched(id);
    if (!(await hasServer(expand(app.folder)))) throw new DefinitionError('This project has no server in git: it needs a remote called origin');
    if (!this.last(id).server) {
      await this.permit(`${t('Let the panel bring and build the branches of the server of this app?')}\n\n${shownName(app.name)}\n${shown(app.folder, 'Folder', 300)}`, ends, "It wasn't allowed on the Mac");
      // The yes is for the one that was on the screen, and in the meantime another one could have taken its id.
      if (this.apps.get(id)?.folder !== app.folder) throw new DefinitionError('That app is gone');
      this.remember(id, { server: true });
    }
    await fetchBranches(expand(app.folder)).catch((error) => {
      throw new DefinitionError(`Couldn't bring the branches: ${error.message}`);
    });
    await this.sync();
    return { branches: await branchesOf(expand(app.folder), { server: true }) };
  }

  /** What a branch has, to show it before building it: its last commit and its versions. */
  async branch(id, wanted) {
    const app = this.launched(id);
    const folder = expand(app.folder);
    const found = (await branchesOf(folder, { server: this.last(id).server })).find((one) => one.value === wanted);
    if (!found) throw new DefinitionError('That branch is no longer there');
    return { ...(await headOf(folder, found.value)), versions: await versionsIn(app, found.value, this.last(id)) };
  }

  async scan() {
    const known = new Map(this.apps.list().map((app) => [expand(app.folder), app.id]));
    return { projects: await scan(this.config.projects, known, (folder) => this.reader.project(folder)), roots: this.config.projects };
  }

  /**
   * Asks on this Mac's screen, one question at a time. Without a yes in time nothing changes. The text comes already in
   * the language of this Mac, and only in its fixed parts: a command or a folder has to be seen exactly as it is.
   */
  async permit(text, ends, refusal) {
    if (this.asking) throw new DefinitionError('Your Mac already has a question on screen: answer that one first');
    const rest = Math.ceil(((this.refusedAt ?? 0) + AFTER_A_NO - Date.now()) / 1000);
    if (rest > 0) throw new DefinitionError(`Somebody just said no on your Mac: wait ${rest}s to ask again`);
    const seconds = Math.floor((ends - Date.now()) / 1000);
    this.asking = true;
    try {
      if (seconds < 1 || !(await this.confirm('fastlane-gui', text, seconds))) {
        this.refusedAt = Date.now();
        throw new DefinitionError(refusal);
      }
    } finally {
      this.asking = false;
    }
  }

  /** A folder the panel asks about. One that the search doesn't show needs a yes on this Mac. */
  async folder(wanted, ends) {
    const { projects } = await this.scan();
    const text = tilde(expand(String(wanted ?? '').trim()).replace(/\/+$/, ''));
    if (projects.some((p) => p.folder === text)) return expand(text);
    const folder = expand(text);
    if (!path.isAbsolute(folder)) throw new DefinitionError('Write the whole folder, like ~/dev/my-app');
    let real;
    try {
      real = fs.realpathSync(folder);
    } catch {
      throw new DefinitionError(`Can't find ${text} on your Mac`);
    }
    if (!fs.statSync(real).isDirectory()) throw new DefinitionError(`${text} isn't a folder`);
    if (!real.startsWith(`${fs.realpathSync(HOME)}/`)) throw new DefinitionError('The folder has to be inside your home folder');
    await this.permit(`${t('Let the panel work with this folder of your Mac?')}\n\n${shown(tilde(real), 'Folder', 300)}`, ends, "It wasn't allowed on the Mac");
    return real;
  }

  async inspect(wanted, ends) {
    const folder = await this.folder(wanted, ends);
    const project = await this.reader.project(folder, { again: true }).catch((error) => {
      throw new DefinitionError(`Couldn't read that project: ${error.message}`);
    });
    // Said yes once: adding it right after doesn't ask again.
    this.allowed = folder;
    return { project: { ...(project ?? { folder: tilde(folder), name: path.basename(folder), kind: null, packages: {}, versions: {}, tasks: [], setup: {} }), added: this.apps.list().find((a) => expand(a.folder) === folder)?.id ?? null } };
  }

  /** The actions somebody chose: ready-made ones, lanes and scripts of the project, and commands written by hand. */
  async actionsFrom(project, { recipes = [], tasks = [], commands = [] }, { name, folder }, taken, ends) {
    const ids = [...taken];
    const add = (action) => {
      ids.push(action.id);
      return action;
    };
    if (commands.length > MAX_COMMANDS) throw new DefinitionError(`Add ${MAX_COMMANDS} commands at a time at most`);
    const written = commands.map((choice) => {
      const label = shown(choice.label, 'Name of the command', 60);
      const command = shown(choice.command, `“${label || 'Command'}”`, 300);
      try {
        return { choice: { ...choice, label }, argv: parseCommand(command) };
      } catch (error) {
        throw new DefinitionError(`“${label || 'Command'}”: ${error.message}`);
      }
    });
    // The command goes first and alone: what whoever asked wrote about it can't push it out of sight.
    for (const { choice, argv } of written) {
      const about = [`${t('Folder')}: ${shown(tilde(folder), 'Folder', 300)}`, `App: ${shownName(name)}`, choice.label && `${t('In the panel it will be called')}: ${choice.label}`].filter(Boolean);
      await this.permit(`${t('Let the panel run this command on your Mac when somebody asks for it?')}\n\n${shell(argv)}\n\n${about.join('\n')}`, ends, "The command wasn't allowed on the Mac");
    }
    return [
      ...recipes.map((recipe) => {
        if (!RECIPES[recipe]) throw new DefinitionError(`The ready-made action “${recipe}” is unknown`);
        return add({ id: freeId(recipe, ids), recipe });
      }),
      ...tasks.map((choice) => {
        const task = project?.tasks.find((t) => t.id === choice.task);
        if (!task) throw new DefinitionError(`“${choice.task}” is no longer in that project`);
        return add(actionFor(project, task, choice, ids));
      }),
      ...written.map(({ choice, argv }) => add(customAction(choice, argv, ids))),
    ];
  }

  async add(wanted, ends) {
    const folder = this.allowed && tilde(this.allowed) === wanted.folder ? this.allowed : await this.folder(wanted.folder, ends);
    if (this.apps.list().some((app) => expand(app.folder) === folder)) throw new DefinitionError('That app is already in the panel');
    const project = await this.reader.project(folder).catch(() => null);
    const name = String(wanted.name || project?.name || path.basename(folder)).trim();
    const recipes = wanted.recipes ?? [];
    const app = this.apps.save({
      id: freeId(name, [SYSTEM, ...this.apps.list().map((a) => a.id)]), name, folder: tilde(folder), icon: project?.icon ?? null, packages: clean({ ...project?.packages, ...clean(wanted.packages ?? {}) }),
      versions: this.versionsFor(project, recipes), setup: recipes.length ? { kind: project?.kind, ...clean(wanted.setup ?? {}) } : null,
      actions: await this.actionsFrom(project, wanted, { name, folder }, [], ends),
    });
    await this.sync();
    return { id: app.id };
  }

  /** With recipes the build numbers are the ones the stores have, not the ones written in the project. */
  versionsFor(project, recipes) {
    const versions = { ...project?.versions };
    for (const platform of ['android', 'ios']) if (recipes.some((id) => RECIPES[id]?.bumps.includes(platform))) versions[platform] = { last: true };
    return versions;
  }

  async edit(id, changes, ends) {
    const app = this.apps.get(id);
    if (!app) throw new DefinitionError('That app is gone');
    const next = structuredClone(app);
    if (changes.name !== undefined) next.name = String(changes.name).trim();
    if (changes.packages) next.packages = clean({ ...next.packages, ...changes.packages });
    if (changes.addons) next.addons = { ...next.addons, ...changes.addons };
    for (const change of changes.actions ?? []) {
      const action = next.actions.find((a) => a.id === change.id);
      if (!action) throw new DefinitionError(`The action “${change.id}” is gone`);
      for (const field of ['label', 'description', 'group', 'audience', 'hidden']) if (change[field] !== undefined && !(action.recipe && field === 'audience')) action[field] = change[field];
    }
    if (changes.remove) next.actions = next.actions.filter((a) => !changes.remove.includes(a.id));
    const more = { recipes: changes.recipes ?? [], tasks: changes.tasks ?? [], commands: changes.commands ?? [] };
    const project = await this.reader.project(expand(app.folder)).catch(() => null);
    if (more.tasks.length || more.recipes.length || more.commands.length) next.actions.push(...(await this.actionsFrom(project, more, { name: next.name, folder: expand(app.folder) }, next.actions.map((a) => a.id), ends)));
    const recipes = next.actions.filter((a) => a.recipe).map((a) => a.recipe);
    if (recipes.length) {
      next.setup = { kind: next.setup?.kind ?? project?.kind, ...next.setup, ...changes.setup };
      for (const [platform, source] of Object.entries(this.versionsFor(project, recipes))) if (source?.last && !next.versions[platform]) next.versions[platform] = source;
    }
    if (changes.order) next.actions.sort((a, b) => changes.order.indexOf(a.id) - changes.order.indexOf(b.id));
    this.apps.save(next);
    await this.sync();
    return { id };
  }

  async remove(id) {
    if (!this.apps.get(id)) throw new DefinitionError('That app is gone');
    this.apps.remove(id);
    this.keep({ [id]: undefined });
    // The copies of its branches can weigh gigabytes. git forgets them on its own when they are gone.
    for (const folder of [id, ...Array.from({ length: 5 }, (_, i) => `${id}-${i + 2}`)]) {
      if (!this.apps.get(folder)) for (const one of [folder, `${folder}.json`]) fs.rmSync(path.join(this.base, 'checkouts', one), { recursive: true, force: true });
    }
    await this.sync();
    return { id };
  }

  async addAccount(account) {
    const { type, id } = this.accounts.add(account);
    await this.sync();
    return { type, id };
  }

  async removeAccount({ type, id }) {
    const used = this.apps.list().filter((app) => app.setup?.[type] === id);
    if (used.length) throw new DefinitionError(`${used.map((app) => app.name).join(' and ')} uses it: choose another one there first`);
    this.accounts.remove(type, id);
    await this.sync();
    return { ok: true };
  }

  /** Shows in Finder a file that a run left: where the build put it if it is still the same one, or the copy kept here. */
  async reveal({ run, name, size, sha256 }) {
    if (!RUN_ID.test(run) || path.basename(String(name)) !== name || !/^[\w()+ -][\w.()+ -]*$/.test(name)) throw new DefinitionError("That file isn't valid");
    const folder = path.join(this.base, 'files', run);
    const kept = path.join(folder, name);
    let source = null;
    try {
      source = JSON.parse(fs.readFileSync(path.join(folder, '.sources.json'), 'utf8'))[name];
    } catch {
      /* it isn't on this Mac */
    }
    const same = async (file) => file && fs.existsSync(file) && fs.statSync(file).size === size && (await sha256File(file)) === sha256;
    let file = (await same(source)) ? source : (await same(kept)) ? kept : null;
    if (!file) {
      // Another Mac built it, or its copy is gone: it comes from the panel.
      if (!HARMLESS.test(name)) throw new DefinitionError('That file is no longer on your Mac. Download it from the panel.');
      const response = await this.client.request('GET', `/agent/runs/${run}/files/${encodeURIComponent(name)}`, { timeout: 20 * 60e3 });
      writeFile(kept, Buffer.from(await response.arrayBuffer()));
      if (!(await same(kept))) {
        fs.rmSync(kept, { force: true });
        throw new DefinitionError('The file arrived damaged');
      }
      file = kept;
    }
    await this.show(file);
    return { path: tilde(file) };
  }

  show(file) {
    return new Promise((resolve, reject) => execFile('/usr/bin/open', ['-R', file], (error) => (error ? reject(new DefinitionError("Couldn't open Finder")) : resolve())));
  }

  // ── the panel's daily copy, also here ─────────────────────────────────────

  async fetchBackup() {
    const folder = path.join(this.base, 'backups');
    try {
      const response = await this.client.request('GET', '/agent/backup', { timeout: 10 * 60e3 });
      const name = /filename="(panel-[\d-]+\.db)"/.exec(response.headers.get('content-disposition') ?? '')?.[1];
      if (!name || fs.existsSync(path.join(folder, name))) return void response.body?.cancel();
      writeFile(path.join(folder, name), Buffer.from(await response.arrayBuffer()));
      const copies = fs.readdirSync(folder).filter((file) => /^panel-[\d-]+\.db$/.test(file)).sort();
      for (const old of copies.slice(0, -KEEP_BACKUPS)) fs.rmSync(path.join(folder, old));
    } catch (error) {
      if (error.status !== 404) this.log(`backup of the database: ${error.message}`);
    }
  }
}

const clean = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value));

/** Its own log, which nobody else trims, doesn't grow forever. */
export function trimLog(file = path.join(BASE, 'agent.log')) {
  try {
    if (fs.statSync(file).size < 1_000_000) return;
    const tail = fs.readFileSync(file).subarray(-200_000);
    fs.truncateSync(file);
    fs.appendFileSync(file, tail);
  } catch {
    /* there isn't one yet */
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  trimLog();
  const agent = new Agent({ config: readConfig() });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => agent.stop().then(() => process.exit(0)));
  await agent.start();
}
