// Changing an app: its name, what it publishes with, its actions, or taking it out of the panel.

import { ADDONS } from '../../shared/addons.mjs';
import { GROUPS } from '../../shared/definition.mjs';
import { api } from '../api.js';
import { button, h, icon, raw, swap, toast, write } from '../dom.js';
import { appIcon, openDialog, segmented } from '../parts.js';
import { appOf, S } from '../state.js';
import { busy, commandList, field, input, recipePicker, setupFields, taskPicker } from './form.js';

export function editView([id]) {
  const el = h('div', { class: 'page narrow' });
  const app = appOf(id);
  if (!app) {
    el.append(h('h1', {}, "That app isn't in the panel"));
    return { el, title: 'Edit', update() {} };
  }

  const changes = new Map();
  const removed = new Set();
  const recipes = new Set();
  const tasks = new Map();
  const commands = [];
  const draft = { name: app.name, kind: app.setup?.kind ?? null, packages: { ...app.packages }, setup: { ...app.setup }, options: app.options ?? {}, edited: true, found: {} };
  const addons = {};
  const needs = setupFields(draft);
  const needsTitle = h('h2', {}, "What it's published with");
  const problem = h('p', { class: 'problem', role: 'alert' });
  const change = (action, name, value) => changes.set(action.id, { ...(changes.get(action.id) ?? { id: action.id }), [name]: value });

  const used = () => new Set([...app.actions.filter((a) => a.recipe && !removed.has(a.id)).map((a) => a.recipe), ...recipes]);
  const drawNeeds = () => {
    needs.update(used());
    needsTitle.hidden = !used().size;
  };

  const row = (action) => {
    const reach = h('div', { class: 'field' });
    let { group } = action;
    const drawReach = () => swap(reach, !action.recipe && ['release', 'ota'].includes(group) && [h('span', { class: 'label' }, 'Who it reaches'), segmented([{ value: '', label: 'Nobody' }, { value: 'testers', label: 'Testers' }, { value: 'everyone', label: 'Everybody' }], action.audience ?? '', (value) => change(action, 'audience', value || null), 'Who it reaches')]);
    drawReach();
    const item = h(
      'details',
      { class: 'row task' },
      h('summary', {}, h('span', { class: 'main' }, h('span', { class: 'strong' }, action.label), action.recipe ? h('span', { class: 'sub' }, 'Ready-made') : h('code', { class: 'mono' }, raw(action.command))), h('span', { class: 'sub' }, action.hidden ? 'hidden' : GROUPS.find((g) => g.id === action.group).label), icon('down', 'chevron')),
      h(
        'div',
        { class: 'task-fields' },
        field('Name in the panel', input(action.label, (value) => change(action, 'label', value), { maxlength: 60 })),
        field('Section', h('select', { onchange: (event) => {
          group = event.target.value;
          change(action, 'group', group);
          drawReach();
        } }, GROUPS.map((g) => h('option', { value: g.id, selected: g.id === action.group }, g.label)))),
        reach,
        field('Description', input(action.description, (value) => change(action, 'description', value || null)), { wide: true, optional: true }),
        h('div', { class: 'buttons wide' },
          button(action.hidden ? 'Show' : 'Hide', { kind: 'ghost', small: true, onclick: (event) => {
            const hidden = !(changes.get(action.id)?.hidden ?? action.hidden);
            change(action, 'hidden', hidden);
            write(event.currentTarget, hidden ? 'Show' : 'Hide');
          } }),
          button('Remove', { kind: 'stop', small: true, onclick: () => {
            removed.add(action.id);
            item.remove();
            drawNeeds();
          } })),
      ),
    );
    return item;
  };

  const more = h('div', { class: 'section' });
  const findMore = button('Add more actions', { icon: 'plus', kind: 'ghost', onclick: async () => {
    if (!S.agent.online) return toast('Your Mac is offline');
    try {
      const { project } = await busy(findMore, 'Looking at the project', () => api.post('/api/projects/inspect', { folder: app.folder }));
      Object.assign(draft, { kind: draft.kind ?? project.kind, options: project.options ?? {}, found: project.setup ?? {} });
      draft.packages = { ...project.packages, ...Object.fromEntries(Object.entries(draft.packages).filter(([, value]) => value)) };
      draft.setup.signing ??= project.setup?.signing ?? null;
      const known = app.actions.map((a) => a.command);
      const ready = recipePicker(project.platforms, recipes, drawNeeds, { except: app.actions.map((a) => a.recipe).filter(Boolean) });
      const lanes = taskPicker((project.tasks ?? []).filter((t) => !known.some((command) => command === t.command || command.startsWith(`${t.command} `))), tasks);
      swap(more, ready && [h('h2', {}, 'Ready to use'), ready], lanes && [h('h2', {}, 'From the project'), lanes], h('h2', {}, 'A command of your own'), commandList(commands));
      drawNeeds();
    } catch (error) {
      toast(error.message);
    }
  } });
  more.append(findMore);

  const save = button('Save', { kind: 'primary', onclick: async () => {
    problem.textContent = '';
    try {
      const body = { name: draft.name, packages: draft.packages, setup: needs.value, actions: [...changes.values()].filter((a) => !removed.has(a.id)), remove: [...removed], recipes: [...recipes], tasks: [...tasks.values()], commands, addons };
      await busy(save, commands.length ? 'Confirm it on your Mac' : 'Saving', () => api.patch(`/api/apps/${id}`, body));
      toast('Saved');
      location.hash = `#/app/${id}`;
    } catch (error) {
      write(problem, error.message);
    }
  } });

  const askToRemove = () => {
    const dialog = openDialog(
      h('div', { class: 'ask' }, h('header', {}, appIcon(app, 52), h('div', {}, h('h2', {}, `Remove ${app.name} from the panel?`), h('p', { class: 'sub' }, 'Its folder is not touched and its history stays. You can add it again whenever you want.'))),
        h('div', { class: 'buttons' }, button('Cancel', { kind: 'ghost', onclick: () => dialog.close() }), button('Remove from the panel', { kind: 'danger', onclick: async () => {
          try {
            await api.delete(`/api/apps/${id}`);
            dialog.close();
            location.hash = '#/';
          } catch (error) {
            dialog.close();
            toast(error.message);
          }
        } }))),
    );
  };

  drawNeeds();
  el.append(
    h('header', { class: 'page-head' }, appIcon(app, 48), h('div', { class: 'title' }, h('h1', {}, `Edit ${app.name}`), h('p', { class: 'sub' }, raw(app.folder)))),
    h('div', { class: 'section steps' },
      h('div', { class: 'card form' }, field('Name', input(app.name, (value) => (draft.name = value), { maxlength: 40 }))),
      needsTitle,
      needs.el,
      h('h2', {}, 'Actions'),
      app.actions.length ? h('div', { class: 'card list tasks' }, app.actions.map(row)) : h('p', { class: 'card empty' }, 'It has none yet.'),
      more,
      app.addons.length > 0 && [
        h('h2', {}, 'Build faster'),
        h('div', { class: 'card list' }, app.addons.map(({ id, on, missing }) =>
          h('div', { class: 'row task' }, h('label', { class: 'pick' }, h('input', { type: 'checkbox', checked: on, onchange: (event) => (addons[id] = event.target.checked) }), h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, ADDONS[id].label), missing && h('span', { class: 'tag' }, 'not installed')), h('span', { class: 'sub' }, ADDONS[id].description)))))),
      ],
      problem,
      h('div', { class: 'buttons' }, button('Remove from the panel', { kind: 'stop', class: 'left', onclick: askToRemove }), h('a', { class: 'btn ghost', href: `#/app/${id}` }, 'Cancel'), save)),
  );
  return { el, title: `Edit ${app.name}`, app: id, update() {} };
}
