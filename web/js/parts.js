// The pieces the screens share: icons of apps, states, a run in progress, a row of history, the question before publishing.

import { bytes, clock, duration, isActive, PLATFORM, STATUS, versionOf, when } from '../shared/format.mjs';
import { api } from './api.js';
import { $, button, h, icon, swap, toast } from './dom.js';
import { lastLine, watch } from './log.js';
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

export const AUDIENCE = { testers: 'Llega a tus testers', everyone: 'Llega a todo el mundo' };

/** The version an action would leave next: 0.2.0 (3). */
export function nextVersion(app, action) {
  const v = app.versions;
  if (!action.bumps.length || !v.version) return null;
  const codes = action.bumps.filter((platform) => v[platform] != null);
  if (!codes.length) return v.version;
  if (codes.length === 1) return `${v.version} (${v[codes[0]] + 1})`;
  return `${v.version} (Android ${v.android + 1}, iOS ${v.ios + 1})`;
}

/** What a run was asked with, in words: «Staging». */
export function inputsOf(run) {
  const action = appOf(run.app)?.actions.find((a) => a.id === run.action);
  return Object.entries(run.inputs ?? {})
    .map(([id, value]) => {
      const input = action?.inputs.find((i) => i.id === id);
      return input?.type === 'text' ? null : input?.options.find((o) => o.value === value)?.label ?? value;
    })
    .filter(Boolean)
    .join(', ');
}

const PHASE = { pending: 'falta', active: 'en curso', done: 'hecho', skipped: 'no hizo falta', failed: 'falló', cancelled: 'cancelado' };

export function phaseList(phases) {
  return h('ol', { class: 'phases' }, phases.map((p) => h('li', { class: p.state }, h('i', {}, p.state === 'done' ? icon('check') : p.state === 'failed' ? icon('cross') : null), h('span', {}, p.label), h('span', { class: 'sr' }, `, ${PHASE[p.state]}`))));
}

export async function cancelRun(run) {
  try {
    await api.post(`/api/runs/${run.id}/cancel`);
    toast(run.status === 'running' ? 'Cancelando…' : 'Fuera de la cola');
  } catch (error) {
    toast(error.message);
  }
}

/** Why a queued run hasn't started. */
export function waitingFor(run) {
  if (!S.agent.online) return 'Empieza cuando tu Mac se conecte, si vuelve en menos de 12h';
  const ahead = S.active.find((r) => r.status === 'running' && r.place === 'mac' && r.id !== run.id);
  if (run.place === 'mac' && ahead) return `Espera a que termine «${ahead.label}» de ${appOf(ahead.app)?.name ?? ahead.app}`;
  return 'Empezando…';
}

