// One run on the Mac. Its process writes to a file and leaves its exit code in another, so it doesn't depend on the
// agent: the agent can restart, or lose the panel, in the middle of a build and pick it up where it was.
//
//   ~/.fastlane-gui/runs/<id>/run.json     what it is and how far it got
//                           /output.log   everything it printed
//                           /code         its exit code, once it ends
//                           /files/       what it left (AAB, APK, IPA), until the panel has it
//                           /out/         where a recipe leaves its files
//                           /result.json  what it wants to say of what it did: its numbers, and a sentence

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { LONGEST_REASON, summaryFrom } from '../shared/outcome.mjs';
import { PhaseTracker, phasesOf, troubleIn } from '../shared/phases.mjs';
import { expand, writeFile } from './config.mjs';
import { versionsOf } from './facts.mjs';
import { readText, sha256File } from './files.mjs';
import { repositoryOf } from './git.mjs';
import { mask, secretsOf } from './redact.mjs';
import { raiseVersion } from './versions.mjs';

const WRAPPER = 'trap : TERM INT HUP; "$@"; code=$?; printf %s "$code" > "$FASTLANE_GUI_CODE.part" && mv "$FASTLANE_GUI_CODE.part" "$FASTLANE_GUI_CODE"';
const CHUNK = 256 * 1024;
const KEEP_COPIES = 12;

/** How many of these bytes end on a whole character. */
export function wholeEnd(buffer) {
  for (let back = 1; back <= Math.min(3, buffer.length); back++) {
    const byte = buffer[buffer.length - back];
    if ((byte & 0xc0) === 0x80) continue;
    const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return length > back ? buffer.length - back : buffer.length;
  }
  return buffer.length;
}

function processStart(pid) {
  return spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } }).stdout?.trim() || null;
}

/** A process and everything it started, whatever its group. */
function family(pid) {
  const rows = spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).stdout ?? '';
  const children = new Map();
  for (const line of rows.split('\n')) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);
    if (child) children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  const out = [];
  const visit = (one) => {
    out.push(one);
    for (const child of children.get(one) ?? []) visit(child);
  };
  visit(pid);
  return out;
}

function exists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function kill(pid, signal) {
  try {
    process.kill(pid, signal);
  } catch {
    /* already gone */
  }
}

export class Run {
  /** Starts a run, or picks up one that was already going when `saved` is its run.json. */
  constructor(dir, { client, log, queue = null, grace = 12_000, last = () => ({}), onResult = () => {}, onEnd, onDone }) {
    this.dir = dir;
    this.client = client;
    this.log = log;
    this.queue = queue;
    this.grace = grace;
    this.last = last;
    this.onResult = onResult;
    this.onEnd = onEnd;
    this.onDone = onDone;
    this.output = path.join(dir, 'output.log');
    this.codeFile = path.join(dir, 'code');
    this.sent = 0;
    this.scanned = 0;
    this.decoder = new TextDecoder();
    this.phasesDirty = false;
    this.busy = false;
  }

  save() {
    writeFile(path.join(this.dir, 'run.json'), JSON.stringify(this.info, null, 1));
  }

  get id() {
    return this.info.id;
  }

