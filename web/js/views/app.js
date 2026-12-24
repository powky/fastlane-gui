// One app, all in one page: what is going on in it, what it can publish, what is new, everything else that it can run,
// and its history. What is there for later is a line that opens, so what somebody comes for is in sight.
// Its pieces are shared with app-tabs.js, which has the same things in tabs.

import { ADDONS } from '../../shared/addons.mjs';
import { duration, PLATFORM, STATUS, when } from '../../shared/format.mjs';
import { t } from '../../shared/i18n.mjs';
import { lacksOf, reasonOf } from '../../shared/lacks.mjs';
import { STORE, storesOf } from '../../shared/notes.mjs';
import { refusalOf, refusalsOf } from '../../shared/stores.mjs';
import { api } from '../api.js';
import { asksFirst, askToRun, verbOf } from '../ask.js';
import { button, h, icon, inParts, raw, remember, remembered, swap, toast, write } from '../dom.js';
import { lackButton } from '../lacks.js';
import { isListing, listingLine } from '../listing.js';
import { notesBox } from '../notes.js';
import { appIcon, AUDIENCE, groupLine, historyList, jobList, LONG, nextVersion, platformTag, segmented } from '../parts.js';
import { appOf, S } from '../state.js';
import { connectLinks, CONNECT } from './connect.js';
import { gateOf } from './needs.js';

const GROUPS = [['build', 'Build'], ['ota', 'OTA updates'], ['versions', 'Versions'], ['checks', 'Checks'], ['tests', 'Tests'], ['other', 'Other']];

/** What goes first and big: publishing, or building in an app that doesn't publish from here. */
export function firstGroup(app) {
  const has = (group) => app.actions.some((action) => !action.hidden && action.group === group && !isListing(action));
  return !has('release') && has('build') ? 'build' : 'release';
}

function lastLineOf(action) {
  if (!action.last) return null;
  return h('a', { class: action.last.status === 'failed' ? 'bad' : '', href: `#/run/${action.last.id}` }, STATUS[action.last.status], ' ', when(action.last.at));
}

/** Why an action can't run, in one line: the keys that it lacks, or the programs of the Mac. Null when it can. */
function missingLine(app, action) {
  const { keys, tools } = lacksOf(app, action);
  if (!keys.length && !tools.length) return null;
  // One that isn't installed from here says how it is done.
  const how = tools.find((tool) => tool.how)?.how;
  return h('p', { class: 'wait' }, keys.length ? raw(keys.map((key) => `${t(`Missing: ${key.label}`)}${key.hint ? `: ${t(key.hint)}` : key.missing.length && key.missing[0] !== 'not chosen' ? ` (${key.missing.map(t).join(', ')})` : ''}`).join('. ')) : [reasonOf(tools), how && ['. ', how]]);
}

function runButton(app, action, kind) {
  const label = verbOf(action);
  const run = S.active.find((r) => r.app === app.id && r.action === action.id);
  if (run) return h('a', { class: 'btn quiet', href: `#/run/${run.id}`, data: { key: `go-${action.id}` } }, icon(run.status === 'running' ? 'spinner' : 'clock', run.status === 'running' ? 'spin' : ''), run.status === 'running' ? 'Running' : STATUS[run.status]);
  const { keys: missing, tools } = lacksOf(app, action);
  // Where it can be solved, the button says what it is and takes there. One that can't be pressed would leave them with
  // nothing to do.
  const need = Object.keys(CONNECT).find((one) => missing.some((key) => key.need === one));
  if (need) return h('a', { class: `btn ${kind}`, href: `#/app/${app.id}/configure/${need}`, 'aria-label': `${t(CONNECT[need])}: ${t(action.label)}`, data: { key: `go-${action.id}` } }, CONNECT[need]);
  if (tools.length && !missing.length && !app.problem) return lackButton(tools, askToRun, { kind, of: action.label });
  // When its store said the last time that it doesn't let it in, the main button is the one that solves it, next to what it
  // said. That can be old news, so this one is still there.
  const refused = kind === 'primary' && refusalsOf(app.stores, action).length > 0;
  return button(label, { icon: label === 'Publish' && kind === 'primary' ? 'up' : 'play', kind: refused ? 'quiet' : kind, disabled: Boolean(missing.length || app.problem), onclick: () => askToRun(app, action), 'aria-label': `${t(label)}: ${t(action.label)}`, data: { key: `go-${action.id}` } });
}

