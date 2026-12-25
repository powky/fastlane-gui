#!/usr/bin/env node
// fastlane-gui's side on the Mac: it stays connected to the panel, runs what it asks for, and tells it how each app is.
// macOS starts it at login and again if it falls (install.sh leaves it as a LaunchAgent).

import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DefinitionError, trimDefinition } from '../shared/definition.mjs';
import { LANGUAGES, setLanguage, setMachine, t } from '../shared/i18n.mjs';
import { isStill, runsOf } from '../shared/going.mjs';
import { NOTES_LIMIT, RECIPES } from '../shared/recipes.mjs';
import { accountFor, cleanStores, FRESH, isMoving, isOfNow, onlyVersion, peopleHave, takesAnother } from '../shared/stores.mjs';
import { reachOf } from '../shared/tasks.mjs';
import { Accounts } from './accounts.mjs';
import { Apps } from './apps.mjs';
import { changesOf, listOf } from './changes.mjs';
import { checkApple, checkGoogle, checkSigning } from './check.mjs';
import { Client } from './client.mjs';
import { BASE, expand, HOME, readConfig, terminalEnv, tilde, writeFile } from './config.mjs';
import { asker, parseCommand, shown, shownName } from './confirm.mjs';
import { actionFor, customAction, freeId, scan, shownTasks, whatRuns, withNotes } from './detect.mjs';
import { devicesOf } from './devices.mjs';
import { factsOf, iconImage, iconStamp, versionsIn, versionsNow } from './facts.mjs';
import { sha256File } from './files.mjs';
import { branchesOf, fetchBranches, hasServer, headFromFiles, headOf, repositoryOf } from './git.mjs';
import { commitOf, commitsBetween } from './history.mjs';
import { Listings } from './listing.mjs';
import { chosenFile, KEY_FILES, pickFile } from './pick.mjs';
import { planRun, shell } from './plan.mjs';
import { requestFor, requestToExplain } from './prompt.mjs';
import { Reader } from './reader.mjs';
import { mask, secretsOf } from './redact.mjs';
import { putBack } from './rescue.mjs';
import { Run } from './run.mjs';
import { createSigning } from './signing.mjs';
import { inAppStore, inGooglePlay } from './stores.mjs';
import { SYSTEM, systemApp } from './system.mjs';
import { Toolbox } from './tools.mjs';
import { Tunnel } from './tunnel.mjs';
import { writeNotes, writersIn } from './writer.mjs';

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
/** An explanation is read on a phone, by somebody in the middle of something. */
const MOST_EXPLANATION = 1200;
/** The commits that are shown of what happened since a job was asked. */
const MOST_MOVED = 40;
/** After a «No», how long the panel has to wait to ask again: insisting is how somebody gets a tired yes. */
const AFTER_A_NO = 30_000;
/** Where state.json keeps, by folder, what reached everyone and is no longer in the panel. No app has capitals in its id. */
const FOR_EVERYONE = 'forEveryone';
const isForEveryone = (action) => action.audience === 'everyone' && !action.recipe;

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
    this.pick = pickFolder;
    this.pickFile = pickFile;
    this.client = new Client(config);
    this.apps = new Apps(path.join(base, 'apps'), log);
    this.accounts = new Accounts(path.join(base, 'accounts.json'));
    this.system = systemApp(base);
    this.reader = new Reader();
    this.toolbox = null;
    this.listings = new Listings({ base, apps: this.apps, accounts: this.accounts, busy: (id) => this.busy(id), look: (id, work) => this.lookAtPlay(id, work) });
    this.stores = new Map();
    /** The drafts of Google Play that are open now only to look, by the identifier of their app. */
    this.drafts = new Map();
    this.pictures = new Map();
    this.writing = null;
    this.looking = [];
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
    // Somebody can install a program by hand, or take it out: what is missing decides what can start.
    this.timers = [setInterval(() => (this.toolbox.changed ? this.look() : this.sync()), FACTS_EVERY), setInterval(() => this.claim(), CLAIM_EVERY)];
    this.loop = this.keepConnected();
    this.look();
  }

  async stop() {
    // From here on it takes no more work from the queue.
    this.connected = false;
    this.stopping.abort();
    this.timers?.forEach(clearInterval);
    this.writing?.abort();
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
    return { apps, accounts, ai: this.ai(), broken: Object.fromEntries([...this.apps.problems].filter(([id]) => !this.apps.get(id))) };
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

  /** The commands of a folder that reach everyone: the ones that are in the panel, and the ones that were. */
  forEveryone(folder) {
    const here = this.apps.list().filter((app) => expand(app.folder) === folder).flatMap((app) => app.actions);
    return new Set([...(this.state()[FOR_EVERYONE]?.[tilde(folder)] ?? []), ...here.filter(isForEveryone).map((action) => whatRuns(action.command))]);
  }

  /** What leaves the panel is remembered. What is in it says by itself who it reaches, as a person left it. */
  keepForEveryone(folder, before, after = []) {
    const all = this.state()[FOR_EVERYONE] ?? {};
    const here = new Set(after.map((action) => whatRuns(action.command)));
    const gone = [...(all[tilde(folder)] ?? []), ...before.filter(isForEveryone).map((action) => whatRuns(action.command))].filter((command) => !here.has(command));
    if (gone.length || all[tilde(folder)]) this.keep({ [FOR_EVERYONE]: { ...all, [tilde(folder)]: gone.length ? [...new Set(gone)] : undefined } });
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
      // Its numbers and nothing else: what is allowed on this Mac is only said by a person.
      onResult: (app, { android, ios }, folder) => this.remember(app, { android, ios }, folder),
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
    tracked.app = asked.app;
    try {
      if (!action) throw new Error('That action is no longer on this Mac.');
      // Google Play takes one draft of each app: the one that is only looking ends before this one can open its own.
      await this.drafts.get(app.packages?.android)?.catch(() => {});
      if (action.recipe && this.toolbox.changed) await this.look();
      // The panel may not know yet that somebody said that it reaches everyone, or that this app asks for a yes again.
      const auto = asked.asked?.auto === true;
      const asksAgain = () => auto && this.apps.get(app.id)?.autoApprove !== true;
      if ((action.audience === 'everyone' && asked.audience !== 'everyone') || asksAgain()) return await this.giveBack(asked.id, tracked);
      // What somebody said yes to, when it reaches everyone: the code that goes out has to be still that one. What came to
      // its server is seen before it starts, and not while it is being built. Without the server, it is what this Mac had.
      const agreed = action.audience === 'everyone' ? asked.asked?.agreed?.git ?? null : null;
      if (action.audience === 'everyone' && asked.asked?.runs && asked.asked.runs !== runsOf(action)) throw new Error('What it runs was changed after it was asked. Ask for it again');
      // And of what takes a version further in a store, that version.
      const goes = action.audience === 'everyone' ? onlyVersion(asked.asked?.agreed?.goes) : null;
      if (goes && (await this.isAnother(app, action, asked.inputs, goes))) return await this.giveBack(asked.id, tracked);
      if (agreed && this.last(app.id).server && asked.inputs?.branch?.startsWith('refs/remotes/origin/')) await fetchBranches(expand(app.folder), asked.inputs.branch).catch(() => {});
      // Checked here again: what runs on this Mac is decided on this Mac.
      const listing = RECIPES[action.recipe]?.listing ? await this.listings.take(this.client, asked.id, app, action.platform, tracked.dir) : null;
      const plan = await planRun({
        app, action, given: asked.inputs, dir: tracked.dir, base: this.base, env: this.env, queue: this.config.queue, accounts: this.accounts, toolbox: this.toolbox, reader: this.reader, last: this.last(app.id), freeCheckout: (id) => this.freeCheckout(id), listing, exact: Boolean(agreed), goes,
      });
      // Nobody looks at what goes out by itself: its version has to be the same one too, which without git is all that is known.
      const version = auto ? asked.asked.agreed?.versions?.version : null;
      const isSame = isStill(agreed, plan.git ?? headFromFiles(expand(app.folder)), { exact: auto }) && (version == null || version === plan.before.version);
      if (asksAgain() || !isSame) return await this.giveBack(asked.id, tracked);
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

  /**
   * Whether the store has now another version for a step than the one that somebody said yes to. A job can wait for hours in the
   * queue, and meanwhile anybody gives another one to the testers. Its lane looks at it again, for what comes from here to there.
   */
  async isAnother(app, { recipe, platform }, inputs, goes) {
    const said = await this.inStore(app, platform, { ofNow: true }).catch(() => null);
    return takesAnother(cleanStores({ [platform]: said }), recipe, inputs, goes);
  }

  /** What was going out isn't what somebody said yes to: nothing starts, and it waits for another yes with how it is now. */
  async giveBack(id, tracked) {
    this.runs.delete(id);
    fs.rmSync(tracked.dir, { recursive: true, force: true });
    await this.sync();
    await this.client.post(`/agent/runs/${id}/moved`);
    this.log(`${id} waits for another yes: what goes out changed`);
  }

  // ── what the panel asks ───────────────────────────────────────────────────

  async answer({ id, kind, app, changes, person, folder, account, signing, file, branch, platform, since, runs, how, language, writer, commit, again, failed, key, size }) {
    const ends = Date.now() + PATIENCE;
    let body;
    try {
      const work = {
        scan: () => this.projects(),
        inspect: () => this.inspect(folder, ends),
        'choose-folder': () => this.chooseFolder(),
        'choose-file': () => this.chooseFile(file ?? {}),
        add: () => this.add(app ?? {}, ends, person === true),
        edit: () => this.edit(app, changes ?? {}, ends, person === true),
        remove: () => this.remove(app),
        'add-account': () => this.addAccount(account),
        'remove-account': () => this.removeAccount(account),
        'check-account': () => this.checkAccount(account ?? {}),
        'create-signing': () => createSigning(this.base, signing ?? {}, this.withJava()),
        reveal: () => this.reveal(file),
        branches: () => this.branches(app, ends),
        branch: () => this.branch(app, branch),
        moved: () => this.inTurn(() => this.moved(app, { commit, branch })),
        changes: () => this.inTurn(() => this.changes(app, { platform, branch, since, runs })).then(brief),
        write: () => this.write(app, { platform, branch, since, runs, how, language }),
        explain: () => this.explain(app, { failed, language }),
        listing: () => this.listings.read(app, platform),
        'listing-picture': () => this.listings.picture({ app, platform, key, size }),
        ai: () => this.chooseAi(writer),
        devices: () => this.devices(),
        stores: () => this.storesOf(app, { again: again === true }),
        look: () => this.look().then(() => ({ ok: true })),
        sync: () => this.sync().then(() => ({ ok: true })),
      }[kind];
      if (!work) throw new Error("I don't know how to do that; update fastlane-gui on the Mac");
      body = { ok: true, result: await work() };
    } catch (error) {
      if (!(error instanceof DefinitionError)) this.log(`${kind}: ${error.stack}`);
      body = { ok: false, error: error.message, ...(error.signIn ? { signIn: error.signIn } : {}) };
    }
    // A picture goes as it is, and the rest as JSON.
    const sent = Buffer.isBuffer(body.result) ? this.client.request('PUT', `/agent/replies/${id}`, { body: body.result, headers: { 'Content-Type': 'application/octet-stream' } }) : this.client.post(`/agent/replies/${id}`, body);
    await sent.catch((error) => this.log(`answer to ${kind}: ${error.message}`));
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

  /** What a branch has, to show it before building it: its last commit and its versions. It only reads its history. */
  async branch(id, wanted) {
    const app = this.apps.get(id);
    if (!app) throw new DefinitionError('That app is gone');
    const folder = expand(app.folder);
    const found = (await branchesOf(folder, { server: this.last(id).server })).find((one) => one.value === wanted);
    if (!found) throw new DefinitionError('That branch is no longer there');
    return { ...(await headOf(folder, found.value)), versions: await versionsIn(app, found.value, this.last(id)) };
  }

  // ── what the stores say ───────────────────────────────────────────────────

  /** Whether something of an app is going, from the moment that it is taken from the queue. */
  busy(id) {
    return [...this.runs.values()].some((run) => (run.info?.app ?? run.app) === id && (run.info?.stage ?? 'running') === 'running');
  }

  /** What every store says of an app: { android, ios }, as in shared/stores.mjs. With `again`, also when it was just asked. */
  async storesOf(id, { again = false } = {}) {
    const app = this.apps.get(id);
    if (!app) throw new DefinitionError('That app is gone');
    if (this.busy(id)) throw new DefinitionError('Something of this app is running: the stores are asked when it ends');
    const [android, ios] = await Promise.all(['android', 'ios'].map((platform) => this.inStore(app, platform, { again })));
    // The panel checks it too. Here, so that an answer that is too big doesn't stay on the way.
    return cleanStores({ android, ios });
  }

  /** What people have now from the store of a platform, or undefined when nobody can tell. */
  async live(app, platform) {
    return peopleHave(platform, await this.inStore(app, platform));
  }

  /**
   * What the store of a platform says of an app, or null when nobody can ask it. It is remembered for a while: where each
   * version is, and which one people have, come out of the same answer. With `ofNow` it is for the job that is about to start,
   * and what was asked for its yes a moment ago is still good.
   */
  async inStore(app, platform, { again = false, ofNow = false } = {}) {
    const id = app.packages[platform];
    if (!id) return null;
    const account = accountFor(this.accounts.all(), app.setup, platform);
    const key = [platform, id, account?.id].join(' ');
    const known = this.stores.get(key);
    if (known && (known.asking || (!again && Date.now() - known.at < known.lasts && (!ofNow || isOfNow({ askedAt: known.at }))))) return known.said;
    // To ask Google Play a draft is opened, and there is one at a time: the one of a release that is going comes first.
    if (platform === 'android' && !ofNow && this.busy(app.id)) return known?.said ?? null;
    const ask = () => this.askStore(platform, id, account && { ...account, key: expand(account.key) });
    const said = platform === 'android' ? this.lookAtPlay(id, ask) : ask();
    const entry = { said, asking: true, at: Date.now(), lasts: 60_000 };
    this.stores.set(key, entry);
    try {
      const { error } = (await said) ?? {};
      if (error) this.log(`couldn't ask the store of ${platform} about ${app.id}: ${error}`);
      else if (!isMoving(await said)) entry.lasts = FRESH;
    } finally {
      Object.assign(entry, { asking: false, at: Date.now() });
    }
    return said;
  }

  /**
   * Google Play takes one draft of each app, and opening another one closes the one before. Whoever only looks at `id`
   * waits here for the others who do, and a job waits for all of them.
   */
  async lookAtPlay(id, look) {
    const turn = (this.drafts.get(id) ?? Promise.resolve()).catch(() => {}).then(look);
    this.drafts.set(id, turn);
    try {
      return await turn;
    } finally {
      if (this.drafts.get(id) === turn) this.drafts.delete(id);
    }
  }

  /** Asks it. What goes wrong comes in the answer, and not as a mistake. */
  async askStore(platform, id, account) {
    if (platform === 'ios') return inAppStore(id, account, [regionOf(), 'us']);
    return account ? inGooglePlay(id, account.key) : null;
  }

  /**
   * What happened in the code since a commit: the ones that came, and the ones that are no longer there, as when somebody
   * goes to another branch. Whoever says yes to something that was asked a while ago can look at it.
   */
  async moved(id, { commit, branch = null }) {
    const app = this.apps.get(id);
    if (!app) throw new DefinitionError('That app is gone');
    const folder = expand(app.folder);
    const found = branch ? (await branchesOf(folder, { server: this.last(id).server })).find((one) => one.value === branch) : null;
    if (branch && !found) throw new DefinitionError('That branch is no longer there');
    const base = await commitOf(folder, commit);
    if (!base) throw new DefinitionError('That commit is not in this project');
    const ref = found?.value ?? 'HEAD';
    const [came, gone] = await Promise.all([commitsBetween(folder, base, ref), commitsBetween(folder, ref, base)]);
    const latest = (commits) => commits.slice(-MOST_MOVED).reverse().map((one) => ({ commit: one.commit.slice(0, 9), subject: one.subject.slice(0, 160), at: one.at }));
    return { came: latest(came), gone: latest(gone), total: { came: came.length, gone: gone.length } };
  }

  // ── what changed in a version ─────────────────────────────────────────────

  /** The AI that writes, and the ones that there are: { chosen, label, there }. A command of yours is «own». */
  ai() {
    const { ai, aiCommand } = this.config;
    const there = [...(aiCommand?.length ? [{ id: 'own', label: path.basename(aiCommand[0]) }] : []), ...writersIn(this.env)];
    // The commits only go to the one that was chosen. Without choosing, to the first one that there is.
    const one = (ai ? there.find((writer) => writer.id === ai) : there[0]) ?? null;
    return { chosen: one?.id ?? ai ?? null, label: one?.label ?? null, there };
  }

  /** Only one of the ones that are here: a command of yours is written on this Mac, and never comes from the panel. */
  async chooseAi(id) {
    if (id !== 'none' && !this.ai().there.some((one) => one.id === id)) throw new DefinitionError('That AI is not on this Mac');
    const file = path.join(this.base, 'config.json');
    if (fs.existsSync(file)) writeFile(file, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ai: id }, null, 2)}\n`);
    this.config.ai = id;
    await this.sync();
    return this.ai();
  }

  /** One at a time: each one starts several git. */
  async inTurn(work) {
    if (this.looking.length >= 6) throw new DefinitionError('It is already looking at other changes: try again in a moment');
    const before = this.looking.at(-1);
    const mine = (async () => {
      await before?.catch(() => {});
      return work();
    })();
    this.looking.push(mine);
    return mine.finally(() => this.looking.splice(this.looking.indexOf(mine), 1));
  }

  /** What changed for the people who use an app, since the version that they have. See changes.mjs. */
  async changes(id, { platform, branch = null, since = null, runs = [] }) {
    const app = this.apps.get(id);
    if (!app) throw new DefinitionError('That app is gone');
    if (!['android', 'ios', 'both'].includes(platform)) throw new DefinitionError('Say which store: android or ios');
    const folder = expand(app.folder);
    if (!repositoryOf(folder)) throw new DefinitionError('This project is not in git, and that is where the changes are');
    const found = branch ? (await branchesOf(folder, { server: this.last(id).server })).find((one) => one.value === branch) : null;
    if (branch && !found) throw new DefinitionError('That branch is no longer there');
    const ref = found?.value ?? 'HEAD';
    const { version } = branch ? await versionsIn(app, ref, this.last(id)) : await versionsNow(app, this.last(id), this.reader);
    const past = (Array.isArray(runs) ? runs : []).slice(0, 100);
    const of = async (one) => ({ platform: one, ...(await changesOf({ folder, sources: app.versions, platform: one, version: version ?? '', ref, runs: past, live: await this.live(app, one), since })) });
    if (platform !== 'both') return of(platform);
    // For both at once, from the store that is further behind: nobody misses anything.
    const [android, ios] = await Promise.all([of('android'), of('ios')]);
    return (android.base?.at ?? 0) <= (ios.base?.at ?? 0) ? android : ios;
  }

  /** The same, already written: by the AI of this Mac, or as the list of its commits. */
  async write(id, { how, language = null, ...asked }) {
    const max = NOTES_LIMIT[asked.platform] ?? NOTES_LIMIT.android;
    const look = async () => {
      const found = await this.inTurn(() => this.changes(id, asked));
      if (!found.commits.length) throw new DefinitionError('There is nothing new since then');
      return found;
    };
    if (how === 'list') {
      const found = await look();
      return { ...brief(found), text: listOf(found.commits, max), writer: null };
    }
    const { chosen, label } = this.ai();
    if (!label) throw new DefinitionError('There is no AI on this Mac to write them. You can use the list of changes');
    if (this.writing) throw new DefinitionError('Another text is being written: wait for it to end');
    this.writing = new AbortController();
    try {
      const found = await look();
      const app = this.apps.get(id);
      const request = requestFor({
        name: app.name, platform: found.platform, version: found.version, base: found.base, first: !found.base, max, sample: found.live?.notes ?? null, commits: found.telling,
        language: language ?? found.live?.language ?? (found.live?.notes ? null : this.config.language),
      });
      const text = await writeNotes(chosen === 'own' ? this.config.aiCommand : chosen, request, { env: this.env, max, signal: this.writing.signal, folder: path.join(this.base, 'tmp') });
      return { ...brief(found), text, writer: label };
    } catch (error) {
      throw Object.assign(new DefinitionError(error.message), error.signIn ? { signIn: error.signIn } : {});
    } finally {
      this.writing = null;
    }
  }

  /**
   * What the AI of this Mac thinks of a failure: { text, writer }. It runs nothing, here or in the panel. The output comes
   * already without secrets, and what this Mac knows of now is covered again.
   */
  async explain(id, { failed, language = null }) {
    const { chosen, label } = this.ai();
    if (!label) throw new DefinitionError('There is no AI on this Mac to ask');
    if (this.writing) throw new DefinitionError('Another text is being written: wait for it to end');
    this.writing = new AbortController();
    try {
      const app = this.apps.get(id);
      const secrets = app ? secretsOf(expand(app.folder), app.setup?.signing ? [expand(app.setup.signing)] : []) : [];
      const said = Object.fromEntries(['name', 'kind', 'label', 'command', 'step', 'error', 'output'].map((name) => [name, typeof failed?.[name] === 'string' ? mask(Buffer.from(failed[name].slice(0, 100_000)), secrets).toString('utf8') : null]));
      if (!said.error && !said.output) throw new Error('It left nothing to read');
      const request = requestToExplain({ ...said, language: Object.hasOwn(LANGUAGES, language ?? '') ? language : this.config.language, max: MOST_EXPLANATION });
      return { text: await writeNotes(chosen === 'own' ? this.config.aiCommand : chosen, request, { env: this.env, max: MOST_EXPLANATION, signal: this.writing.signal, folder: path.join(this.base, 'tmp') }), writer: label };
    } catch (error) {
      throw Object.assign(new DefinitionError(error.message), error.signIn ? { signIn: error.signIn } : {});
    } finally {
      this.writing = null;
    }
  }

  async scan() {
    const known = new Map(this.apps.list().map((app) => [expand(app.folder), app.id]));
    return { projects: await scan(this.config.projects, known, (folder) => this.reader.project(folder)), roots: this.config.projects };
  }

  /** The same, with how each one looks: a picture says which project it is before its name does. */
  async projects() {
    const { projects, roots } = await this.scan();
    const left = [...projects];
    const work = async () => {
      for (let one = left.shift(); one; one = left.shift()) one.picture = await this.picture(one).catch(() => null);
    };
    await Promise.all(Array.from({ length: 6 }, work));
    return { projects, roots };
  }

  /** The icon of a project in small, remembered while its file is the same. */
  async picture(project) {
    const stamp = iconStamp(project);
    if (!stamp) return null;
    if (!this.pictures.has(stamp)) {
      const image = await iconImage(project, 96);
      // Where nothing can make it smaller, a big one stays out.
      this.pictures.set(stamp, image && image.length < 80_000 ? `data:image/png;base64,${image.toString('base64')}` : null);
    }
    return this.pictures.get(stamp);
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

  /** Whether a folder is in the home folder, or in one of the places where the projects are. */
  isYours(real) {
    return [HOME, ...this.config.projects.map(expand)].some((root) => fs.existsSync(root) && real.startsWith(`${fs.realpathSync(root)}/`));
  }

  /** A folder the panel asks about. One that the search doesn't show needs a yes on this Mac. */
  async folder(wanted, ends) {
    const text = tilde(expand(String(wanted ?? '').trim()).replace(/\/+$/, ''));
    if (this.allowed && tilde(this.allowed) === text) return this.allowed;
    if (this.apps.list().some((app) => app.folder === text)) return expand(text);
    const { projects } = await this.scan();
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
    if (!this.isYours(real)) throw new DefinitionError('The folder has to be inside your home folder');
    await this.permit(`${t('Let the panel work with this folder of your Mac?')}\n\n${shown(tilde(real), 'Folder', 300)}`, ends, "It wasn't allowed on the Mac");
    return real;
  }

  /** A window of macOS to choose something, on the screen of this Mac and one at a time. What was picked, or null. */
  async window(open) {
    if (this.asking) throw new DefinitionError('Your Mac already has a question on screen: answer that one first');
    if (Date.now() - (this.refusedAt ?? 0) < AFTER_A_NO) throw new DefinitionError('Somebody just said no on your Mac: wait a little to ask again');
    this.asking = true;
    try {
      const picked = await open();
      // Closing it isn't saying no to anything, but nobody opens windows on this Mac without a break.
      if (!picked) this.refusedAt = Date.now() - AFTER_A_NO + 3000;
      return picked;
    } finally {
      this.asking = false;
    }
  }

  /** The one of a folder. Picking it there is also saying yes to it. */
  async chooseFolder() {
    const picked = await this.window(() => this.pick(t('Choose the folder of the app')));
    if (!picked) return { folder: null };
    const real = fs.realpathSync(picked);
    if (!this.isYours(real)) throw new DefinitionError('The folder has to be inside your home folder');
    this.allowed = real;
    return { folder: tilde(real) };
  }

  /** The one of the file of a key. Only where it is goes to the panel, never what it has inside. */
  async chooseFile({ what, app }) {
    if (typeof what !== 'string' || !Object.hasOwn(KEY_FILES, what)) throw new DefinitionError("That isn't one of the files of a key");
    // It opens where that file usually is: what was just downloaded, or the project.
    const folder = what === 'signing' ? this.apps.get(app)?.folder ?? this.allowed : '~/Downloads';
    const from = folder && fs.existsSync(expand(folder)) ? expand(folder) : null;
    const picked = await this.window(() => this.pickFile({ ...KEY_FILES[what], says: t(KEY_FILES[what].says), from }));
    return picked ? chosenFile(what, picked) : { file: null };
  }

  /** What is known of a project before adding it, besides what its files say: how it looks, and what this Mac has for it. */
  async preview(folder, project) {
    const written = Object.fromEntries(Object.entries(project.versions ?? {}).filter(([, source]) => source));
    const [icon, git, versions] = await Promise.all([
      iconImage({ folder, icon: project.icon }).catch(() => null), this.reader.head(folder).catch(() => null), Object.keys(written).length ? this.reader.versions(folder, written).catch(() => ({})) : {},
    ]);
    const all = this.accounts.all();
    const google = all.filter((one) => one.type === 'google');
    const apple = all.filter((one) => one.type === 'apple');
    const { googleKey = null, team = null } = project.setup ?? {};
    return {
      icon: icon && icon.length < 400_000 ? `data:image/png;base64,${icon.toString('base64')}` : null, git, version: versions.version ?? null,
      // The account that this project already uses, or the only one there is.
      google: (google.find((one) => googleKey && expand(one.key) === expand(googleKey)) ?? (google.length === 1 ? google[0] : null))?.id ?? null,
      apple: (apple.find((one) => team && one.team === team) ?? (apple.length === 1 && !team ? apple[0] : null))?.id ?? null,
      googleKey, team, appleKeys: appleKeysIn(HOME),
    };
  }

  async inspect(wanted, ends) {
    const folder = await this.folder(wanted, ends);
    const project = await this.reader.project(folder, { again: true }).catch((error) => {
      throw new DefinitionError(`Couldn't read that project: ${error.message}`);
    });
    // Said yes once: adding it right after doesn't ask again.
    this.allowed = folder;
    const preview = project ? await this.preview(folder, project) : null;
    const marked = this.forEveryone(folder);
    return { project: { preview, ...(project ? { ...project, tasks: shownTasks(project.tasks.map((task) => (marked.has(whatRuns(task.command)) ? { ...task, audience: 'everyone' } : task))) } : { folder: tilde(folder), name: path.basename(folder), kind: null, packages: {}, versions: {}, tasks: [], setup: {} }), added: this.apps.list().find((a) => expand(a.folder) === folder)?.id ?? null } };
  }

  /**
   * The actions somebody chose: ready-made ones, lanes and scripts of the project, and commands written by hand. What
   * reached everyone still does when it is added again, unless it is a person who says otherwise. The ones that nobody
   * would guess by their name are `kept`.
   */
  async actionsFrom(project, { recipes = [], tasks = [], commands = [] }, { name, folder, person }, taken, ends) {
    const ids = [...taken];
    const [marked, kept] = [this.forEveryone(folder), []];
    const add = (action) => {
      ids.push(action.id);
      if (action.recipe || !marked.has(whatRuns(action.command)) || (person && action.audience !== 'everyone')) return action;
      if (action.audience !== 'everyone' || reachOf(action.group, action.id) !== 'everyone') kept.push(action.id);
      return { ...action, audience: 'everyone' };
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
    const actions = [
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
    return { actions, kept };
  }

  /** `person` says whether there is one asking: some things are only theirs to say. */
  async add(wanted, ends, person) {
    const folder = this.allowed && tilde(this.allowed) === wanted.folder ? this.allowed : await this.folder(wanted.folder, ends);
    if (this.apps.list().some((app) => expand(app.folder) === folder)) throw new DefinitionError('That app is already in the panel');
    const project = await this.reader.project(folder).catch(() => null);
    const name = String(wanted.name || project?.name || path.basename(folder)).trim();
    const recipes = wanted.recipes ?? [];
    const { actions, kept } = await this.actionsFrom(project, wanted, { name, folder, person }, [], ends);
    const app = this.apps.save({
      id: freeId(name, [SYSTEM, ...this.apps.list().map((a) => a.id)]), name, folder: tilde(folder), icon: project?.icon ?? null, packages: clean({ ...project?.packages, ...clean(wanted.packages ?? {}) }),
      versions: this.versionsFor(project, recipes), setup: recipes.length ? { kind: project?.kind, ...clean(wanted.setup ?? {}) } : null,
      actions,
    });
    this.keepForEveryone(folder, [], app.actions);
    await this.sync();
    return { id: app.id, ...(kept.length ? { kept } : {}) };
  }

  /** With recipes the build numbers are the ones the stores have, not the ones written in the project. */
  versionsFor(project, recipes) {
    const versions = { ...project?.versions };
    for (const platform of ['android', 'ios']) if (recipes.some((id) => RECIPES[id]?.bumps.includes(platform))) versions[platform] = { last: true };
    return versions;
  }

  async edit(id, changes, ends, person) {
    const asked = this.apps.get(id);
    if (!asked) throw new DefinitionError('That app is gone');
    const folder = expand(asked.folder);
    // What can't be is said before anybody is asked about the rest.
    this.edited(asked, changes, { person });
    // All that takes a while goes first: reading the project, and a question on the screen of this Mac.
    const project = await this.reader.project(folder, { again: Boolean(changes.reread) }).catch(() => null);
    const more = { recipes: changes.recipes ?? [], tasks: changes.tasks ?? [], commands: changes.commands ?? [] };
    const added = more.tasks.length || more.recipes.length || more.commands.length
      ? await this.actionsFrom(project, more, { name: changes.name === undefined ? asked.name : String(changes.name).trim(), folder, person }, asked.actions.map((a) => a.id), ends) : null;
    // From here on nothing waits, and it starts from how the app is now: what somebody else changed meanwhile stays, like
    // that it doesn't go out by itself any more.
    const app = this.apps.get(id);
    if (app?.folder !== asked.folder) throw new DefinitionError('That app is gone');
    if (changes.reread && !project) throw new DefinitionError("Couldn't read that project");
    const { next, kept } = this.edited(app, changes, { person, project, added });
    this.keepForEveryone(folder, app.actions, this.apps.save(next).actions);
    await this.sync();
    return { id, ...(kept.length ? { kept } : {}) };
  }

  /** An app with its changes, and which actions still reach everyone although somebody said otherwise: { next, kept }. */
  edited(app, changes, { person, project = null, added = null }) {
    const next = structuredClone(app);
    const kept = [];
    if (changes.name !== undefined) next.name = String(changes.name).trim();
    if (changes.packages) next.packages = clean({ ...next.packages, ...changes.packages });
    if (changes.addons) next.addons = { ...next.addons, ...changes.addons };
    if (changes.autoApprove !== undefined) {
      if (changes.autoApprove === true && !person) throw new DefinitionError('Only a person can say that: in the panel, or in a terminal with fastlane-gui auto-approve');
      next.autoApprove = changes.autoApprove === true;
    }
    for (const change of changes.actions ?? []) {
      const action = next.actions.find((a) => a.id === change.id);
      if (!action) throw new DefinitionError(`The action “${change.id}” is gone`);
      // It is what makes it wait for a yes, so whoever takes that away has to be a person too.
      const stays = isForEveryone(action) && ![undefined, 'everyone'].includes(change.audience) && !person;
      if (stays) kept.push(action.id);
      for (const field of ['label', 'description', 'group', 'audience', 'hidden']) if (change[field] !== undefined && !(field === 'audience' && (action.recipe || stays))) action[field] = change[field];
    }
    if (changes.remove) next.actions = next.actions.filter((a) => !changes.remove.includes(a.id));
    if (changes.reread && project) this.reread(next, project);
    for (const action of added?.actions ?? []) {
      const own = freeId(action.id, next.actions.map((a) => a.id));
      if (added.kept.includes(action.id)) kept.push(own);
      next.actions.push({ ...action, id: own });
    }
    const recipes = next.actions.filter((a) => a.recipe).map((a) => a.recipe);
    if (recipes.length) {
      next.setup = { kind: next.setup?.kind ?? project?.kind, ...next.setup, ...changes.setup };
      for (const [platform, source] of Object.entries(this.versionsFor(project, recipes))) if (source?.last && !next.versions[platform]) next.versions[platform] = source;
    }
    if (changes.order) next.actions.sort((a, b) => changes.order.indexOf(a.id) - changes.order.indexOf(b.id));
    return { next, kept };
  }

  /** What an app is goes back to what its folder says now. How it is published stays as it was. */
  reread(app, project) {
    app.packages = clean({ ...app.packages, ...clean(project.packages) });
    app.icon = project.icon ?? app.icon;
    // A lane that learned to take what's new since it was added.
    app.actions = app.actions.map((action) => {
      const task = action.group === 'release' && !action.inputs.some((input) => input.type === 'notes') && project.tasks.find((one) => one.takes && one.command.join(' ') === action.command.join(' '));
      return task ? withNotes(task, action) : action;
    });
    // A number that the Mac or the lanes keep in their own way is left alone.
    for (const [name, source] of Object.entries(project.versions ?? {})) {
      const old = app.versions[name];
      if (source && (!old || (old.file && !fs.existsSync(path.join(expand(app.folder), old.file))))) app.versions[name] = source;
    }
  }

  async remove(id) {
    const app = this.apps.get(id);
    if (!app) throw new DefinitionError('That app is gone');
    this.apps.remove(id);
    this.keep({ [id]: undefined });
    this.keepForEveryone(expand(app.folder), app.actions);
    this.listings.forget(id);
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

  /**
   * Whether an account gets to an app in its store, by the identifier that it has there, or a key.properties has what it
   * takes. See check.mjs.
   */
  async checkAccount({ type, id, app, file, folder }) {
    if (type === 'signing') {
      const known = this.apps.list().some((one) => one.folder === folder) || (this.allowed && tilde(this.allowed) === folder);
      return checkSigning(expand(String(file ?? '')), known ? expand(folder) : null);
    }
    const account = this.accounts.get(type, id);
    if (!account) throw new DefinitionError('That account is gone');
    if (!/^[\w.-]{1,155}$/.test(app ?? '')) throw new DefinitionError('Say of which app, with its identifier in the store');
    const key = expand(account.key);
    if (!fs.existsSync(key)) return { ok: false, why: 'gone' };
    if (type === 'apple') return checkApple(app, { ...account, key });
    // Asking Google Play opens a draft, and the one of a release that is going would be lost.
    if (this.apps.list().some((one) => one.packages.android === app && this.busy(one.id))) return { ok: false, why: 'busy' };
    return this.lookAtPlay(app, () => checkGoogle(app, key));
  }

  /** The environment with the Java of this Mac first: macOS doesn't find by itself the one that Homebrew installs. */
  withJava() {
    const home = this.toolbox?.known?.javas?.[0]?.home;
    return home ? { ...this.env, JAVA_HOME: home, PATH: [path.join(home, 'bin'), this.env.PATH].join(':') } : this.env;
  }

  async removeAccount({ type, id }) {
    const used = this.apps.list().filter((app) => app.setup?.[type] === id);
    if (used.length) throw new DefinitionError(used.length === 1 ? `${used[0].name} uses it: choose another one there first` : `${used.map((app) => app.name).join(', ')} use it: choose another one there first`);
    this.accounts.remove(type, id);
    await this.sync();
    return { ok: true };
  }

  /** The iPhones and iPads that this Mac knows, to register one. Only Xcode has that list: `xcode` says whether it is here. */
  async devices() {
    const [xcode] = this.toolbox?.known?.xcodes ?? [];
    return { xcode: Boolean(xcode), devices: xcode ? await devicesOf({ env: this.env, developer: xcode.developer }) : [] };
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

/** The keys of App Store Connect in the places where the tools of Apple look for them: [{ keyId, path }]. */
function appleKeysIn(home) {
  return ['.appstoreconnect/private_keys', '.private_keys', 'private_keys'].flatMap((place) => {
    const folder = path.join(home, place);
    return (fs.existsSync(folder) ? fs.readdirSync(folder) : []).flatMap((name) => {
      const keyId = /^AuthKey_([A-Z0-9]{8,14})\.p8$/.exec(name)?.[1];
      return keyId ? [{ keyId, path: tilde(path.join(folder, name)) }] : [];
    });
  }).slice(0, 20);
}

/** What somebody picks in the window of macOS, or null. */
function pickFolder(prompt) {
  if (process.platform !== 'darwin') throw new DefinitionError('This machine has no window to choose it: write the folder');
  const script = 'on run argv\n  tell current application to activate\n  return POSIX path of (choose folder with prompt (item 1 of argv))\nend run';
  return new Promise((resolve) => execFile('/usr/bin/osascript', ['-e', script, prompt], { timeout: PATIENCE }, (error, stdout) => resolve(error ? null : stdout.trim() || null)));
}

/** The country of this Mac, which is where its App Store looks first. */
function regionOf() {
  const said = process.platform === 'darwin' ? spawnSync('/usr/bin/defaults', ['read', '-g', 'AppleLocale'], { encoding: 'utf8' }).stdout : process.env.LANG;
  return /[a-z]{2,3}[_-]([A-Z]{2})\b/.exec(said ?? '')?.[1].toLowerCase() ?? 'us';
}

/** What changed, as it goes to the panel: enough to see where it counts from, and what it counts. */
const brief = ({ platform, version, live, bases, base, why, commits, telling }) => ({
  platform, version, why, total: commits.length, count: telling.length, live: live && { version: live.version, build: live.build, at: live.at }, base: base && point(base), bases: bases.slice(0, 30).map(point),
  commits: telling.slice(-200).reverse().map(({ commit, subject, at }) => ({ commit: commit.slice(0, 9), subject: subject.slice(0, 160), at })),
});
const point = ({ version, build, commit, at, from }) => ({ version, build, commit, at, from });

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
