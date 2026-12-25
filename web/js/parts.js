// The pieces the screens share: icons of apps, states, a run in progress, a row of history, a choice between a few things.
// The question before running something is in ask.js.

import { askedWith, bytes, clock, duration, isActive, nextVersion, PLATFORM, STATUS, versionOf, when } from '../shared/format.mjs';
import { firstOf } from '../shared/going.mjs';
import { api } from './api.js';
import { $, button, h, icon, raw, swap, toast, write } from './dom.js';
import { t } from '../shared/i18n.mjs';
import { lastLine, watch } from './log.js';
import { openDialog } from './sheet.js';
import { appOf, S } from './state.js';

/** The icons that are here already, by their address. They ask for the token as the rest, and an <img> can't send it. */
const icons = new Map();
function iconOf(app, size) {
  const image = h('img', { alt: '', width: size, height: size });
  // The one of a project that isn't added yet comes inside of its answer.
  const here = app.icon.startsWith('data:') ? app.icon : icons.get(app.icon);
  if (typeof here === 'string') image.src = here;
  else {
    const coming = here ?? api.raw(app.icon).then((answer) => answer.blob()).then((blob) => URL.createObjectURL(blob));
    icons.set(app.icon, coming);
    coming.then((url) => {
      icons.set(app.icon, url);
      image.src = url;
    }, () => icons.delete(app.icon));
  }
  return image;
}

export function appIcon(app, size = 40) {
  const name = app?.name ?? '?';
  const box = h('span', { class: 'app-icon', data: { size } });
  box.style.setProperty('--size', `${size}px`);
  if (app?.system) box.append(icon('laptop', 'letter'));
  else if (app?.icon) box.append(iconOf(app, size));
  else box.append(h('span', { class: 'letter', 'aria-hidden': 'true' }, name[0].toUpperCase()));
  return box;
}

const STATUS_ICON = { waiting: 'hand', queued: 'clock', running: 'spinner', ok: 'check', failed: 'cross', cancelled: 'stop', interrupted: 'dash', expired: 'clock' };

export const badge = (status) => h('span', { class: `badge ${status}`, title: STATUS[status] }, icon(STATUS_ICON[status], status === 'running' ? 'spin' : ''), h('span', { class: 'sr' }, STATUS[status]));

export const platformTag = (platform) => platform && h('span', { class: 'tag' }, PLATFORM[platform]);

export const AUDIENCE = { testers: 'Reaches your testers', everyone: 'Reaches everyone' };

export { nextVersion };

/** What a run was asked with, in words: «APK, staging, main». */
export const inputsOf = (run) => askedWith(appOf(run.app)?.actions.find((a) => a.id === run.action), run.inputs);

/** A list that is longer than this starts closed, by sections and with a way to look for something in it. */
export const LONG = 6;

/** The section of an action, as a line that opens. Closed, it says what is inside, which read aloud would never end. */
export const groupLine = (label, names) => [h('span', { class: 'main' }, h('span', { class: 'line' }, h('h3', {}, label), h('span', { class: 'count num' }, String(names.length))), h('span', { class: 'sub inside', 'aria-hidden': 'true' }, raw(names.map(t).join(', ')))), icon('down', 'chevron')];

const PHASE = { pending: 'to do', active: 'in progress', done: 'done', skipped: 'not needed', failed: 'failed', cancelled: 'cancelled' };

export function phaseList(phases) {
  return h('ol', { class: 'phases' }, phases.map((p) => h('li', { class: p.state }, h('i', {}, p.state === 'done' ? icon('check') : p.state === 'failed' ? icon('cross') : null), h('span', {}, p.label), h('span', { class: 'sr' }, ', ', PHASE[p.state]))));
}

/** Only the step that it is in, for where all of them don't fit: «Compiling, step 5 of 10». */
function stepNow(phases) {
  const at = phases.findIndex((phase) => phase.state === 'active');
  return at >= 0 && h('p', { class: 'now' }, h('span', { class: 'strong' }, phases[at].label), h('span', { class: 'sub num' }, `Step ${at + 1} of ${phases.length}`));
}

