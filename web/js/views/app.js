// One app: how it is, what it can publish, what is new in it, everything else it can run, and its history.

import { ADDONS } from '../../shared/addons.mjs';
import { duration, PLATFORM, STATUS, when } from '../../shared/format.mjs';
import { t } from '../../shared/i18n.mjs';
import { STORE, storesOf } from '../../shared/notes.mjs';
import { api } from '../api.js';
import { button, h, icon, raw, swap, toast, write } from '../dom.js';
import { notesBox } from '../notes.js';
import { appIcon, asksFirst, askToRun, AUDIENCE, historyList, jobList, nextVersion, platformTag, segmented } from '../parts.js';
import { appOf, S } from '../state.js';
import { howTo, inviteLine } from './form.js';

const GROUPS = [['build', 'Build'], ['ota', 'OTA updates'], ['versions', 'Versions'], ['checks', 'Checks'], ['tests', 'Tests'], ['other', 'Other']];
/** Long lists start closed: they are there when needed. */
const LONG = 6;

/** What goes first and big: publishing, or building in an app that doesn't publish from here. */
function firstGroup(app) {
  const has = (group) => app.actions.some((action) => !action.hidden && action.group === group);
  return !has('release') && has('build') ? 'build' : 'release';
}

function lastLineOf(action) {
  if (!action.last) return null;
  return h('a', { class: action.last.status === 'failed' ? 'bad' : '', href: `#/run/${action.last.id}` }, STATUS[action.last.status], ' ', when(action.last.at));
}

function runButton(app, action, kind, label, iconName) {
  const run = S.active.find((r) => r.app === app.id && r.action === action.id);
  if (run) return h('a', { class: 'btn quiet', href: `#/run/${run.id}`, data: { key: `go-${action.id}` } }, icon(run.status === 'running' ? 'spinner' : 'clock', run.status === 'running' ? 'spin' : ''), run.status === 'running' ? 'Running' : STATUS[run.status]);
  const missing = app.keys.filter((key) => action.keys.includes(key.id) && !key.ok);
  return button(label, { icon: iconName, kind, disabled: Boolean(missing.length || app.problem), onclick: () => askToRun(app, action), 'aria-label': `${t(label)}: ${t(action.label)}`, data: { key: `go-${action.id}` } });
}

function releaseRow(app, action) {
  const missing = app.keys.filter((key) => action.keys.includes(key.id) && !key.ok);
  const version = nextVersion(app, action);
  const details = [
    version && h('span', { class: 'num' }, 'Next is ', h('b', {}, raw(version))),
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
      missing.length ? h('p', { class: 'wait' }, raw(missing.map((key) => `${t(`Missing: ${key.label}`)}${key.hint ? `: ${t(key.hint)}` : key.missing.length ? ` (${key.missing.map(t).join(', ')})` : ''}`).join('. '))) : h('div', { class: 'details' }, details),
    ),
    action.group === 'release' ? runButton(app, action, 'primary', 'Publish', 'up') : runButton(app, action, 'primary', 'Run', 'play'),
  );
}

function commandRow(app, action) {
  return h(
    'div',
    { class: 'row command' },
    h(
      'div',
      { class: 'main' },
      h('div', { class: 'line' }, h('span', { class: 'strong' }, action.label), platformTag(action.platform), action.audience === 'everyone' && h('span', { class: 'tag bad' }, 'reaches everyone')),
      action.description && h('p', { class: 'sub' }, action.description),
      !action.recipe && h('code', { class: 'mono' }, raw(action.command)),
    ),
    h('div', { class: 'side' }, lastLineOf(action),
      !asksFirst(action) && action.inputs.some((input) => input.type === 'branch') && button('', { icon: 'branch', kind: 'ghost', title: 'Run it on another branch', 'aria-label': `${t('Run it on another branch')}: ${t(action.label)}`, onclick: () => askToRun(app, action, null, { ask: true }) }),
      runButton(app, action, 'quiet', action.audience === 'everyone' ? 'Publish' : 'Run', 'play')),
  );
}