/** A run that waits, is queued or is going, with its steps and the last thing it said. */
export function jobCard(first, { showApp = true } = {}) {
  let run = first;
  let stopWatching = null;
  const el = h('article', { class: 'card job' });
  const bar = h('i');
  const progress = h('div', { class: 'progress' }, bar);
  const elapsed = h('span', { class: 'num' });
  const eta = h('span', { class: 'num' });
  const tail = h('div', { class: 'tail mono' });

  function draw() {
    const app = appOf(run.app);
    const details = [showApp && app?.name, inputsOf(run), versionLine(app, run)].filter(Boolean).join(' · ');
    const head = h(
      'header',
      {},
      showApp ? appIcon(app, 40) : badge(run.status),
      h('div', { class: 'title' }, h('a', { href: `#/run/${run.id}`, class: 'strong', data: { key: `job-${run.id}` } }, run.label), h('span', { class: 'sub' }, details)),
      run.status === 'waiting'
        ? null
        : h('div', { class: 'actions' }, button('Cancelar', { icon: 'stop', kind: 'stop', small: true, disabled: run.cancelRequested, onclick: () => cancelRun(run), data: { key: `cancel-${run.id}` } })),
    );
    el.className = `card job ${run.status}`;
    if (run.status === 'waiting') {
      swap(
        el,
        head,
        h('p', { class: 'note' }, `Lo pidieron desde la terminal de tu Mac ${when(run.requestedAt)}. ${run.audience === 'everyone' ? 'Llega a todo el mundo, así que no sale sin tu permiso.' : ''}`),
        h(
          'div',
          { class: 'buttons' },
          button('Rechazar', { kind: 'ghost', onclick: () => cancelRun(run) }),
          button('Permitir y publicar', { kind: 'danger', onclick: () => api.post(`/api/runs/${run.id}/approve`).catch((error) => toast(error.message)) }),
        ),
      );
    } else if (run.status === 'queued') {
      swap(el, head, h('p', { class: 'note' }, waitingFor(run)));
    } else {
      const note = !S.agent.online ? 'Tu Mac se desconectó. El trabajo sigue allá y esto se pone al día cuando vuelva.' : run.cancelRequested ? 'Cancelando…' : run.note;
      // With a note it is waiting its turn in a queue: there is nothing to measure yet.
      swap(el, head, run.phases.length ? phaseList(run.phases) : null, !run.note && [progress, h('div', { class: 'timing' }, elapsed, eta)], note ? h('p', { class: 'note' }, note) : tail);
      stopWatching ??= watch(run.id, lastLine((line) => (tail.textContent = line)));
      tick();
    }
  }

  function tick() {
    if (run.status !== 'running') return;
    const spent = Date.now() + (S.skew ?? 0) - run.startedAt;
    elapsed.textContent = clock(spent);
    progress.classList.toggle('unknown', !run.estimateMs);
    if (run.estimateMs) {
      bar.style.transform = `scaleX(${Math.min(0.97, spent / run.estimateMs)})`;
      eta.textContent = spent > run.estimateMs * 1.15 ? `más que de costumbre (~${duration(run.estimateMs)})` : `de ~${duration(run.estimateMs)}`;
    } else eta.textContent = 'primera vez: sin estimado';
  }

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

/** The list of what is in progress, which keeps its cards while they last. */
export function jobList({ app = null } = {}) {
  const box = h('div', { class: 'jobs' });
  const title = h('h2', {});
  const el = h('section', { class: 'section', hidden: true }, title, box);
  const cards = new Map();
  const mine = () => S.active.filter((run) => !app || run.app === app);
  const timer = setInterval(() => cards.forEach((card) => card.tick()), 1000);
  return {
    el,
    update(change) {
      const runs = mine();
      el.hidden = !runs.length;
      title.textContent = runs.every((r) => r.status === 'waiting') ? 'Espera tu permiso' : 'En curso';
      for (const [id, card] of cards) {
        if (runs.some((r) => r.id === id)) continue;
        card.dispose();
        cards.delete(id);
      }
      for (const run of runs) {
        const card = cards.get(run.id);
        if (!card) {
          const made = jobCard(run, { showApp: !app });
          cards.set(run.id, made);
          box.append(made.el);
        } else if (!change || change.type !== 'phases' || change.run.id === run.id) card.update(run);
      }
    },
    dispose() {
      clearInterval(timer);
      cards.forEach((card) => card.dispose());
    },
  };
}

const FILE_NAME = { aab: 'AAB', apk: 'APK', ipa: 'IPA' };

export function runRow(run, { showApp = true } = {}) {
  const app = appOf(run.app);
  const version = versionOf(run);
  const line = [showApp && (app?.name ?? run.app), inputsOf(run), ...(run.artifacts ?? []).map((a) => `${FILE_NAME[a.kind] ?? a.kind} ${bytes(a.size)}${a.state === 'pruned' ? ' (ya no se guarda)' : ''}`)].filter(Boolean).join(' · ');
  return h(
    'a',
    { class: 'row run', href: `#/run/${run.id}`, data: { key: `run-${run.id}` } },
    badge(run.status),
    h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, run.label), version && h('span', { class: 'version num' }, version)), line && h('span', { class: 'sub' }, line)),
    h('span', { class: 'meta num' }, h('span', { class: 'ago', data: { ts: run.startedAt ?? run.requestedAt } }, when(run.startedAt ?? run.requestedAt)), h('span', {}, run.startedAt && run.endedAt ? duration(run.endedAt - run.startedAt) : STATUS[run.status])),
  );
}

const MAIN_GROUPS = 'release,build,ota,versions';

/** The history of an app, or of all of them, that grows as runs end. */
export function historyList({ app = null } = {}) {
  let all = false;
  let runs = null;
  let more = false;
  let failed = null;
  const list = h('div', { class: 'card list' });
  const foot = h('div', { class: 'more' });
  const filter = segmented([{ value: 'main', label: 'Publicaciones y builds' }, { value: 'all', label: 'Todo' }], 'main', (value) => {
    all = value === 'all';
    fetchPage(true);
  }, 'Qué mostrar');
  const el = h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', {}, 'Historial'), filter), list, foot);
  const fits = (run) => (!app || run.app === app) && (all || MAIN_GROUPS.split(',').includes(run.group));

  async function fetchPage(fresh = false) {
    const query = new URLSearchParams({ limit: '20' });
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
    if (failed && !runs) swap(list, h('p', { class: 'empty' }, `No pude leer el historial: ${failed}`));
    else if (!runs) swap(list, [1, 2, 3].map(() => h('div', { class: 'row skeleton' }, h('i'), h('span'))));
    else if (!runs.length) {
      swap(list, h('p', { class: 'empty' }, all ? 'Todavía no has corrido nada desde aquí.' : 'Todavía no hay publicaciones. Cada una queda aquí con su salida, su versión y el archivo que dejó.'));
    } else swap(list, runs.map((run) => runRow(run, { showApp: !app })));
    swap(foot, more && button('Ver más', { kind: 'ghost', small: true, onclick: () => fetchPage() }));
  }

  draw();
  fetchPage(true);
  return {
    el,
    update(change) {
      if (change?.type === 'all') fetchPage(true);
      else if (change?.type === 'run' && runs && !isActive(change.run) && fits(change.run)) {
        runs = [change.run, ...runs.filter((r) => r.id !== change.run.id)].sort((a, b) => (a.id < b.id ? 1 : -1));
        draw();
      } else if (change?.type === 'apps' && runs) draw();
    },
  };
}

