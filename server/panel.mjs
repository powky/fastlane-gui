// The panel: the web and its API, the queue of runs, and the link with the Mac that runs them.
//
// The Mac always connects from its side, through an ssh tunnel, and only from there can it use /agent and /mac: those
// routes ask for its token and for a loopback connection. People use /api with a session from their password (or from
// `fastlane-gui open`), sent in a header: there are no cookies, so no other site can act with it. What comes from outside,
// through a tunnel or a proxy, is only ever somebody with a session (origin.mjs).
// The panel asks the Mac for actions by name. The commands are on the Mac (shared/definition.mjs).

import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

import { checkDefinition, checkInputs, InputError, inputsFor } from '../shared/definition.mjs';
import { LONGEST_REASON, STOPPED, summaryFrom } from '../shared/outcome.mjs';
import { phasesOf, PRESETS, relevantPart } from '../shared/phases.mjs';
import { isActive } from '../shared/format.mjs';
import { codeOf, firstOf, lookAgain, runsOf, seenOf, stoppedBy, takesCode, versionsOver } from '../shared/going.mjs';
import { LANGUAGES } from '../shared/i18n.mjs';
import { installOf, lacksOf, reasonOf } from '../shared/lacks.mjs';
import { isBrake } from '../shared/recipes.mjs';
import { inputsNow, isStep, talksTo, whatGoes } from '../shared/stores.mjs';
import { MOVED } from '../shared/troubles.mjs';
import { Attempts, checkPassword, deviceName, hashPassword, HOUSE, isEasy, isOldHash, LoginCodes, MIN_PASSWORD, newToken, SESSION_IDLE, STREET } from './auth.mjs';
import { HttpError, readBytes, readJson, send, Streams } from './http.mjs';
import { createListings } from './listing.mjs';
import { originOf } from './origin.mjs';
import { isInHouse } from './reach.mjs';
import { remoteFrom } from './remote.mjs';
import { Store } from './store.mjs';
import { StoreAnswers } from './stores.mjs';

const KEEP_RUNS_WITH_FILES = 4;
const KEEP_BACKUPS = 14;
/** A queued run doesn't start by surprise a day later, when the Mac comes back. */
const QUEUE_LIFE = 12 * 3600e3;
const WAITING_LIFE = 24 * 3600e3;
const OFFLINE_AFTER = 5000;
const TICKET_LIFE = 10 * 60e3;
const PARALLEL_LIGHT = 3;
/** Some questions wait for somebody to answer a dialog on the Mac. */
const SLOW = 120_000;
/** And an AI takes its time to write. */
const WRITING = 175_000;
/** What the Mac said last can be a minute old. One that doesn't say it again in this time is like one that is offline. */
const FRESH = 10_000;
/** Each password that is checked takes 32MB and a while of a processor: from outside, only a couple at a time. */
const MOST_CHECKING = 2;
/** And the ones of nobody known that are halfway: with more, they would take all the places of the door from who is at home. */
const MOST_STRANGERS = 60;
const PLATFORMS = ['android', 'ios', 'both'];

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const FILE_TYPES = { apk: 'application/vnd.android.package-archive' };
const PAGE_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-cache',
};
const SHARED = new Set(['addons.mjs', 'definition.mjs', 'es.mjs', 'format.mjs', 'going.mjs', 'i18n.mjs', 'lacks.mjs', 'listing.mjs', 'notes.mjs', 'outcome.mjs', 'phases.mjs', 'qr.mjs', 'recipes.mjs', 'steps.mjs', 'stores.mjs', 'tasks.mjs', 'troubles.mjs']);

const PRESET_NAMES = Object.keys(PRESETS);

/** The Mac at the other end: its event stream, and the questions waiting for an answer. */
class AgentLink {
  constructor(onChange) {
    this.onChange = onChange;
    this.res = null;
    this.host = null;
    this.platform = 'darwin';
    this.seenAt = null;
    this.online = false;
    this.questions = new Map();
  }

  attach(req, res, streams) {
    this.res?.destroy();
    this.res = res;
    clearTimeout(this.leaving);
    streams.add(req, res, {
      onClose: () => {
        if (this.res !== res) return;
        this.res = null;
        this.seenAt = Date.now();
        // Changing networks or waking up cuts it for a second or two: that isn't being offline.
        this.leaving = setTimeout(() => this.setOnline(false), OFFLINE_AFTER).unref();
      },
    });
    this.setOnline(true);
  }

  setOnline(value) {
    this.seenAt = Date.now();
    if (this.online === value) return;
    this.online = value;
    if (!value) {
      for (const question of this.questions.values()) question.reject(new HttpError(503, 'The Mac went offline'));
      this.questions.clear();
    }
    this.onChange();
  }

  send(message) {
    if (!this.res) return false;
    this.res.write(`data: ${JSON.stringify(message)}\n\n`);
    return true;
  }

  ask(kind, payload = {}, timeout = 30_000) {
    const id = randomBytes(8).toString('hex');
    if (!this.send({ type: 'ask', id, kind, ...payload })) throw new HttpError(503, "The Mac isn't connected");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.questions.delete(id);
        reject(new HttpError(504, "The Mac didn't answer in time"));
      }, timeout);
      const done = (finish) => (value) => {
        clearTimeout(timer);
        this.questions.delete(id);
        finish(value);
      };
      this.questions.set(id, { resolve: done(resolve), reject: done(reject) });
    });
  }

  answer(id, body) {
    const question = this.questions.get(id);
    if (!question) return;
    if (body.ok) question.resolve(body.result);
    else question.reject(new HttpError(422, String(body.error ?? "The Mac couldn't do it").slice(0, 500), body.signIn ? { signIn: String(body.signIn).slice(0, 80) } : {}));
  }

  view() {
    return { online: this.online, host: this.host, seenAt: this.seenAt, platform: this.platform };
  }
}

/**
 * `hosts` are names of your own for the panel, for when it sits behind a reverse proxy. `reach` says whether it answers to
 * other devices of the network, and at which addresses: { lan, addresses, container }. See reach.mjs. `gateway` is where the
 * tunnels of its server come from, in a container. `moment` is how long after publishing something its store is asked, in ms.
 */