/** How far a run is: a bar and its time. Whoever shows it calls `tick` every second. */
export function progress() {
  const bar = h('i');
  const track = h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'How far it is', 'aria-valuemin': 0, 'aria-valuemax': 100 }, bar);
  const elapsed = h('span', { class: 'num' });
  const eta = h('span', { class: 'num' });
  return {
    el: h('div', { class: 'how-far' }, track, h('div', { class: 'timing' }, elapsed, eta)),
    tick(run) {
      const spent = Date.now() + (S.skew ?? 0) - run.startedAt;
      elapsed.textContent = clock(spent);
      track.classList.toggle('unknown', !run.estimateMs);
      if (!run.estimateMs) {
        track.removeAttribute('aria-valuenow');
        return write(eta, 'first time: no estimate yet');
      }
      const done = Math.min(0.97, spent / run.estimateMs);
      bar.style.transform = `scaleX(${done})`;
      track.setAttribute('aria-valuenow', String(Math.round(done * 100)));
      write(eta, spent > run.estimateMs * 1.15 ? `longer than usual (~${duration(run.estimateMs)})` : `of ~${duration(run.estimateMs)}`);
    },
  };
}

/** Who asked for what waits for a yes, and who would get it: it is what a person needs to know to answer. */
export function askedFor({ requestedBy, requestedAt, audience }) {
  const yes = audience === 'everyone' ? "It reaches everyone, so it won't go out without your permission." : '';
  return requestedBy === 'web' ? `Requested from the panel ${when(requestedAt)}. ${yes}` : `Requested from your Mac's terminal ${when(requestedAt)}. ${yes}`;
}

/** What is going costs minutes, or is half way to a store: a finger that slips doesn't throw it away. */
export function askToCancel(run) {
  if (run.status !== 'running') return cancelRun(run);
  const app = appOf(run.app);
  openDialog(h('div', { class: 'ask' },
    h('header', {}, appIcon(app, 52), h('div', {}, h('h2', {}, 'Cancel it?'), h('p', { class: 'sub' }, raw([app?.system ? null : t(app?.name), t(run.label)].filter(Boolean).join(' · '))))),
    h('p', {}, run.startedAt ? `It has been going for ${duration(Date.now() + (S.skew ?? 0) - run.startedAt)}. What already reached a store stays there.` : 'What already reached a store stays there.'),
    h('div', { class: 'buttons' }, button('Let it go on', { kind: 'ghost', onclick: () => $('#dialog').close() }), button('Cancel it', { kind: 'danger', class: 'go', onclick: () => {
      $('#dialog').close();
      cancelRun(run);
    } }))));
}

async function cancelRun(run) {
  try {
    await api.post(`/api/runs/${run.id}/cancel`);
    toast(run.status === 'running' ? 'Cancelling…' : 'Out of the queue');
  } catch (error) {
    toast(error.message);
  }
}

/** Why a queued run hasn't started. */
export function waitingFor(run) {
  if (!S.agent.online) return "Starts when your Mac connects, if it's back within 12h";
  const ahead = firstOf({ id: run.id, place: run.place, stores: run.asked?.stores }, S.active.filter((one) => one.status === 'running'));
  if (ahead) return `Waiting for “${ahead.label}” in ${appOf(ahead.app)?.name ?? ahead.app} to finish`;
  return 'Starting…';
}

/**
 * A run that is queued or going, with its steps and the last thing it said. One that waits for a person is only a line, with
 * why it waits again if it does: what goes out is read in its page, and that is also where they say yes or no.
 */
export function jobCard(first, { showApp = true } = {}) {
  let run = first;
  let stopWatching = null;
  const el = h('article', { class: 'card job' });
  const far = progress();
  const tail = h('div', { class: 'tail mono' });

  function draw() {
    const app = appOf(run.app);
    const waits = run.status === 'waiting';
    const details = raw([showApp && t(app?.name), inputsOf(run), versionLine(app, run)].filter(Boolean).join(' · '));
    const asked = [showApp && [raw(app?.name ?? run.app), raw(' · ')], run.requestedBy === 'web' ? 'Requested from the panel' : 'Requested from your terminal', ' ', h('span', { class: 'ago', data: { ts: run.requestedAt } }, when(run.requestedAt))];
    const head = h(
      'header',
      {},
      showApp ? appIcon(app, 40) : badge(run.status),
      h('div', { class: 'title' }, h('a', { href: `#/run/${run.id}`, class: 'strong', data: { key: `job-${run.id}` } }, run.label), h('span', { class: 'sub' }, waits ? asked : details), waits && run.note && h('span', { class: 'sub wait' }, run.note)),
      waits
        ? h('a', { class: 'btn quiet small', href: `#/run/${run.id}`, 'aria-label': `${t('Review it')}: ${t(run.label)}`, data: { key: `review-${run.id}` } }, 'Review it')
        : [
            h('div', { class: 'actions' }, button('Cancel', { icon: 'stop', kind: 'stop', small: true, disabled: run.cancelRequested, onclick: () => askToCancel(run), data: { key: `cancel-${run.id}` } })),
            // On a phone the whole card opens the run, where it can be cancelled: here a thumb would do it by accident.
            icon('next', 'chevron'),
          ],
    );
    el.className = `card job ${run.status}`;
    if (waits) swap(el, head);
    else if (run.status === 'queued') {
      swap(el, head, h('p', { class: 'note' }, waitingFor(run)));
    } else {
      const note = !S.agent.online ? "Your Mac went offline. The job goes on there, and this catches up when it's back." : run.cancelRequested ? 'Cancelling…' : run.note;
      // With a note it is waiting its turn in a queue: there is nothing to measure yet.
      swap(el, head, run.phases.length > 0 && [phaseList(run.phases), stepNow(run.phases)], !run.note && far.el, note ? h('p', { class: 'note' }, note) : tail);
      stopWatching ??= watch(run.id, lastLine((line) => (tail.textContent = line)));
      tick();
    }
  }

  const tick = () => run.status === 'running' && far.tick(run);

  draw();
  return {
    el,
    tick,
    update(next) {
      run = next ?? run;
      draw();
    },
    dispose() {
      stopWatching?.();
      el.remove();
    },
  };
}

