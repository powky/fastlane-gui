// One app: how it is, what it can publish, everything else it can run, and its history.

import { duration, STATUS, when } from '../../shared/format.mjs';
import { button, h, icon, swap } from '../dom.js';
import { appIcon, askToRun, AUDIENCE, historyList, jobList, nextVersion, platformTag } from '../parts.js';
import { appOf, S } from '../state.js';
import { howTo, inviteLine } from './form.js';

const GROUPS = [['build', 'Compilar'], ['ota', 'Actualizaciones OTA'], ['versions', 'Versiones'], ['checks', 'Chequeos'], ['tests', 'Pruebas'], ['other', 'Otros']];
/** Long lists start closed: they are there when needed. */
const LONG = 6;

function lastLineOf(action) {
  if (!action.last) return null;
  return h('a', { class: action.last.status === 'failed' ? 'bad' : '', href: `#/run/${action.last.id}` }, `${STATUS[action.last.status]} ${when(action.last.at)}`);
}

function runButton(app, action, kind, label, iconName) {
  const run = S.active.find((r) => r.app === app.id && r.action === action.id);
  if (run) return h('a', { class: 'btn quiet', href: `#/run/${run.id}`, data: { key: `go-${action.id}` } }, icon(run.status === 'running' ? 'spinner' : 'clock', run.status === 'running' ? 'spin' : ''), run.status === 'running' ? 'En curso' : STATUS[run.status]);
  const missing = app.keys.filter((key) => action.keys.includes(key.id) && !key.ok);
  return button(label, { icon: iconName, kind, disabled: Boolean(missing.length || app.problem), onclick: () => askToRun(app, action), 'aria-label': `${label}: ${action.label}`, data: { key: `go-${action.id}` } });
}

function releaseRow(app, action) {
  const missing = app.keys.filter((key) => action.keys.includes(key.id) && !key.ok);
  const version = nextVersion(app, action);
  const details = [
    version && h('span', { class: 'num' }, 'Sale la ', h('b', {}, version)),
    action.audience && h('span', { class: action.audience === 'everyone' ? 'bad' : '' }, AUDIENCE[action.audience]),
    action.estimateMs && h('span', { class: 'num' }, `~${duration(action.estimateMs)}`),
    lastLineOf(action),
  ].filter(Boolean);
  return h(
    'div',
    { class: 'row release' },
    h(
      'div',
      { class: 'main' },
      h('div', { class: 'line' }, h('h3', {}, action.label), platformTag(action.platform)),
      action.description && h('p', { class: 'sub' }, action.description),
      missing.length ? h('p', { class: 'wait' }, missing.map((key) => `Falta ${key.label}${key.hint ? `: ${key.hint}` : key.missing.length ? ` (${key.missing.join(', ')})` : ''}`).join('. ')) : h('div', { class: 'details' }, details),
    ),
    runButton(app, action, 'primary', 'Publicar', 'up'),
  );
}

function commandRow(app, action) {
  return h(
    'div',
    { class: 'row command' },
    h(
      'div',
      { class: 'main' },
      h('div', { class: 'line' }, h('span', { class: 'strong' }, action.label), platformTag(action.platform), action.audience === 'everyone' && h('span', { class: 'tag bad' }, 'llega a todos')),
      action.description && h('p', { class: 'sub' }, action.description),
      !action.recipe && h('code', { class: 'mono', title: action.command }, action.command),
    ),
    h('div', { class: 'side' }, lastLineOf(action), runButton(app, action, 'quiet', action.audience === 'everyone' ? 'Publicar' : 'Correr', 'play')),
  );
}

