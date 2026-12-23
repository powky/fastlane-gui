// Reads projects apart from the agent. A folder that somebody downloaded can have a file made so that reading it never
// ends, or fills the memory. That happens in a thread with a limit of both, and the agent goes on whatever it is.

import { Worker } from 'node:worker_threads';

const PATIENCE = 6000;
/** One that couldn't be read twice in a row isn't tried again every minute. */
const REST = 10 * 60e3;

export class Reader {
  constructor({ patience = PATIENCE } = {}) {
    this.patience = patience;
    this.waiting = [];
    this.current = null;
    this.failed = new Map();
    this.turns = 0;
  }

  /** What a folder is, or null when it isn't an app. With `again` it also tries one that failed a while ago. */
  project(folder, options) {
    return this.ask('project', folder, options);
  }

  /** The branches of a project out of its files, without asking git. */
  branches(folder) {
    return this.ask('branches', folder);
  }

  /** The branch where a project is now, also without asking git. */
  head(folder) {
    return this.ask('head', folder);
  }

  /** The version numbers written in the files of a project: name → where it is. */
  versions(folder, sources) {
    return this.ask('versions', folder, { more: sources });
  }

  ask(kind, folder, { again = false, more = null } = {}) {
    return new Promise((resolve, reject) => {
      this.waiting.push({ kind, folder, more, again, turn: this.turns++, resolve, reject });
      this.next();
    });
  }

  /** Why it isn't worth trying one now, or null. It is looked at when its turn comes: the same one can be waiting twice. */
  refusal({ kind, folder, again, turn }) {
    const failed = this.failed.get(`${kind} ${folder}`);
    if (!failed) return null;
    const tired = failed.times > 1 && failed.at >= Date.now() - REST;
    return failed.turn > turn || (tired && !again) ? failed.message : null;
  }

  next() {
    if (this.current) return;
    while (!this.current && this.waiting.length) {
      const one = this.waiting.shift();
      const refusal = this.refusal(one);
      if (refusal === null) this.current = one;
      else one.reject(new Error(refusal));
    }
    // Without anything to do, the thread doesn't keep the program alive.
    if (!this.current) return void this.worker?.unref();
    if (!this.worker) this.start();
    this.worker.ref();
    this.timer = setTimeout(() => this.drop("reading it doesn't end"), this.patience);
    const { kind, folder, more } = this.current;
    this.worker.postMessage({ kind, folder, more });
  }

  start() {
    const worker = new Worker(new URL('./reader-worker.mjs', import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 256, stackSizeMb: 4 }, stdout: true, stderr: true });
    this.worker = worker;
    worker.on('message', ({ result, error }) => {
      if (worker !== this.worker) return;
      if (error === undefined) this.done('resolve', result);
      // Part of it may still be going in there, and the next one would pay for it.
      else this.drop(error);
    });
    worker.on('error', (error) => worker === this.worker && this.drop(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'reading it takes too much memory' : error.message));
    worker.on('exit', () => worker === this.worker && this.drop('reading it failed'));
  }

  /** Gives up on what it was reading, together with the thread that was at it. */
  drop(message) {
    const { worker, current } = this;
    this.worker = null;
    worker?.terminate();
    if (current) {
      const key = `${current.kind} ${current.folder}`;
      this.failed.set(key, { at: Date.now(), turn: this.turns++, message, times: (this.failed.get(key)?.times ?? 0) + 1 });
    }
    this.done('reject', new Error(message));
  }

  done(how, value) {
    clearTimeout(this.timer);
    const { current } = this;
    this.current = null;
    if (how === 'resolve' && current) this.failed.delete(`${current.kind} ${current.folder}`);
    current?.[how](value);
    this.next();
  }

  close() {
    clearTimeout(this.timer);
    const { worker } = this;
    this.worker = null;
    worker?.terminate();
  }
}