/** The version of a run: the one it left, or the one it is going to leave. */
export function versionLine(app, run) {
  if (run.after || !app || !isActive(run)) return versionOf(run);
  const action = app.actions.find((a) => a.id === run.action);
  if (!action || !run.bumps.length) return null;
  return run.before ? nextVersion({ versions: run.before }, { bumps: run.bumps }) : nextVersion(app, action);
}

/** What is in progress, which keeps its cards while they last. What waits for a person goes first: it doesn't move until
 *  they answer. */
export function jobList({ app = null, only = () => true } = {}) {
  const part = (title, fits) => {
    const box = h('div', { class: 'jobs' });
    return { fits, box, el: h('section', { class: 'section', hidden: true }, h('h2', {}, title), box) };
  };
  const parts = [part('Waiting for you', (run) => run.status === 'waiting'), part('Running', (run) => run.status !== 'waiting')];
  const el = h('div', { class: 'going' }, parts.map((one) => one.el));
  const cards = new Map();
  const mine = () => S.active.filter((run) => (!app || run.app === app) && only(run));
  const timer = setInterval(() => cards.forEach((card) => card.tick()), 1000);
  return {
    el,
    update(change) {
      const runs = mine();
      for (const one of parts) one.el.hidden = !runs.some(one.fits);
      for (const [id, card] of cards) {
        if (runs.some((r) => r.id === id)) continue;
        card.dispose();
        cards.delete(id);
      }
      for (const run of runs) {
        const { box } = parts.find((one) => one.fits(run));
        const card = cards.get(run.id);
        if (!card) {
          const made = jobCard(run, { showApp: !app });
          cards.set(run.id, made);
          box.append(made.el);
          continue;
        }
        if (!change || change.type !== 'phases' || change.run.id === run.id) card.update(run);
        if (card.el.parentElement !== box) box.append(card.el);
      }
    },
    dispose() {
      clearInterval(timer);
      cards.forEach((card) => card.dispose());
    },
  };
}

const FILE_NAME = { aab: 'AAB', apk: 'APK', ipa: 'IPA', zip: 'ZIP' };

/** Among several apps, its icon says which one it is before its name does, and how it ended goes on its corner. */
export function runRow(run, { showApp = true } = {}) {
  const app = appOf(run.app);
  const version = versionOf(run);
  // Only the files that can still be had: the page of the run tells about the rest.
  const files = (run.artifacts ?? []).filter((file) => file.state !== 'pruned');
  const line = [showApp && t(app?.name ?? run.app), inputsOf(run), ...files.map((file) => `${FILE_NAME[file.kind] ?? file.kind} ${bytes(file.size)}`)].filter(Boolean).join(' · ');
  return h(
    'a',
    { class: 'row run', href: `#/run/${run.id}`, data: { key: `run-${run.id}` } },
    // One that is no longer in the panel goes by what is left of it, its id.
    showApp ? h('span', { class: 'whose' }, appIcon(app ?? { name: run.app }, 34), badge(run.status)) : badge(run.status),
    h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, run.label), version && h('span', { class: 'version num' }, version)), line && h('span', { class: 'sub' }, raw(line))),
    h('span', { class: 'meta num' }, h('span', { class: 'ago', data: { ts: run.startedAt ?? run.requestedAt } }, when(run.startedAt ?? run.requestedAt)), h('span', {}, run.startedAt && run.endedAt ? duration(run.endedAt - run.startedAt) : STATUS[run.status])),
  );
}