/** The programs that the app needs and are not on the Mac, with the button that installs them. */
function toolsCard(app) {
  const missing = app.tools.filter((tool) => tool.missing);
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

/** The ways to build it faster that it doesn't use yet. One that isn't wanted doesn't come back. */
function addonsCard(app) {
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
    h('div', { class: 'hint-head' }, icon('bolt'), h('div', {}, h('h2', { class: 'h3' }, 'This app can build faster'), h('p', { class: 'sub' }, 'They change how it builds, never your project. You can turn them off in “Configure”.'))),
    offered.map(({ id, missing }) => {
      const install = missing && S.mac?.actions.find((action) => action.id === `install-${missing}`);
      return h('div', { class: 'hint-row' }, h('span', { class: 'main' }, h('span', { class: 'strong' }, ADDONS[id].label), h('span', { class: 'sub' }, ADDONS[id].description, ' ', ADDONS[id].gain)),
        h('span', { class: 'buttons' }, button('No, thanks', { kind: 'link', small: true, onclick: (event) => change(id, false, event.currentTarget) }), button(install ? 'Install and turn on' : 'Turn on', { small: true, onclick: async (event) => {
          await change(id, true, event.currentTarget);
          if (install) askToRun(S.mac, install);
        } })));
    }),
  ];
}

/** What is new in the version that goes out next, for each store that the app goes to. */
function newsSection() {
  const title = h('h2', {});
  const help = h('p', { class: 'sub' });
  const tabs = h('div', {});
  const card = h('div', { class: 'card form' });
  const el = h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('div', { class: 'title' }, title, help), tabs), card);
  let box = null;
  let store = null;
  let shown = '';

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

