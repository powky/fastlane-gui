#!/usr/bin/env node
// fastlane-gui's side on the Mac: it stays connected to the panel, runs what it asks for, and tells it how each app is.
// macOS starts it at login and again if it falls (install.sh leaves it as a LaunchAgent).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCommand, checkInputs, DefinitionError, trimDefinition } from '../shared/definition.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { Accounts } from './accounts.mjs';
import { Apps } from './apps.mjs';
import { Client } from './client.mjs';
import { BASE, expand, HOME, readConfig, terminalEnv, tilde, writeFile } from './config.mjs';
import { confirmOnMac, parseCommand, shown } from './confirm.mjs';
import { actionFor, customAction, freeId, projectIn, scan } from './detect.mjs';
import { factsOf, gitOf, iconImage, versionsOf } from './facts.mjs';
import { sha256File } from './files.mjs';
import { recipeCommand } from './recipe-run.mjs';
import { Run } from './run.mjs';
import { createSigning } from './signing.mjs';
import { Tunnel } from './tunnel.mjs';

const KEEP_BACKUPS = 7;
const FACTS_EVERY = 60_000;
const CLAIM_EVERY = 20_000;

const QUIET = { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', FORCE_COLOR: '1', FASTLANE_HIDE_CHANGELOG: '1', FASTLANE_SKIP_UPDATE_CHECK: '1', FASTLANE_OPT_OUT_USAGE: '1' };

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
  constructor({ config, base = BASE, env = null, confirm = confirmOnMac, log = (line) => console.log(`${new Date().toISOString().slice(0, 19).replace('T', ' ')} ${line}`) }) {
    this.config = config;
    this.base = base;
    this.log = log;
    this.env = env;
    this.confirm = confirm;
    this.client = new Client(config);
    this.apps = new Apps(path.join(base, 'apps'), log);
    this.accounts = new Accounts(path.join(base, 'accounts.json'));
    this.runs = new Map();
    this.connected = false;
    this.stopping = new AbortController();
    this.lastSync = '';
  }

  async start() {
    this.env ??= { ...terminalEnv(), ...QUIET };
    this.apps.load();
    this.apps.watch(() => {
      this.apps.load();
      this.sync();
    });
    this.pickUp();
    if (this.config.tunnel) {
      this.tunnel = new Tunnel(this.config, this.log);
      this.tunnel.keep();
    }
    this.timers = [setInterval(() => this.sync(), FACTS_EVERY), setInterval(() => this.claim(), CLAIM_EVERY)];
    this.loop = this.keepConnected();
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
  }

  // ── the connection ────────────────────────────────────────────────────────

  async keepConnected() {
    let tries = 0;
    let told = '';
    while (!this.stopping.signal.aborted) {
      try {
        const facts = await this.collect();
        const answer = await this.client.post('/agent/hello', { host: os.hostname().replace(/\.local$/, ''), ...facts, runs: [...this.runs.keys()] });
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
            this.log('conectado al panel');
            this.fetchBackup();
          },
        });
      } catch (error) {
        if (this.stopping.signal.aborted) return;
        const reason = error.code ?? error.message;
        if (this.connected || reason !== told) this.log(`sin conexión con el panel: ${reason}`);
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
    const accounts = this.accounts.facts();
    const apps = await Promise.all(
      this.apps.list().map(async (definition) => {
        const facts = await factsOf(definition, { accounts, last: this.last(definition.id) });
        const problem = this.apps.problems.get(definition.id);
        return { definition: trimDefinition(definition), facts: problem ? { ...facts, problem } : facts };
      }),
    );
    return { apps, accounts, broken: Object.fromEntries([...this.apps.problems].filter(([id]) => !this.apps.get(id))) };
  }

  /** What this Mac remembers of an app: the last version numbers its recipes left, and whether it ever ran anything. */
  last(id) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.base, 'state.json'), 'utf8'))[id] ?? {};
    } catch {
      return {};
    }
  }

  remember(id, values) {
    const file = path.join(this.base, 'state.json');
    let state = {};
    try {
      state = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      /* the first one */
    }
    const known = Object.fromEntries(Object.entries(values).filter(([name, value]) => (['android', 'ios'].includes(name) && Number.isSafeInteger(value)) || (name === 'ran' && value === true)));
    writeFile(file, `${JSON.stringify({ ...state, [id]: values.gone ? undefined : { ...state[id], ...known } }, null, 2)}\n`);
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
      .catch((error) => this.log(`no pude contarle al panel cómo están las apps: ${error.message}`))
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
        this.log(`ícono de ${id}: ${error.message}`);
      }
    }
  }

  // ── runs ──────────────────────────────────────────────────────────────────

  track(id) {
    const run = new Run(path.join(this.base, 'runs', id), {
      client: this.client,
      log: this.log,
      queue: this.config.queue,
      grace: this.config.grace,
      last: (app) => this.last(app),
      onResult: (app, values) => this.remember(app, values),
      onEnd: () => {
        this.log(`${id} terminó: ${run.info.result.status}`);
        this.sync();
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
        this.log(`retomo ${id} (${info.label})`);
      } catch (error) {
        this.log(`no pude retomar ${id}: ${error.message}`);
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
      this.log(`no pude tomar trabajo de la cola: ${error.message}`);
    } finally {
      this.claiming = false;
    }
  }

  async launch(asked) {
    // Its id becomes a folder here, and the answer to a claim can cross with a reconnection and arrive twice.
    if (!RUN_ID.test(asked.id)) throw new Error('el panel mandó un trabajo con un id que no sirve');
    if (this.runs.has(asked.id)) return;
    const app = this.apps.get(asked.app);
    const action = app?.actions.find((a) => a.id === asked.action);
    const tracked = this.track(asked.id);
    try {
      if (!action) throw new Error('Esa acción ya no está en esta Mac.');
      // Checked here again: what runs on this Mac is decided on this Mac.
      const inputs = checkInputs(action, asked.inputs);
      const folder = expand(app.folder);
      if (!fs.existsSync(folder)) throw new Error(`No encuentro la carpeta ${app.folder}`);
      const recipe = action.recipe ? recipeCommand({ app, action, inputs, dir: tracked.dir, accounts: this.accounts, last: this.last(app.id) }) : null;
      const command = recipe?.argv ?? buildCommand(action, inputs);
      const cwd = recipe?.cwd ?? folder;
      // Asking Google Play what it has runs nothing of the project, so it doesn't open the door to git either.
      const own = RECIPES[action.recipe]?.group !== 'checks';
      if (own) this.remember(app.id, { ran: true });
      const queue = this.config.queue?.[action.where]?.map((part) => part.replaceAll('{folder}', cwd)) ?? [];
      const [before, git] = [versionsOf(app, this.last(app.id)), own ? await gitOf(folder) : null];
      this.log(`${asked.id} empieza: ${app.name}, ${action.label}`);
      tracked.begin({ run: asked, app, action, argv: [...queue, ...command], cwd, output: recipe?.output, result: recipe?.result, shown: shell(command.filter((part) => !part.startsWith('settings:'))), env: this.env, before, git });
    } catch (error) {
      this.runs.delete(asked.id);
      fs.rmSync(tracked.dir, { recursive: true, force: true });
      this.log(`${asked.id} no arrancó: ${error.message}`);
      await this.client.post(`/agent/runs/${asked.id}/started`, { startedAt: Date.now(), command: '—', phases: [] });
      await this.client.post(`/agent/runs/${asked.id}/finish`, { status: 'failed', logSize: 0, error: error.message, endedAt: Date.now() });
    }
  }

  // ── what the panel asks ───────────────────────────────────────────────────

  async answer({ id, kind, app, changes, folder, account, signing, file }) {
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
      }[kind];
      if (!work) throw new Error('No sé hacer eso; actualiza fastlane-gui en la Mac');
      body = { ok: true, result: await work() };
    } catch (error) {
      if (!(error instanceof DefinitionError)) this.log(`${kind}: ${error.stack}`);
      body = { ok: false, error: error.message };
    }
    await this.client.post(`/agent/replies/${id}`, body).catch((error) => this.log(`respuesta de ${kind}: ${error.message}`));
  }

  async scan() {
    const known = new Map(this.apps.list().map((app) => [expand(app.folder), app.id]));
    return { projects: await scan(this.config.projects, known), roots: this.config.projects };
  }

  /** Asks on this Mac's screen, one question at a time. Without a yes in time nothing changes. */
  async permit(text, ends, refusal) {
    if (this.asking) throw new DefinitionError('Tu Mac ya tiene una pregunta en pantalla: contéstala primero');
    const rest = Math.ceil(((this.refusedAt ?? 0) + AFTER_A_NO - Date.now()) / 1000);
    if (rest > 0) throw new DefinitionError(`En tu Mac se acaba de decir que no: espera ${rest}s para volver a preguntar`);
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
    if (!path.isAbsolute(folder)) throw new DefinitionError('Escribe la carpeta completa, como ~/dev/mi-app');
    let real;
    try {
      real = fs.realpathSync(folder);
    } catch {
      throw new DefinitionError(`No encuentro ${text} en tu Mac`);
    }
    if (!fs.statSync(real).isDirectory()) throw new DefinitionError(`${text} no es una carpeta`);
    if (!real.startsWith(`${fs.realpathSync(HOME)}/`)) throw new DefinitionError('La carpeta tiene que estar dentro de tu carpeta personal');
    await this.permit(`¿Dejar que el panel trabaje con esta carpeta de tu Mac?\n\n${shown(tilde(real), 'Carpeta', 300)}`, ends, 'No se permitió en la Mac');
    return real;
  }

  async inspect(wanted, ends) {
    const folder = await this.folder(wanted, ends);
    const project = await projectIn(folder);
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
    if (commands.length > MAX_COMMANDS) throw new DefinitionError(`Agrega como mucho ${MAX_COMMANDS} comandos a la vez`);
    const written = commands.map((choice) => {
      const label = shown(choice.label, 'Nombre del comando', 60);
      const command = shown(choice.command, `«${label || 'Comando'}»`, 300);
      try {
        return { choice: { ...choice, label }, argv: parseCommand(command) };
      } catch (error) {
        throw new DefinitionError(`«${label || 'Comando'}»: ${error.message}`);
      }
    });
    // The command goes first and alone: what whoever asked wrote about it can't push it out of sight.
    for (const { choice, argv } of written) {
      const about = [`Carpeta: ${shown(tilde(folder), 'Carpeta', 300)}`, `App: ${shown(name, 'Nombre', 40)}`, choice.label && `En el panel se llamará: ${choice.label}`].filter(Boolean);
      await this.permit(`¿Dejar que el panel corra este comando en tu Mac cuando alguien lo pida?\n\n${shell(argv)}\n\n${about.join('\n')}`, ends, 'No se permitió el comando en la Mac');
    }
    return [
      ...recipes.map((recipe) => {
        if (!RECIPES[recipe]) throw new DefinitionError(`No conozco la receta «${recipe}»`);
        return add({ id: freeId(recipe, ids), recipe });
      }),
      ...tasks.map((choice) => {
        const task = project?.tasks.find((t) => t.id === choice.task);
        if (!task) throw new DefinitionError(`«${choice.task}» ya no está en ese proyecto`);
        return add(actionFor(project, task, choice, ids));
      }),
      ...written.map(({ choice, argv }) => add(customAction(choice, argv, ids))),
    ];
  }

  async add(wanted, ends) {
    const folder = this.allowed && tilde(this.allowed) === wanted.folder ? this.allowed : await this.folder(wanted.folder, ends);
    if (this.apps.list().some((app) => expand(app.folder) === folder)) throw new DefinitionError('Esa app ya está en el panel');
    const project = await projectIn(folder);
    const name = String(wanted.name || project?.name || path.basename(folder)).trim();
    const recipes = wanted.recipes ?? [];
    const app = this.apps.save({
      id: freeId(name, this.apps.list().map((a) => a.id)), name, folder: tilde(folder), icon: project?.icon ?? null, packages: clean({ ...project?.packages, ...clean(wanted.packages ?? {}) }),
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
    if (!app) throw new DefinitionError('Esa app ya no está');
    const next = structuredClone(app);
    if (changes.name !== undefined) next.name = String(changes.name).trim();
    if (changes.packages) next.packages = clean({ ...next.packages, ...changes.packages });
    for (const change of changes.actions ?? []) {
      const action = next.actions.find((a) => a.id === change.id);
      if (!action) throw new DefinitionError(`La acción «${change.id}» ya no está`);
      for (const field of ['label', 'description', 'group', 'audience', 'hidden']) if (change[field] !== undefined && !(action.recipe && field === 'audience')) action[field] = change[field];
    }
    if (changes.remove) next.actions = next.actions.filter((a) => !changes.remove.includes(a.id));
    const more = { recipes: changes.recipes ?? [], tasks: changes.tasks ?? [], commands: changes.commands ?? [] };
    const project = await projectIn(expand(app.folder));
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
    if (!this.apps.get(id)) throw new DefinitionError('Esa app ya no está');
    this.apps.remove(id);
    this.remember(id, { gone: true });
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
    if (used.length) throw new DefinitionError(`La usa ${used.map((app) => app.name).join(' y ')}: elígele otra primero`);
    this.accounts.remove(type, id);
    await this.sync();
    return { ok: true };
  }

  /** Shows in Finder a file that a run left: where the build put it if it is still the same one, or the copy kept here. */
  async reveal({ run, name, size, sha256 }) {
    if (!RUN_ID.test(run) || path.basename(String(name)) !== name || !/^[\w()+ -][\w.()+ -]*$/.test(name)) throw new DefinitionError('Ese archivo no sirve');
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
      if (!HARMLESS.test(name)) throw new DefinitionError('Ese archivo ya no está en tu Mac. Descárgalo desde el panel.');
      const response = await this.client.request('GET', `/agent/runs/${run}/files/${encodeURIComponent(name)}`, { timeout: 20 * 60e3 });
      writeFile(kept, Buffer.from(await response.arrayBuffer()));
      if (!(await same(kept))) {
        fs.rmSync(kept, { force: true });
        throw new DefinitionError('El archivo llegó dañado');
      }
      file = kept;
    }
    await this.show(file);
    return { path: tilde(file) };
  }

  show(file) {
    return new Promise((resolve, reject) => execFile('/usr/bin/open', ['-R', file], (error) => (error ? reject(new DefinitionError('No pude abrir Finder')) : resolve())));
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
      if (error.status !== 404) this.log(`copia de la base: ${error.message}`);
    }
  }
}

const clean = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value));

/** The command as you would type it. */
function shell(argv) {
  return argv.map((part) => (/^[\w@%+=:,./-]+$/.test(part) ? part : `'${part.replace(/'/g, `'\\''`)}'`)).join(' ');
}

/** Its own log, which macOS writes to, doesn't grow forever. */
function trimLog(file = path.join(BASE, 'agent.log')) {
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