export function releaseRow(app, action) {
  const version = nextVersion(app, action);
  const details = [
    version && h('span', { class: 'num' }, 'Next is ', h('b', {}, raw(version))),
    action.audience && h('span', { class: action.audience === 'everyone' ? 'wait' : '' }, AUDIENCE[action.audience]),
    action.estimateMs && h('span', { class: 'num only-wide' }, `~${duration(action.estimateMs)}`),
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
      missingLine(app, action) ?? h('div', { class: 'details' }, details),
    ),
    runButton(app, action, 'primary'),
  );
}

/** One line of everything else. With `tidy`, taking another branch goes first: hidden, it leaves no gap before the button. */
export function commandRow(app, action, { tidy = false } = {}) {
  const last = lastLineOf(action);
  const elsewhere = !asksFirst(action) && action.inputs.some((input) => input.type === 'branch') && button('', { icon: 'branch', kind: 'ghost', title: 'Run it on another branch', 'aria-label': `${t('Run it on another branch')}: ${t(action.label)}`, onclick: () => askToRun(app, action, null, { ask: true }) });
  return h(
    'div',
    { class: 'row command' },
    h(
      'div',
      { class: 'main' },
      h('div', { class: 'line' }, h('span', { class: 'strong' }, action.label), platformTag(action.platform), action.audience === 'everyone' && h('span', { class: 'tag wait' }, 'reaches everyone')),
      // Its command only speaks for it when nobody described it.
      action.description ? h('p', { class: 'sub' }, action.description) : !action.recipe && h('code', { class: 'mono' }, raw(action.command)),
      missingLine(app, action),
    ),
    h('div', { class: 'side' }, tidy ? [elsewhere, last] : [last, elsewhere], runButton(app, action, 'quiet')),
  );
}

/**
 * The programs that the app needs and are not on the Mac, with the button that installs them. What already stops one of the
 * actions that are in front, `rows`, is said there.
 */
export function toolsCard(app, rows = []) {
  const said = rows.flatMap((action) => lacksOf(app, action).tools);
  const missing = app.tools.filter((tool) => tool.missing && !said.includes(tool));
  if (!missing.length) return null;
  const install = (tool) => tool.installs && S.mac?.actions.find((action) => action.id === `install-${tool.id}`);
  const all = missing.length > 1 && missing.every(install) && S.mac.actions.find((action) => action.id === 'install-missing');
  return [
    h('div', { class: 'hint-head' }, icon('wrench'), h('div', {}, h('h2', { class: 'h3' }, 'Your Mac is missing something for this app'), h('p', { class: 'sub' }, 'Without it, some builds will fail.')), all && button('Install everything', { small: true, onclick: () => askToRun(S.mac, all) })),
    missing.map((tool) => {
      const action = install(tool);
      return h('div', { class: 'hint-row' }, h('span', { class: 'main' }, h('span', { class: 'strong' }, tool.label), h('span', { class: 'sub' }, tool.what, ' · ', tool.problem, tool.how && [' · ', tool.how])), action ? button('Install', { small: true, onclick: () => askToRun(S.mac, action) }) : tool.link && h('a', { class: 'btn ghost small', href: tool.link, target: '_blank', rel: 'noreferrer' }, 'Open its page'));
    }),
  ];
}