export function appView([id]) {
  const jobs = jobList({ app: id });
  const history = historyList({ app: id });
  const head = h('header', { class: 'page-head' });
  const facts = h('section', { class: 'card about' });
  const keys = h('div', { class: 'keys' });
  const releases = h('div', { class: 'card list' });
  const missingBox = h('div', { class: 'needs' });
  const inviteBox = h('div', { class: 'card form' });
  const heading = h('h2', {});
  const releaseSection = h('section', { class: 'section' }, h('div', { class: 'section-head' }, heading, keys), releases, missingBox, inviteBox);
  const commands = h('div', { class: 'groups' });
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Search', 'aria-label': 'Search for an action', oninput: () => drawCommands() });
  const commandSection = h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', {}, 'Everything else'), search), commands);
  const missing = h('p', { class: 'empty' }, 'This app is no longer in the panel.');
  const tools = h('section', { class: 'card hint wait-hint' });
  const addons = h('section', { class: 'card hint' });
  const news = newsSection();
  const el = h('div', { class: 'page' }, head, missing, facts, tools, jobs.el, releaseSection, news.el, addons, commandSection, history.el);
  const open = new Set();

  function drawCommands() {
    const app = appOf(id);
    const wanted = search.value.trim().toLowerCase();
    const first = firstGroup(app);
    const others = app.actions.filter((a) => !a.hidden && a.group !== first);
    commandSection.hidden = !others.length;
    search.hidden = others.length <= LONG;
    const found = others.filter((a) => !wanted || `${t(a.label)} ${t(a.description ?? '')} ${a.command}`.toLowerCase().includes(wanted));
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
      !found.length && h('p', { class: 'card empty' }, `Nothing matches “${search.value.trim()}”.`),
    );
  }

  function draw() {
    const app = appOf(id);
    missing.hidden = Boolean(app);
    for (const part of [facts, releaseSection, commandSection, tools, addons]) part.hidden = !app;
    news.draw(app);
    if (!app) return swap(head, h('h1', {}, raw(id)));
    for (const [card, content] of [[tools, toolsCard(app)], [addons, addonsCard(app)]]) {
      card.hidden = !content;
      swap(card, content ?? []);
    }
    swap(
      head,
      appIcon(app, 56),
      h('div', { class: 'title' }, h('h1', {}, raw(app.name)), h('p', { class: 'sub' }, raw([...new Set([app.packages.android, app.packages.ios].filter(Boolean))].join(' · ') || app.folder))),
      h('a', { class: 'btn ghost small tight', href: `#/app/${id}/configure`, data: { key: 'configure' } }, icon('sliders'), 'Configure'),
      app.links.length > 0 && h('div', { class: 'links' }, app.links.map((link) => h('a', { class: 'btn ghost small', href: link.url, target: '_blank', rel: 'noreferrer' }, link.label, icon('link')))),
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
        cell('Version', v.version, v.runtime && `runtime ${v.runtime}`),
        ['android', 'ios'].map((platform) => {
          // Only what publishes raises the number.
          const raises = app.actions.some((action) => action.bumps.includes(platform));
          return (v[platform] != null || raises) && cell(PLATFORM[platform], v[platform], raises && (v[platform] != null ? `next is ${v[platform] + 1}` : 'no number yet'));
        }),
        git && h('div', { class: 'wide' }, h('dt', {}, 'Code on your Mac'), h('dd', {}, h('span', { class: 'value mono' }, raw(git.branch)), h('span', { class: 'sub' }, h('span', { class: 'mono' }, raw(git.commit?.slice(0, 7))), git.subject && raw(` ${git.subject}`)), git.changes > 0 && h('span', { class: 'wait' }, git.changes === 1 ? '1 uncommitted change' : `${git.changes} uncommitted changes`))),
      ),
    );

    // When everything is there it is said once. What is missing is named, unless it has its own box below.
    const lacks = app.keys.filter((key) => !key.ok);
    swap(keys, lacks.length
      ? lacks.filter((key) => !key.need).map((key) => h('span', { class: 'key', title: [key.hint, ...key.missing].filter(Boolean).map(t).join(' — ') }, key.label, ' ', h('span', { class: 'state' }, 'missing')))
      : app.keys.length > 0 && h('span', { class: 'key ready', title: app.keys.map((key) => t(key.label)).join(', ') }, icon('check'), 'Accounts and signing ready'));
    // What is missing, with how to get it, only for the ready-made actions: the rest say it in their own words.
    const needed = app.keys.filter((key) => key.need && !key.ok);
    swap(missingBox, needed.map((key) => h('section', { class: 'need' }, h('h3', {}, `Missing: ${key.label}`), h('p', { class: 'sub' }, key.missing.join(', ') === 'not chosen' ? "You haven't chosen it yet." : `Not on your Mac: ${key.missing.join(', ')}`), howTo(key.need), h('a', { class: 'btn small', href: `#/app/${id}/configure` }, 'Choose it'))));
    missingBox.hidden = !needed.length;
    const google = S.accounts.find((a) => a.type === 'google' && a.id === app.setup?.google);
    const never = !app.actions.some((a) => ['google-play', 'google-play-status'].includes(a.recipe) && a.last?.status === 'ok');
    swap(inviteBox, google?.email && never && [h('p', { class: 'strong' }, 'Before the first time'), inviteLine(google.email), h('p', { class: 'sub' }, "Only to this app, with “Release apps to testing tracks”. Then run “What's on Google Play” to check it.")]);
    inviteBox.hidden = !inviteBox.childNodes.length;
    const first = firstGroup(app);
    const actions = app.actions.filter((a) => !a.hidden && a.group === first);
    write(heading, first === 'build' ? 'Build' : 'Publish');
    swap(releases, actions.length ? actions.map((a) => releaseRow(app, a)) : h('div', { class: 'empty' }, h('p', {}, 'This app has no way to reach the stores yet.'), h('p', { class: 'sub' }, 'Add one from “Configure”, with “Add more actions”.')));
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

