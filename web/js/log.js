// The output of a run: pieces that arrive live, joined by their position, and a terminal that draws them with color.

import { plain } from '../shared/phases.mjs';
import { api } from './api.js';
import { h, raw } from './dom.js';

const logs = new Map();
const LONGEST = 4_000_000;

class Log {
  constructor(id) {
    this.id = id;
    this.end = 0;
    this.text = '';
    this.ready = false;
    this.views = new Set();
  }

  add(text, end) {
    this.text += text;
    this.end = end;
    if (this.text.length > LONGEST) this.text = this.text.slice(-LONGEST * 0.75);
    for (const view of this.views) view.write(text);
  }

  /** Asks for what is missing: everything the first time, the gap if a piece got lost. */
  async catchUp() {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const response = await api.raw(`/api/runs/${this.id}/log?from=${this.end}`);
      const text = await response.text();
      const first = !this.ready;
      this.ready = true;
      this.add(text, Number(response.headers.get('X-Log-End')));
      if (first) for (const view of this.views) view.ready?.();
    })();
    try {
      await this.loading;
    } finally {
      this.loading = null;
    }
  }
}

function logOf(id) {
  if (!logs.has(id)) logs.set(id, new Log(id));
  return logs.get(id);
}

/** A piece that just arrived. */
export function receive({ id, at, end, text }) {
  const log = logs.get(id);
  if (!log?.ready || end <= log.end) return;
  if (at === log.end) log.add(text, end);
  else log.catchUp().catch(() => {});
}

/** Follows the output of a run: `write` gets what there is and then each new piece. Returns how to stop. */
export function watch(id, view) {
  const log = logOf(id);
  log.views.add(view);
  if (log.ready) {
    view.write(log.text);
    view.ready?.();
    log.catchUp().catch(() => {});
  } else log.catchUp().catch((error) => view.failed?.(error));
  return () => {
    log.views.delete(view);
    if (!log.views.size) logs.delete(id);
  };
}

export const textOf = (id) => plain(logs.get(id)?.text ?? '');

/** The last line with something on it, as the output goes. */
export function lastLine(onLine) {
  let tail = '';
  let waiting = false;
  return {
    write(text) {
      tail = (tail + text).slice(-6000);
      if (waiting) return;
      waiting = true;
      requestAnimationFrame(() => {
        waiting = false;
        const line = plain(tail).split(/\r\n|\r|\n/).map((l) => l.trim()).filter(Boolean).at(-1);
        if (line) onLine(line);
      });
    },
  };
}

// ── the terminal ─────────────────────────────────────────────────────────────

const CODES = /\u001b\[([0-9;]*)m|\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[()][0-9A-Za-z]|\r\n|\r/g;

/** Colors and weight as spans; every other escape is dropped. */
function paint(text, style) {
  const out = document.createDocumentFragment();
  const push = (piece) => {
    if (!piece) return;
    const names = [style.bold && 'b', style.dim && 'd', style.color && `c${style.color}`].filter(Boolean).join(' ');
    // What a build prints isn't ours to translate.
    out.append(names ? h('span', { class: names }, raw(piece)) : piece);
  };
  let last = 0;
  for (const found of text.matchAll(CODES)) {
    push(text.slice(last, found.index));
    last = found.index + found[0].length;
    if (found[1] === undefined) {
      if (found[0].startsWith('\r')) push('\n');
      continue;
    }
    const codes = found[1] === '' ? [0] : found[1].split(';').map(Number);
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === 0) Object.assign(style, { bold: false, dim: false, color: null });
      else if (code === 1) style.bold = true;
      else if (code === 2) style.dim = true;
      else if (code === 22) Object.assign(style, { bold: false, dim: false });
      else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) style.color = code % 10;
      else if (code === 39) style.color = null;
      else if (code === 38 || code === 48) i += codes[i + 1] === 5 ? 2 : 4;
    }
  }
  push(text.slice(last));
  return out;
}

/** A terminal that stays at the end while you are at the end. */
export function terminal(el, onFollow = () => {}) {
  const style = { bold: false, dim: false, color: null };
  let carry = '';
  let following = true;
  el.addEventListener('scroll', () => {
    const now = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (now !== following) onFollow((following = now));
  }, { passive: true });
  return {
    write(text) {
      text = carry + text;
      const partial = /\u001b(\[[0-9;?]*)?$|\r$/.exec(text);
      carry = partial?.[0] ?? '';
      if (partial) text = text.slice(0, partial.index);
      el.append(paint(text, style));
      if (following) el.scrollTop = el.scrollHeight;
    },
    toEnd() {
      following = true;
      el.scrollTop = el.scrollHeight;
      onFollow(true);
    },
  };
}
