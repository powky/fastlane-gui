// One app, in tabs: how it reaches people, everything else that it can run, its history, and how it is set up. Each tab
// has its own address, so going back and sharing a link work as anybody expects.
//
// app.js has the same things all in one page, with the pieces that both use. Settings chooses between the two.

import { t } from '../../shared/i18n.mjs';
import { isStep } from '../../shared/stores.mjs';
import { button, h, icon, inParts, raw, remember, remembered, swap } from '../dom.js';
import { isListing, listingLine } from '../listing.js';
import { appIcon, historyList, jobList, LONG, segmented } from '../parts.js';
import { appOf } from '../state.js';
import { storePath } from '../stores.js';
import { addonsCard, commandRow, factsOf, inviteCard, keysReady, newsSection, noWayOut, releaseRow, toolsCard } from './app.js';
import { peopleLine } from './connect.js';

/** Whether this browser shows an app in tabs. Like the theme, each one has its own answer. */
export const inTabs = () => remembered('app-page', 'tabs') === 'tabs';
export const showInTabs = (on) => remember('app-page', on ? null : 'one');

const seenOf = (app, group) => app.actions.filter((action) => !action.hidden && action.group === group && !isListing(action));

/** How an app reaches people: through the stores, over the air, or both. One that does neither from here gets built. */
function waysOf(app) {
  const ways = [
    { group: 'release', name: 'Stores', title: 'To the stores' },
    { group: 'ota', name: 'OTA', title: 'OTA updates' },
  ].map((way) => ({ ...way, actions: seenOf(app, way.group) })).filter(({ actions }) => actions.length);
  if (ways.length) return ways;
  const actions = seenOf(app, 'build');
  return actions.length ? [{ group: 'build', name: 'Build', title: 'Files', actions }] : [];
}

/** What an app can do, by what it is for. The ways to reach people are in the first tab: here they only answer a search. */
const PARTS = [
  ['release', 'Publish', 'They reach people.'],
  ['ota', 'OTA updates', 'They reach people without going through the stores.'],
  ['build', 'Build', 'They leave a file on your Mac, or get the project ready.'],
  ['checks', 'Checks', 'To look at before you publish.'],
  ['tests', 'Tests', 'The ones of your project.'],
  ['versions', 'Versions', 'The number of the next build, by hand.'],
  ['other', 'Other', 'What else your project knows how to do.'],
];

// ── what every tab has above ─────────────────────────────────────────────────────────────────────────────────────────

/** The pages of an app in other places. One is a button; several go in a menu, which opens under its own. */
function linksOf({ links }) {
  if (!links.length) return null;
  const link = (one, props) => h('a', { ...props, href: one.url, target: '_blank', rel: 'noreferrer' }, one.label, icon('link'));
  if (links.length === 1) return link(links[0], { class: 'btn ghost small' });
  const menu = h('div', { class: 'menu', popover: 'auto', id: 'app-links' }, links.map((one) => link(one, { onclick: () => menu.hidePopover() })));
  const control = h('button', { type: 'button', class: 'btn ghost small', popovertarget: 'app-links', data: { key: 'links' } }, 'Open in', icon('down'));
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    const box = control.getBoundingClientRect();
    menu.style.top = `${box.bottom + scrollY + 6}px`;
    menu.style.right = `${document.documentElement.clientWidth - box.right}px`;
  });
  return h('div', {}, control, menu);
}

/** Who it is, and its tabs. `here` is the one that is open. */
export function appTop(id, here) {
  const head = h('header', { class: 'page-head' });
  const tabs = h('nav', { class: 'app-tabs' });
  let shown = null;

  function draw() {
    const app = appOf(id);
    tabs.hidden = !app;
    if (!app) {
      shown = null;
      return swap(head, h('h1', {}, raw(id)));
    }
    const about = [...new Set([app.packages.android, app.packages.ios].filter(Boolean))].join(' · ') || app.folder;
    const first = waysOf(app)[0]?.group === 'build' ? 'Build' : 'Publish';
    // It only changes when one of these does: a menu that is open stays open.
    const now = JSON.stringify([app.name, app.icon, about, app.links, first]);
    if (now === shown) return;
    shown = now;
    tabs.setAttribute('aria-label', app.name);
    swap(head, appIcon(app, 56), h('div', { class: 'title' }, h('h1', {}, raw(app.name)), h('p', { class: 'sub' }, inParts(about))), linksOf(app));
    swap(tabs, [['', first], ['actions', 'Actions'], ['history', 'History'], ['configure', 'Configure']].map(([tab, label]) =>
      h('a', { href: `#/app/${id}${tab && `/${tab}`}`, 'aria-current': tab === here ? 'page' : null, data: { key: `tab-${tab}` } }, label)));
  }

  draw();
  return { el: h('div', { class: 'app-top' }, head, tabs), draw };
}

