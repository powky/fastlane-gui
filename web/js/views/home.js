// Every app at a glance: what is going on, its versions, and the latest that came out of here.

import { STATUS, when } from '../../shared/format.mjs';
import { t } from '../../shared/i18n.mjs';
import { button, h, icon, raw, swap } from '../dom.js';
import { appIcon, historyList, jobList } from '../parts.js';
import { S } from '../state.js';
import { keepNews, storeNews } from '../stores.js';

function appRow(app) {
  const v = app.versions;
  const codes = [v.android != null && `Android ${v.android}`, v.ios != null && `iOS ${v.ios}`].filter(Boolean).join(', ');
  const last = app.actions.filter((a) => a.group === 'release' && a.last).map((a) => ({ ...a.last, label: a.label })).sort((a, b) => b.at - a.at)[0];
  const missing = [...app.keys.filter((key) => !key.ok), ...app.tools.filter((tool) => tool.missing)];
  return h(
    'a',
    { class: 'row app', href: `#/app/${app.id}`, data: { key: `app-${app.id}` } },
    appIcon(app, 48),
    h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, raw(app.name)), v.version && h('span', { class: 'version num' }, v.version)), h('span', { class: 'sub num' }, codes ? `Builds: ${codes}` : raw(app.folder))),
    h(
      'span',
      { class: 'meta' },
      storeNews(app),
      app.problem ? h('span', { class: 'bad' }, 'Needs attention') : last ? h('span', { class: last.status === 'failed' ? 'bad' : '' }, raw(`${t(last.label)}: ${t(STATUS[last.status]).toLowerCase()} ${t(when(last.at))}`)) : h('span', {}, 'Nothing published from here'),
      missing.length > 0 && h('span', { class: 'wait' }, `Missing ${missing.map((one) => t(one.label)).join(', ')}`),
    ),
    icon('next', 'chevron'),
  );
}

export function homeView() {
  const jobs = jobList();
  const list = h('div', { class: 'card list' });
  const history = historyList();
  const el = h(
    'div',
    { class: 'page' },
    h('header', { class: 'page-head' }, h('h1', {}, 'Your apps')),
    jobs.el,
    h('section', { class: 'section' }, list),
    history.el,
  );

  function drawApps() {
    if (S.apps.length) {
      return swap(list, S.apps.map(appRow), h('a', { class: 'row add', href: '#/add', data: { key: 'add' } }, h('span', { class: 'plus' }, icon('plus')), h('span', { class: 'main' }, h('span', { class: 'strong' }, 'Add an app')), icon('next', 'chevron')));
    }
    swap(
      list,
      h('div', { class: 'empty big' }, h('p', { class: 'strong' }, 'Your apps will be here'), h('p', {}, 'Add the first one: the panel looks for the projects on your Mac and shows what each can publish.'), button('Add an app', { icon: 'plus', kind: 'primary', onclick: () => (location.hash = '#/add') })),
    );
  }

  drawApps();
  jobs.update();
  const stopNews = keepNews();
  return {
    el,
    title: 'Releases',
    update(change) {
      jobs.update(change);
      history.update(change);
      if (change.type === 'all' || change.type === 'apps') drawApps();
    },
    dispose() {
      jobs.dispose();
      stopNews();
    },
  };
}
