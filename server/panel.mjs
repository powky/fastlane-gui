// The panel: the web and its API, the queue of runs, and the link with the Mac that runs them.
//
// The Mac always connects from its side, through an ssh tunnel, and only from there can it use /agent and /mac: those
// routes ask for its token and for a loopback connection. People use /api with a session from their password (or from
// `fastlane-gui open`), sent in a header: there are no cookies, so no other site can act with it.
// The panel asks the Mac for actions by name. The commands are on the Mac (shared/definition.mjs).

import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

import { checkDefinition, checkInputs, InputError } from '../shared/definition.mjs';
import { phasesOf, PRESETS } from '../shared/phases.mjs';
import { isActive } from '../shared/format.mjs';
import { Attempts, checkPassword, deviceName, hashPassword, LoginCodes, MIN_PASSWORD, newToken, SESSION_IDLE } from './auth.mjs';
import { HttpError, isLoopback, readBytes, readJson, send, Streams } from './http.mjs';
import { Store } from './store.mjs';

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

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const FILE_TYPES = { apk: 'application/vnd.android.package-archive' };
const PAGE_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-cache',
};
const SHARED = new Set(['format.mjs', 'phases.mjs', 'recipes.mjs', 'definition.mjs']);

const PRESET_NAMES = Object.keys(PRESETS);

/** The Mac at the other end: its event stream, and the questions waiting for an answer. */
class AgentLink {
  constructor(onChange) {
    this.onChange = onChange;
    this.res = null;
    this.host = null;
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
      for (const question of this.questions.values()) question.reject(new HttpError(503, 'La Mac se desconectó'));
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
    if (!this.send({ type: 'ask', id, kind, ...payload })) throw new HttpError(503, 'La Mac no está conectada');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.questions.delete(id);
        reject(new HttpError(504, 'La Mac no respondió a tiempo'));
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
    else question.reject(new HttpError(422, String(body.error ?? 'La Mac no pudo hacerlo').slice(0, 500)));
  }

  view() {
    return { online: this.online, host: this.host, seenAt: this.seenAt };
  }
}