/** The ways to build it faster that it doesn't use yet, behind one line. One that isn't wanted doesn't come back. */
export function addonsCard(app) {
  const offered = app.addons.filter((addon) => !addon.on && !addon.dismissed);
  if (!offered.length) return null;
  const change = async (id, on, control) => {
    control.disabled = true;
    try {
      await api.patch(`/api/apps/${app.id}`, { addons: { [id]: on } });
      if (on) toast(`${t(ADDONS[id].label)}: ${t('on')}`);
    } catch (error) {
      control.disabled = false;
      toast(error.message);
    }
  };
  return [
    h('summary', { data: { key: 'faster' } }, icon('bolt'), h('span', { class: 'main' }, h('h2', {}, 'Build faster'), h('span', { class: 'sub' }, offered.length === 1 ? "One way that it doesn't use yet" : `${offered.length} ways that it doesn't use yet`)), icon('down', 'chevron')),
    h('p', { class: 'sub' }, 'They change how it builds, never your project. You can turn them off in “Configure”.'),
    offered.map(({ id, missing }) => {
      const install = missing && S.mac?.actions.find((action) => action.id === `install-${missing}`);
      return h('div', { class: 'hint-row' }, h('span', { class: 'main' }, h('span', { class: 'strong' }, ADDONS[id].label), h('span', { class: 'sub' }, ADDONS[id].description, ' ', ADDONS[id].gain)),
        h('span', { class: 'buttons' }, button('No, thanks', { kind: 'link', small: true, 'aria-label': `${t('No, thanks')}: ${t(ADDONS[id].label)}`, onclick: (event) => change(id, false, event.currentTarget) }), button(install ? 'Install and turn on' : 'Turn on', { small: true, 'aria-label': `${t(install ? 'Install and turn on' : 'Turn on')}: ${t(ADDONS[id].label)}`, onclick: async (event) => {
          await change(id, true, event.currentTarget);
          if (install) askToRun(S.mac, install);
        } })));
    }),
  ];
}

/** What is new in the version that goes out next, for each store that the app goes to. */
export function newsSection() {
  const title = h('h2', {});
  const help = h('p', { class: 'sub' });
  const tabs = h('div', { class: 'tabs' });
  const card = h('div', {});
  const el = h('section', { class: 'section' });
  let box = null;
  let store = null;
  let shown = '';
  let publishes = null;

  /** An app that only gets built from here can do without it: there it is one more line. */
  function place(app) {
    const now = app.actions.some((action) => action.group === 'release');
    if (now === publishes) return;
    publishes = now;
    card.className = now ? 'card form' : 'form';
    if (!now) card.prepend(tabs);
    swap(el, now
      ? [h('div', { class: 'section-head' }, h('div', { class: 'title' }, title, help), tabs), card]
      : h('details', { class: 'card fold' }, h('summary', {}, icon('commit'), h('span', { class: 'main' }, title, help), icon('down', 'chevron')), card));
  }

  /** Where the text ends up, which depends on what publishes the app. */
  function drawHelp(app) {
    const takes = app.actions.filter((action) => action.group === 'release' && (action.platform ?? 'both') === store).flatMap((action) => action.inputs).find((input) => input.type === 'notes');
    write(help, takes ? takes.help ?? 'It goes with the version when you publish it.' : 'Copy it to the store when you publish: the actions of this app don’t take it.');
  }

  return {
    el,
    draw(app) {
      const stores = app?.git ? storesOf(app) : [];
      el.hidden = !stores.length;
      if (el.hidden) return;
      place(app);
      if (!stores.includes(store)) store = stores[0];
      if (!box) {
        box = notesBox(app, { platform: store });
        card.append(box.el);
      }
      box.show({ platform: store }, app.notes);
      box.sync(app);
      write(title, app.versions.version ? `What's new in ${app.versions.version}` : "What's new");
      drawHelp(app);
      if (shown === stores.join()) return;
      shown = stores.join();
      swap(tabs, stores.length > 1 && segmented(stores.map((value) => ({ value, label: STORE[value] })), store, (next) => {
        store = next;
        const now = appOf(app.id);
        box.show({ platform: next }, now.notes);
        drawHelp(now);
      }, 'Store'));
    },
    save: () => box?.save(),
  };
}

