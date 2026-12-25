// Numbers, times and names as the panel and the command show them. Units go next to the number, without a space.

import { locale, t } from './i18n.mjs';

export const STATUS = {
  waiting: 'Waiting for you',
  queued: 'Queued',
  running: 'Running',
  ok: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
  expired: 'Expired in the queue',
};

export const ACTIVE = ['waiting', 'queued', 'running'];
export const isActive = (run) => ACTIVE.includes(run.status);

export const PLATFORM = { android: 'Android', ios: 'iOS', both: 'Android and iOS' };

/** Answers of the ready-made actions that aren't worth saying when they are the usual ones. */
const USUAL = new Set(['format', 'phones', 'buildType', 'configuration']);

/** What a run was asked with, in words: «staging, APK and AAB, main». */
export function askedWith(action, inputs) {
  return Object.entries(inputs ?? {})
    .map(([id, value]) => {
      const input = action?.inputs.find((one) => one.id === id);
      // Of an action that is no longer there, only the branch says something on its own.
      if (!action && !/^refs\//.test(value)) return null;
      if (!value || ['text', 'notes'].includes(input?.type) || (action?.recipe && USUAL.has(id) && value === (input?.usual ?? input?.default))) return null;
      // A branch keeps its name when it is no longer there.
      return t(input?.options?.find((option) => option.value === value)?.label ?? value.replace(/^refs\/(heads|remotes)\//, ''));
    })
    .filter(Boolean)
    .join(', ');
}

/** What is new in what a run publishes: whoever lets it out has to be able to read it. */
export const notesOf = (action, inputs) => (action?.inputs ?? []).filter((input) => input.type === 'notes').map((input) => inputs?.[input.id]).find(Boolean) ?? inputs?.notes ?? null;

const decimals = { format: (n) => n.toLocaleString(locale(), { maximumFractionDigits: 2 }) };

export function bytes(n) {
  if (n >= 1e9) return `${decimals.format(n / 1e9)}GB`;
  if (n >= 1e6) return `${decimals.format(n / 1e6)}MB`;
  if (n >= 1e3) return `${decimals.format(n / 1e3)}KB`;
  return `${n}B`;
}

export function duration(ms) {
  if (ms == null) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}min ${s % 60}s` : `${m}min`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}min` : `${m / 60}h`;
}

export function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const two = (n) => String(n).padStart(2, '0');
  return m >= 60 ? `${Math.floor(m / 60)}:${two(m % 60)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export function when(ts, now = Date.now()) {
  const ago = now - ts;
  if (ago < 45e3) return 'just now';
  if (ago < 3600e3) return `${Math.round(ago / 60e3)}min ago`;
  const date = new Date(ts);
  const today = new Date(now);
  // All in one piece: a line never breaks between «a.» and «m.».
  const time = date.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, '\u00a0');
  if (date.toDateString() === today.toDateString()) return `today at ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `yesterday at ${time}`;
  const day = date.toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
  return `${day}, ${time}`;
}

/** The version a run left, as the stores show it: 0.2.0 (3). One that failed before getting a new number left none. */
export function versionOf(run) {
  if (!run.bumps?.length) return null;
  const v = run.after ?? run.before;
  if (!v?.version) return null;
  const codes = run.bumps.filter((platform) => v[platform] != null);
  if (run.status !== 'ok' && codes.every((platform) => v[platform] === run.before?.[platform])) return null;
  if (!codes.length) return v.version;
  if (codes.length === 1) return `${v.version} (${v[codes[0]]})`;
  return `${v.version} (Android ${v.android}, iOS ${v.ios})`;
}

/** The version an action would leave next: 0.2.0 (3). */
export function nextVersion({ versions: v }, { bumps }) {
  if (!bumps.length || !v?.version) return null;
  const codes = bumps.filter((platform) => v[platform] != null);
  if (!codes.length) return v.version;
  if (codes.length === 1) return `${v.version} (${v[codes[0]] + 1})`;
  return `${v.version} (Android ${v.android + 1}, iOS ${v.ios + 1})`;
}

/** «November 29», with its year when it isn't this one. */
export const dayOf = (ts, now = Date.now()) => new Date(ts).toLocaleDateString(locale(), { day: 'numeric', month: 'long', ...(new Date(ts).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });

/** What each device got into the page with. */
export const GOT_IN = { password: 'with the password', passkey: 'with a passkey', device: 'with a code of another device', recovery: 'with the recovery code' };

/** What is in a folder and in no commit. */
export const uncommitted = (count) => (count === 1 ? '1 uncommitted change' : `${count} uncommitted changes`);
