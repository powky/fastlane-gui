// The pieces the screens share: icons of apps, states, a run in progress, a row of history, the question before publishing.

import { askedWith, bytes, clock, duration, isActive, notesOf, PLATFORM, STATUS, versionOf, when } from '../shared/format.mjs';
import { api } from './api.js';
import { $, button, h, icon, raw, remember, remembered, swap, toast, write } from './dom.js';
import { t } from '../shared/i18n.mjs';
import { lastLine, watch } from './log.js';
import { notesBox } from './notes.js';
import { openDialog } from './sheet.js';
import { appOf, keepRun, S } from './state.js';

export function appIcon(app, size = 40) {
  const name = app?.name ?? '?';
  const box = h('span', { class: 'app-icon', data: { size } });
  box.style.setProperty('--size', `${size}px`);
  if (app?.icon) box.append(h('img', { src: app.icon, alt: '', width: size, height: size }));
  else box.append(h('span', { class: 'letter' }, name[0].toUpperCase()));
  return box;
}

const STATUS_ICON = { waiting: 'hand', queued: 'clock', running: 'spinner', ok: 'check', failed: 'cross', cancelled: 'stop', interrupted: 'dash', expired: 'clock' };

export const badge = (status) => h('span', { class: `badge ${status}`, title: STATUS[status] }, icon(STATUS_ICON[status], status === 'running' ? 'spin' : ''), h('span', { class: 'sr' }, STATUS[status]));

export const platformTag = (platform) => platform && h('span', { class: 'tag' }, PLATFORM[platform]);

export const AUDIENCE = { testers: 'Reaches your testers', everyone: 'Reaches everyone' };

/** The version an action would leave next: 0.2.0 (3). */
export function nextVersion(app, action) {
  const v = app.versions;
  if (!action.bumps.length || !v.version) return null;
  const codes = action.bumps.filter((platform) => v[platform] != null);
  if (!codes.length) return v.version;
  if (codes.length === 1) return `${v.version} (${v[codes[0]] + 1})`;
  return `${v.version} (Android ${v.android + 1}, iOS ${v.ios + 1})`;
}

/** What a run was asked with, in words: «APK, staging, main». */
export const inputsOf = (run) => askedWith(appOf(run.app)?.actions.find((a) => a.id === run.action), run.inputs);

/** A list that is longer than this starts closed, by sections and with a way to look for something in it. */
export const LONG = 6;

/** The section of an action, as a line that opens. Closed, it says what is inside. */
export const groupLine = (label, names) => [h('span', { class: 'main' }, h('span', { class: 'line' }, h('h3', {}, label), h('span', { class: 'count num' }, String(names.length))), h('span', { class: 'sub inside' }, raw(names.map(t).join(', ')))), icon('down', 'chevron')];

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
  const track = h('div', { class: 'progress' }, bar);
  const elapsed = h('span', { class: 'num' });
  const eta = h('span', { class: 'num' });
  return {
    el: h('div', { class: 'how-far' }, track, h('div', { class: 'timing' }, elapsed, eta)),
    tick(run) {
      const spent = Date.now() + (S.skew ?? 0) - run.startedAt;
      elapsed.textContent = clock(spent);
      track.classList.toggle('unknown', !run.estimateMs);
      if (!run.estimateMs) return write(eta, 'first time: no estimate yet');
      bar.style.transform = `scaleX(${Math.min(0.97, spent / run.estimateMs)})`;
      write(eta, spent > run.estimateMs * 1.15 ? `longer than usual (~${duration(run.estimateMs)})` : `of ~${duration(run.estimateMs)}`);
    },
  };
}

/** Who asked for what waits for a yes, and who would get it: it is what a person needs to know to answer. */
export const askedFor = (run) => `Requested from your Mac's terminal ${when(run.requestedAt)}. ${run.audience === 'everyone' ? "It reaches everyone, so it won't go out without your permission." : ''}`;

export async function cancelRun(run) {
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
  const ahead = S.active.find((r) => r.status === 'running' && r.place === 'mac' && r.id !== run.id);
  if (run.place === 'mac' && ahead) return `Waiting for “${ahead.label}” in ${appOf(ahead.app)?.name ?? ahead.app} to finish`;
  return 'Starting…';
}