/** What it is right now: its version, the last build of each platform, and the code that a build would take. */
export function factsOf(app) {
  const v = app.versions;
  const { git } = app;
  const cell = (label, value, note) => h('div', {}, h('dt', {}, label), h('dd', {}, h('span', { class: 'value num' }, value ?? '—'), note && h('span', { class: 'sub' }, note)));
  return [
    app.problem && h('p', { class: 'problem' }, app.problem),
    h(
      'dl',
      {},
      cell('Version', v.version, v.runtime && v.runtime !== v.version && `runtime ${v.runtime}`),
      ['android', 'ios'].map((platform) => {
        // Only what publishes raises the number.
        const raises = app.actions.some((action) => action.bumps.includes(platform));
        return (v[platform] != null || raises) && cell(PLATFORM[platform], v[platform], raises && (v[platform] != null ? `next is ${v[platform] + 1}` : 'no number yet'));
      }),
      git && h('div', { class: 'wide' }, h('dt', {}, 'Code', h('span', { class: 'only-wide' }, ' on your Mac')), h('dd', {}, h('span', { class: 'value mono' }, raw(git.branch)), h('span', { class: 'sub' }, h('span', { class: 'mono' }, raw(git.commit?.slice(0, 7))), git.subject && raw(` ${git.subject}`)), git.changes > 0 && h('span', { class: 'wait' }, git.changes === 1 ? '1 uncommitted change' : `${git.changes} uncommitted changes`))),
    ),
  ];
}

/** The store that each account gets into. */
const ACCOUNTS = { google: 'android', apple: 'ios' };

/**
 * When everything is there it is said once. What is missing says it each action that needs it. Whether an account gets in,
 * only its store knows: until it says so, all that is known is that the files are there, and with a «no» there is no tick.
 */
export function keysReady(app) {
  if (!app.keys.length || !app.keys.every((key) => key.ok)) return null;
  const needs = new Set(app.keys.map((key) => key.need));
  const said = Object.keys(ACCOUNTS).filter((need) => needs.has(need)).map((need) => ({ no: refusalOf(app.stores, ACCOUNTS[need]), answer: app.stores[ACCOUNTS[need]] }));
  if (said.some(({ no, answer }) => no || answer?.reason === 'other')) return null;
  const heard = !needs.has(null) && said.every(({ answer }) => answer && !answer.error && answer.whole !== false);
  const label = !heard ? 'Its keys are on your Mac' : !said.length ? 'Signing ready' : needs.has('signing') ? 'Accounts and signing ready' : 'Accounts ready';
  return h('span', { class: 'key ready', title: app.keys.map((key) => t(key.label)).join(', ') }, icon('check'), label);
}

/** What its store still lacks, or a way to know, until something went well there once. */
export const inviteCard = gateOf;

export const noWayOut = (app) => h('div', { class: 'empty' }, h('p', {}, 'This app has no way to reach the stores yet.'), connectLinks(app), h('p', { class: 'sub' }, 'What your project already knows how to do is added in “Configure”, with “Add more actions”.'));