export function appView([id]) {
  const jobs = jobList({ app: id });
  const history = historyList({ app: id });
  const head = h('header', { class: 'page-head' });
  const facts = h('section', { class: 'card about' });
  const keys = h('div', { class: 'keys' });
  const releases = h('div', { class: 'card list' });
  const missingBox = h('div', { class: 'needs' });
  const inviteBox = h('div', { class: 'card form' });
  const releaseSection = h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', {}, 'Publicar'), keys), releases, missingBox, inviteBox);
  const commands = h('div', { class: 'groups' });
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Buscar', 'aria-label': 'Buscar una acción', oninput: () => drawCommands() });
  const commandSection = h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', {}, 'Todo lo demás'), search), commands);
  const missing = h('p', { class: 'empty' }, 'Esta app ya no está en el panel.');
  const el = h('div', { class: 'page' }, head, missing, facts, jobs.el, releaseSection, commandSection, history.el);
  const open = new Set();

  function drawCommands() {
    const app = appOf(id);
    const wanted = search.value.trim().toLowerCase();
    const others = app.actions.filter((a) => !a.hidden && a.group !== 'release');
    commandSection.hidden = !others.length;
    search.hidden = others.length <= LONG;
    const found = others.filter((a) => !wanted || `${a.label} ${a.description ?? ''} ${a.command}`.toLowerCase().includes(wanted));
    swap(
      commands,
      GROUPS.map(([group, label]) => {
        const actions = found.filter((a) => a.group === group);
        if (!actions.length) return null;
        const busy = actions.some((a) => S.active.some((r) => r.app === id && r.action === a.id));
        return h(
          'details',
          {
            class: 'card group', open: Boolean(wanted) || busy || open.has(group) || (actions.length <= LONG && !open.has(`-${group}`)),
            ontoggle: (event) => {
              if (wanted) return;
              open.delete(group);
              open.delete(`-${group}`);
              open.add(event.target.open ? group : `-${group}`);
            },
          },
          h('summary', { data: { key: `group-${group}` } }, h('h3', {}, label), h('span', { class: 'count num' }, String(actions.length)), icon('down', 'chevron')),
          h('div', { class: 'list' }, actions.map((a) => commandRow(app, a))),
        );
      }),
      !found.length && h('p', { class: 'card empty' }, `Nada coincide con «${search.value.trim()}».`),
    );
  }

  function draw() {
    const app = appOf(id);
    missing.hidden = Boolean(app);
    for (const part of [facts, releaseSection, commandSection]) part.hidden = !app;
    if (!app) return swap(head, h('h1', {}, id));
    swap(
      head,
      appIcon(app, 56),
      h('div', { class: 'title' }, h('h1', {}, app.name), h('p', { class: 'sub' }, [...new Set([app.packages.android, app.packages.ios].filter(Boolean))].join(' · ') || app.folder)),
      h('div', { class: 'links' }, app.links.map((link) => h('a', { class: 'btn ghost small', href: link.url, target: '_blank', rel: 'noreferrer' }, link.label, icon('link'))), h('a', { class: 'btn ghost small', href: `#/app/${id}/edit`, data: { key: 'edit' } }, icon('sliders'), 'Editar')),
    );

    const v = app.versions;
    const { git } = app;
    const cell = (label, value, note) => h('div', {}, h('dt', {}, label), h('dd', {}, h('span', { class: 'value num' }, value ?? '—'), note && h('span', { class: 'sub' }, note)));
    swap(
      facts,
      app.problem && h('p', { class: 'problem' }, app.problem),
      h(
        'dl',
        {},
        cell('Versión', v.version, v.runtime && `runtime ${v.runtime}`),
        (v.android != null || app.packages.android) && cell('Android', v.android, v.android != null ? `el próximo es ${v.android + 1}` : 'sin número todavía'),
        (v.ios != null || app.packages.ios) && cell('iOS', v.ios, v.ios != null ? `el próximo es ${v.ios + 1}` : 'sin número todavía'),
        git && h('div', { class: 'wide' }, h('dt', {}, 'Código en tu Mac'), h('dd', {}, h('span', { class: 'value mono' }, git.branch), h('span', { class: 'sub', title: git.subject }, h('span', { class: 'mono' }, git.commit), ` ${git.subject}`), git.changes > 0 && h('span', { class: 'wait' }, git.changes === 1 ? '1 cambio sin commit' : `${git.changes} cambios sin commit`))),
      ),
    );

    swap(keys, app.keys.map((key) => h('span', { class: `key ${key.ok ? 'ok' : 'missing'}`, title: key.ok ? 'Está en tu Mac' : [key.hint, key.missing.join(', ')].filter(Boolean).join(' — ') }, key.label, h('span', { class: 'state' }, key.ok ? 'lista' : 'falta'))));
    // What is missing, with how to get it, only for the ready-made actions: the rest say it in their own words.
    const needed = app.keys.filter((key) => key.need && !key.ok);
    swap(missingBox, needed.map((key) => h('section', { class: 'need' }, h('h3', {}, `Falta: ${key.label}`), h('p', { class: 'sub' }, key.missing.join(', ') === 'sin elegir' ? 'Todavía no la has indicado.' : `No está en tu Mac: ${key.missing.join(', ')}`), howTo(key.need), h('a', { class: 'btn small', href: `#/app/${id}/edit` }, 'Indicarla'))));
    missingBox.hidden = !needed.length;
    const google = S.accounts.find((a) => a.type === 'google' && a.id === app.setup?.google);
    const never = !app.actions.some((a) => ['google-play', 'google-play-status'].includes(a.recipe) && a.last?.status === 'ok');
    swap(inviteBox, google?.email && never && [h('p', { class: 'strong' }, 'Antes de la primera vez'), inviteLine(google.email), h('p', { class: 'sub' }, 'Solo a esta app, con «Lanzar apps a los segmentos de pruebas». Después corre «Qué hay en Google Play» para comprobarlo.')]);
    inviteBox.hidden = !inviteBox.childNodes.length;
    const actions = app.actions.filter((a) => !a.hidden && a.group === 'release');
    swap(releases, actions.length ? actions.map((a) => releaseRow(app, a)) : h('div', { class: 'empty' }, h('p', {}, 'Esta app todavía no tiene cómo subir a las tiendas.'), h('p', { class: 'sub' }, 'Agrégaselo desde «Editar», con «Agregar más acciones».')));
    drawCommands();
  }

  draw();
  jobs.update();
  return {
    el,
    get title() {
      return appOf(id)?.name ?? id;
    },
    app: id,
    update(change) {
      jobs.update(change);
      history.update(change);
      if (change.type === 'all' || change.type === 'apps' || (change.type === 'run' && change.run.app === id)) draw();
    },
    dispose() {
      jobs.dispose();
    },
  };
}