// ── the tabs ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What goes out, to whom, and what is new in it. */
function publishTab(id) {
  const facts = h('section', { class: 'card about' });
  const tools = h('section', { class: 'card hint wait-hint' });
  const title = h('div', {});
  const keys = h('div', { class: 'keys' });
  const rows = h('div', { class: 'card list' });
  const path = storePath(id);
  const invite = h('div', { class: 'firsts' });
  const people = h('div', { class: 'people' });
  const faster = h('details', { class: 'card fold hint' });
  const news = newsSection();
  // What is new goes with a version of a store, and never with an update over the air.
  const newsOf = h('div', {}, news.el);
  const listing = h('div', {});
  const el = h('div', { class: 'tab' }, facts, tools, h('section', { class: 'section' }, h('div', { class: 'section-head' }, title, keys), rows, path.el, people, invite), newsOf, listing, faster);
  let chosen = remembered(`way:${id}`, null);
  let shown = null;

  function draw(app) {
    const ways = waysOf(app);
    const way = ways.find(({ group }) => group === chosen) ?? ways[0];
    swap(facts, factsOf(app));
    swap(tools, toolsCard(app, way?.actions) ?? []);
    tools.hidden = !tools.childNodes.length;
    const now = ways.map(({ group }) => group).join();
    if (now !== shown) {
      shown = now;
      swap(title, ways.length > 1
        ? [h('h2', { class: 'sr' }, 'Publish'), segmented(ways.map(({ group, name }) => ({ value: group, label: name })), way.group, (group) => {
            chosen = group;
            remember(`way:${id}`, group);
            draw(appOf(id));
          }, 'Which way')]
        : h('h2', {}, way?.title ?? 'To the stores'));
    }
    swap(keys, keysReady(app));
    // What publishes in a store goes with the path of that store. Here stays what isn't of only one of them.
    path.draw(app, way?.group === 'release' ? way.actions : null);
    const loose = way?.actions.filter((action) => way.group !== 'release' || !path.takes(action));
    swap(rows, loose ? loose.map((action) => releaseRow(app, action)) : noWayOut(app));
    rows.hidden = !rows.childNodes.length;
    swap(people, way?.group === 'build' && peopleLine(app));
    people.hidden = !people.childNodes.length;
    // A store that already said something of the app doesn't have to be checked.
    swap(invite, way?.group === 'ota' ? [] : inviteCard(app, { known: path.answered }));
    invite.hidden = !invite.childNodes.length;
    news.draw(app);
    newsOf.hidden = way?.group === 'ota';
    swap(listing, (way?.group !== 'ota' || ways.length === 1) && listingLine(app));
    listing.hidden = !listing.childNodes.length;
    swap(faster, (way?.group === 'build' && addonsCard(app)) || []);
    faster.hidden = !faster.childNodes.length;
  }

  return { el, draw, update: path.update, leave: () => (news.save(), path.dispose()) };
}

