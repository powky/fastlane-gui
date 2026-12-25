// The panel's database: apps, runs with their logs, artifacts, sessions. One SQLite file, so the daily copy has it all
// (except the artifacts, which are files next to it).

import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { DatabaseSync, backup } from 'node:sqlite';

const MIGRATIONS = [
  `
  CREATE TABLE apps (
    id TEXT PRIMARY KEY,
    position INTEGER NOT NULL,
    definition TEXT NOT NULL,
    facts TEXT NOT NULL DEFAULT '{}',
    icon BLOB,
    icon_hash TEXT,
    added_at INTEGER NOT NULL,
    seen_at INTEGER NOT NULL,
    removed_at INTEGER
  );
  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    app TEXT NOT NULL,
    action TEXT NOT NULL,
    label TEXT NOT NULL,
    grp TEXT NOT NULL,
    platform TEXT,
    audience TEXT,
    place TEXT NOT NULL,
    inputs TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL,
    requested_by TEXT NOT NULL,
    requested_at INTEGER NOT NULL,
    approved_at INTEGER,
    started_at INTEGER,
    ended_at INTEGER,
    exit_code INTEGER,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    command TEXT,
    phases TEXT NOT NULL DEFAULT '[]',
    note TEXT,
    bumps TEXT NOT NULL DEFAULT '[]',
    before TEXT,
    after TEXT,
    git TEXT,
    estimate_ms INTEGER,
    error TEXT,
    log BLOB,
    log_size INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX runs_by_app ON runs (app, id DESC);
  CREATE INDEX runs_by_status ON runs (status);
  CREATE TABLE log_chunks (run TEXT NOT NULL, at INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (run, at)) WITHOUT ROWID;
  CREATE TABLE artifacts (
    run TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    state TEXT NOT NULL,
    PRIMARY KEY (run, name)
  );
  CREATE TABLE sessions (
    id INTEGER PRIMARY KEY,
    hash TEXT NOT NULL UNIQUE,
    device TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    seen_at INTEGER NOT NULL
  );
  CREATE TABLE tokens (name TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  // What the store says of each version: it is of the version and not of a build, so the next build finds it written.
  `
  CREATE TABLE notes (
    app TEXT NOT NULL,
    version TEXT NOT NULL,
    platform TEXT NOT NULL,
    text TEXT NOT NULL,
    before TEXT,
    writer TEXT,
    since TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (app, version, platform)
  );
  `,
  // What was known of a job when it was asked: its versions, its code, and what was missing on the Mac.
  'ALTER TABLE runs ADD COLUMN asked TEXT;',
  // What a job has to say when it ends: the sentence that its lane left, of what it did or why it couldn't, and what an
  // AI thinks of why it failed.
  `
  ALTER TABLE runs ADD COLUMN summary TEXT;
  ALTER TABLE runs ADD COLUMN explanation TEXT;
  `,
  // The page of an app in each store: what the store said last, what was changed here and nobody published, the pictures
  // that wait for it, and what each publication took with it.
  `
  CREATE TABLE listings (app TEXT NOT NULL, platform TEXT NOT NULL, data TEXT NOT NULL, read_at INTEGER NOT NULL, PRIMARY KEY (app, platform));
  CREATE TABLE listing_changes (
    app TEXT NOT NULL,
    platform TEXT NOT NULL,
    language TEXT NOT NULL,
    field TEXT NOT NULL,
    value TEXT NOT NULL,
    base TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (app, platform, language, field)
  );
  CREATE TABLE pictures (
    sha256 TEXT PRIMARY KEY,
    md5 TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    added_at INTEGER NOT NULL
  );
  CREATE TABLE run_listings (run TEXT PRIMARY KEY REFERENCES runs (id) ON DELETE CASCADE, plan TEXT NOT NULL);
  `,
  // Where each session was opened from: `outside`, by a tunnel or a proxy, or nothing.
  'ALTER TABLE sessions ADD COLUMN place TEXT;',
  // How each one got in, and the passkeys that can: of each one, what checks its signature. `place` is the name of the panel
  // that it was made for.
  `
  ALTER TABLE sessions ADD COLUMN how TEXT;
  CREATE TABLE passkeys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    place TEXT NOT NULL,
    key TEXT NOT NULL,
    counter INTEGER NOT NULL,
    added_at INTEGER NOT NULL,
    used_at INTEGER
  );
  `,
];

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

const parse = (value, fallback = null) => (value == null ? fallback : JSON.parse(value));

/** Of how many versions an app keeps its notes, for each store. */
const KEEP_NOTES = 100;

const RUN_COLUMNS =
  'id, app, action, label, grp, platform, audience, place, inputs, status, requested_by, requested_at, approved_at, started_at, ended_at, ' +
  'exit_code, cancel_requested, command, phases, note, bumps, before, after, git, estimate_ms, error, log_size, asked, summary, explanation';

/** Fields a run can change, by their name outside the database. */
const RUN_FIELDS = {
  status: 'status', audience: 'audience', approvedAt: 'approved_at', startedAt: 'started_at', endedAt: 'ended_at', exitCode: 'exit_code', cancelRequested: 'cancel_requested',
  command: 'command', phases: 'phases', note: 'note', before: 'before', after: 'after', git: 'git', estimateMs: 'estimate_ms', error: 'error', asked: 'asked', summary: 'summary', explanation: 'explanation',
};
const RUN_JSON = new Set(['phases', 'before', 'after', 'git', 'asked', 'summary', 'explanation']);

export class Store {
  constructor(file, { now = Date.now } = {}) {
    this.now = now;
    this.db = new DatabaseSync(file, { timeout: 5000 });
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
    this.migrate();
    this.statements = new Map();
  }

  migrate() {
    const { user_version: from } = this.db.prepare('PRAGMA user_version').get();
    if (from > MIGRATIONS.length) throw new Error(`The database is from a newer version (${from}) than this program (${MIGRATIONS.length})`);
    for (let version = from; version < MIGRATIONS.length; version++) {
      this.transaction(() => {
        this.db.exec(MIGRATIONS[version]);
        this.db.exec(`PRAGMA user_version = ${version + 1}`);
      });
    }
  }

  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  sql(text) {
    let statement = this.statements.get(text);
    if (!statement) this.statements.set(text, (statement = this.db.prepare(text)));
    return statement;
  }

  close() {
    this.statements.clear();
    this.db.close();
  }

  /** A whole copy of the database while it is in use. */
  copyTo(file) {
    return backup(this.db, file);
  }

  // ── settings, tokens and sessions ─────────────────────────────────────────

  setting(key) {
    return this.sql('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null;
  }

  setSetting(key, value) {
    this.sql('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  dropSetting(key) {
    this.sql('DELETE FROM settings WHERE key = ?').run(key);
  }

  setToken(name, hash) {
    this.sql('INSERT INTO tokens (name, hash, created_at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET hash = excluded.hash, created_at = excluded.created_at').run(name, hash, this.now());
  }

  tokenName(token) {
    return this.sql('SELECT name FROM tokens WHERE hash = ?').get(sha256(token))?.name ?? null;
  }

  /**
   * `place` is `outside` for one that came through a tunnel or a proxy, and `how` is what it got in with. Its number was never
   * of another one: what the panel remembers of one that was closed isn't of the next.
   */
  addSession(token, device, { place = null, how = null } = {}) {
    const now = this.now();
    return this.transaction(() => {
      const id = Math.max(Number(this.setting('last-session')) || 0, this.sql('SELECT max(id) AS id FROM sessions').get().id ?? 0) + 1;
      this.sql('INSERT INTO sessions (id, hash, device, created_at, seen_at, place, how) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, sha256(token), device, now, now, place, how);
      this.setSetting('last-session', String(id));
      return id;
    });
  }

  /** The session of a token, however long ago it was used. */
  session(token) {
    const session = this.sql('SELECT id, seen_at FROM sessions WHERE hash = ?').get(sha256(token));
    return session ? { id: session.id, seenAt: session.seen_at } : null;
  }

  useSession({ id, seenAt }) {
    const now = this.now();
    if (now - seenAt > 60_000) this.sql('UPDATE sessions SET seen_at = ? WHERE id = ?').run(now, id);
  }

  sessions() {
    return this.sql('SELECT id, device, created_at, seen_at, place, how FROM sessions ORDER BY seen_at DESC').all().map((s) => ({ id: s.id, device: s.device, createdAt: s.created_at, seenAt: s.seen_at, place: s.place, how: s.how }));
  }

  dropSession(id) {
    return this.sql('DELETE FROM sessions WHERE id = ?').run(id).changes > 0;
  }

  dropOtherSessions(id) {
    this.sql('DELETE FROM sessions WHERE id <> ?').run(id ?? -1);
  }

  dropSessionsFrom(place) {
    this.sql('DELETE FROM sessions WHERE place = ?').run(place);
  }

  passkeys() {
    return this.sql('SELECT id, name, place, key, counter, added_at, used_at FROM passkeys ORDER BY added_at, id').all().map((p) => ({ id: p.id, name: p.name, place: p.place, key: p.key, counter: p.counter, addedAt: p.added_at, usedAt: p.used_at }));
  }

  passkey(id) {
    return this.passkeys().find((one) => one.id === id) ?? null;
  }

  addPasskey({ id, name, place, key, counter }) {
    this.sql('INSERT INTO passkeys (id, name, place, key, counter, added_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, name, place, key, counter, this.now());
  }

  usePasskey(id, counter) {
    this.sql('UPDATE passkeys SET counter = ?, used_at = ? WHERE id = ?').run(counter, this.now(), id);
  }

  dropPasskey(id) {
    return this.sql('DELETE FROM passkeys WHERE id = ?').run(id).changes > 0;
  }

  // ── apps ──────────────────────────────────────────────────────────────────

  apps() {
    return this.sql('SELECT id, definition, facts, icon_hash, added_at, seen_at FROM apps WHERE removed_at IS NULL ORDER BY position, id').all().map(readApp);
  }

  app(id) {
    const row = this.sql('SELECT id, definition, facts, icon_hash, added_at, seen_at FROM apps WHERE id = ? AND removed_at IS NULL').get(id);
    return row ? readApp(row) : null;
  }

  saveApp(definition, facts) {
    const now = this.now();
    this.sql(
      `INSERT INTO apps (id, position, definition, facts, added_at, seen_at)
       VALUES (?, (SELECT coalesce(max(position), 0) + 1 FROM apps), ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET definition = excluded.definition, facts = excluded.facts, seen_at = excluded.seen_at, removed_at = NULL`,
    ).run(definition.id, JSON.stringify(definition), JSON.stringify(facts ?? {}), now, now);
  }

  /** Apps the Mac no longer has leave the panel; their history stays. */
  keepOnlyApps(ids) {
    const gone = this.apps().filter((app) => !ids.includes(app.id));
    for (const app of gone) this.sql('UPDATE apps SET removed_at = ? WHERE id = ?').run(this.now(), app.id);
    return gone.map((app) => app.id);
  }

  orderApps(ids) {
    this.transaction(() => ids.forEach((id, i) => this.sql('UPDATE apps SET position = ? WHERE id = ?').run(i + 1, id)));
  }

  setIcon(id, data) {
    this.sql('UPDATE apps SET icon = ?, icon_hash = ? WHERE id = ?').run(data, data ? sha256(data).slice(0, 24) : null, id);
  }

  icon(hash) {
    return this.sql('SELECT icon FROM apps WHERE icon_hash = ?').get(hash)?.icon ?? null;
  }

  // ── what the store says of each version ───────────────────────────────────

  /** The notes of a version, by platform: { android: { text, before, writer, since, updatedAt } }. */
  notes(app, version) {
    const rows = this.sql('SELECT platform, text, before, writer, since, updated_at FROM notes WHERE app = ? AND version = ?').all(app, version ?? '');
    return Object.fromEntries(rows.map((r) => [r.platform, { text: r.text, before: r.before, writer: r.writer, since: parse(r.since), updatedAt: r.updated_at }]));
  }

  /** The last text of another version, by platform: { android: { version, text } }. Somebody may want to start from it. */
  olderNotes(app, version) {
    const last = this.sql("SELECT version, text FROM notes WHERE app = ? AND platform = ? AND version <> ? AND text <> '' ORDER BY updated_at DESC LIMIT 1");
    return Object.fromEntries(['android', 'ios', 'both'].flatMap((platform) => {
      const row = last.get(app, platform, version ?? '');
      return row ? [[platform, { version: row.version, text: row.text }]] : [];
    }));
  }

  /** `writer` is the AI that wrote it, or null for a person. What was there before stays aside, to go back to it. */
  setNote(app, version, platform, { text, writer = null, since = null }) {
    const old = this.notes(app, version)[platform];
    const before = writer ? old?.text || null : old?.before ?? null;
    this.sql(
      `INSERT INTO notes (app, version, platform, text, before, writer, since, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (app, version, platform) DO UPDATE SET text = excluded.text, before = excluded.before, writer = excluded.writer, since = excluded.since, updated_at = excluded.updated_at`,
    ).run(app, version ?? '', platform, text, before, writer ?? (text === old?.text ? old.writer : null), JSON.stringify(since ?? old?.since ?? null), this.now());
    this.sql('DELETE FROM notes WHERE app = ? AND platform = ? AND version NOT IN (SELECT version FROM notes WHERE app = ? AND platform = ? ORDER BY updated_at DESC LIMIT ?)').run(app, platform, app, platform, KEEP_NOTES);
    return this.notes(app, version)[platform];
  }

  /** Goes back to the text that was there before an AI wrote, and keeps that one in its place. */
  restoreNote(app, version, platform) {
    this.sql('UPDATE notes SET text = before, before = text, writer = NULL, updated_at = ? WHERE app = ? AND version = ? AND platform = ? AND before IS NOT NULL').run(this.now(), app, version ?? '', platform);
    return this.notes(app, version)[platform] ?? null;
  }

  // ── the page of an app in each store ──────────────────────────────────────

  /** What a store said last of the page of an app: { data, readAt }, or null when nobody asked yet. */
  listing(app, platform) {
    const row = this.sql('SELECT data, read_at FROM listings WHERE app = ? AND platform = ?').get(app, platform);
    return row ? { data: JSON.parse(row.data), readAt: row.read_at } : null;
  }

  saveListing(app, platform, data, readAt = this.now()) {
    this.sql('INSERT INTO listings (app, platform, data, read_at) VALUES (?, ?, ?, ?) ON CONFLICT (app, platform) DO UPDATE SET data = excluded.data, read_at = excluded.read_at').run(app, platform, JSON.stringify(data), readAt);
  }

  /** What was changed here and isn't published: { language: { field: { value, base, updatedAt } } }. */
  draft(app, platform) {
    const out = {};
    for (const row of this.sql('SELECT language, field, value, base, updated_at FROM listing_changes WHERE app = ? AND platform = ? ORDER BY language, field').all(app, platform)) {
      (out[row.language] ??= {})[row.field] = { value: JSON.parse(row.value), base: JSON.parse(row.base), updatedAt: row.updated_at };
    }
    return out;
  }

  /** `base` is what the store said when it was written. */
  setDraft(app, platform, language, field, value, base) {
    this.sql(
      `INSERT INTO listing_changes (app, platform, language, field, value, base, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (app, platform, language, field) DO UPDATE SET value = excluded.value, base = excluded.base, updated_at = excluded.updated_at`,
    ).run(app, platform, language, field, JSON.stringify(value), JSON.stringify(base), this.now());
  }

  /** Forgets one change, the ones of a language, or all of them. */
  dropDraft(app, platform, language = null, field = null) {
    this.sql('DELETE FROM listing_changes WHERE app = ?1 AND platform = ?2 AND (?3 IS NULL OR language = ?3) AND (?4 IS NULL OR field = ?4)').run(app, platform, language, field);
  }

  /** The pictures that somebody brought, by their key in a store: a SHA-256 in Google Play and an MD5 in the App Store. */
  picture(platform, key) {
    return this.sql(`SELECT sha256, md5, type, size, width, height, added_at FROM pictures WHERE ${platform === 'ios' ? 'md5' : 'sha256'} = ?`).get(key) ?? null;
  }

  pictures() {
    return this.sql('SELECT sha256, md5, type, size, width, height, added_at FROM pictures').all();
  }

  addPicture({ sha256: print, md5, type, size, width, height }) {
    this.sql('INSERT INTO pictures (sha256, md5, type, size, width, height, added_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sha256) DO UPDATE SET added_at = excluded.added_at').run(print, md5, type, size, width, height, this.now());
  }

  dropPicture(print) {
    this.sql('DELETE FROM pictures WHERE sha256 = ?').run(print);
  }

  /** What a publication takes with it, set apart when it was asked. */
  setPlan(run, plan) {
    this.sql('INSERT INTO run_listings (run, plan) VALUES (?, ?)').run(run, JSON.stringify(plan));
  }

  plan(run) {
    return parse(this.sql('SELECT plan FROM run_listings WHERE run = ?').get(run)?.plan);
  }

  /** The lists of pictures that something still needs: a change that isn't published, or a publication that didn't end. */
  picturesInUse() {
    const changes = this.sql('SELECT platform, value FROM listing_changes').all().map((row) => ({ platform: row.platform, value: JSON.parse(row.value) })).filter(({ value }) => Array.isArray(value));
    const plans = this.sql("SELECT plan FROM run_listings WHERE run IN (SELECT id FROM runs WHERE status IN ('waiting', 'queued', 'running'))").all().map((row) => JSON.parse(row.plan));
    return [...changes.map(({ platform, value }) => ({ platform, keys: value })), ...plans.map(({ platform, files }) => ({ platform, keys: Object.keys(files) }))];
  }

  /** What was kept of the pages of apps that left the panel before that moment. */
  forgetListings(before) {
    for (const table of ['listings', 'listing_changes']) this.sql(`DELETE FROM ${table} WHERE app NOT IN (SELECT id FROM apps WHERE removed_at IS NULL OR removed_at > ?)`).run(before);
  }

  /**
   * What went out from here for a platform, the newest first: { version, build, commit, at, audience, track, raised }. When
   * it raised the number of the platform, that build is the one that went out, and not the last one of before.
   */
  releases(app, platform) {
    const rows = this.sql("SELECT after, git, bumps, ended_at, audience, inputs FROM runs WHERE app = ? AND grp = 'release' AND status = 'ok' AND after IS NOT NULL AND git IS NOT NULL ORDER BY id DESC LIMIT 100").all(app);
    return rows.map((r) => ({ after: parse(r.after), git: parse(r.git), bumps: parse(r.bumps, []), at: r.ended_at, audience: r.audience, track: parse(r.inputs, {}).track ?? null }))
      .filter(({ after, git, bumps }) => after?.version && git?.commit && (!bumps.length || bumps.includes(platform)))
      .map(({ after, git, bumps, at, audience, track }) => ({ version: after.version, build: after[platform] ?? null, commit: git.commit, at, audience, track, raised: bumps.includes(platform) }));
  }

  // ── runs ──────────────────────────────────────────────────────────────────

  addRun(run) {
    this.sql(
      `INSERT INTO runs (id, app, action, label, grp, platform, audience, place, inputs, status, requested_by, requested_at, bumps, estimate_ms, asked)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      run.id, run.app, run.action, run.label, run.group, run.platform, run.audience, run.place, JSON.stringify(run.inputs), run.status, run.requestedBy,
      run.requestedAt, JSON.stringify(run.bumps), this.estimate(run.app, run.action), run.asked ? JSON.stringify(run.asked) : null,
    );
    return this.run(run.id);
  }

  run(id) {
    const row = this.sql(`SELECT ${RUN_COLUMNS} FROM runs WHERE id = ?`).get(id);
    return row ? this.withArtifacts([readRun(row)])[0] : null;
  }

  updateRun(id, changes) {
    const fields = Object.keys(changes).filter((key) => key in RUN_FIELDS);
    if (fields.length) {
      const values = fields.map((key) => {
        const value = changes[key];
        if (value === undefined || value === null) return null;
        if (RUN_JSON.has(key)) return JSON.stringify(value);
        return typeof value === 'boolean' ? Number(value) : value;
      });
      this.sql(`UPDATE runs SET ${fields.map((key) => `${RUN_FIELDS[key]} = ?`).join(', ')} WHERE id = ?`).run(...values, id);
    }
    return this.run(id);
  }

  /** What is waiting, queued or running, in the order it goes. */
  active() {
    const rows = this.sql(`SELECT ${RUN_COLUMNS} FROM runs WHERE status IN ('waiting', 'queued', 'running') ORDER BY requested_at, id`).all();
    return this.withArtifacts(rows.map(readRun));
  }

  /** Finished runs, newest first. `before` is the id of the last one already seen. */
  history({ app = null, groups = null, before = null, limit = 40 } = {}) {
    const where = [`status NOT IN ('waiting', 'queued', 'running')`];
    const values = [];
    if (app) {
      where.push('app = ?');
      values.push(app);
    }
    if (groups?.length) {
      where.push(`grp IN (${groups.map(() => '?').join(', ')})`);
      values.push(...groups);
    }
    if (before) {
      where.push('id < ?');
      values.push(before);
    }
    const rows = this.sql(`SELECT ${RUN_COLUMNS} FROM runs WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...values, limit);
    return this.withArtifacts(rows.map(readRun));
  }

  /** The last finished run of every action of an app. */
  lastByAction(app) {
    const rows = this.sql(
      `SELECT action, status, id, coalesce(ended_at, started_at, requested_at) AS at FROM runs
       WHERE id IN (SELECT max(id) FROM runs WHERE app = ? AND status NOT IN ('waiting', 'queued', 'running', 'expired') GROUP BY action)`,
    ).all(app);
    return Object.fromEntries(rows.map((r) => [r.action, { id: r.id, status: r.status, at: r.at }]));
  }

  /**
   * What each action of an app was asked with the last time, from wherever it was: { 'google-play': { track: 'internal' } }.
   * The next one starts from there, on any device.
   */
  answers(app) {
    const rows = this.sql('SELECT action, inputs, asked FROM runs WHERE id IN (SELECT max(id) FROM runs WHERE app = ? GROUP BY action)').all(app);
    // Before jobs kept what was known of them, «without a profile» was only what nobody had changed: it isn't an answer.
    return Object.fromEntries(rows.map((row) => [row.action, Object.fromEntries(Object.entries(parse(row.inputs, {})).filter(([, value]) => value !== '' || row.asked !== null))]));
  }

  /** The mean of the last three times an action ended well. */
  estimate(app, action) {
    const rows = this.sql(
      `SELECT ended_at - started_at AS ms FROM runs WHERE app = ? AND action = ? AND status = 'ok' AND started_at IS NOT NULL AND ended_at IS NOT NULL ORDER BY id DESC LIMIT 3`,
    ).all(app, action);
    return rows.length ? Math.round(rows.reduce((sum, r) => sum + r.ms, 0) / rows.length) : null;
  }

  // ── logs ──────────────────────────────────────────────────────────────────

  /**
   * Adds output that starts at byte `at`. Sent twice, it is kept once; with something missing before it, it isn't kept.
   * Returns where the log ends now and the part that was new.
   */
  appendLog(id, at, data) {
    return this.transaction(() => {
      const { log_size: end } = this.sql('SELECT log_size FROM runs WHERE id = ?').get(id);
      if (at > end || at + data.length <= end) return { end, added: null };
      const added = data.subarray(end - at);
      this.sql('INSERT INTO log_chunks (run, at, data) VALUES (?, ?, ?)').run(id, end, added);
      this.sql('UPDATE runs SET log_size = ? WHERE id = ?').run(end + added.length, id);
      return { end: end + added.length, at: end, added };
    });
  }

  log(id, from = 0) {
    const row = this.sql('SELECT log, log_size FROM runs WHERE id = ?').get(id);
    if (!row) return null;
    const whole = row.log ? gunzipSync(row.log) : Buffer.concat(this.sql('SELECT data FROM log_chunks WHERE run = ? ORDER BY at').all(id).map((c) => c.data));
    return { data: whole.subarray(from), end: whole.length };
  }

  /** Once a run ends its log becomes one compressed piece. */
  packLog(id) {
    this.transaction(() => {
      const chunks = this.sql('SELECT data FROM log_chunks WHERE run = ? ORDER BY at').all(id);
      if (!chunks.length) return;
      this.sql('UPDATE runs SET log = ? WHERE id = ?').run(gzipSync(Buffer.concat(chunks.map((c) => c.data))), id);
      this.sql('DELETE FROM log_chunks WHERE run = ?').run(id);
    });
  }

  // ── artifacts ─────────────────────────────────────────────────────────────

  addArtifact(run, artifact, state = 'pending') {
    this.sql(
      `INSERT INTO artifacts (run, name, kind, size, sha256, state) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (run, name) DO UPDATE SET kind = excluded.kind, size = excluded.size, sha256 = excluded.sha256, state = excluded.state`,
    ).run(run, artifact.name, artifact.kind, artifact.size, artifact.sha256, state);
  }

  artifact(run, name) {
    return this.sql('SELECT run, name, kind, size, sha256, state FROM artifacts WHERE run = ? AND name = ?').get(run, name) ?? null;
  }

  setArtifactState(run, name, state) {
    this.sql('UPDATE artifacts SET state = ? WHERE run = ? AND name = ?').run(state, run, name);
  }

  /** The artifacts to delete so only the last `keep` runs of an app with files hold on to them. */
  staleArtifacts(app, keep) {
    return this.sql(
      `SELECT a.run, a.name FROM artifacts a JOIN runs r ON r.id = a.run WHERE r.app = ?1 AND a.state = 'ready' AND a.run NOT IN (
         SELECT DISTINCT a2.run FROM artifacts a2 JOIN runs r2 ON r2.id = a2.run WHERE r2.app = ?1 AND a2.state = 'ready' ORDER BY a2.run DESC LIMIT ?2)`,
    ).all(app, keep);
  }

  withArtifacts(runs) {
    if (!runs.length) return runs;
    const rows = this.db.prepare(`SELECT run, name, kind, size, state FROM artifacts WHERE run IN (${runs.map(() => '?').join(', ')}) ORDER BY name`).all(...runs.map((r) => r.id));
    for (const run of runs) run.artifacts = rows.filter((a) => a.run === run.id).map(({ name, kind, size, state }) => ({ name, kind, size, state }));
    return runs;
  }
}

function readApp(row) {
  return { id: row.id, definition: JSON.parse(row.definition), facts: JSON.parse(row.facts), iconHash: row.icon_hash, addedAt: row.added_at, seenAt: row.seen_at };
}

function readRun(row) {
  return {
    id: row.id,
    app: row.app,
    action: row.action,
    label: row.label,
    group: row.grp,
    platform: row.platform,
    audience: row.audience,
    place: row.place,
    inputs: parse(row.inputs, {}),
    status: row.status,
    requestedBy: row.requested_by,
    requestedAt: row.requested_at,
    approvedAt: row.approved_at,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    exitCode: row.exit_code,
    cancelRequested: row.cancel_requested === 1,
    command: row.command,
    phases: parse(row.phases, []),
    note: row.note,
    bumps: parse(row.bumps, []),
    before: parse(row.before),
    after: parse(row.after),
    git: parse(row.git),
    estimateMs: row.estimate_ms,
    error: row.error,
    logSize: row.log_size,
    asked: parse(row.asked),
    summary: parse(row.summary),
    explanation: parse(row.explanation),
  };
}