  begin({ run, app, action, inputs, argv, cwd, workdir, kind, ready, checkout, bring, output, result, shown, env, before, git }) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const startedAt = Date.now();
    this.info = {
      id: run.id, app: app.id, label: run.label, folder: app.folder, where: action.where, phases: phasesOf({ ...app, kind }, action, inputs), artifacts: action.artifacts, versions: app.versions, shown, startedAt, before,
      git, stage: 'running', signing: app.setup?.signing ?? null, output, resultFile: result, workdir, ready, checkout, bring,
    };
    this.hide();
    this.tracker = new PhaseTracker(this.info.phases, this.queue);
    // Saved before it starts: with a full disk nothing gets to run without somebody keeping an eye on it.
    this.save();
    const out = fs.openSync(this.output, 'a', 0o600);
    try {
      const child = spawn('/bin/bash', ['-c', WRAPPER, 'fastlane-gui', ...argv], {
        cwd, env: { ...env, FASTLANE_GUI_CODE: this.codeFile, FASTLANE_GUI_RUN: run.id, ...(result ? {} : { FASTLANE_GUI_RESULT: this.said }) }, detached: true, stdio: ['ignore', out, out],
      });
      child.on('error', (error) => {
        fs.appendFileSync(this.output, `✖ Couldn't start: ${error.message}\n`);
        writeFile(this.codeFile, '127');
      });
      child.unref();
      this.info.pid = child.pid ?? null;
      this.info.pidStart = child.pid ? processStart(child.pid) : null;
    } finally {
      fs.closeSync(out);
    }
    try {
      this.save();
    } catch (error) {
      if (this.info.pid) kill(-this.info.pid, 'SIGKILL');
      throw error;
    }
    if (process.platform === 'darwin' && this.info.pid) spawn('/usr/bin/caffeinate', ['-i', '-w', String(this.info.pid)], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    this.announced = false;
    this.timer = setInterval(() => this.tick(), 250);
  }

  /** What has to be hidden in the output, read when the run starts. */
  hide() {
    const { folder, signing, workdir } = this.info;
    const apart = signing ? [expand(signing)] : [];
    // The copy of a branch has the files of your folder, and maybe some of its own. In a monorepo there are more at the top.
    const places = [expand(folder), workdir].filter(Boolean).flatMap((one) => [one, repositoryOf(one)?.top]);
    const all = [...new Set(places.filter(Boolean))].flatMap((one) => secretsOf(one, apart)).sort((a, b) => b.length - a.length);
    this.secrets = all;
    this.longest = Math.max(0, ...this.secrets.map((secret) => secret.length));
  }

  /** The commit that is being built, which the copy of the branch says once it has it. */
  built() {
    try {
      this.info.git = { ...this.info.git, ...JSON.parse(readText(this.info.ready)), changes: 0 };
      this.save();
      this.phasesDirty = true;
    } catch {
      /* it stays with the one that was asked for */
    }
  }

  /** A piece of the output without its secrets, also the ones that begin before it or end after it. */
  clean(from, to) {
    // Its command starts after this file is there, so nothing of it gets out before knowing what to hide.
    if (this.info.ready && !this.checkedOut && fs.existsSync(this.info.ready)) {
      this.checkedOut = true;
      this.hide();
      this.built();
    }
    const start = Math.max(0, from - this.longest);
    return mask(this.read(start, Math.min(this.size(), to + this.longest)), this.secrets).subarray(from - start, to - start);
  }

  resume(info) {
    this.info = info;
    this.hide();
    this.tracker = new PhaseTracker(info.phases, this.queue);
    this.phasesDirty = info.stage === 'running';
    this.announced = false;
    if (info.cancelled && info.stage === 'running') this.terminate();
    this.timer = setInterval(() => this.tick(), 250);
  }

  alive() {
    const { pid, pidStart } = this.info;
    if (!pid) return false;
    try {
      process.kill(pid, 0);
    } catch {
      return false;
    }
    return !pidStart || processStart(pid) === pidStart;
  }

  size() {
    try {
      return fs.statSync(this.output).size;
    } catch {
      return 0;
    }
  }

  read(from, to) {
    const file = fs.openSync(this.output, 'r');
    try {
      const buffer = Buffer.alloc(to - from);
      return buffer.subarray(0, fs.readSync(file, buffer, 0, buffer.length, from));
    } finally {
      fs.closeSync(file);
    }
  }

  tick() {
    try {
      this.scan();
      if (this.info.stage === 'running') this.checkEnd();
    } catch (error) {
      this.log(`${this.id}: ${error.message}`);
    }
    this.pump();
  }