export function createPanel({ data, web, shared, now = Date.now, log = (line) => console.error(line) }) {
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
  const agent = new AgentLink(() => browsers.send({ type: 'agent', agent: agent.view() }));
  const lastSeen = store.setting('agent');
  if (lastSeen) Object.assign(agent, JSON.parse(lastSeen));

  // ── what the web sees ─────────────────────────────────────────────────────

  function appView(app) {
    const { definition: d, facts } = app;
    const last = store.lastByAction(app.id);
    const status = new Map((facts.keys ?? []).map((k) => [k.id, k]));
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
      keys: d.keys.map((k) => ({ id: k.id, label: k.label, hint: k.hint, need: k.need, ok: status.get(k.id)?.ok ?? false, missing: status.get(k.id)?.missing ?? [] })),
      actions: d.actions.map((a) => ({
        id: a.id, recipe: a.recipe, group: a.group, label: a.label, description: a.description, platform: a.platform, where: a.where, command: a.command.join(' '), inputs: a.inputs, audience: a.audience,
        confirm: a.confirm, bumps: a.bumps, keys: a.keys, files: a.artifacts.map((f) => f.kind), hidden: a.hidden, phases: phasesOf(d, a).map(([label]) => label),
        estimateMs: store.estimate(app.id, a.id), last: last[a.id] ?? null,
      })),
    };
  }

  /** The store accounts of the Mac, by name: whether they are in place, never what they hold. */
  const accounts = () => JSON.parse(store.setting('accounts') ?? '[]');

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

  const state = () => ({
    now: now(),
    agent: agent.view(),
    apps: store.apps().map(appView),
    accounts: accounts(),
    active: store.active(),
    recent: store.history({ limit: 30 }),
    hasPassword: store.setting('password') !== null,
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

  function requestRun({ app: appId, action: actionId, inputs }, by) {
    const app = store.app(String(appId ?? ''));
    if (!app) throw new HttpError(404, `No hay ninguna app «${appId}»`);
    const action = app.definition.actions.find((a) => a.id === actionId);
    if (!action) throw new HttpError(404, `${app.definition.name} no tiene la acción «${actionId}»`);
    let values;
    try {
      values = checkInputs(action, inputs ?? {});
    } catch (error) {
      if (error instanceof InputError) throw new HttpError(400, error.message);
      throw error;
    }
    if (app.facts.problem) throw new HttpError(409, app.facts.problem);
    for (const key of appView(app).keys) {
      if (action.keys.includes(key.id) && !key.ok) throw new HttpError(409, `Falta «${key.label}»${key.hint ? `: ${key.hint}` : key.missing.length ? ` (${key.missing.join(', ')})` : ''}`);
    }
    const same = store.active().find((r) => r.app === app.id && r.action === action.id);
    if (same) throw new HttpError(409, same.status === 'running' ? `«${action.label}» ya está corriendo` : `«${action.label}» ya está en la cola`, { run: same.id });
    // What reaches everyone is always the owner's click: from the command it waits for it.
    const waits = action.audience === 'everyone' && by !== 'web';
    const run = store.addRun({
      id: newId(), app: app.id, action: action.id, label: action.label, group: action.group, platform: action.platform, audience: action.audience, place: action.where, inputs: values,
      status: waits ? 'waiting' : 'queued', requestedBy: by, requestedAt: now(), bumps: action.bumps,
    });
    announceRun(run);
    if (!waits) agent.send({ type: 'wake' });
    return run;
  }

  /** The next run the Mac should start, already marked as running, or null. */
  function claim() {
    expire();
    const active = store.active();
    const running = active.filter((r) => r.status === 'running');
    for (const run of active) {
      if (run.status !== 'queued') continue;
      if (run.place === 'mac' && running.some((r) => r.place === 'mac')) continue;
      if (run.place !== 'mac' && running.filter((r) => r.place !== 'mac').length >= PARALLEL_LIGHT) continue;
      const app = store.app(run.app);
      if (!app) {
        announceRun(store.updateRun(run.id, { status: 'failed', endedAt: now(), error: 'La app ya no está en el panel.' }));
        continue;
      }
      // Its file or its folder isn't right now: it keeps its place until it is, or until it expires.
      if (app.facts.problem) continue;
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
    if (!run) throw new HttpError(404, 'Ese trabajo no existe');
    return run;
  }

  function cancelRun(id) {
    const run = theRun(id);
    if (run.status === 'waiting' || run.status === 'queued') return announceRun(store.updateRun(id, { status: 'cancelled', endedAt: now() }));
    if (run.status !== 'running') throw new HttpError(409, 'Ya terminó');
    const updated = store.updateRun(id, { cancelRequested: true });
    agent.send({ type: 'cancel', id });
    return announceRun(updated);
  }

  function approveRun(id) {
    const run = theRun(id);
    if (run.status !== 'waiting') throw new HttpError(409, 'Ya no espera permiso');
    const updated = announceRun(store.updateRun(id, { status: 'queued', approvedAt: now() }));
    agent.send({ type: 'wake' });
    return updated;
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
    if (!artifact) throw new HttpError(404, 'Ese archivo no se anunció');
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
            if (size > artifact.size) throw new HttpError(413, 'Llegaron más datos de los anunciados');
            hash.update(chunk);
            yield chunk;
          }
        },
        fs.createWriteStream(partial, { mode: 0o600 }),
      );
      if (size !== artifact.size || hash.digest('hex') !== artifact.sha256) throw new HttpError(422, 'El archivo llegó incompleto');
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
    if (!Array.isArray(list)) throw new HttpError(400, 'Faltan las apps');
    const before = JSON.stringify(store.apps().map((a) => [a.definition, a.facts]));
    for (const item of list) store.saveApp(checkDefinition(item.definition, PRESET_NAMES), item.facts);
    for (const [id, problem] of Object.entries(broken)) {
      const app = store.app(id);
      if (app) store.saveApp(app.definition, { ...app.facts, problem: String(problem).slice(0, 500) });
    }
    store.keepOnlyApps([...list.map((item) => item.definition.id), ...Object.keys(broken)]);
    if (JSON.stringify(store.apps().map((a) => [a.definition, a.facts])) !== before) browsers.send({ type: 'apps', apps: store.apps().map(appView) });
    return store.apps().filter((a) => a.facts.iconHash && a.facts.iconHash !== store.setting(`icon:${a.id}`)).map((a) => a.id);
  }

  function hello(body) {
    agent.host = String(body.host ?? 'Mac').slice(0, 60);
    store.setSetting('agent', JSON.stringify({ host: agent.host, seenAt: now() }));
    syncAccounts(body.accounts);
    const icons = syncApps(body.apps, body.broken);
    const known = new Set((body.runs ?? []).map(String));
    const runs = {};
    for (const run of store.active()) {
      if (run.status !== 'running') continue;
      if (known.has(run.id)) runs[run.id] = { end: run.logSize, cancel: run.cancelRequested };
      // It was given to the Mac but never got there: it goes back to its place in the queue.
      else if (!run.command) announceRun(store.updateRun(run.id, { status: 'queued', startedAt: null }));
      else endRun(run, { status: 'interrupted', error: 'La Mac se apagó o se reinició con esto en marcha.' });
    }
    // Runs the Mac still remembers and the panel already closed.
    for (const id of known) runs[id] ??= { closed: true };
    return { runs, icons };
  }

  function endRun(run, changes) {
    const phases = (changes.phases ?? run.phases).map((p) => (p.state === 'active' && changes.status !== 'ok' ? { ...p, state: changes.status === 'failed' ? 'failed' : 'cancelled' } : p));
    store.updateRun(run.id, { endedAt: now(), note: null, ...changes, phases });
    store.packLog(run.id);
    return announceRun(store.run(run.id));
  }

  const PHASE_STATES = new Set(['pending', 'active', 'done', 'skipped', 'failed', 'cancelled']);
  function readPhases(value) {
    if (!Array.isArray(value) || value.length > 60) throw new HttpError(400, 'Los pasos no se entienden');
    return value.map((p) => ({ label: String(p.label).slice(0, 60), state: PHASE_STATES.has(p.state) ? p.state : 'pending' }));
  }

  function finishRun(id, body) {
    const run = theRun(id);
    if (!isActive(run)) return { ok: true, end: run.logSize };
    if (run.logSize !== body.logSize) throw new HttpError(409, 'Falta parte de la salida', { end: run.logSize });
    if (!['ok', 'failed', 'cancelled', 'interrupted'].includes(body.status)) throw new HttpError(400, 'Estado desconocido');
    const artifacts = (Array.isArray(body.artifacts) ? body.artifacts : []).slice(0, 10);
    for (const a of artifacts) {
      if (!/^[\w.()+ -]{1,120}$/.test(a.name) || a.name.startsWith('.') || !Number.isSafeInteger(a.size) || !/^[0-9a-f]{64}$/.test(a.sha256)) throw new HttpError(400, 'Un archivo no se entiende');
      store.addArtifact(id, { name: a.name, kind: String(a.kind).slice(0, 12), size: a.size, sha256: a.sha256 });
    }
    endRun(run, {
      status: body.status, exitCode: Number.isInteger(body.exitCode) ? body.exitCode : null, endedAt: Number(body.endedAt) || now(), after: body.after ?? null,
      phases: readPhases(body.phases ?? []), error: body.error ? String(body.error).slice(0, 4000) : null,
    });
    return { ok: true, end: run.logSize };
  }

  // ── routes ────────────────────────────────────────────────────────────────

  const RUN = '([0-9]{14}-[0-9a-f]{4})';
  const APP = '([a-z0-9-]{1,40})';
  const FILE = '([^/]{1,200})';

  /** [method, path, who, handler]. who: anyone, user (a session or the Mac), web (a session) or mac. */
  const routes = [
    ['GET', '/api/session', 'anyone', ({ who }) => ({ ok: who !== null, hasPassword: store.setting('password') !== null })],
    ['POST', '/api/login', 'anyone', async ({ req }) => {
      const stored = store.setting('password');
      if (!stored) throw new HttpError(409, 'Todavía no hay contraseña. Créala desde tu Mac con: fastlane-gui open');
      const { password } = await readJson(req, 4096);
      const address = req.socket.remoteAddress ?? '';
      const wait = attempts.wait(address);
      if (wait) throw new HttpError(429, tooMany(wait));
      // Counted before checking it: many guesses sent at once don't get past the limit.
      attempts.fail(address);
      if (typeof password !== 'string' || password.length > 200 || !(await checkPassword(password, stored))) throw new HttpError(401, 'Esa no es la contraseña');
      attempts.succeed(address);
      return openSession(req);
    }],
    ['POST', '/api/enter', 'anyone', async ({ req }) => {
      const { code } = await readJson(req, 4096);
      if (typeof code !== 'string' || !codes.use(code)) throw new HttpError(401, 'Ese enlace ya se usó o venció. Abre otro con: fastlane-gui open');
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
        if (typeof current !== 'string' || current.length > 200 || !(await checkPassword(current, stored))) throw new HttpError(403, 'La contraseña actual no es esa');
        attempts.succeed(`session ${who.session}`);
      }
      if (typeof next !== 'string' || next.length < MIN_PASSWORD || next.length > 200) throw new HttpError(400, `Ponle al menos ${MIN_PASSWORD} caracteres`);
      store.setSetting('password', await hashPassword(next));
      return closeSessions(() => store.dropOtherSessions(who.session));
    }],
    ['GET', '/api/sessions', 'web', ({ who }) => ({ sessions: store.sessions().map((s) => ({ ...s, current: s.id === who.session })), backups: copies() })],
    ['DELETE', '/api/sessions/(\\d+)', 'web', ({ params: [id] }) => closeSessions(() => store.dropSession(Number(id)))],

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
    ['POST', '/api/runs', 'user', async ({ req, who }) => ({ run: requestRun(await readJson(req), who.kind) })],
    ['GET', `/api/runs/${RUN}`, 'user', ({ params: [id] }) => ({ run: theRun(id) })],
    ['GET', `/api/runs/${RUN}/log`, 'user', ({ res, url, params: [id] }) => {
      const found = store.log(id, Math.max(0, Number(url.searchParams.get('from')) || 0));
      if (!found) throw new HttpError(404, 'Ese trabajo no existe');
      send(res, 200, found.data, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Log-End': String(found.end) });
    }],
    ['POST', `/api/runs/${RUN}/cancel`, 'user', ({ params: [id] }) => ({ run: cancelRun(id) })],
    ['POST', `/api/runs/${RUN}/approve`, 'web', ({ params: [id] }) => ({ run: approveRun(id) })],
    ['POST', `/api/runs/${RUN}/files/${FILE}`, 'user', ({ who, params: [id, name] }) => {
      const artifact = store.artifact(id, name);
      if (artifact?.state !== 'ready') throw new HttpError(404, 'Ese archivo ya no se guarda');
      for (const [ticket, entry] of tickets) if (entry.ends < now()) tickets.delete(ticket);
      const ticket = randomBytes(18).toString('base64url');
      tickets.set(ticket, { run: id, name, session: who.session ?? null, ends: now() + TICKET_LIFE });
      return { url: `/download/${ticket}/${encodeURIComponent(name)}` };
    }],

    ['POST', `/api/runs/${RUN}/files/${FILE}/reveal`, 'user', ({ params: [id, name] }) => {
      const artifact = store.artifact(id, name);
      if (!artifact) throw new HttpError(404, 'Ese archivo no existe');
      return agent.ask('reveal', { file: { run: id, name, size: artifact.size, sha256: artifact.sha256 } }, SLOW);
    }],

    ['GET', '/api/projects', 'user', () => agent.ask('scan')],
    ['POST', '/api/projects/inspect', 'user', async ({ req }) => agent.ask('inspect', { folder: (await readJson(req)).folder }, SLOW)],
    ['POST', '/api/accounts', 'user', async ({ req }) => agent.ask('add-account', { account: await readJson(req) })],
    ['DELETE', '/api/accounts/(google|apple)/([a-z0-9-]{1,40})', 'user', ({ params: [type, id] }) => agent.ask('remove-account', { account: { type, id } })],
    ['POST', '/api/signing', 'user', async ({ req }) => agent.ask('create-signing', { signing: await readJson(req) }, SLOW)],
    ['POST', '/api/apps', 'user', async ({ req }) => agent.ask('add', { app: await readJson(req) }, SLOW)],
    ['PUT', '/api/apps/order', 'user', async ({ req }) => {
      const { ids } = await readJson(req);
      const known = store.apps().map((a) => a.id);
      if (!Array.isArray(ids) || ids.length !== known.length || !known.every((id) => ids.includes(id))) throw new HttpError(400, 'El orden tiene que traer todas las apps');
      store.orderApps(ids);
      browsers.send({ type: 'apps', apps: store.apps().map(appView) });
      return { ok: true };
    }],
    ['PATCH', `/api/apps/${APP}`, 'user', async ({ req, params: [id] }) => agent.ask('edit', { app: id, changes: await readJson(req) }, SLOW)],
    ['DELETE', `/api/apps/${APP}`, 'user', ({ params: [id] }) => {
      if (store.active().some((r) => r.app === id)) throw new HttpError(409, 'Tiene trabajos en marcha: espera a que terminen o cancélalos');
      return agent.ask('remove', { app: id });
    }],

    ['POST', '/mac/code', 'mac', () => ({ code: codes.create() })],
    ['POST', '/mac/reset-password', 'mac', () => {
      store.db.exec("DELETE FROM settings WHERE key = 'password'");
      return closeSessions(() => store.dropOtherSessions(null));
    }],

    ['POST', '/agent/hello', 'mac', async ({ req }) => hello(await readJson(req, 4 * 1024 * 1024))],
    ['GET', '/agent/events', 'mac', ({ req, res }) => {
      agent.attach(req, res, macs);
      agent.send({ type: 'wake' });
      for (const run of store.active()) if (run.status === 'running' && run.cancelRequested) agent.send({ type: 'cancel', id: run.id });
    }],
    ['POST', '/agent/apps', 'mac', async ({ req }) => {
      const { apps, accounts: found, broken } = await readJson(req, 4 * 1024 * 1024);
      syncAccounts(found);
      return { icons: syncApps(apps, broken) };
    }],
    ['PUT', `/agent/apps/${APP}/icon`, 'mac', async ({ req, params: [id] }) => {
      const icon = await readBytes(req, 2 * 1024 * 1024);
      if (!icon.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) throw new HttpError(415, 'El ícono tiene que ser PNG');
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
      const run = store.updateRun(id, { phases: readPhases(body.phases), note: body.note ? String(body.note).slice(0, 200) : null, startedAt: Number(body.startedAt) || now() });
      browsers.send({ type: 'phases', id, phases: run.phases, note: run.note, startedAt: run.startedAt });
      return { ok: true };
    }],
    ['POST', `/agent/runs/${RUN}/finish`, 'mac', async ({ req, params: [id] }) => finishRun(id, await readJson(req))],
    ['PUT', `/agent/runs/${RUN}/files/${FILE}`, 'mac', ({ req, params: [id, name] }) => receiveFile(req, id, name)],
    ['GET', `/agent/runs/${RUN}/files/${FILE}`, 'mac', ({ req, res, params: [id, name] }) => {
      if (store.artifact(id, name)?.state !== 'ready') throw new HttpError(404, 'El panel ya no guarda ese archivo, y en tu Mac tampoco está');
      return sendFile(req, res, filePath(id, name), name);
    }],
    ['GET', '/agent/backup', 'mac', ({ req, res }) => {
      const name = copies().at(-1);
      if (!name) throw new HttpError(404, 'Todavía no hay ninguna copia');
      return sendFile(req, res, path.join(backups, name), name);
    }],
  ].map(([method, route, who, handler]) => ({ method, route: new RegExp(`^${route}$`), who, handler }));

  function openSession(req) {
    const token = newToken();
    store.addSession(token, deviceName(req.headers['user-agent']));
    return { token };
  }

  const tooMany = (wait) => `Demasiados intentos: espera ${wait < 60 ? `${wait}s` : `${Math.ceil(wait / 60)}min`}`;

  /** Closes sessions, and with them what they still had open: their streams and their download links. */
  function closeSessions(drop) {
    const ok = drop() !== false;
    const alive = new Set(store.sessions().map((session) => session.id));
    browsers.keepOnly(alive);
    for (const [ticket, { session }] of tickets) if (session !== null && !alive.has(session)) tickets.delete(ticket);
    return { ok };
  }

  /** Who is asking: { kind: 'mac' }, { kind: 'web', session } or null. */
  function identify(req) {
    const token = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) return null;
    // The Mac comes from this same computer: through its socket, or at the end of its tunnel.
    if ((req.socket.fromSocket || isLoopback(req.socket.remoteAddress)) && store.tokenName(token)) return { kind: 'mac' };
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
    if (!body) return send(res, 404, { error: 'No encontrado' });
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
      throw new HttpError(400, 'Dirección no válida');
    }
  }

  async function handle(req, res) {
    // Only by an address or a .localhost name: a site that points its own domain here gets nothing.
    const host = String(req.headers.host ?? '').replace(/:\d+$/, '');
    if (!/^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\]|([\w-]+\.)*localhost)$/i.test(host)) throw new HttpError(421, 'Dirección no permitida');
    // Joined, not resolved: in «//x» the x is part of the path, not another host.
    if (!URL.canParse(`http://panel${req.url}`)) throw new HttpError(400, 'Dirección no válida');
    const url = new URL(`http://panel${req.url}`);
    const route = url.pathname;

    const match = routes.map((r) => ({ ...r, found: r.route.exec(route) })).filter((r) => r.found);
    if (match.length) {
      const chosen = match.find((r) => r.method === req.method);
      if (!chosen) throw new HttpError(405, 'Método no permitido');
      const who = identify(req);
      const allowed = chosen.who === 'anyone' || (chosen.who === 'user' ? who !== null : who?.kind === chosen.who);
      if (!allowed) throw new HttpError(who ? 403 : 401, chosen.who === 'web' && who ? 'Esto se hace desde el panel' : 'Entra primero');
      const params = chosen.found.slice(1).map(decode);
      const result = await chosen.handler({ req, res, url, params, who });
      if (!res.headersSent) send(res, 200, result ?? { ok: true });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(404, 'No encontrado');
    const icon = /^\/icons\/([0-9a-f]{24})\.png$/.exec(route);
    if (icon) {
      const image = store.icon(icon[1]);
      if (!image) throw new HttpError(404, 'No encontrado');
      return send(res, 200, Buffer.from(image), { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=31536000, immutable' });
    }
    const download = /^\/download\/([\w-]{24})\//.exec(route);
    if (download) {
      const ticket = tickets.get(download[1]);
      if (!ticket || ticket.ends < now()) throw new HttpError(410, 'Este enlace venció. Vuelve al panel y descárgalo otra vez.');
      return sendFile(req, res, filePath(ticket.run, ticket.name), ticket.name);
    }
    return page(req, res, route);
  }

  const minute = setInterval(() => {
    expire();
    if (new Date(now()).getHours() >= 4) backUp().catch((error) => log(`copia: ${error.message}`));
  }, 60_000).unref();

  return {
    store,
    agent,
    backUp,
    handle(req, res) {
      handle(req, res).catch((error) => {
        if (!(error instanceof HttpError)) log(`${req.method} ${req.url.split('?')[0].slice(0, 200)}: ${error.stack}`);
        if (res.headersSent) return res.destroy();
        req.resume();
        send(res, error.status ?? 500, { error: error instanceof HttpError ? error.message : 'Algo falló en el panel', ...error.extra });
      });
    },
    close() {
      clearInterval(minute);
      browsers.close();
      macs.close();
      store.close();
    },
  };
}