const MAIN_GROUPS = 'release,build,ota,versions';

/** The history of an app, or of all of them, that grows as runs end. It starts with a few, and brings more when asked.
 *  Without `titled` its name is only read aloud, for where something above already says it. */
export function historyList({ app = null, first = 10, titled = true } = {}) {
  let all = false;
  let runs = null;
  let more = false;
  let failed = null;
  const list = h('div', { class: 'card list' });
  const foot = h('div', { class: 'more' });
  const filter = segmented([{ value: 'main', label: 'Releases and builds' }, { value: 'all', label: 'Everything' }], 'main', (value) => {
    all = value === 'all';
    fetchPage(first);
  }, 'What to show');
  const el = h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', { class: titled ? null : 'sr' }, 'History'), filter), list, foot);
  const fits = (run) => (!app || run.app === app) && (all || MAIN_GROUPS.split(',').includes(run.group));

  /** The latest ones, that many, or without a number the ones that come after what is there. */
  async function fetchPage(fresh = 0) {
    const query = new URLSearchParams({ limit: String(fresh || 20) });
    if (app) query.set('app', app);
    if (!all) query.set('groups', MAIN_GROUPS);
    if (!fresh && runs?.length) query.set('before', runs.at(-1).id);
    try {
      const page = await api.get(`/api/runs?${query}`);
      runs = fresh ? page.runs : [...runs, ...page.runs];
      more = page.more;
      failed = null;
    } catch (error) {
      failed = error.message;
    }
    draw();
  }

  function draw() {
    if (failed && !runs) swap(list, h('p', { class: 'empty' }, `Couldn't read the history: ${failed}`));
    else if (!runs) swap(list, [1, 2, 3].map(() => h('div', { class: 'row skeleton' }, h('i'), h('span'))));
    else if (!runs.length) {
      swap(list, h('p', { class: 'empty' }, all ? "You haven't run anything from here yet." : 'No releases yet. Each one stays here with its output, its version and the file it left.'));
    } else swap(list, runs.map((run) => runRow(run, { showApp: !app })));
    swap(foot, more && button('Show more', { kind: 'ghost', small: true, onclick: () => fetchPage() }));
  }

  draw();
  fetchPage(first);
  return {
    el,
    update(change) {
      if (change?.type === 'all') fetchPage(Math.max(first, runs?.length ?? 0));
      else if (change?.type === 'run' && runs && !isActive(change.run) && fits(change.run)) {
        runs = [change.run, ...runs.filter((r) => r.id !== change.run.id)].sort((a, b) => (a.id < b.id ? 1 : -1));
        draw();
      } else if (change?.type === 'apps' && runs) draw();
    },
  };
}

/** A choice between two or three things, side by side. What is chosen slides from one to another. */
export function segmented(options, value, onChange, label, key = 'seg') {
  const thumb = h('span', { class: 'thumb', 'aria-hidden': 'true' });
  const buttons = options.map((option) =>
    h('button', {
      type: 'button', role: 'radio', data: { key: `${key}-${option.value}` },
      onclick: () => choose(option.value),
      onkeydown: (event) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const at = options.findIndex((one) => one.value === value);
        const next = (at + step + options.length) % options.length;
        choose(options[next].value);
        buttons[next].focus();
      },
    }, option.label));
  const el = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label }, thumb, buttons);
  const place = () => {
    const on = buttons[options.findIndex((option) => option.value === value)];
    if (!on?.offsetWidth) return;
    thumb.style.width = `${on.offsetWidth}px`;
    thumb.style.transform = `translateX(${on.offsetLeft}px)`;
  };
  const draw = () => {
    buttons.forEach((one, i) => {
      const on = options[i].value === value;
      one.setAttribute('aria-checked', String(on));
      one.tabIndex = on ? 0 : -1;
    });
    place();
  };
  const choose = (next) => {
    if (next === value) return;
    value = next;
    // Only a choice moves it: when it shows up, or the window changes, it is simply there.
    el.classList.add('moves');
    draw();
    onChange(next);
  };
  new ResizeObserver(place).observe(el);
  draw();
  return el;
}

/** One line about the Mac that builds. */
export function macLine() {
  const { online, host, seenAt } = S.agent;
  if (!S.online) return { state: 'off', text: 'No connection to the panel' };
  if (online) return { state: 'on', text: 'Mac connected', title: host };
  return { state: 'off', text: seenAt ? `Mac offline, last seen ${when(seenAt)}` : 'Your Mac has never connected', title: host };
}