  /** Follows the steps in the new part of the output. */
  scan() {
    const size = this.size();
    while (this.scanned < size) {
      const chunk = this.read(this.scanned, Math.min(size, this.scanned + CHUNK));
      if (!chunk.length) return;
      this.scanned += chunk.length;
      const waiting = this.tracker.note !== null;
      if (this.tracker.feed(this.decoder.decode(chunk, { stream: true }))) this.phasesDirty = true;
      // The time it spent waiting its turn doesn't count: it would spoil the estimates.
      if (waiting && this.tracker.note === null && !this.info.waited) {
        this.info.waited = true;
        this.info.startedAt = Date.now();
        this.save();
      }
    }
  }

  checkEnd() {
    // A cancelled run isn't over while something of it is still closing: the next one could trip over it.
    if (this.leaving?.length && Date.now() < this.leaveBy) {
      this.leaving = this.leaving.filter((one) => exists(one.pid));
      if (this.leaving.length) return;
    }
    let code = null;
    if (fs.existsSync(this.codeFile)) {
      const text = fs.readFileSync(this.codeFile, 'utf8');
      // Number('') is 0, and an unreadable ending must never pass for a good one.
      code = /^\d{1,3}$/.test(text) ? Number(text) : 1;
    } else {
      // Looking up the process costs more: once a second is enough.
      if (Date.now() - (this.checkedAt ?? 0) < 1000) return;
      this.checkedAt = Date.now();
      if (this.alive()) return;
      this.missing = (this.missing ?? 0) + 1;
      if (this.missing < 3) return;
    }
    this.info.stage = 'closing';
    this.close(code).catch((error) => {
      this.log(`${this.id}: ${error.stack}`);
      this.info.result = { status: code === 0 ? 'ok' : 'failed', exitCode: code, endedAt: Date.now(), after: null, error: error.message, artifacts: [] };
      this.info.stage = 'finishing';
      this.save();
    });
  }

  async close(code) {
    const endedAt = Date.now();
    this.scan();
    const status = this.info.cancelled ? 'cancelled' : code === null ? 'interrupted' : code === 0 ? 'ok' : 'failed';
    this.tracker.finish(status);
    const size = this.size();
    const error = status === 'failed' ? troubleIn(this.clean(Math.max(0, size - 200_000), size).toString('utf8')) : status === 'interrupted' ? 'The process closed without saying how it ended.' : null;
    const left = ['ok', 'failed'].includes(status) ? this.left() : null;
    // Only the numbers of our own lanes are worth remembering: the ones of the project say theirs in its files.
    if (left && status === 'ok' && this.info.resultFile) this.onResult(this.info.app, left, this.info.folder);
    const after = versionsOf({ versions: this.info.versions }, this.last(this.info.app), this.info.workdir ?? expand(this.info.folder));
    // A number that went out from the copy of a branch counts for your folder too, or the next one would repeat it.
    if (status === 'ok') for (const platform of this.info.bring ?? []) if (Number.isSafeInteger(after[platform])) raiseVersion(expand(this.info.folder), this.info.versions[platform], after[platform]);
    this.info.result = { status, exitCode: code, endedAt, error, phases: this.tracker.list(), artifacts: status === 'ok' ? await this.keepFiles() : [], after, summary: status === 'ok' ? this.sentence(left?.summary) : this.sentence(left?.problem, LONGEST_REASON) };
    this.info.stage = 'finishing';
    this.save();
    this.onEnd(this);
  }

  /** Where a lane or a script of the project can leave a sentence about what it did. */
  get said() {
    return path.join(this.dir, 'result.json');
  }