/** Everything else that it can run, in the open: each part says what it is for, and the longest ones show the first few. */
function actionsTab(id) {
  const tools = h('section', { class: 'card hint wait-hint' });
  const search = h('input', { type: 'search', placeholder: 'Search all its actions', 'aria-label': 'Search for an action', 'aria-keyshortcuts': '/', oninput: () => draw(appOf(id)) });
  const find = h('div', { class: 'find' }, icon('search'), search, h('kbd', { 'aria-hidden': 'true' }, '/'));
  const list = h('div', { class: 'parts' });
  const faster = h('details', { class: 'fold hint' });
  const el = h('div', { class: 'tab' }, tools, find, list);
  /** The parts that somebody asked to see whole. */
  const whole = new Set();

  function part([group, label, about], app, actions, all) {
    const cut = !all && !whole.has(group) && actions.length > LONG + 1;
    const rows = h('div', { class: 'card list' }, (cut ? actions.slice(0, LONG) : actions).map((action) => commandRow(app, action, { tidy: true })));
    if (cut) {
      rows.append(button(`Show all ${actions.length}`, { icon: 'down', kind: 'all', onclick: () => {
        whole.add(group);
        draw(appOf(id));
        // Whoever goes with the keyboard goes on from the first one that wasn't there.
        list.querySelector(`[data-part="${group}"]`)?.querySelectorAll('.command')[LONG]?.querySelector('.btn')?.focus({ preventScroll: true });
      } }));
    }
    if (group === 'build' && !all && faster.childNodes.length) rows.append(faster);
    return h('section', { class: 'part', data: { part: group } }, h('div', { class: 'part-about' }, h('h2', {}, label), h('p', { class: 'sub' }, about)), rows);
  }

  function draw(app) {
    const wanted = search.value.trim().toLowerCase();
    const above = new Set(waysOf(app).map(({ group }) => group));
    const every = PARTS.map((one) => [one, seenOf(app, one[0])]).filter(([, actions]) => actions.length);
    const rest = every.filter(([[group]]) => !above.has(group));
    const found = wanted ? every.map(([one, actions]) => [one, actions.filter((a) => `${t(a.label)} ${t(a.description ?? '')} ${a.command}`.toLowerCase().includes(wanted))]).filter(([, actions]) => actions.length) : rest;
    swap(tools, toolsCard(app, rest.flatMap(([, actions]) => actions)) ?? []);
    tools.hidden = !tools.childNodes.length;
    swap(faster, addonsCard(app) ?? []);
    // The steps of a version are only in its path, and only when their moment comes. Here they can always be found.
    find.hidden = rest.reduce((sum, [, actions]) => sum + actions.length, 0) <= LONG && !every.some(([, actions]) => actions.some(isStep));
    swap(
      list,
      found.map(([one, actions]) => part(one, app, actions, Boolean(wanted))),
      !rest.length && h('div', { class: 'card empty big' }, h('p', { class: 'strong' }, 'Nothing else yet'), h('p', {}, 'The lanes of your Fastfile and the scripts of your package.json can be buttons here.'), h('a', { class: 'btn quiet', href: `#/app/${id}/configure` }, 'Add more actions')),
      rest.length > 0 && !found.length && h('p', { class: 'card empty' }, `Nothing matches “${search.value.trim()}”.`),
    );
  }

  return { el, draw };
}

function historyTab(id) {
  const history = historyList({ app: id, first: 20, titled: false });
  return { el: history.el, draw() {}, update: history.update };
}

const TABS = { '': [publishTab, null], actions: [actionsTab, (name) => `Actions of ${name}`], history: [historyTab, (name) => `History of ${name}`] };

export function tabsView([id, tab = '']) {
  const [make, titleOf] = TABS[tab];
  const top = appTop(id, tab);
  // What waits for a person is said once, where the app opens.
  const jobs = jobList({ app: id, only: (run) => !tab || run.status !== 'waiting' });
  const body = make(id);
  const gone = h('p', { class: 'empty' }, 'This app is no longer in the panel.');
  const el = h('div', { class: 'page' }, top.el, gone, jobs.el, body.el);

  function draw() {
    const app = appOf(id);
    gone.hidden = Boolean(app);
    body.el.hidden = !app;
    top.draw();
    if (app) body.draw(app);
  }

  draw();
  jobs.update();
  return {
    el,
    get title() {
      const name = appOf(id)?.name ?? id;
      return titleOf ? titleOf(name) : name;
    },
    app: id,
    update(change) {
      jobs.update(change);
      body.update?.(change);
      if (['all', 'apps', 'ai'].includes(change.type) || (change.type === 'run' && change.run.app === id)) draw();
    },
    dispose() {
      jobs.dispose();
      body.leave?.();
    },
  };
}
