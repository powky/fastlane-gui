// Configuring an app that is already in the panel. What it is comes from its folder and is only shown: here you change
// how it is published, its actions, and what makes it build faster, or take it out of the panel.

import { ADDONS } from '../../shared/addons.mjs';
import { GROUPS } from '../../shared/definition.mjs';
import { t } from '../../shared/i18n.mjs';
import { api } from '../api.js';
import { approvalRow } from '../auto.js';
import { button, h, icon, raw, swap, toast, write } from '../dom.js';
import { appIcon, groupLine, LONG, platformTag, segmented } from '../parts.js';
import { openDialog } from '../sheet.js';
import { appOf, arrives, S } from '../state.js';
import { lookAt } from '../stores.js';
import { appTop } from './app.js';
import { halfWay, platformsOf, setHalfWay, storesLeft, TO_TESTERS } from './connect.js';
import { busy, commandList, field, foundCard, input, KINDS, recipePicker, taskPicker } from './form.js';
import { needRows } from './needs.js';

/** `place` is what somebody came to solve: a store to connect (google-play, testflight), or what an action lacks. */
export function configureView([id, place]) {
  const el = h('div', { class: 'page' });
  let app = appOf(id);
  if (!app) {
    el.append(h('h1', {}, "That app isn't in the panel"));
    return { el, title: 'Configure', update() {} };
  }

  const changes = new Map();
  const removed = new Set();
  const recipes = new Set();
  const tasks = new Map();
  const commands = [];
  const addons = {};
  const platforms = platformsOf(app);
  const draft = {
    id, name: app.name, folder: app.folder, kind: app.kind, platforms, packages: { ...app.packages }, version: app.versions.version, git: app.git, setup: { ...app.setup }, options: app.options ?? {}, edited: true, found: {},
    // What went out to Google Play from here is there for sure: nobody has to say it.
    out: app.actions.some((action) => action.recipe === 'google-play' && (action.last?.status === 'ok' || action.estimateMs)),
  };
  const problem = h('p', { class: 'problem', role: 'alert' });

  // Nothing here is being changed until somebody does: the bar to save only shows up then.
  const bar = h('div', { class: 'savebar', hidden: true });
  let unsaved = false;
  const touched = () => {
    bar.hidden = false;
    unsaved = true;
  };
  const change = (action, name, value) => {
    changes.set(action.id, { ...(changes.get(action.id) ?? { id: action.id }), [name]: value });
    touched();
  };

  /** A section. Its title goes on the side, where there is room to say what it is for. */
  const part = (label, about, ...content) =>
    h('section', { class: 'part' }, h('div', { class: 'part-about' }, label && h('h2', {}, label), about && h('p', { class: 'sub' }, about)), h('div', { class: 'section steps' }, ...content));

  const connect = h('div', { class: 'card row connect' });
  // While a store is being connected, its account goes in with everything else.
  const needs = needRows(draft, touched, { keep, asks: () => !store });
  const needsSection = part("What it's published with", 'The accounts of the stores and its signature.', connect, needs.el);
  const drawNeeds = () => {
    needs.update(new Set([...app.actions.filter((action) => action.recipe && !removed.has(action.id)).map((action) => action.recipe), ...recipes]));
    needsSection.hidden = needs.empty && connect.hidden;
  };

  /** The store that is being connected, and the one that just was. */
  let store = null;
  let done = null;
  /**
   * Saves what a press solved. With nothing missing, the store that was being connected becomes one of the actions of the
   * app: until then the app stays as it is, with what already worked in it.
   */
  async function keep(setup, more = []) {
    const ready = store && !needs.lacking;
    const added = [...more, ...(ready ? store.with : [])].filter((recipe) => !app.actions.some((action) => action.recipe === recipe));
    // An app that has only lanes of its own has no place for this yet: it goes when the store does.
    if (!added.length && !app.actions.some((action) => action.recipe)) return;
    await api.patch(`/api/apps/${id}`, { setup: ready ? needs.value : setup, recipes: added });
    await arrives(() => added.every((recipe) => appOf(id)?.actions.some((action) => action.recipe === recipe)));
    app = appOf(id) ?? app;
    if (!ready) return;
    for (const recipe of store.with) recipes.delete(recipe);
    setHalfWay(id, null);
    [store, done] = [null, store];
    drawConnect();
    drawNeeds();
  }

  function begin(wanted) {
    store = wanted;
    done = null;
    for (const recipe of wanted.with) recipes.add(recipe);
    setHalfWay(id, wanted.recipe);
    drawConnect();
    drawNeeds();
    // With the key and the account already there, there is nothing else to ask.
    if (!needs.lacking) keep({}).catch((error) => toast(error.message));
  }
  function notNow() {
    for (const recipe of store.with) recipes.delete(recipe);
    setHalfWay(id, null);
    store = null;
    drawConnect();
    drawNeeds();
    connect.querySelector('button')?.focus({ preventScroll: true });
  }

  function drawConnect() {
    const left = storesLeft(app);
    connect.hidden = !left.length && !done;
    if (done) {
      return swap(connect, h('div', { class: 'main' }, h('p', { class: 'said', role: 'status' }, icon('check'), h('span', { class: 'strong' }, `${done.name} is one of its actions now`)), h('p', { class: 'sub' }, 'Below it says whether the store lets it in already.')), h('a', { class: 'btn small', href: `#/app/${id}` }, 'Go to the app'));
    }
    if (store) {
      return swap(connect, h('div', { class: 'main' }, h('p', { class: 'strong' }, `Connecting ${store.name}`), h('p', { class: 'sub' }, 'What it takes is below, in order. With all of it there it becomes one of the actions of the app, and until then nothing changes in it.')), button('Not now', { kind: 'ghost', small: true, onclick: notNow }));
    }
    swap(connect, h('div', { class: 'main' }, h('p', { class: 'strong' }, 'Do you want other people to try it?'), h('p', { class: 'sub' }, 'Through its store, your testers get each version on their phone. The steps to connect it are here.')), h('div', { class: 'buttons' }, left.map((one) => button(one.label, { small: true, onclick: () => {
      begin(one);
      needs.focus();
    }, data: { key: `begin-${one.recipe}` } }))));
  }

  let long = false;
  const row = (action) => {
    // By sections, its section is already said.
    const about = [!long && GROUPS.find((g) => g.id === action.group).label, action.recipe ? long && action.description : h('code', { class: 'mono' }, raw(action.command))].filter(Boolean);
    const reach = h('div', { class: 'field' });
    /** Every action has the same controls: read aloud, each one says which it is of. */
    const of = (label) => ({ 'aria-label': `${t(label)}: ${t(action.label)}` });
    /** What a ready-made action says of itself is ours, so it is in the language of the page. */
    const own = (text) => (action.recipe && text ? t(text) : text);
    let { group } = action;
    const drawReach = () => swap(reach, !action.recipe && ['release', 'ota'].includes(group) && [h('span', { class: 'label' }, 'Who it reaches'), segmented([{ value: '', label: 'Nobody' }, { value: 'testers', label: 'Testers' }, { value: 'everyone', label: 'Everybody' }], action.audience ?? '', (value) => change(action, 'audience', value || null), of('Who it reaches')['aria-label'])]);
    drawReach();
    const item = h(
      'details',
      { class: 'row task' },
      h('summary', {}, h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, action.label), platformTag(action.platform), action.hidden && h('span', { class: 'tag' }, 'hidden')), h('span', { class: 'sub' }, about.flatMap((one, i) => (i ? [' · ', one] : [one])))), icon('down', 'chevron')),
      h(
        'div',
        { class: 'task-fields' },
        field('Name in the panel', input(own(action.label), (value) => change(action, 'label', value), { maxlength: 60, ...of('Name in the panel') })),
        field('Section', h('select', { ...of('Section'), onchange: (event) => {
          group = event.target.value;
          change(action, 'group', group);
          drawReach();
        } }, GROUPS.map((g) => h('option', { value: g.id, selected: g.id === action.group }, g.label)))),
        reach,
        field('Description', input(own(action.description), (value) => change(action, 'description', value || null), of('Description')), { wide: true, optional: true }),
        h('div', { class: 'buttons wide' },
          button(action.hidden ? 'Show' : 'Hide', { kind: 'ghost', small: true, ...of(action.hidden ? 'Show' : 'Hide'), onclick: (event) => {
            const hidden = !(changes.get(action.id)?.hidden ?? action.hidden);
            change(action, 'hidden', hidden);
            write(event.currentTarget, hidden ? 'Show' : 'Hide');
            event.currentTarget.setAttribute('aria-label', of(hidden ? 'Show' : 'Hide')['aria-label']);
          } }),
          button('Remove', { kind: 'stop', small: true, ...of('Remove'), onclick: () => {
            removed.add(action.id);
            item.remove();
            drawNeeds();
            touched();
          } })),
      ),
    );
    return item;
  };

  /** The actions as they are when they are a few. When there are many, by sections, with a way to look for one. */
  function actionList() {
    long = app.actions.length > LONG;
    if (!app.actions.length) return h('p', { class: 'card empty' }, 'It has none yet.');
    if (!long) return h('div', { class: 'card list tasks' }, app.actions.map(row));
    const groups = GROUPS.map(({ id: group, label }) => ({ label, rows: app.actions.filter((action) => action.group === group).map((action) => ({ says: `${t(action.label)} ${action.command}`.toLowerCase(), el: row(action), label: action.label })) }))
      .filter(({ rows }) => rows.length)
      .map(({ label, rows }) => ({ rows, open: false, el: h('details', { class: 'group' }, h('summary', {}, groupLine(label, rows.map((one) => one.label))), h('div', { class: 'list tasks' }, rows.map((one) => one.el))) }));
    const none = h('p', { class: 'empty', hidden: true });
    let searching = false;
    // They only get hidden: what is half written in one of them stays there.
    const search = h('input', { type: 'search', class: 'search', placeholder: 'Search', 'aria-label': 'Search for an action', oninput: () => {
      const wanted = search.value.trim().toLowerCase();
      for (const group of groups) {
        if (!searching) group.open = group.el.open;
        for (const one of group.rows) one.el.hidden = !one.says.includes(wanted);
        group.el.hidden = group.rows.every((one) => one.el.hidden);
        group.el.open = Boolean(wanted) || group.open;
      }
      searching = Boolean(wanted);
      none.hidden = groups.some((group) => !group.el.hidden);
      write(none, `Nothing matches “${search.value.trim()}”.`);
    } });
    return [search, h('div', { class: 'card list' }, groups.map((group) => group.el), none)];
  }

  const list = h('div', { class: 'section' });
  const drawList = () => swap(list, actionList());
  const more = h('div', { class: 'section' });
  const findMore = button('Add more actions', { icon: 'plus', kind: 'ghost', onclick: async () => {
    if (!S.agent.online) return toast('Your Mac is offline');
    try {
      const { project } = await busy(findMore, 'Looking at the project', () => api.post('/api/projects/inspect', { folder: app.folder }));
      const here = project.preview ?? {};
      Object.assign(draft, { options: project.options ?? {}, found: { ...project.setup, google: here.google, apple: here.apple, team: here.team, appleKeys: here.appleKeys } });
      draft.packages = { ...project.packages, ...Object.fromEntries(Object.entries(draft.packages).filter(([, value]) => value)) };
      draft.setup.signing ??= project.setup?.signing ?? null;
      const known = app.actions.map((action) => action.command);
      const ready = recipePicker(project.platforms, recipes, () => {
        drawNeeds();
        touched();
      }, { except: app.actions.map((action) => action.recipe).filter(Boolean) });
      const lanes = taskPicker((project.tasks ?? []).filter((task) => !known.some((command) => command === task.command || command.startsWith(`${task.command} `))), tasks, touched);
      swap(more, ready && [h('h3', {}, 'Ready to use'), ready], lanes && [h('h3', {}, 'From the project'), lanes], h('h3', {}, 'A command of your own'), commandList(commands, touched));
      drawNeeds();
    } catch (error) {
      toast(error.message);
    }
  } });
  more.append(findMore);

  async function send(control, text, body) {
    problem.textContent = '';
    try {
      await busy(control, text, () => api.patch(`/api/apps/${id}`, body));
      return true;
    } catch (error) {
      write(problem, error.message);
      return false;
    }
  }
  const save = button('Save', { kind: 'primary', onclick: async () => {
    const body = { name: draft.name, packages: draft.packages, setup: needs.value, actions: [...changes.values()].filter((action) => !removed.has(action.id)), remove: [...removed], recipes: [...recipes], tasks: [...tasks.values()], commands, addons };
    if (!(await send(save, commands.length ? 'Confirm it on your Mac' : 'Saving', body))) return;
    toast('Saved');
    unsaved = false;
    if (store) setHalfWay(id, null);
    location.hash = `#/app/${id}`;
  } });
  bar.append(h('div', {}, h('span', { class: 'strong' }, 'You have changes'), problem), h('div', { class: 'buttons' }, h('a', { class: 'btn ghost', href: `#/app/${id}`, onclick: () => (unsaved = false) }, 'Discard'), save));

  /** What its folder says, and the way to look at it again when the project changed. */
  const facts = h('div', { class: 'section' });
  function drawFacts() {
    const again = button('Read it again', { kind: 'link', small: true, onclick: async () => {
      if (!S.agent.online) return toast('Your Mac is offline');
      if (!(await send(again, 'Reading its folder', { reread: true }))) return void (bar.hidden = false);
      toast('Read again from its folder');
      const now = appOf(id);
      Object.assign(draft, { packages: { ...now.packages }, version: now.versions.version, git: now.git });
      drawFacts();
    } });
    swap(facts, foundCard(draft, { onName: touched }), h('p', { class: 'sub' }, 'This comes from its folder, so it is changed there. ', again));
  }

  /** The ones that it uses are in the open, and the ones that it could use are behind a line, with their names. */
  function addonList() {
    const row = ({ id: one, on, missing }) => h('div', { class: 'row task' }, h('label', { class: 'pick' }, h('input', { type: 'checkbox', checked: on, onchange: (event) => {
      addons[one] = event.target.checked;
      touched();
    } }), h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, ADDONS[one].label), missing && h('span', { class: 'tag' }, 'not installed')), h('span', { class: 'sub' }, ADDONS[one].description, ' ', !on && ADDONS[one].gain))));
    const [used, others] = [app.addons.filter((one) => one.on), app.addons.filter((one) => !one.on)];
    return h('div', { class: 'card list' }, used.map(row),
      others.length > 0 && h('details', { class: 'group' }, h('summary', { data: { key: 'more-addons' } }, groupLine('Not in use', others.map((one) => ADDONS[one.id].label))), h('div', { class: 'list' }, others.map(row))));
  }

  const askToRemove = () => {
    const dialog = openDialog(
      h('div', { class: 'ask' }, h('header', {}, appIcon(app, 52), h('div', {}, h('h2', {}, `Remove ${app.name} from the panel?`), h('p', { class: 'sub' }, 'Its folder is not touched and its history stays. You can add it again whenever you want.'))),
        h('div', { class: 'buttons' }, button('Cancel', { kind: 'ghost', onclick: () => dialog.close() }), button('Remove from the panel', { kind: 'danger', onclick: async () => {
          try {
            await api.delete(`/api/apps/${id}`);
            unsaved = false;
            dialog.close();
            location.hash = '#/';
          } catch (error) {
            dialog.close();
            toast(error.message);
          }
        } }))),
    );
  };

  /** It is saved when it is chosen, and not with the rest: it isn't of how the app is, but of how much is let out alone. */
  const approval = h('div', { class: 'card' });
  let approved = null;
  function drawApproval() {
    if (app.autoApprove === approved) return;
    approved = app.autoApprove;
    swap(approval, approvalRow(app));
  }

  drawConnect();
  drawNeeds();
  drawFacts();
  drawList();
  drawApproval();
  const top = appTop(id, 'configure');
  const what = part('Your project', h('span', {}, app.kind && KINDS[app.kind] && [KINDS[app.kind], ' · '], raw(app.folder)), facts);
  // What it is was already said above: what can be changed goes first, unless something about it is missing.
  const known = platforms.every((platform) => draft.packages[platform]);
  const leave = h('div', { class: 'card row leave' }, h('span', { class: 'main' }, h('span', { class: 'strong' }, 'Take it out of the panel'), h('span', { class: 'sub' }, 'Its folder is not touched and its history stays.')), button('Remove…', { kind: 'stop', small: true, onclick: askToRemove }));
  el.append(
    top.el,
    ...(known ? [] : [what]),
    needsSection,
    part('Change its actions', 'What each one is called, where it goes and who gets it.', list, more),
    part('What reaches everyone', 'When your AI or a terminal asks for it. From this page, your button is already the yes.', approval),
    ...(app.addons.length ? [part('Build faster', 'The ways that fit this app and your Mac. They change how it builds, never your project.', addonList())] : []),
    ...(known ? [what] : []),
    part(null, null, leave),
    bar,
  );
  // A field that somebody writes in, or a list that changes: whatever it is, now there is something to save. What it is
  // published with says so by itself: there, answering a question or taking a step isn't a change.
  facts.addEventListener('input', touched);
  more.addEventListener('input', touched);

  // Straight to what somebody came for, open.
  const wanted = Object.values(TO_TESTERS).find((one) => one.recipe === (place ?? halfWay(id)));
  if (wanted && storesLeft(app).includes(wanted)) begin(wanted);
  const need = wanted ? { 'google-play': 'google', testflight: 'apple' }[place] : place;
  const line = !store && ['google', 'apple', 'signing', 'first'].includes(need) ? needs.show(need) : place && needsSection;
  if (line && !needsSection.hidden) requestAnimationFrame(() => line.scrollIntoView({ block: 'nearest' }));
  // When the file of its first version is built, its page has to know that the store doesn't have the app yet.
  if (need === 'first') lookAt(id);

  return {
    el, title: `Configure ${app.name}`, app: id,
    update(change) {
      top.draw();
      if (!['all', 'apps'].includes(change.type) || !appOf(id)) return;
      const before = app.actions.length;
      app = appOf(id);
      drawApproval();
      // An action that was just added shows up in the list, unless somebody is changing the ones that are there.
      if (app.actions.length !== before && !changes.size && !removed.size) drawList();
    },
    get unsaved() {
      return unsaved;
    },
  };
}