export function createPanel({ data, web, shared, hosts = [], reach = () => ({ lan: false, addresses: [] }), gateway = null, now = Date.now, moment, log = (line) => console.error(line) }) {
  const files = path.join(data, 'artifacts');
  const backups = path.join(data, 'backups');
  for (const dir of [files, backups]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  // Uploads the last stop cut in half; the Mac sends them again.
  for (const cut of fs.globSync('*/*.partial', { cwd: files })) fs.rmSync(path.join(files, cut), { force: true });

  const store = new Store(path.join(data, 'panel.db'), { now });
  const codes = new LoginCodes(now);
  const attempts = new Attempts(now);
  const browsers = new Streams();
  const macs = new Streams();
  const tickets = new Map();
  /** What is being downloaded, and the session of who does it. */
  const downloads = new Map();
  const agent = new AgentLink(() => browsers.send({ type: 'agent', agent: agent.view() }));
  const lastSeen = store.setting('agent');
  if (lastSeen) Object.assign(agent, JSON.parse(lastSeen));
  agent.platform = store.setting('platform') ?? 'darwin';
  const storeAnswers = new StoreAnswers({ store, agent, accounts: () => accounts(), announce: (id) => announceApp(id), now, moment });

  // ── what the web sees ─────────────────────────────────────────────────────

  /** What each key of an app is for, and whether it is on the Mac. */
  function keysIn({ definition, facts }) {
    const status = new Map((facts.keys ?? []).map((k) => [k.id, k]));
    return definition.keys.map((k) => ({ id: k.id, label: k.label, hint: k.hint, need: k.need, ok: status.get(k.id)?.ok ?? false, missing: status.get(k.id)?.missing ?? [] }));
  }

  /** What is new in a version while somebody writes it on the Mac, by app: [{ platform, version, branch, how }]. */
  const writing = new Map();

  function appView(app) {
    const { definition: d, facts } = app;
    const last = store.lastByAction(app.id);
    const answers = store.answers(app.id);
    const stores = storeAnswers.view(app);
    return {
      id: app.id,
      name: d.name,
      folder: d.folder,
      icon: app.iconHash ? `/icons/${app.iconHash}.png` : null,
      packages: d.packages,
      links: d.links,
      problem: facts.problem ?? null,
      versions: facts.versions ?? {},
      git: facts.git ?? null,
      setup: d.setup,
      system: d.system,
      autoApprove: d.autoApprove === true,
      kind: d.setup?.kind ?? facts.kind ?? null,
      options: facts.options ?? {},
      tools: facts.tools ?? [],
      addons: facts.addons ?? [],
      notes: store.notes(app.id, facts.versions?.version),
      olderNotes: store.olderNotes(app.id, facts.versions?.version),
      stores,
      listing: listings.summary(app),
      writing: writing.get(app.id) ?? [],
      keys: keysIn(app),
      actions: d.actions.map((a) => ({
        id: a.id, recipe: a.recipe, group: a.group, label: a.label, description: a.description, platform: a.platform, where: a.where, command: a.command.join(' '), inputs: inputsNow(stores, a, inputsFor(d, a, facts.options ?? {}, answers[a.id])), audience: a.audience,
        confirm: a.confirm, bumps: a.bumps, keys: a.keys, files: a.artifacts.map((f) => f.kind), hidden: a.hidden, phases: phasesOf({ ...d, kind: facts.kind }, a).map(([label]) => label),
        estimateMs: store.estimate(app.id, a.id), last: last[a.id] ?? null,
      })),
    };
  }

  /** The store accounts of the Mac, by name: whether they are in place, never what they hold. */
  const accounts = () => JSON.parse(store.setting('accounts') ?? '[]');
  const listings = createListings({ store, data, agent, accounts, announce: announceApp, now, log });

  function syncAccounts(list) {
    if (!Array.isArray(list)) return;
    const clean = list.slice(0, 50).map((a) => ({
      type: a.type === 'apple' ? 'apple' : 'google', id: String(a.id).slice(0, 40), name: String(a.name).slice(0, 40), ok: a.ok === true, missing: (a.missing ?? []).map((file) => String(file).slice(0, 300)),
      email: a.email ? String(a.email).slice(0, 200) : null, team: a.team ? String(a.team).slice(0, 20) : null,
    }));
    const text = JSON.stringify(clean);
    if (text === store.setting('accounts')) return;
    store.setSetting('accounts', text);
    browsers.send({ type: 'accounts', accounts: clean });
  }

  /** The AIs of the Mac that can write the notes of a version, and which one does: { chosen, label, there }. */
  const ai = () => JSON.parse(store.setting('ai') ?? '{"chosen":null,"label":null,"there":[]}');

  function syncAi(found) {
    if (!found || typeof found !== 'object') return;
    const name = (value) => (value ? String(value).slice(0, 40) : null);
    const clean = { chosen: name(found.chosen), label: name(found.label), there: (Array.isArray(found.there) ? found.there : []).slice(0, 12).map((one) => ({ id: name(one.id), label: name(one.label) })) };
    const text = JSON.stringify(clean);
    if (text === store.setting('ai')) return;
    store.setSetting('ai', text);
    browsers.send({ type: 'ai', ai: clean });
  }

  const state = () => ({
    now: now(),
    agent: agent.view(),
    apps: store.apps().map(appView),
    accounts: accounts(),
    ai: ai(),
    active: store.active(),
    recent: store.history({ limit: 30 }),
    hasPassword: store.setting('password') !== null,
    reach: reachNow(),
  });

  function announceApp(id) {
    const app = store.app(id);
    if (app) browsers.send({ type: 'app', app: appView(app) });
  }

  function announceRun(run) {
    browsers.send({ type: 'run', run });
    if (!isActive(run)) announceApp(run.app);
    return run;
  }

  // ── the queue ─────────────────────────────────────────────────────────────

  function newId() {
    return `${new Date(now()).toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${randomBytes(2).toString('hex')}`;
  }

  function requestRun({ app: appId, action: actionId, inputs, seen }, by) {
    const app = store.app(String(appId ?? ''));
    if (!app) throw new HttpError(404, `There is no app “${appId}”`);
    const action = app.definition.actions.find((a) => a.id === actionId);
    if (!action) throw new HttpError(404, `${app.definition.name} doesn't have the action “${actionId}”`);
    // What no other answer solves goes first.
    if (app.facts.problem) throw new HttpError(409, app.facts.problem);
    const lacks = lacksOf(whatIsThere(app), action);
    refuse(lacks);
    const { versions = {}, options = {}, git = null } = app.facts;
    let values;
    try {
      // What the store said can be old: it says where a step starts, and turns nobody down.
      const asks = asksOf(app, action);
      const given = { ...inputs };
      const platform = action.platform ?? 'both';
      const branch = given.branch && options.branches?.find((one) => [one.value, one.label, one.also].includes(given.branch))?.value;
      for (const input of asks) {
        if (input.type !== 'notes' || given[input.id] != null) continue;
        // Whoever says nothing about what is new expects what there is, and it isn't there yet.
        const going = (writing.get(app.id) ?? []).some((one) => one.platform === platform && (branch ? one.branch === branch : one.version === (versions.version ?? '')));
        if (going) throw new HttpError(409, "What's new is being written now. Wait to read it before it goes out, or publish without it", { writing: true });
        // The notes that this version already has. Of a branch, its version isn't known here.
        if (!given.branch) given[input.id] = store.notes(app.id, versions.version)[platform]?.text;
      }
      values = checkInputs(action, given, asks);
    } catch (error) {
      if (error instanceof InputError) throw new HttpError(400, error.message, error.input ? { input: error.input } : {});
      throw error;
    }
    // What stops a release doesn't wait for what was going to give it to more people.
    const same = store.active().find((r) => r.app === app.id && r.action === action.id && (!isBrake(action, values) || isBrake(action, r.inputs)));
    if (same) throw new HttpError(409, same.status === 'running' ? `“${action.label}” is already running` : `“${action.label}” is already in the queue`, { run: same.id });
    const plan = listings.planFor(app, action, seen?.listing);
    // What reaches everyone needs a person's yes: from the command it waits for it, unless a person said that this app doesn't.
    const everyone = action.audience === 'everyone';
    // Nobody is going to look at which version it is: when that isn't known, a person has to. What stops a release never waits.
    const isKnown = !isStep(action) || isBrake(action, values) || goesOf(app, action, values) !== null;
    const auto = everyone && by !== 'web' && goesByItself(app) && isKnown;
    const waits = everyone && by !== 'web' && !auto;
    const asked = store.addRun({
      id: newId(), app: app.id, action: action.id, label: action.label, group: action.group, platform: action.platform, audience: action.audience, place: action.where, inputs: values,
      status: waits ? 'waiting' : 'queued', requestedBy: by, requestedAt: now(), bumps: action.bumps,
      // Until it starts, this is all that is known of what goes out: whoever has to say yes needs it.
      asked: {
        versions: values.branch ? null : versions, git: takesCode(app.definition, action) ? codeOf({ git, options }, values) : null, missing: lacks.maybe.map(({ id }) => id), runs: runsOf(action), stores: talksTo(app.definition, action),
        ...(plan?.version ? { open: plan.version.open } : {}), ...(everyone && !waits ? { agreed: agreedOn(app, action, values) } : {}), ...(auto ? { auto } : {}),
        // While it waits, the store is asked again: what is old now would only say that it isn't that one any more.
        ...(waits && isStep(action) ? { goes: storeAnswers.isOld(app) ? null : goesOf(app, action, values) } : {}),
      },
    });
    const run = isKnown || !waits || !goesByItself(app) ? asked : store.updateRun(asked.id, { note: "It isn't known which version goes out, as the store couldn't be asked. This one waits for you." });
    if (plan) store.setPlan(run.id, plan);
    announceRun(run);
    // Its answers are the ones that the next one starts from, on any device.
    announceApp(app.id);
    if (!waits) {
      makeWay(run, action);
      agent.send({ type: 'wake' });
    }
    // Whoever has to say yes needs to know which version it is, and nobody may have asked that store in days.
    if (waits && isStep(action)) storeAnswers.look(app);
    return run;
  }

  /** Once somebody stops a release, what was going to give it to more people and hasn't started doesn't go out behind it. */
  function makeWay(run, action) {
    for (const { id } of stoppedBy(run, action, run.inputs, store.active())) announceRun(store.updateRun(id, { status: 'cancelled', endedAt: now(), note: STOPPED }));
  }

  /** The version that a step takes now, by what its store said last, for the job to take that one and no other. Null when nobody knows. */
  function goesOf(app, action, values) {
    const { one = null } = whatGoes(storeAnswers.view(app), action.recipe, values, now()) ?? {};
    return one && { version: one.version, build: one.build };
  }

  const whatIsThere = (app) => ({ system: app.definition.system, keys: keysIn(app), tools: app.facts.tools ?? [] });

  /** What is known to fail doesn't start: it costs minutes to find it out. */
  function refuse({ keys: [key], tools }) {
    if (key) throw new HttpError(409, `“${key.label}” is missing${key.hint ? `: ${key.hint}` : key.missing.length ? ` (${key.missing.join(', ')})` : ''}`);
    if (tools.length) throw new HttpError(409, reasonOf(tools), { missing: tools.map(({ id, label, how = null, link = null }) => ({ id, label, how, link })), install: installOf(tools) });
  }

  /**
   * What was in front of whoever says yes to a job: the code that it takes, or the version that it takes further in a store.
   * Null when it takes neither. The Mac looks again right before it starts, and it has to be still this one. `asked` is what
   * was known of it when it was asked.
   */
  function agreedOn(app, action, inputs, asked = null) {
    const { definition, facts } = app;
    if (isStep(action)) return { goes: goesOf(app, action, inputs) };
    return takesCode(definition, action) ? { git: codeOf(facts, inputs) ?? asked?.git ?? null, versions: inputs.branch ? asked?.versions ?? null : facts.versions ?? null } : null;
  }

  /** Whether what reaches everyone goes out of this app without waiting for a person, because a person said so. */
  const goesByItself = (app) => app?.definition.autoApprove === true;

  /** What went out by itself isn't what was asked for any more. Nobody is there to look at it: whoever asked has to ask again. */
  const failMoved = (run) => endRun(run, { status: 'failed', error: MOVED });

  /** A job that was on its way waits for a yes, and says why. It is compared with what somebody said yes to, if they did. */
  function waitAgain(run) {
    const { agreed, auto, ...asked } = run.asked ?? {};
    const note = auto && !goesByItself(store.app(run.app)) ? 'Since it was asked, somebody said that this app waits for a yes again.'
      : run.audience === 'everyone' ? 'It changed between the yes and the moment to start, so nothing was done.' : 'Since it was asked, somebody said that it reaches everyone: now it needs a yes.';
    const again = announceRun(store.updateRun(run.id, { status: 'waiting', audience: 'everyone', startedAt: null, note, asked: { ...asked, ...agreed } }));
    askVersions(again).catch(() => {});
    // Whoever has to say yes again needs to know which version it is now.
    const app = store.app(again.app);
    if (isStep(app?.definition.actions.find((a) => a.id === again.action))) storeAnswers.fresh(app);
    return again;
  }

  /** A yes is to what was asked for: another thing that took its name in the meantime has to be asked for on its own. */
  function sameAsAsked({ audience, asked }, action) {
    if ([audience, action.audience].includes('everyone') && asked?.runs && asked.runs !== runsOf(action)) throw new HttpError(409, 'What it runs was changed after it was asked. Ask for it again');
  }

  /** The versions of a branch are only on the Mac: they are asked for as soon as there is a job of it. */
  async function askVersions(run) {
    if (!run.inputs.branch || !run.asked?.git || !agent.online) return run;
    const { versions } = await agent.ask('branch', { app: run.app, branch: run.inputs.branch }, FRESH);
    // Somebody can have said yes to it in the meantime, and that is written there too.
    return announceRun(store.updateRun(run.id, { asked: { ...theRun(run.id).asked, versions: versionsOver(store.app(run.app)?.facts.versions, versions, run.bumps) } }));
  }

  /** Asks the Mac how everything is now: the code, the keys, the branches. Without it, what it said last is what there is. */
  const macNow = async () => agent.online && agent.ask('sync', {}, FRESH).catch(() => {});

  /**
   * Why a yes isn't good for what goes out now, or null, after asking again: in the meantime somebody can go on working in
   * that folder, or give another version to its testers. `seen` is what the page or the terminal of whoever says it was
   * showing, in parts, and without one of them, what this panel knew.
   */
  async function changedSince({ app: id, action: actionId, inputs }, seen) {
    const there = () => {
      const app = store.app(id);
      return { app, action: app?.definition.actions.find((a) => a.id === actionId) ?? null };
    };
    const look = () => {
      const { app, action } = there();
      if (!action) return {};
      // Which version goes depends on the answers, also on the ones that nobody gave.
      return seenOf({ ...app.facts, system: app.definition.system, stores: storeAnswers.view(app) }, action, isStep(action) ? answersOf(app, action, inputs) : inputs);
    };
    const before = { ...look(), ...seen };
    await Promise.all([macNow(), isStep(there().action) && storeAnswers.fresh(there().app)]);
    return lookAgain(before, look());
  }

  /** What an action asks for, with what it starts from: the last answers, and how its store is now. */
  const asksOf = (app, action) => inputsNow(storeAnswers.view(app), action, inputsFor(app.definition, action, app.facts.options ?? {}, store.answers(app.id)[action.id]));
  /** The answers of an action with the ones that nobody gave, as a job of it would have them. */
  const answersOf = (app, action, given) => Object.fromEntries(asksOf(app, action).map((input) => [input.id, given?.[input.id] ?? input.default ?? '']));

  /** The next run the Mac should start, already marked as running, or null. */
  function claim() {
    expire();
    const active = store.active();
    const running = active.filter((r) => r.status === 'running');
    for (const run of active) {
      if (run.status !== 'queued') continue;
      if (run.place === 'mac' && running.some((r) => r.place === 'mac')) continue;
      if (run.place !== 'mac' && running.filter((r) => r.place !== 'mac').length >= PARALLEL_LIGHT) continue;
      if (firstOf({ id: run.id, place: run.place, stores: run.asked?.stores }, running)) continue;
      const app = store.app(run.app);
      if (!app) {
        announceRun(store.updateRun(run.id, { status: 'failed', endedAt: now(), error: 'The app is no longer in the panel.' }));
        continue;
      }
      if (run.asked?.auto && !goesByItself(app)) {
        waitAgain(run);
        continue;
      }
      // Its file or its folder isn't right now: it keeps its place until it is, or until it expires.
      if (app.facts.problem) continue;
      // Something went missing while it waited: it is said now, and not after building for a while.
      const action = app.definition.actions.find((a) => a.id === run.action);
      if (action?.audience === 'everyone' && run.audience !== 'everyone') {
        waitAgain(run);
        continue;
      }
      try {
        if (action) refuse(lacksOf(whatIsThere(app), action));
        if (action) sameAsAsked(run, action);
      } catch (error) {
        announceRun(store.updateRun(run.id, { status: 'failed', endedAt: now(), error: error.message }));
        continue;
      }
      return announceRun(store.updateRun(run.id, { status: 'running', startedAt: now() }));
    }
    return null;
  }

  function expire() {
    for (const run of store.active()) {
      const age = now() - (run.approvedAt ?? run.requestedAt);
      if ((run.status === 'queued' && age > QUEUE_LIFE) || (run.status === 'waiting' && age > WAITING_LIFE)) {
        announceRun(store.updateRun(run.id, { status: 'expired', endedAt: now() }));
      }
    }
  }

  function theRun(id) {
    const run = store.run(id);
    if (!run) throw new HttpError(404, "That job doesn't exist");
    return run;
  }

  function cancelRun(id) {
    const run = theRun(id);
    if (run.status === 'waiting' || run.status === 'queued') return announceRun(store.updateRun(id, { status: 'cancelled', endedAt: now() }));
    if (run.status !== 'running') throw new HttpError(409, 'It already ended');
    const updated = store.updateRun(id, { cancelRequested: true });
    agent.send({ type: 'cancel', id });
    return announceRun(updated);
  }

  async function approveRun(id, seen) {
    const waiting = () => {
      const run = theRun(id);
      if (run.status !== 'waiting') throw new HttpError(409, 'It no longer waits for permission');
      return run;
    };
    const changed = await changedSince(waiting(), seen);
    const run = waiting();
    const app = store.app(run.app);
    const action = app?.definition.actions.find((a) => a.id === run.action);
    if (action) refuse(lacksOf(whatIsThere(app), action));
    if (action) sameAsAsked(run, action);
    if (changed) throw new HttpError(409, changed, { changed: true });
    const updated = announceRun(store.updateRun(id, { status: 'queued', approvedAt: now(), note: null, ...(action ? { asked: { ...run.asked, agreed: agreedOn(app, action, run.inputs, run.asked) } } : {}) }));
    if (action) makeWay(updated, action);
    agent.send({ type: 'wake' });
    return updated;
  }

  /**
   * What the AI of the Mac thinks of a failure. It gets the part of the output that matters, which came here without
   * secrets, and what it says stays with the job.
   */
  async function explainRun(id, { language, again }) {
    const run = theRun(id);
    if (run.status !== 'failed') throw new HttpError(409, "It didn't fail, so there is nothing to explain");
    if (run.explanation && again !== true) return run;
    const app = store.app(run.app);
    const failed = {
      name: app?.definition.system ? null : app?.definition.name ?? null, kind: app?.definition.setup?.kind ?? app?.facts.kind ?? null, label: run.label, command: run.command, error: run.error,
      step: run.phases.find((phase) => phase.state === 'failed')?.label ?? null, output: relevantPart(store.log(id).data.toString('utf8'), run.error),
    };
    const found = await agent.ask('explain', { app: run.app, failed, language: Object.hasOwn(LANGUAGES, language ?? '') ? language : null }, WRITING);
    const text = String(found?.text ?? '').replace(/[^\P{Cc}\n]+/gu, '').trim().slice(0, 4000);
    if (!text) throw new HttpError(422, 'It had nothing to say');
    return announceRun(store.updateRun(id, { explanation: { text, writer: String(found.writer ?? '').slice(0, 40), at: now() } }));
  }

  // ── what the store says of each version ───────────────────────────────────

  const appIn = (id) => {
    const app = store.app(id);
    if (!app) throw new HttpError(404, `There is no app “${id}”`);
    return app;
  };
  const platformIn = (value) => {
    if (!PLATFORMS.includes(value)) throw new HttpError(400, 'Say which store: android or ios');
    return value;
  };
  const versionIn = (app, value) => String(value ?? app.facts.versions?.version ?? '').slice(0, 40);

  function keepNote(id, { version, platform, text, restore }) {
    const app = appIn(id);
    const [of, where] = [versionIn(app, version), platformIn(platform)];
    if (!restore && (typeof text !== 'string' || text.length > 4000)) throw new HttpError(400, 'The text can have up to 4000 characters');
    const note = restore ? store.restoreNote(id, of, where) : store.setNote(id, of, where, { text: text.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]+/gu, '') });
    announceApp(id);
    return { version: of, note };
  }

  /** The ones that are being written now, of one version. */
  const writingOf = (id, version) => (writing.get(id) ?? []).filter((one) => one.version === version);

  /** What changed since the version that people have, as the Mac says it. With `how`, also written and kept. */
  async function changesFor(id, { platform, branch, since, how, language, version }) {
    const app = appIn(id);
    const where = platformIn(platform);
    const asked = { app: id, platform: where, branch: branch || null, since: since || null, language: language || null, runs: store.releases(id, where) };
    if (!how) return agent.ask('changes', asked, SLOW);
    // Meanwhile whoever has that version in front knows it, on any device: nobody publishes without its text by accident.
    // Of a branch, only who asks knows the version.
    const mine = { platform: where, version: branch ? (version == null ? null : versionIn(app, version)) : versionIn(app), branch: asked.branch, how };
    const tell = (list) => {
      if (list.length) writing.set(id, list);
      else writing.delete(id);
      announceApp(id);
    };
    tell([...(writing.get(id) ?? []), mine]);
    try {
      const found = await agent.ask('write', { ...asked, how }, WRITING);
      const { base, why, count, platform: from } = found;
      // Two branches can be of the same version, and share its text: it stays written from which one it comes.
      const source = (branch ? (app.facts.options?.branches ?? []).find(({ value }) => value === branch)?.label : app.facts.git?.branch) ?? null;
      const note = store.setNote(id, String(found.version ?? '').slice(0, 40), where, { text: String(found.text ?? '').slice(0, 4000), writer: found.writer ? String(found.writer).slice(0, 40) : 'list', since: { base, why, count, platform: from, branch: source } });
      return { ...found, note };
    } finally {
      tell((writing.get(id) ?? []).filter((one) => one !== mine));
    }
  }

  // ── the way in from outside ───────────────────────────────────────────────

  /** { kind, address, name, public, at, closed }, as the command said it last, or null when it never was opened. */
  let remote = JSON.parse(store.setting('remote') ?? 'null');
  /** When somebody came by it for the last time, which is how the page knows that it works. */
  let cameAt = null;

  function setRemote(next) {
    remote = next;
    cameAt = null;
    if (next) store.setSetting('remote', JSON.stringify(next));
    else store.dropSetting('remote');
    tellDoor();
  }

  function came() {
    const before = cameAt;
    cameAt = now();
    if (before === null || cameAt - before > 60_000) tellDoor();
  }

  /** How people get here: by the network, and from outside. */
  const reachNow = () => ({ ...reach(), ...(remote ? { remote: { kind: remote.kind, address: remote.address, public: remote.public, at: remote.at, closed: remote.closed === true, seenAt: cameAt } } : {}) });

  /**
   * It stops answering by that name at once, and whoever got in by it is out. The tunnel is on another program, that only the
   * command can take down: from here it goes nowhere.
   */
  function closeRemote() {
    if (!remote || remote.closed) return { ok: true };
    setRemote({ ...remote, closed: true });
    return closeSessions(() => store.dropSessionsFrom('outside'));
  }

  /**
   * The password, or who is in, changed: Settings says how to get in from a phone, and it has to be true at once. `came` is a
   * device that just signed in from outside: whoever has the page open knows it at that moment, and can close the way.
   */
  const tellDoor = (came = null) => browsers.send({ type: 'door', hasPassword: store.setting('password') !== null, reach: reachNow(), ...(came ? { came } : {}) });

  async function setPassword(next) {
    if (typeof next !== 'string' || next.length < MIN_PASSWORD || next.length > 200) throw new HttpError(400, `Use at least ${MIN_PASSWORD} characters`);
    if (isEasy(next)) throw new HttpError(400, 'That one is among the first that anybody would try. Use another one');
    store.setSetting('password', await hashPassword(next));
    tellDoor();
  }

  // ── files the runs leave ──────────────────────────────────────────────────

  const filePath = (run, name) => path.join(files, run, name);

  function prune(app) {
    for (const { run, name } of store.staleArtifacts(app, KEEP_RUNS_WITH_FILES)) {
      fs.rmSync(filePath(run, name), { force: true });
      store.setArtifactState(run, name, 'pruned');
      browsers.send({ type: 'run', run: store.run(run) });
    }
  }

  async function receiveFile(req, id, name) {
    const artifact = store.artifact(id, name);
    if (!artifact) throw new HttpError(404, "That file wasn't announced");
    if (artifact.state !== 'pending') {
      req.resume();
      return { ok: true };
    }
    fs.mkdirSync(path.join(files, id), { recursive: true, mode: 0o700 });
    const partial = `${filePath(id, name)}.${randomBytes(4).toString('hex')}.partial`;
    const hash = createHash('sha256');
    let size = 0;
    try {
      await pipeline(
        req,
        async function* (source) {
          for await (const chunk of source) {
            size += chunk.length;
            if (size > artifact.size) throw new HttpError(413, 'More data arrived than announced');
            hash.update(chunk);
            yield chunk;
          }
        },
        fs.createWriteStream(partial, { mode: 0o600 }),
      );
      if (size !== artifact.size || hash.digest('hex') !== artifact.sha256) throw new HttpError(422, 'The file arrived incomplete');
      fs.renameSync(partial, filePath(id, name));
    } catch (error) {
      fs.rmSync(partial, { force: true });
      throw error;
    }
    store.setArtifactState(id, name, 'ready');
    const run = store.run(id);
    browsers.send({ type: 'run', run });
    prune(run.app);
    return { ok: true };
  }

  function sendFile(req, res, file, name) {
    const { size } = fs.statSync(file);
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    let start = 0;
    let end = size - 1;
    if (range && (range[1] || range[2])) {
      start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
      if (start > end) return send(res, 416, '', { 'Content-Range': `bytes */${size}` });
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type': FILE_TYPES[path.extname(name).slice(1)] ?? 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${name.replace(/[^\w.()+-]/g, '_')}"`,
      'Content-Length': end - start + 1,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === 'HEAD') return res.end();
    return pipeline(fs.createReadStream(file, { start, end }), res).catch(() => {});
  }

  // ── the daily copy ────────────────────────────────────────────────────────

  const copies = () => fs.readdirSync(backups).filter((name) => /^panel-\d{4}-\d\d-\d\d\.db$/.test(name)).sort();

  async function backUp() {
    const day = new Date(now());
    const name = `panel-${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}.db`;
    if (copies().includes(name)) return name;
    const partial = path.join(backups, `${name}.partial`);
    fs.rmSync(partial, { force: true });
    await store.copyTo(partial);
    fs.renameSync(partial, path.join(backups, name));
    for (const old of copies().slice(0, -KEEP_BACKUPS)) fs.rmSync(path.join(backups, old));
    agent.send({ type: 'backup' });
    return name;
  }

  // ── the Mac's side ────────────────────────────────────────────────────────

  /** `broken` are the ones whose file on the Mac can't be read now: they stay as they were, saying so. */
  function syncApps(list, broken = {}) {
    if (!Array.isArray(list)) throw new HttpError(400, 'The apps are missing');
    const before = JSON.stringify(store.apps().map((a) => [a.definition, a.facts]));
    const problems = { ...broken };
    const here = [];
    for (const item of list) {
      const id = String(item?.definition?.id ?? '');
      try {
        store.saveApp(checkDefinition(item.definition, PRESET_NAMES), item.facts);
        here.push(id);
      } catch (error) {
        // One that isn't right doesn't leave the others without news: it stays as it was, and says why.
        log(`app ${id.slice(0, 40)}: ${error.message}`);
        problems[id] = `Its file has a mistake: ${error.message}`;
      }
    }
    for (const [id, problem] of Object.entries(problems)) {
      const app = store.app(id);
      if (app) store.saveApp(app.definition, { ...app.facts, problem: String(problem).slice(0, 500) });
    }
    store.keepOnlyApps([...here, ...Object.keys(problems)]);
    if (JSON.stringify(store.apps().map((a) => [a.definition, a.facts])) !== before) browsers.send({ type: 'apps', apps: store.apps().map(appView) });
    return store.apps().filter((a) => a.facts.iconHash && a.facts.iconHash !== store.setting(`icon:${a.id}`)).map((a) => a.id);
  }

  function hello(body) {
    agent.host = String(body.host ?? 'Mac').slice(0, 60);
    store.setSetting('agent', JSON.stringify({ host: agent.host, seenAt: now() }));
    // The panel opens in the language of the Mac it belongs to. Each device can choose another one in Settings.
    if (Object.hasOwn(LANGUAGES, body.language ?? '')) store.setSetting('language', body.language);
    agent.platform = body.platform === 'linux' ? 'linux' : 'darwin';
    store.setSetting('platform', agent.platform);
    syncAccounts(body.accounts);
    syncAi(body.ai);
    const icons = syncApps(body.apps, body.broken);
    const known = new Set((body.runs ?? []).map(String));
    const runs = {};
    for (const run of store.active()) {
      if (run.status !== 'running') continue;
      if (known.has(run.id)) runs[run.id] = { end: run.logSize, cancel: run.cancelRequested };
      // It was given to the Mac but never got there: it goes back to its place in the queue.
      else if (!run.command) announceRun(store.updateRun(run.id, { status: 'queued', startedAt: null }));
      else endRun(run, { status: 'interrupted', error: 'The Mac turned off or restarted with this running.' });
    }
    // Runs the Mac still remembers and the panel already closed.
    for (const id of known) runs[id] ??= { closed: true };
    return { runs, icons };
  }

  function endRun(run, changes) {
    const phases = (changes.phases ?? run.phases).map((p) => (p.state === 'active' && changes.status !== 'ok' ? { ...p, state: changes.status === 'failed' ? 'failed' : 'cancelled' } : p));
    store.updateRun(run.id, { endedAt: now(), note: null, ...changes, phases });
    store.packLog(run.id);
    listings.ended(store.run(run.id));
    const ended = announceRun(store.run(run.id));
    storeAnswers.ended(ended);
    return ended;
  }

  const PHASE_STATES = new Set(['pending', 'active', 'done', 'skipped', 'failed', 'cancelled']);
  function readPhases(value) {
    if (!Array.isArray(value) || value.length > 60) throw new HttpError(400, "The steps can't be read");
    return value.map((p) => ({ label: String(p.label).slice(0, 60), state: PHASE_STATES.has(p.state) ? p.state : 'pending' }));
  }

  function finishRun(id, body) {
    const run = theRun(id);
    if (!isActive(run)) return { ok: true, end: run.logSize };
    if (run.logSize !== body.logSize) throw new HttpError(409, 'Part of the output is missing', { end: run.logSize });
    if (!['ok', 'failed', 'cancelled', 'interrupted'].includes(body.status)) throw new HttpError(400, 'Unknown status');
    const artifacts = (Array.isArray(body.artifacts) ? body.artifacts : []).slice(0, 10);
    for (const a of artifacts) {
      if (!/^[\w.()+ -]{1,120}$/.test(a.name) || a.name.startsWith('.') || !Number.isSafeInteger(a.size) || !/^[0-9a-f]{64}$/.test(a.sha256)) throw new HttpError(400, "A file can't be read");
      store.addArtifact(id, { name: a.name, kind: String(a.kind).slice(0, 12), size: a.size, sha256: a.sha256 });
    }
    endRun(run, {
      status: body.status, exitCode: Number.isInteger(body.exitCode) ? body.exitCode : null, endedAt: Number(body.endedAt) || now(), after: body.after ?? null,
      phases: readPhases(body.phases ?? []), error: body.error ? String(body.error).slice(0, 4000) : null, summary: body.status === 'ok' ? summaryFrom(body.summary) : body.status === 'failed' ? summaryFrom(body.summary, LONGEST_REASON) : null, ...(body.git ? { git: body.git } : {}),
    });
    return { ok: true, end: run.logSize };
  }

  // ── routes ────────────────────────────────────────────────────────────────

  const RUN = '([0-9]{14}-[0-9a-f]{4})';
  const APP = '([a-z0-9-]{1,40})';
  const FILE = '([^/]{1,200})';

  /** The page is of a person. The command has to say that there is one at the keyboard: no script does it by accident. */
  const isPerson = (who, said) => who.kind === 'web' || said === true;

  /** [method, path, who, handler]. who: anyone, user (a session or the Mac), web (a session) or mac. */
  const routes = [
    ['GET', '/api/session', 'anyone', ({ who }) => ({ ok: who !== null, hasPassword: store.setting('password') !== null })],
    ['POST', '/api/login', 'anyone', async ({ req, from: { passed, outside, address } }) => {
      const stored = store.setting('password');
      if (!stored) throw new HttpError(409, 'There is no password yet. Create it from your Mac with: fastlane-gui open');
      // A password is a few letters: whoever takes longer to send it only wants the place.
      const { password } = await readJson(req, 4096, 10_000);
      const wait = attempts.wait(address);
      if (wait) throw new HttpError(429, tooMany(wait));
      // Of the ones that something else brings, their address is only what that says: together they have a limit too.
      const together = outside ? STREET : passed ? HOUSE : null;
      const all = together ? attempts.wait(together) : 0;
      if (all) throw new HttpError(429, outside ? `Too many wrong tries from outside: wait ${howLong(all)}. At home, or on the Mac, you can get in now` : tooMany(all));
      if (outside && checking >= MOST_CHECKING) throw new HttpError(429, 'Others are signing in right now: try again in a moment');
      // Counted before checking it: many guesses sent at once don't get past the limit.
      attempts.fail(address);
      if (typeof password !== 'string' || password.length > 200 || !(await isRight(password, stored, outside))) {
        if (together) attempts.fail(together);
        throw new HttpError(401, "That isn't the password");
      }
      const again = isOldHash(stored) ? await hashPassword(password) : null;
      // Checking it takes a moment, and in that moment it could be changed: the old one no longer opens anything.
      if (store.setting('password') !== stored) throw new HttpError(401, "That isn't the password");
      if (again) store.setSetting('password', again);
      attempts.succeed(address);
      // The way in that they came by can have been closed in that moment too.
      comesFrom(req);
      const session = openSession(req, outside);
      tellDoor(outside ? deviceName(req.headers['user-agent']) : null);
      return session;
    }],
    ['POST', '/api/enter', 'anyone', async ({ req, from }) => {
      if (from.passed && from.outside) throw new HttpError(403, 'That link only works on the computer that it was opened on');
      const { code } = await readJson(req, 4096);
      if (typeof code !== 'string' || !codes.use(code)) throw new HttpError(401, 'That link was already used or expired. Open another one with: fastlane-gui open');
      return openSession(req);
    }],
    ['POST', '/api/logout', 'web', ({ who }) => closeSessions(() => store.dropSession(who.session))],
    ['POST', '/api/password', 'web', async ({ req, who }) => {
      const { current, next } = await readJson(req);
      const stored = store.setting('password');
      if (stored) {
        // Whoever has a session that isn't theirs doesn't get to guess the password from it either.
        const wait = attempts.wait(`session ${who.session}`);
        if (wait) throw new HttpError(429, tooMany(wait));
        attempts.fail(`session ${who.session}`);
        if (typeof current !== 'string' || current.length > 200 || !(await checkPassword(current, stored))) throw new HttpError(403, "That isn't the current password");
        attempts.succeed(`session ${who.session}`);
      }
      await setPassword(next);
      return closeSessions(() => store.dropOtherSessions(who.session));
    }],
    ['GET', '/api/sessions', 'user', ({ who }) => ({ sessions: store.sessions().map((s) => ({ ...s, current: s.id === who.session })), backups: copies(), reach: reachNow() })],
    ['DELETE', '/api/sessions/(\\d+)', 'user', ({ params: [id] }) => closeSessions(() => store.dropSession(Number(id)))],
    ['DELETE', '/api/remote', 'user', closeRemote],

    ['GET', '/api/state', 'user', state],
    ['GET', '/api/events', 'user', ({ req, res, who }) => {
      browsers.add(req, res, { session: who.session ?? null });
      agent.send({ type: 'refresh' });
    }],
    ['GET', '/api/runs', 'user', ({ url }) => {
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 40));
      const groups = url.searchParams.get('groups')?.split(',').filter(Boolean) ?? null;
      const runs = store.history({ app: url.searchParams.get('app'), groups, before: url.searchParams.get('before'), limit: limit + 1 });
      return { runs: runs.slice(0, limit), more: runs.length > limit };
    }],
    ['POST', '/api/runs', 'user', async ({ req, who }) => {
      const body = await readJson(req);
      const request = async () => {
        const run = requestRun(body, who.kind);
        return { run: await askVersions(run).catch(() => run) };
      };
      const id = String(body.app ?? '');
      const action = store.app(id)?.definition.actions.find((a) => a.id === body.action);
      const everyone = action?.audience === 'everyone';
      // A command often comes right after a commit, and it is about that one.
      if (who.kind !== 'web') await macNow();
      // Nobody is going to look at which version it is before it goes out: it has to be the one of now.
      if (who.kind !== 'web' && everyone && isStep(action) && goesByItself(store.app(id))) await storeAnswers.fresh(store.app(id));
      // In the page, the button of what reaches everyone is already the yes: it is to what was in front.
      const changed = who.kind === 'web' && everyone ? await changedSince({ app: id, action: body.action, inputs: body.inputs }, body.seen) : null;
      if (changed) throw new HttpError(409, changed, { changed: true });
      try {
        return await request();
      } catch (error) {
        // A branch made a moment ago isn't in what the Mac said last, and neither is a program that somebody installed by
        // hand: it is asked again before saying no.
        const again = error.extra?.input === 'branch' ? 'sync' : error.extra?.missing ? 'look' : null;
        if (!again || !agent.online) throw error;
        await agent.ask(again, {}, SLOW).catch(() => {});
        return request();
      }
    }],
    ['GET', `/api/runs/${RUN}`, 'user', ({ params: [id] }) => ({ run: theRun(id) })],
    ['GET', `/api/runs/${RUN}/moved`, 'user', ({ params: [id] }) => {
      const { app, asked, inputs } = theRun(id);
      if (!asked?.git?.commit) throw new HttpError(409, "It isn't known which code it was asked with");
      return agent.ask('moved', { app, commit: asked.git.commit, branch: inputs.branch || null });
    }],
    ['GET', `/api/runs/${RUN}/log`, 'user', ({ res, url, params: [id] }) => {
      const found = store.log(id, Math.max(0, Number(url.searchParams.get('from')) || 0));
      if (!found) throw new HttpError(404, "That job doesn't exist");
      send(res, 200, found.data, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Log-End': String(found.end) });
    }],
    ['POST', `/api/runs/${RUN}/cancel`, 'user', ({ params: [id] }) => ({ run: cancelRun(id) })],
    ['POST', `/api/runs/${RUN}/approve`, 'user', async ({ req, who, params: [id] }) => {
      const { person, seen } = req.headers['content-type'] ? await readJson(req, 16 * 1024) : {};
      if (!isPerson(who, person)) throw new HttpError(403, 'A person has to say yes: in the panel, or in a terminal with fastlane-gui approve');
      return { run: await approveRun(id, seen) };
    }],
    ['POST', `/api/runs/${RUN}/explain`, 'user', async ({ req, params: [id] }) => ({ run: await explainRun(id, await readJson(req, 4096)) })],
    ['POST', `/api/runs/${RUN}/files/${FILE}`, 'user', ({ who, params: [id, name] }) => {
      const artifact = store.artifact(id, name);
      if (artifact?.state !== 'ready') throw new HttpError(404, 'That file is no longer kept');
      for (const [ticket, entry] of tickets) if (entry.ends < now()) tickets.delete(ticket);
      const ticket = randomBytes(18).toString('base64url');
      tickets.set(ticket, { run: id, name, session: who.session ?? null, ends: now() + TICKET_LIFE });
      return { url: `/download/${ticket}/${encodeURIComponent(name)}`, lasts: TICKET_LIFE };
    }],

    ['POST', `/api/runs/${RUN}/files/${FILE}/reveal`, 'user', ({ params: [id, name] }) => {
      const artifact = store.artifact(id, name);
      if (!artifact) throw new HttpError(404, "That file doesn't exist");
      return agent.ask('reveal', { file: { run: id, name, size: artifact.size, sha256: artifact.sha256 } }, SLOW);
    }],

    ['GET', '/api/projects', 'user', () => agent.ask('scan')],
    ['POST', '/api/projects/inspect', 'user', async ({ req }) => agent.ask('inspect', { folder: (await readJson(req)).folder }, SLOW)],
    ['POST', '/api/projects/choose', 'user', ({ req, from }) => {
      onlyAtTheMac(req, from);
      return agent.ask('choose-folder', {}, SLOW);
    }],
    ['POST', '/api/files/choose', 'user', async ({ req, from }) => {
      onlyAtTheMac(req, from);
      const { what, app } = await readJson(req, 4096);
      return agent.ask('choose-file', { file: { what, app } }, SLOW);
    }],
    ['POST', '/api/accounts', 'user', async ({ req }) => agent.ask('add-account', { account: await readJson(req) })],
    ['POST', '/api/accounts/check', 'user', async ({ req }) => agent.ask('check-account', { account: await readJson(req, 4096) }, SLOW)],
    ['DELETE', '/api/accounts/(google|apple)/([a-z0-9-]{1,40})', 'user', ({ params: [type, id] }) => agent.ask('remove-account', { account: { type, id } })],
    ['POST', '/api/signing', 'user', async ({ req }) => agent.ask('create-signing', { signing: await readJson(req) }, SLOW)],
    ['POST', '/api/apps', 'user', async ({ req, who }) => {
      const { person, ...app } = await readJson(req);
      return agent.ask('add', { app, person: isPerson(who, person) }, SLOW);
    }],
    ['PUT', '/api/apps/order', 'user', async ({ req }) => {
      const { ids } = await readJson(req);
      const known = store.apps().filter((a) => !a.definition.system).map((a) => a.id);
      if (!Array.isArray(ids) || ids.length !== known.length || !known.every((id) => ids.includes(id))) throw new HttpError(400, 'The order has to include every app');
      store.orderApps(ids);
      browsers.send({ type: 'apps', apps: store.apps().map(appView) });
      return { ok: true };
    }],
    ['PATCH', `/api/apps/${APP}`, 'user', async ({ req, who, params: [id] }) => {
      const { person, ...changes } = await readJson(req);
      return agent.ask('edit', { app: id, changes, person: isPerson(who, person) }, SLOW);
    }],
    ['DELETE', `/api/apps/${APP}`, 'user', ({ params: [id] }) => {
      if (store.active().some((r) => r.app === id)) throw new HttpError(409, 'It has jobs going: wait for them to end or cancel them');
      return agent.ask('remove', { app: id });
    }],

    ['POST', `/api/apps/${APP}/branches`, 'user', ({ params: [id] }) => agent.ask('branches', { app: id }, SLOW)],
    ['GET', `/api/apps/${APP}/branch`, 'user', ({ url, params: [id] }) => agent.ask('branch', { app: id, branch: String(url.searchParams.get('ref') ?? '').slice(0, 300) })],
    ['GET', `/api/apps/${APP}/notes`, 'user', ({ url, params: [id] }) => {
      const version = versionIn(appIn(id), url.searchParams.get('version'));
      const going = writingOf(id, version);
      return { version, notes: store.notes(id, version), ...(going.length ? { writing: going } : {}) };
    }],
    ['PUT', `/api/apps/${APP}/notes`, 'user', async ({ req, params: [id] }) => keepNote(id, await readJson(req))],
    ['POST', `/api/apps/${APP}/changes`, 'user', async ({ req, params: [id] }) => changesFor(id, { ...(await readJson(req)), how: null })],
    ['POST', `/api/apps/${APP}/notes/write`, 'user', async ({ req, params: [id] }) => {
      const body = await readJson(req);
      return changesFor(id, { ...body, how: body.how === 'list' ? 'list' : 'ai' });
    }],
    ['GET', `/api/apps/${APP}/stores`, 'user', ({ params: [id] }) => storeAnswers.look(appIn(id))],
    ['POST', `/api/apps/${APP}/stores`, 'user', ({ params: [id] }) => storeAnswers.ask(appIn(id))],
    ...listings.routes(APP, RUN),
    ['POST', '/api/ai', 'user', async ({ req }) => agent.ask('ai', { writer: String((await readJson(req)).id ?? '').slice(0, 40) })],
    ['POST', '/api/tools/check', 'user', () => agent.ask('look', {}, SLOW)],
    // Whoever is about to press a button reads how the folder is: they don't wait for the next minute.
    ['POST', '/api/refresh', 'user', () => (agent.online ? agent.ask('sync', {}, FRESH) : { ok: false })],
    ['GET', '/api/devices', 'user', () => agent.ask('devices')],

    ['POST', '/mac/code', 'mac', () => ({ code: codes.create() })],
    ['POST', '/mac/password', 'mac', async ({ req }) => {
      // Whoever is at the Mac could forget the old one anyway.
      const first = store.setting('password') === null;
      await setPassword((await readJson(req, 4096)).next);
      // Before the first one nobody got in with a password that has to stop working: the page of the Mac stays open.
      return first ? { ok: true } : closeSessions(() => store.dropOtherSessions(null));
    }],
    ['POST', '/mac/reset-password', 'mac', () => {
      store.dropSetting('password');
      return closeSessions(() => store.dropOtherSessions(null));
    }],
    // Opening it to the street is for a person at the Mac. The page can only close it.
    ['POST', '/mac/remote', 'mac', async ({ req }) => {
      const wanted = await readJson(req, 4096);
      if (wanted.kind !== null && wanted.person !== true) throw new HttpError(403, 'A person has to open it, in a terminal: fastlane-gui remote');
      const next = wanted.kind === null ? null : { ...remoteFrom(wanted), at: now() };
      setRemote(next);
      if (!next) closeSessions(() => store.dropSessionsFrom('outside'));
      return { reach: reachNow() };
    }],

    ['POST', '/agent/hello', 'mac', async ({ req }) => hello(await readJson(req, 4 * 1024 * 1024))],
    ['GET', '/agent/events', 'mac', ({ req, res }) => {
      agent.attach(req, res, macs);
      agent.send({ type: 'wake' });
      for (const run of store.active()) if (run.status === 'running' && run.cancelRequested) agent.send({ type: 'cancel', id: run.id });
    }],
    ['POST', '/agent/apps', 'mac', async ({ req }) => {
      const { apps, accounts: found, ai: writers, broken } = await readJson(req, 4 * 1024 * 1024);
      syncAccounts(found);
      syncAi(writers);
      return { icons: syncApps(apps, broken) };
    }],
    ['PUT', `/agent/apps/${APP}/icon`, 'mac', async ({ req, params: [id] }) => {
      const icon = await readBytes(req, 2 * 1024 * 1024);
      if (!icon.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) throw new HttpError(415, 'The icon has to be a PNG');
      store.setIcon(id, icon);
      store.setSetting(`icon:${id}`, String(req.headers['x-icon'] ?? ''));
      announceApp(id);
      return { ok: true };
    }],
    ['POST', '/agent/claim', 'mac', () => ({ run: claim() })],
    ['POST', '/agent/replies/([0-9a-f]{16})', 'mac', async ({ req, params: [id] }) => {
      agent.answer(id, await readJson(req, 4 * 1024 * 1024));
      return { ok: true };
    }],
    ['POST', `/agent/runs/${RUN}/started`, 'mac', async ({ req, params: [id] }) => {
      const body = await readJson(req);
      const run = theRun(id);
      if (run.status !== 'running') return { ok: false, queued: run.status === 'queued' };
      announceRun(store.updateRun(id, { startedAt: Number(body.startedAt) || now(), command: String(body.command ?? '').slice(0, 2000), before: body.before ?? null, git: body.git ?? null, phases: readPhases(body.phases ?? []) }));
      return { ok: true, cancel: run.cancelRequested };
    }],
    // The Mac looked again before starting, and it isn't what somebody said yes to any more. Nothing was done.
    ['POST', `/agent/runs/${RUN}/moved`, 'mac', ({ params: [id] }) => {
      const run = theRun(id);
      if (run.status !== 'running' || run.command) return { ok: false };
      if (run.cancelRequested) endRun(run, { status: 'cancelled' });
      else if (run.asked?.auto && goesByItself(store.app(run.app))) failMoved(run);
      else waitAgain(run);
      return { ok: true };
    }],
    ['POST', `/agent/runs/${RUN}/output`, 'mac', async ({ req, url, params: [id] }) => {
      const chunk = await readBytes(req, 2 * 1024 * 1024);
      const run = theRun(id);
      if (run.status !== 'running') return { end: run.logSize, closed: true };
      const { end, at, added } = store.appendLog(id, Number(url.searchParams.get('at')) || 0, chunk);
      if (added) browsers.send({ type: 'out', id, at, end, text: added.toString('utf8') });
      return { end };
    }],
    ['POST', `/agent/runs/${RUN}/phases`, 'mac', async ({ req, params: [id] }) => {
      const body = await readJson(req);
      if (theRun(id).status !== 'running') return { ok: false };
      const run = store.updateRun(id, { phases: readPhases(body.phases), note: body.note ? String(body.note).slice(0, 200) : null, startedAt: Number(body.startedAt) || now(), ...(body.git ? { git: body.git } : {}) });
      browsers.send({ type: 'phases', id, phases: run.phases, note: run.note, startedAt: run.startedAt });
      return { ok: true };
    }],
    ['POST', `/agent/runs/${RUN}/finish`, 'mac', async ({ req, params: [id] }) => finishRun(id, await readJson(req))],
    ['PUT', `/agent/runs/${RUN}/files/${FILE}`, 'mac', ({ req, params: [id, name] }) => receiveFile(req, id, name)],
    ['GET', `/agent/runs/${RUN}/files/${FILE}`, 'mac', ({ req, res, params: [id, name] }) => {
      if (store.artifact(id, name)?.state !== 'ready') throw new HttpError(404, "The panel no longer keeps that file, and it isn't on your Mac either");
      return sendFile(req, res, filePath(id, name), name);
    }],
    ['GET', '/agent/backup', 'mac', ({ req, res }) => {
      const name = copies().at(-1);
      if (!name) throw new HttpError(404, 'There is no backup yet');
      return sendFile(req, res, path.join(backups, name), name);
    }],
  ].map(([method, route, who, handler]) => ({ method, route: new RegExp(`^${route}$`), who, handler }));

  function openSession(req, outside = false) {
    const token = newToken();
    store.addSession(token, deviceName(req.headers['user-agent']), outside ? 'outside' : null);
    return { token };
  }

  /** The requests from outside of nobody known that are halfway, and the passwords from there that are being checked. */
  let strangers = 0;
  let checking = 0;
  async function isRight(password, stored, outside) {
    if (!outside) return checkPassword(password, stored);
    checking++;
    try {
      return await checkPassword(password, stored);
    } finally {
      checking--;
    }
  }

  const isAddress = (host) => /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\]|([\w-]+\.)*localhost)$/.test(host);
  /** By which name they came. Some tunnels and proxies change the usual one for ours, and write what it was in another place. */
  function nameOf({ headers }) {
    const [host, before] = [headers.host, String(headers['x-forwarded-host'] ?? '').split(',').at(-1)].map((name) => String(name ?? '').trim().replace(/:\d+$/, '').toLowerCase());
    return isAddress(host) && before ? before : host;
  }

  /**
   * A window opens on the screen of the Mac: only who has it in front can ask for it. The Mac comes through its socket or
   * from this same computer. So does a proxy that lets others in, but it says so, or comes by another name.
   */
  function onlyAtTheMac(req, { near }) {
    if (!near || !/^(([\w-]+\.)*localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(nameOf(req))) throw new HttpError(403, 'Open the panel on your Mac to choose it there');
  }

  const howLong = (wait) => (wait < 60 ? `${wait}s` : `${Math.ceil(wait / 60)}min`);
  const tooMany = (wait) => `Too many tries: wait ${howLong(wait)}`;

  /** Closes sessions, and with them what they still had open: their streams, their downloads and the links to them. */
  function closeSessions(drop) {
    const ok = drop() !== false;
    const alive = new Set(store.sessions().map((session) => session.id));
    browsers.keepOnly(alive);
    for (const [ticket, { session }] of tickets) if (session !== null && !alive.has(session)) tickets.delete(ticket);
    for (const [res, session] of downloads) if (!alive.has(session)) res.destroy();
    return { ok };
  }

  /** Who is asking: { kind: 'mac' }, { kind: 'web', session } or null. */
  function identify(req, { near }) {
    const token = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) return null;
    // The Mac comes from this same computer: through its socket, or at the end of its tunnel. Nobody from outside is the Mac.
    if (near && store.tokenName(token)) return { kind: 'mac' };
    const session = store.session(token, SESSION_IDLE);
    return session ? { kind: 'web', session: session.id } : null;
  }

  // ── pages ─────────────────────────────────────────────────────────────────

  function page(req, res, route) {
    const name = route === '/' ? 'index.html' : route.slice(1);
    const fromShared = name.startsWith('shared/') ? name.slice(7) : null;
    let file;
    if (fromShared) file = SHARED.has(fromShared) ? path.join(shared, fromShared) : null;
    else file = /^[\w-]+(\/[\w-]+)*\.\w+$/.test(name) ? path.join(web, name) : null;
    let body;
    try {
      body = file && TYPES[path.extname(file)] ? fs.readFileSync(file) : null;
    } catch {
      body = null;
    }
    if (!body) return send(res, 404, { error: 'Not found' });
    if (store.setting('language') && name === 'index.html') {
      const said = store.setting('language');
      body = Buffer.from(body.toString('utf8').replace('<html lang="en">', `<html lang="${said}" data-language="${said}" data-machine="${agent.platform}">`));
    }
    const tag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 20)}"`;
    if (req.headers['if-none-match'] === tag) {
      res.writeHead(304, { ETag: tag, 'Cache-Control': 'no-cache' });
      return res.end();
    }
    return send(res, 200, body, { ...PAGE_HEADERS, 'Content-Type': TYPES[path.extname(file)], ETag: tag });
  }

  function decode(part) {
    try {
      return decodeURIComponent(part);
    } catch {
      throw new HttpError(400, 'Invalid address');
    }
  }

  /**
   * Where a request comes from, if it gets an answer at all: { near, passed, outside, address, byRemote }. At home, only by an
   * address, a .localhost name or one of yours: a site that points its own domain here gets nothing. A tunnel lets through
   * whatever name the other side says, so from the street it has to be one that its owner gave.
   */
  function comesFrom(req) {
    const host = nameOf(req);
    const byRemote = remote !== null && host === remote.name;
    const from = { ...originOf(req, { gateway, byName: byRemote }), byRemote };
    const yours = hosts.includes(host);
    if (from.outside && remote) {
      // Closed, only another name of yours on the Internet goes on: it has a proxy of its own. By Tailscale it doesn't, as
      // there they say whatever name they want. And what comes by a Funnel can be anybody: if that isn't what a person said
      // yes to, it is one that was left from before.
      const byFunnel = req.headers['tailscale-funnel-request'] !== undefined;
      const isAnother = from.passed && !from.tailnet && !byRemote && yours && !isInHouse(host);
      if (remote.closed ? !isAnother || byFunnel : byFunnel && !remote.public) throw new HttpError(421, 'This way in is closed. It is opened again on the Mac, with: fastlane-gui remote');
    }
    const isHere = isAddress(host) && !(from.passed && from.outside);
    // By the door that is for a tunnel of ours, its own name is the only one.
    if (!byRemote && (req.socket.fromStreet || !(yours || isHere))) throw new HttpError(421, 'Address not allowed. If it is yours, tell the installer: ./install.sh --host');
    return from;
  }

  async function handle(req, res) {
    // Once it got its answer, what a tunnel brought doesn't keep a place: neither what somebody never ends to send, nor what
    // they never end to read. Of the ones at home, only the first. The Mac is let to finish.
    const { near, passed } = originOf(req, { gateway });
    const brings = req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0;
    if (passed || (brings && !near)) res.setHeader('Connection', 'close');
    const from = comesFrom(req);
    const { byRemote } = from;
    if (byRemote) res.setHeader('Connection', 'close');
    // Joined, not resolved: in «//x» the x is part of the path, not another host.
    if (!URL.canParse(`http://panel${req.url}`)) throw new HttpError(400, 'Invalid address');
    const url = new URL(`http://panel${req.url}`);
    const route = url.pathname;

    if (byRemote) {
      // On the street, a password in the clear is a password of everybody. Some tunnels take http too, and the one that has
      // its own door here doesn't always say it.
      const proto = req.headers['x-forwarded-proto'];
      if (proto === 'http' || (req.socket.fromStreet && proto !== 'https')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(403, 'Only with HTTPS');
        res.writeHead(308, { Location: `${remote.address}${route}${url.search}`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      // A browser keeps this for the whole name, with all its ports. In Tailscale it is the one of the machine, and behind a
      // proxy it can be: whatever else there is on them would stop opening. This one was made for the panel.
      if (remote.kind === 'cloudflare') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      came();
    }

    const match = routes.map((r) => ({ ...r, found: r.route.exec(route) })).filter((r) => r.found);
    if (match.length) {
      const chosen = match.find((r) => r.method === req.method);
      if (!chosen) throw new HttpError(405, 'Method not allowed');
      const who = identify(req, from);
      if (from.outside && who === null) {
        if (strangers >= MOST_STRANGERS) throw new HttpError(429, 'Others are signing in right now: try again in a moment');
        strangers++;
        res.once('close', () => strangers--);
      }
      const allowed = chosen.who === 'anyone' || (chosen.who === 'user' ? who !== null : who?.kind === chosen.who);
      if (!allowed) throw new HttpError(who ? 403 : 401, chosen.who === 'web' && who ? 'This is done from the panel' : 'Sign in first');
      const params = chosen.found.slice(1).map(decode);
      const result = await chosen.handler({ req, res, url, params, who, from });
      if (!res.headersSent) send(res, 200, result ?? { ok: true });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(404, 'Not found');
    const icon = /^\/icons\/([0-9a-f]{24})\.png$/.exec(route);
    if (icon) {
      const image = store.icon(icon[1]);
      if (!image) throw new HttpError(404, 'Not found');
      return send(res, 200, Buffer.from(image), { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=31536000, immutable' });
    }
    const download = /^\/download\/([\w-]{24})\//.exec(route);
    if (download) {
      const ticket = tickets.get(download[1]);
      if (!ticket || ticket.ends < now()) throw new HttpError(410, 'This link expired. Go back to the panel and download it again.');
      if (ticket.session !== null) {
        downloads.set(res, ticket.session);
        res.once('close', () => downloads.delete(res));
      }
      return sendFile(req, res, filePath(ticket.run, ticket.name), ticket.name);
    }
    return page(req, res, route);
  }

  const minute = setInterval(() => {
    expire();
    listings.tidyUp();
    if (new Date(now()).getHours() >= 4) backUp().catch((error) => log(`backup: ${error.message}`));
  }, 60_000).unref();

  return {
    store,
    agent,
    backUp,
    handle(req, res) {
      handle(req, res).catch((error) => {
        // Somebody who leaves halfway isn't a problem of the panel, and who does it on purpose would fill its log.
        if (!(error instanceof HttpError) && error.code !== 'ECONNRESET') log(`${req.method} ${req.url.split('?')[0].slice(0, 200)}: ${error.stack}`);
        if (res.headersSent) return res.destroy();
        req.resume();
        send(res, error.status ?? 500, { error: error instanceof HttpError ? error.message : 'Something failed in the panel', ...error.extra });
      });
    },
    close() {
      clearInterval(minute);
      storeAnswers.close();
      browsers.close();
      macs.close();
      store.close();
    },
  };
}