export function appView([id]) {
  const jobs = jobList({ app: id });
  const history = historyList({ app: id, first: 5 });
  const head = h('header', { class: 'page-head' });
  const facts = h('section', { class: 'card about' });
  const keys = h('div', { class: 'keys' });
  const releases = h('div', { class: 'card list' });
  const inviteBox = h('div', { class: 'firsts' });
  const heading = h('h2', {});
  const releaseSection = h('section', { class: 'section' }, h('div', { class: 'section-head' }, heading, keys), releases, inviteBox);
  const commands = h('div', { class: 'card list' });
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Search', 'aria-label': 'Search for an action', oninput: () => drawCommands() });
  const commandSection = h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', {}, 'Everything else'), search), commands);
  const missing = h('p', { class: 'empty' }, 'This app is no longer in the panel.');
  const tools = h('section', { class: 'card hint wait-hint' });
  const addons = h('details', { class: 'card fold hint' });
  const news = newsSection();
  const listing = h('div', {});
  const el = h('div', { class: 'page' }, head, missing, jobs.el, facts, tools, releaseSection, news.el, listing, addons, commandSection, history.el);
  /** The sections that somebody left open in this browser. */
  const open = new Set(JSON.parse(remembered(`groups:${id}`, '[]')));
  const toggle = (group) => {
    open.delete(group) || open.add(group);
    remember(`groups:${id}`, JSON.stringify([...open]));
  };

  function drawCommands() {
    const app = appOf(id);
    const wanted = search.value.trim().toLowerCase();
    const first = firstGroup(app);
    const others = app.actions.filter((a) => !a.hidden && a.group !== first && !isListing(a));
    const long = others.length > LONG;
    commandSection.hidden = !others.length;
    search.hidden = !long;
    const sections = GROUPS.map(([group, label]) => [group, label, others.filter((a) => a.group === group)]).filter(([, , actions]) => actions.length);
    if (!long) return swap(commands, sections.flatMap(([, , actions]) => actions.map((a) => commandRow(app, a))));
    const found = sections.map(([group, label, actions]) => [group, label, actions.filter((a) => `${t(a.label)} ${t(a.description ?? '')} ${a.command}`.toLowerCase().includes(wanted))]).filter(([, , actions]) => actions.length);
    swap(
      commands,
      found.map(([group, label, actions]) =>
        h('details', { class: 'group', open: Boolean(wanted) || open.has(group) },
          h('summary', { data: { key: `group-${group}` }, onclick: () => !wanted && toggle(group) }, groupLine(label, actions.map((a) => a.label))),
          h('div', { class: 'list' }, actions.map((a) => commandRow(app, a))))),
      !found.length && h('p', { class: 'empty' }, `Nothing matches “${search.value.trim()}”.`),
    );
  }

  function draw() {
    const app = appOf(id);
    missing.hidden = Boolean(app);
    for (const part of [facts, releaseSection, commandSection, tools, addons]) part.hidden = !app;
    news.draw(app);
    swap(listing, app && listingLine(app));
    listing.hidden = !listing.childNodes.length;
    if (!app) return swap(head, h('h1', {}, raw(id)));
    const first = firstGroup(app);
    const actions = app.actions.filter((a) => !a.hidden && a.group === first && !isListing(a));
    for (const [card, content] of [[tools, toolsCard(app, actions)], [addons, addonsCard(app)]]) {
      card.hidden = !content;
      swap(card, content ?? []);
    }
    swap(
      head,
      appIcon(app, 56),
      h('div', { class: 'title' }, h('h1', {}, raw(app.name)), h('p', { class: 'sub' }, inParts([...new Set([app.packages.android, app.packages.ios].filter(Boolean))].join(' · ') || app.folder))),
      h('div', { class: 'links strip' },
        h('a', { class: 'btn ghost small', href: `#/app/${id}/configure`, data: { key: 'configure' } }, icon('sliders'), 'Configure'),
        app.links.map((link) => h('a', { class: 'btn ghost small', href: link.url, target: '_blank', rel: 'noreferrer' }, link.label, icon('link')))),
    );

    swap(facts, factsOf(app));
    swap(keys, keysReady(app));
    swap(inviteBox, inviteCard(app));
    inviteBox.hidden = !inviteBox.childNodes.length;
    write(heading, first === 'build' ? 'Build' : 'Publish');
    swap(releases, actions.length ? actions.map((a) => releaseRow(app, a)) : noWayOut(app));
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
      if (['all', 'apps', 'ai'].includes(change.type) || (change.type === 'run' && change.run.app === id)) draw();
    },
    dispose() {
      jobs.dispose();
      news.save();
    },
  };
}