/** A run that waits, is queued or is going, with its steps and the last thing it said. */
export function jobCard(first, { showApp = true } = {}) {
  let run = first;
  let stopWatching = null;
  const el = h('article', { class: 'card job' });
  const far = progress();
  const tail = h('div', { class: 'tail mono' });

  function draw() {
    const app = appOf(run.app);
    const details = raw([showApp && t(app?.name), inputsOf(run), versionLine(app, run)].filter(Boolean).join(' · '));
    const head = h(
      'header',
      {},
      showApp ? appIcon(app, 40) : badge(run.status),
      h('div', { class: 'title' }, h('a', { href: `#/run/${run.id}`, class: 'strong', data: { key: `job-${run.id}` } }, run.label), h('span', { class: 'sub' }, details)),
      run.status === 'waiting'
        ? null
        : [
            h('div', { class: 'actions' }, button('Cancel', { icon: 'stop', kind: 'stop', small: true, disabled: run.cancelRequested, onclick: () => cancelRun(run), data: { key: `cancel-${run.id}` } })),
            // On a phone the whole card opens the run, where it can be cancelled: here a thumb would do it by accident.
            icon('next', 'chevron'),
          ],
    );
    el.className = `card job ${run.status}`;
    if (run.status === 'waiting') {
      const text = notesOf(app?.actions.find((a) => a.id === run.action), run.inputs);
      swap(
        el,
        head,
        h('p', { class: 'note' }, askedFor(run)),
        text && h('div', { class: 'field' }, h('span', { class: 'label' }, "What's new"), h('p', { class: 'notes' }, raw(text))),
        h(
          'div',
          { class: 'buttons' },
          button('Decline', { kind: 'ghost', onclick: () => cancelRun(run) }),
          button('Allow and publish', { kind: 'danger', onclick: () => api.post(`/api/runs/${run.id}/approve`).catch((error) => toast(error.message)) }),
        ),
      );
    } else if (run.status === 'queued') {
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
export function jobList({ app = null } = {}) {
  const part = (title, fits) => {
    const box = h('div', { class: 'jobs' });
    return { fits, box, el: h('section', { class: 'section', hidden: true }, h('h2', {}, title), box) };
  };
  const parts = [part('Waiting for you', (run) => run.status === 'waiting'), part('Running', (run) => run.status !== 'waiting')];
  const el = h('div', { class: 'going' }, parts.map((one) => one.el));
  const cards = new Map();
  const mine = () => S.active.filter((run) => !app || run.app === app);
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

export function runRow(run, { showApp = true } = {}) {
  const app = appOf(run.app);
  const version = versionOf(run);
  // Only the files that can still be had: the page of the run tells about the rest.
  const files = (run.artifacts ?? []).filter((file) => file.state !== 'pruned');
  const line = [showApp && t(app?.name ?? run.app), inputsOf(run), ...files.map((file) => `${FILE_NAME[file.kind] ?? file.kind} ${bytes(file.size)}`)].filter(Boolean).join(' · ');
  return h(
    'a',
    { class: 'row run', href: `#/run/${run.id}`, data: { key: `run-${run.id}` } },
    badge(run.status),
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
export function segmented(options, value, onChange, label) {
  const thumb = h('span', { class: 'thumb', 'aria-hidden': 'true' });
  const buttons = options.map((option) =>
    h('button', {
      type: 'button', role: 'radio', data: { key: `seg-${option.value}` },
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

/** The answers to one question: side by side when they fit, or in a list. */
function choice(input, value, onChange) {
  const few = input.options.length <= 4 && input.options.reduce((sum, option) => sum + t(option.label).length, 0) <= 46;
  const control = few
    ? segmented(input.options, value, onChange, input.label)
    : h('select', { 'aria-label': input.label, onchange: (event) => onChange(event.target.value) }, input.options.map((option) => h('option', { value: option.value, selected: option.value === value }, option.label)));
  return h(few ? 'div' : 'label', { class: 'field' }, h('span', { class: 'label' }, input.label), control, input.help && h('small', {}, input.help));
}

/** Which code to build: your folder as it is, or a branch, which goes to a copy of its own. `detail` says its commit. */
function branchChoice(app, input, value, onChange, detail) {
  const select = h('select', { 'aria-label': input.label, onchange: (event) => onChange(event.target.value) });
  const draw = (branches) => {
    input.options = branches;
    const now = app.git ? `Your folder as it is now (${app.git.branch})` : 'Your folder as it is now';
    const list = (remote) => branches.filter((branch) => branch.remote === remote).map((branch) => h('option', { value: branch.value, selected: branch.value === (select.value || value) }, raw(branch.label)));
    const [here, there] = [list(false), list(true)];
    swap(select, h('option', { value: '' }, now), here.length > 0 && h('optgroup', { label: 'Branches on this Mac' }, here), there.length > 0 && h('optgroup', { label: 'Branches on the server' }, there));
  };
  const look = button('Look for new branches', { kind: 'link', small: true, onclick: async () => {
    look.disabled = true;
    try {
      // The first time, the Mac asks whether the panel can build what comes from the server.
      if (!input.options.some((branch) => branch.remote)) toast('If your Mac asks something on its screen, answer it there');
      draw((await api.post(`/api/apps/${app.id}/branches`)).branches);
      toast('The branches are up to date');
    } catch (error) {
      toast(error.message);
    }
    look.disabled = false;
  } });
  draw(input.options);
  return h('div', { class: 'field' }, h('span', { class: 'label' }, input.label), select, detail, h('small', {}, "A branch is built in a copy of its own: your folder isn't touched. ", app.git && look));
}

/** What the button of an action says. One made here to build says so. What a lane of the project does, only it knows. */
export const verbOf = (action) => (['release', 'ota'].includes(action.group) || action.audience === 'everyone' ? 'Publish' : action.recipe && action.group === 'build' ? 'Build' : 'Run');

/** Whether an action opens its question. A check or a test that only could take another branch just runs. */
export const asksFirst = (action) => ['release', 'ota', 'build'].includes(action.group) || action.inputs.some((input) => input.type !== 'branch') || Boolean(action.confirm) || action.bumps.length > 0;

/** The question before running something: which app, what goes out, for whom, and from which code. `given` is what another
 *  run was asked with, and `version` the one it was of: its notes say nothing about a different one. */
export function askToRun(app, action, given = null, { ask = false, version = null } = {}) {
  // Yesterday's answer is a good first one, except for the branch: that one always starts at your folder.
  const last = given ? null : JSON.parse(remembered(`last:${app.id}:${action.id}`, '{}'));
  const values = Object.fromEntries(action.inputs.map((input) => {
    const said = given?.[input.id] ?? (input.type === 'choice' ? last?.[input.id] : undefined);
    const good = said !== undefined && (input.type === 'notes' ? version === app.versions.version : input.type === 'text' || said === '' || input.options.some((option) => option.value === said));
    return [input.id, good ? said : input.default ?? ''];
  }));
  const everyone = action.audience === 'everyone';
  const verb = verbOf(action);
  const needsQuestion = ask || asksFirst(action);
  /** The text of the version that goes out, which is the same one as in the page of the app. */
  const notes = new Map(action.inputs.filter((input) => input.type === 'notes').map((input) => [input.id, notesBox(app, { platform: action.platform ?? 'both', given: values[input.id], max: input.max, required: input.required })]));

  const start = async () => {
    const go = $('#dialog .go');
    const long = [...notes.values()].map((box) => box.problem).find(Boolean);
    if (long) return write($('#dialog .ask > .problem'), long);
    if (go) go.disabled = true;
    try {
      for (const [id, box] of notes) {
        await box.save(true);
        values[id] = box.text;
      }
      const { run } = await api.post('/api/runs', { app: app.id, action: action.id, inputs: values });
      remember(`last:${app.id}:${action.id}`, JSON.stringify(Object.fromEntries(action.inputs.filter((input) => input.type === 'choice').map((input) => [input.id, values[input.id]]))));
      keepRun(run);
      if ($('#dialog').open) $('#dialog').close();
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
      location.hash = `#/run/${run.id}`;
    } catch (error) {
      if (!go) return toast(error.message);
      go.disabled = false;
      write($('#dialog .ask > .problem'), error.message);
    }
  };
  if (!needsQuestion) return start();

  const fact = (label, ...value) => h('div', {}, h('dt', {}, label), h('dd', {}, ...value));
  const facts = h('dl', { class: 'facts' });
  const code = action.inputs.some((input) => input.type === 'branch') ? h('span', { class: 'commit' }) : null;
  let asked = 0;
  function drawFacts(branch = null) {
    // A number that already went out is never repeated, even when the branch is behind.
    const versions = branch?.versions ? { ...branch.versions, ...Object.fromEntries(action.bumps.map((one) => [one, Math.max(branch.versions[one] ?? 0, app.versions[one] ?? 0) || null])) } : app.versions;
    const version = nextVersion({ versions }, action);
    const git = branch ? { branch: branch.label, commit: branch.commit, subject: branch.subject, changes: 0 } : app.git;
    const commit = git && [h('span', { class: 'mono' }, raw([!code && git.branch, git.commit?.slice(0, 7)].filter(Boolean).join(' · '))), (branch || code) && git.subject && h('span', { class: 'sub' }, raw(git.subject)), git.changes > 0 && h('span', { class: 'wait' }, git.changes === 1 ? '1 uncommitted change' : `${git.changes} uncommitted changes`)];
    if (code) swap(code, commit);
    swap(
      facts,
      version && fact('Version', h('span', { class: 'num strong' }, raw(version))),
      action.audience && fact('Who gets it', h('span', { class: everyone ? 'bad strong' : '' }, everyone ? 'Everyone' : 'Your testers')),
      git && !code && fact('Code', ...commit.filter(Boolean)),
      action.estimateMs && fact('Usually takes', duration(action.estimateMs)),
    );
    facts.hidden = !facts.children.length;
  }
  async function pickBranch(input, value) {
    values.branch = value;
    const branch = input.options.find((option) => option.value === value) ?? null;
    drawFacts(branch);
    const turn = ++asked;
    if (!branch) for (const box of notes.values()) box.show({ branch: null, version: app.versions.version ?? '' }, app.notes);
    if (!branch || !app.git) return;
    const more = await api.get(`/api/apps/${app.id}/branch?ref=${encodeURIComponent(value)}`).catch(() => null);
    if (!more || turn !== asked) return;
    drawFacts({ ...branch, ...more });
    if (!notes.size) return;
    // A branch can be of another version, with a text of its own.
    const version = more.versions?.version ?? '';
    const kept = await api.get(`/api/apps/${app.id}/notes?version=${encodeURIComponent(version)}`).catch(() => null);
    if (kept && turn === asked) for (const box of notes.values()) box.show({ branch: value, version }, kept.notes);
  }
  drawFacts();
  // The text goes on its own side: which version it is of depends on everything else.
  const field = (input) =>
    input.type === 'choice'
      ? choice(input, values[input.id], (value) => (values[input.id] = value))
      : input.type === 'branch'
      ? branchChoice(app, input, values.branch, (value) => pickBranch(input, value), code)
      : h('label', { class: 'field' }, h('span', { class: 'label' }, input.label, !input.required && h('span', { class: 'optional' }, ' optional')),
          h('textarea', { rows: 3, maxlength: input.max, required: input.required, value: values[input.id], oninput: (event) => (values[input.id] = event.target.value) }), input.help && h('small', {}, input.help));
  const text = (input) => h('div', { class: 'field' }, h('span', { class: 'label' }, input.label, !input.required && h('span', { class: 'optional' }, ' optional')), notes.get(input.id).el, input.help && h('small', {}, input.help));
  const [texts, asks] = [action.inputs.filter((input) => notes.has(input.id)), action.inputs.filter((input) => !notes.has(input.id))];
  openDialog(
    h(
      'form',
      {
        class: `ask ${texts.length ? 'wide' : ''}`.trim(),
        onsubmit: (event) => {
          event.preventDefault();
          start();
        },
      },
      h('header', {}, appIcon(app, 52), h('div', {}, h('h2', {}, app.system ? action.label : [verb === 'Run' ? 'Run in' : verb, ' ', raw(app.name)]), !app.system && h('p', { class: 'sub' }, action.label))),
      h('div', { class: 'ask-body' },
        h('div', { class: 'ask-side' }, asks.map(field), facts, action.confirm && h('p', { class: 'sub' }, action.confirm), !S.agent.online && h('p', { class: 'note' }, "Your Mac is offline: this stays in the queue and starts when it's back, if that's within 12h.")),
        texts.length > 0 && h('div', { class: 'ask-side' }, texts.map(text))),
      h('p', { class: 'problem', role: 'alert' }),
      h('div', { class: 'buttons' }, button('Cancel', { kind: 'ghost', onclick: () => $('#dialog').close() }), h('button', { type: 'submit', class: `btn go ${everyone ? 'danger' : 'primary'}` }, everyone ? 'Publish to everyone' : app.system ? 'Install' : verb)),
    ),
    () => notes.forEach((box) => box.save()),
  );
  const from = action.inputs.find((input) => input.type === 'branch');
  if (values.branch) pickBranch(from, values.branch);
}

/** One line about the Mac that builds. */
export function macLine() {
  const { online, host, seenAt } = S.agent;
  if (!S.online) return { state: 'off', text: 'No connection to the panel' };
  if (online) return { state: 'on', text: 'Mac connected', title: host };
  return { state: 'off', text: seenAt ? `Mac offline, last seen ${when(seenAt)}` : 'Your Mac has never connected', title: host };
}