/** A choice between two or three things, side by side. */
export function segmented(options, value, onChange, label) {
  const el = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label });
  const draw = () => {
    swap(
      el,
      options.map((option) =>
        h('button', {
          type: 'button', role: 'radio', 'aria-checked': String(option.value === value), tabindex: option.value === value ? '0' : '-1', data: { key: `seg-${option.value}` },
          onclick: () => choose(option.value),
          onkeydown: (event) => {
            const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
            if (!step) return;
            event.preventDefault();
            const at = options.findIndex((o) => o.value === value);
            choose(options[(at + step + options.length) % options.length].value);
            el.querySelector('[aria-checked="true"]').focus();
          },
        }, option.label),
      ),
    );
  };
  const choose = (next) => {
    if (next === value) return;
    value = next;
    draw();
    onChange(next);
  };
  draw();
  return el;
}

export function openDialog(content) {
  const dialog = $('#dialog');
  dialog.replaceChildren(content);
  dialog.onclick = (event) => event.target === dialog && dialog.close();
  dialog.showModal();
  return dialog;
}

/** The question before running something: which app, what goes out, for whom, and from which code. */
export function askToRun(app, action, given = {}) {
  const values = Object.fromEntries(action.inputs.map((input) => [input.id, given[input.id] ?? input.default ?? '']));
  const everyone = action.audience === 'everyone';
  const publishes = action.group === 'release' || action.group === 'ota';
  const needsQuestion = publishes || action.inputs.length > 0 || action.confirm || action.bumps.length > 0;

  const start = async () => {
    const go = $('#dialog .go');
    if (go) go.disabled = true;
    try {
      const { run } = await api.post('/api/runs', { app: app.id, action: action.id, inputs: values });
      keepRun(run);
      if ($('#dialog').open) $('#dialog').close();
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
      location.hash = `#/run/${run.id}`;
    } catch (error) {
      if (!go) return toast(error.message);
      go.disabled = false;
      $('#dialog .problem').textContent = error.message;
    }
  };
  if (!needsQuestion) return start();

  const version = nextVersion(app, action);
  const { git } = app;
  const fact = (label, ...value) => h('div', {}, h('dt', {}, label), h('dd', {}, ...value));
  openDialog(
    h(
      'form',
      {
        class: 'ask',
        onsubmit: (event) => {
          event.preventDefault();
          start();
        },
      },
      h('header', {}, appIcon(app, 52), h('div', {}, h('h2', {}, `${publishes ? 'Publicar' : 'Correr en'} ${app.name}`), h('p', { class: 'sub' }, action.label))),
      action.inputs.map((input) =>
        input.type === 'choice'
          ? h('div', { class: 'field' }, h('span', { class: 'label' }, input.label), segmented(input.options, values[input.id], (value) => (values[input.id] = value), input.label), input.help && h('small', {}, input.help))
          : h('label', { class: 'field' }, h('span', { class: 'label' }, input.label, !input.required && h('span', { class: 'optional' }, ' opcional')),
              h('textarea', { rows: 3, maxlength: input.max, required: input.required, value: values[input.id], oninput: (event) => (values[input.id] = event.target.value) }), input.help && h('small', {}, input.help)),
      ),
      h(
        'dl',
        { class: 'facts' },
        version && fact('Versión', h('span', { class: 'num strong' }, version)),
        action.audience && fact('Quién la recibe', h('span', { class: everyone ? 'bad strong' : '' }, everyone ? 'Todo el mundo' : 'Tus testers')),
        git && fact('Código', h('span', { class: 'mono' }, `${git.branch} · ${git.commit}`), git.changes > 0 && h('span', { class: 'wait' }, git.changes === 1 ? '1 cambio sin commit' : `${git.changes} cambios sin commit`)),
        action.estimateMs && fact('Suele tardar', duration(action.estimateMs)),
      ),
      action.confirm && h('p', { class: 'sub' }, action.confirm),
      !S.agent.online && h('p', { class: 'note' }, 'Tu Mac no está conectada: esto queda en la cola y empieza cuando vuelva, si es en menos de 12h.'),
      h('p', { class: 'problem', role: 'alert' }),
      h('div', { class: 'buttons' }, button('Cancelar', { kind: 'ghost', onclick: () => $('#dialog').close() }), h('button', { type: 'submit', class: `btn go ${everyone ? 'danger' : 'primary'}` }, everyone ? 'Publicar para todos' : publishes ? 'Publicar' : 'Correr')),
    ),
  );
}

/** One line about the Mac that builds. */
export function macLine() {
  const { online, host, seenAt } = S.agent;
  if (!S.online) return { state: 'off', text: 'Sin conexión con el panel' };
  if (online) return { state: 'on', text: 'Mac conectada', title: host };
  return { state: 'off', text: seenAt ? `Mac desconectada ${when(seenAt)}` : 'Tu Mac nunca se ha conectado', title: host };
}