  /** What it left written of what it did, or null. A lane of the project can write it too, and get it wrong. */
  left() {
    const text = readText(this.info.resultFile ?? this.said);
    if (!text) return null;
    try {
      const value = JSON.parse(text);
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {
      /* said below */
    }
    this.log(`${this.id}: what it left in result.json can't be read`);
    return null;
  }

  /** The sentence of its lane, about what it did or why it couldn't, without its secrets either. */
  sentence(given, longest) {
    const cover = (text) => (typeof text === 'string' ? mask(Buffer.from(text), this.secrets).toString('utf8') : null);
    return summaryFrom(given && typeof given === 'object' ? Object.fromEntries(Object.entries(given).map(([id, text]) => [id, cover(text)])) : cover(given), longest);
  }

  /** Takes what the run left. Copies on the Mac's disk are instant and take no space until the next build changes them. */
  async keepFiles() {
    const folder = this.info.output ?? this.info.workdir ?? expand(this.info.folder);
    const kept = [];
    for (const { kind, path: pattern } of this.info.artifacts) {
      const found = fs
        .globSync(pattern, { cwd: folder })
        .map((file) => path.join(folder, file))
        .filter((file) => fs.statSync(file).isFile() && fs.statSync(file).mtimeMs >= this.info.startedAt - 1000)
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
      if (!found) continue;
      const { name: base, ext } = path.parse(found);
      const name = `${base.replace(/^\.+/, '').slice(0, 90)}${ext.slice(0, 20)}`.replace(/[^\w.()+ -]/g, '_');
      if (kept.some((a) => a.name === name)) continue;
      const copy = path.join(this.dir, 'files', name);
      fs.mkdirSync(path.dirname(copy), { recursive: true, mode: 0o700 });
      fs.copyFileSync(found, copy, fs.constants.COPYFILE_FICLONE);
      kept.push({ kind, name, size: fs.statSync(copy).size, sha256: await sha256File(copy), source: this.info.output ? null : found });
    }
    return kept;
  }

  cancel() {
    // While what it needs is being brought there is nothing to stop: the panel says it again when it starts.
    if (this.info?.stage !== 'running' || this.info.cancelled) return;
    this.info.cancelled = true;
    this.save();
    fs.appendFileSync(this.output, '\n— Cancelled from the panel —\n');
    this.terminate();
  }

  /**
   * Asks everything the run started to stop, and after a while kills whatever is left. The list is taken first: whoever
   * is in the middle may leave as soon as it passes the message on, and a stubborn xcodebuild would be nobody's child.
   */
  terminate() {
    const { pid } = this.info;
    if (!pid || !this.alive()) return;
    const tree = family(pid).map((one) => ({ pid: one, start: processStart(one) }));
    this.leaving = tree.map((one) => ({ ...one }));
    this.leaveBy = Date.now() + this.grace + 3000;
    // A queue may take SIGTERM as «whoever was looking left» and let the job go on elsewhere. Ctrl-C does cancel it.
    kill(-pid, this.info.where === 'auto' && this.queue?.auto ? 'SIGINT' : 'SIGTERM');
    setTimeout(() => {
      for (const one of tree.reverse()) if (one.start && processStart(one.pid) === one.start) kill(one.pid, 'SIGKILL');
    }, this.grace).unref();
  }

  /**
   * The next piece of output to send, without its secrets, or null when it is better to wait. It ends at the end of a
   * line, so a secret or a character is never cut in half; a line left open for a second goes as it is.
   */
  nextChunk(size) {
    const end = Math.min(size, this.sent + CHUNK);
    let chunk = this.read(this.sent, end);
    if (this.info.stage === 'running' || end < size) {
      const line = Math.max(chunk.lastIndexOf(0x0a), chunk.lastIndexOf(0x0d)) + 1;
      if (this.openAt !== this.sent + line || this.openSize !== size) Object.assign(this, { openAt: this.sent + line, openSize: size, openSince: Date.now() });
      if (line) chunk = chunk.subarray(0, line);
      else if (chunk.length < CHUNK && Date.now() - this.openSince < 1000) return null;
      else chunk = chunk.subarray(0, wholeEnd(chunk) || chunk.length);
    }
    // The panel says where to go on from, and that could be the middle of a secret.
    return this.clean(this.sent, this.sent + chunk.length);
  }

  /** Sends what the panel doesn't have yet. Without a connection it just tries again on the next tick. */
  async pump() {
    if (this.busy || this.done || Date.now() < (this.retryAt ?? 0)) return;
    this.busy = true;
    try {
      const base = `/agent/runs/${this.id}`;
      if (!this.announced) {
        const { startedAt, shown, before, git } = this.info;
        const answer = await this.client.post(`${base}/started`, { startedAt, command: shown, before, git, phases: this.tracker.list() });
        if (answer.queued) {
          // The panel put it back in the queue in the meantime; it is about to be given to this Mac again.
          this.retryAt = Date.now() + 500;
          return;
        }
        this.announced = true;
        if (answer.cancel) this.cancel();
      }
      for (;;) {
        const size = this.size();
        if (this.sent >= size) break;
        const chunk = this.nextChunk(size);
        if (!chunk) break;
        const answer = await (await this.client.request('POST', `${base}/output?at=${this.sent}`, { body: chunk, headers: { 'Content-Type': 'application/octet-stream' } })).json();
        if (answer.closed) {
          // Already over for the panel. If it is over here too, what it left may still have to go up.
          if (this.info.stage !== 'running') break;
          this.retryAt = Date.now() + 3000;
          return this.forget();
        }
        if (answer.end === this.sent) break;
        this.sent = answer.end;
      }
      if (this.phasesDirty && this.info.stage === 'running') {
        this.phasesDirty = false;
        await this.client.post(`${base}/phases`, { phases: this.tracker.list(), note: this.tracker.note, startedAt: this.info.startedAt, git: this.info.git });
      }
      if (this.info.stage === 'finishing') {
        const { result } = this.info;
        try {
          await this.client.post(`${base}/finish`, { ...result, artifacts: result.artifacts.map(({ source, sent, ...file }) => file), git: this.info.git, logSize: this.size() });
        } catch (error) {
          if (error.status === 409 && Number.isInteger(error.body.end)) {
            this.sent = error.body.end;
            return;
          }
          // Insisting with something the panel can't read would hold the queue for ever: it closes without its files.
          if (![400, 413, 422].includes(error.status) || !result.artifacts.length) throw error;
          this.log(`${this.id}: closes without its files (${error.message})`);
          result.artifacts = [];
          result.error = [result.error, `The panel didn't take its files: ${error.message}`].filter(Boolean).join('\n');
          this.save();
          return;
        }
        this.info.stage = 'files';
        this.save();
      }
      if (this.info.stage === 'files') {
        for (const file of this.info.result.artifacts) {
          if (file.sent) continue;
          const body = await fs.openAsBlob(path.join(this.dir, 'files', file.name));
          await (await this.client.request('PUT', `${base}/files/${encodeURIComponent(file.name)}`, { body, timeout: 40 * 60e3, headers: { 'Content-Type': 'application/octet-stream' } })).json();
          file.sent = true;
          this.save();
        }
        this.forget();
      }
    } catch (error) {
      // 4xx won't get better by insisting: the panel doesn't know this run any more.
      if (error.status === 404) return this.forget();
      this.retryAt = Date.now() + 3000;
      if (error.status) this.log(`${this.id}: ${error.message}`);
    } finally {
      this.busy = false;
    }
  }

  /** The panel closed it, or has everything. */
  forget() {
    if (this.done) return;
    if (this.info.stage === 'running') {
      this.cancel();
      // It keeps an eye on it until it is really gone.
      return;
    }
    this.done = true;
    clearInterval(this.timer);
    this.keepCopies();
    fs.rmSync(this.dir, { recursive: true, force: true });
    this.onDone(this);
  }

  /** The files of a good run stay on this Mac too, for «Abrir en Finder»: ~/.fastlane-gui/files/<id>. */
  keepCopies() {
    const files = this.info.result?.artifacts ?? [];
    if (!files.length) return;
    try {
      const target = path.join(this.dir, '../../files', this.id);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(path.join(this.dir, 'files'), target);
      writeFile(path.join(target, '.sources.json'), JSON.stringify(Object.fromEntries(files.map((file) => [file.name, file.source]))));
      const kept = fs.readdirSync(path.dirname(target)).sort();
      for (const old of kept.slice(0, -KEEP_COPIES)) fs.rmSync(path.join(path.dirname(target), old), { recursive: true, force: true });
    } catch (error) {
      this.log(`${this.id}: didn't keep a copy of its files (${error.message})`);
    }
  }

  stop() {
    clearInterval(this.timer);
  }
}
