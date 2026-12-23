// Changing an app: its name, what it publishes with, its actions, or taking it out of the panel.

import { GROUPS } from '../../shared/definition.mjs';
import { api } from '../api.js';
import { button, h, icon, swap, toast } from '../dom.js';
import { appIcon, openDialog, segmented } from '../parts.js';
import { appOf, S } from '../state.js';
import { busy, commandList, field, input, recipePicker, setupFields, taskPicker } from './form.js';

export function editView([id]) {
  const el = h('div', { class: 'page narrow' });
  const app = appOf(id);
  if (!app) {
    el.append(h('h1', {}, 'Esa app no está en el panel'));
    return { el, title: 'Editar', update() {} };
  }

  const changes = new Map();
  const removed = new Set();
  const recipes = new Set();
  const tasks = new Map();
  const commands = [];
  const draft = { name: app.name, kind: app.setup?.kind ?? null, packages: { ...app.packages }, setup: { ...app.setup }, schemes: [], found: {} };
  const needs = setupFields(draft);
  const needsTitle = h('h2', {}, 'Con qué se publica');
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
    const drawReach = () => swap(reach, !action.recipe && ['release', 'ota'].includes(group) && [h('span', { class: 'label' }, 'A quién llega'), segmented([{ value: '', label: 'Nadie' }, { value: 'testers', label: 'Testers' }, { value: 'everyone', label: 'Todos' }], action.audience ?? '', (value) => change(action, 'audience', value || null), 'A quién llega')]);
    drawReach();
    const item = h(
      'details',
      { class: 'row task' },
      h('summary', {}, h('span', { class: 'main' }, h('span', { class: 'strong' }, action.label), action.recipe ? h('span', { class: 'sub' }, 'Lista para usar') : h('code', { class: 'mono' }, action.command)), h('span', { class: 'sub' }, action.hidden ? 'escondida' : GROUPS.find((g) => g.id === action.group).label), icon('down', 'chevron')),
      h(
        'div',
        { class: 'task-fields' },
        field('Nombre en el panel', input(action.label, (value) => change(action, 'label', value), { maxlength: 60 })),
        field('Sección', h('select', { onchange: (event) => {
          group = event.target.value;
          change(action, 'group', group);
          drawReach();
        } }, GROUPS.map((g) => h('option', { value: g.id, selected: g.id === action.group }, g.label)))),
        reach,
        field('Descripción', input(action.description, (value) => change(action, 'description', value || null)), { wide: true, optional: true }),
        h('div', { class: 'buttons wide' },
          button(action.hidden ? 'Mostrar' : 'Esconder', { kind: 'ghost', small: true, onclick: (event) => {
            const hidden = !(changes.get(action.id)?.hidden ?? action.hidden);
            change(action, 'hidden', hidden);
            event.currentTarget.textContent = hidden ? 'Mostrar' : 'Esconder';
          } }),
          button('Quitar', { kind: 'stop', small: true, onclick: () => {
            removed.add(action.id);
            item.remove();
            drawNeeds();
          } })),
      ),
    );
    return item;
  };

  const more = h('div', { class: 'section' });
  const findMore = button('Agregar más acciones', { icon: 'plus', kind: 'ghost', onclick: async () => {
    if (!S.agent.online) return toast('Tu Mac no está conectada');
    try {
      const { project } = await busy(findMore, 'Mirando el proyecto', () => api.post('/api/projects/inspect', { folder: app.folder }));
      Object.assign(draft, { kind: draft.kind ?? project.kind, schemes: project.setup?.schemes ?? [], found: project.setup ?? {} });
      draft.packages = { ...project.packages, ...Object.fromEntries(Object.entries(draft.packages).filter(([, value]) => value)) };
      draft.setup.signing ??= project.setup?.signing ?? null;
      const known = app.actions.map((a) => a.command);
      const ready = recipePicker(project.kind, recipes, drawNeeds, { except: app.actions.map((a) => a.recipe).filter(Boolean) });
      const lanes = taskPicker((project.tasks ?? []).filter((t) => !known.some((command) => command === t.command || command.startsWith(`${t.command} `))), tasks);
      swap(more, ready && [h('h2', {}, 'Listo para usar'), ready], lanes && [h('h2', {}, 'Del proyecto'), lanes], h('h2', {}, 'Un comando tuyo'), commandList(commands));
      drawNeeds();
    } catch (error) {
      toast(error.message);
    }
  } });
  more.append(findMore);

  const save = button('Guardar', { kind: 'primary', onclick: async () => {
    problem.textContent = '';
    try {
      const body = { name: draft.name, packages: draft.packages, setup: needs.value, actions: [...changes.values()].filter((a) => !removed.has(a.id)), remove: [...removed], recipes: [...recipes], tasks: [...tasks.values()], commands };
      await busy(save, commands.length ? 'Confírmalo en tu Mac' : 'Guardando', () => api.patch(`/api/apps/${id}`, body));
      toast('Guardado');
      location.hash = `#/app/${id}`;
    } catch (error) {
      problem.textContent = error.message;
    }
  } });

  const askToRemove = () => {
    const dialog = openDialog(
      h('div', { class: 'ask' }, h('header', {}, appIcon(app, 52), h('div', {}, h('h2', {}, `¿Quitar ${app.name} del panel?`), h('p', { class: 'sub' }, 'Su carpeta no se toca y su historial se queda. Puedes agregarla otra vez cuando quieras.'))),
        h('div', { class: 'buttons' }, button('Cancelar', { kind: 'ghost', onclick: () => dialog.close() }), button('Quitar del panel', { kind: 'danger', onclick: async () => {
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
    h('header', { class: 'page-head' }, appIcon(app, 48), h('div', { class: 'title' }, h('h1', {}, `Editar ${app.name}`), h('p', { class: 'sub' }, app.folder))),
    h('div', { class: 'section steps' },
      h('div', { class: 'card form' }, field('Nombre', input(app.name, (value) => (draft.name = value), { maxlength: 40 }))),
      needsTitle,
      needs.el,
      h('h2', {}, 'Acciones'),
      app.actions.length ? h('div', { class: 'card list tasks' }, app.actions.map(row)) : h('p', { class: 'card empty' }, 'Todavía no tiene ninguna.'),
      more,
      problem,
      h('div', { class: 'buttons' }, button('Quitar del panel', { kind: 'stop', class: 'left', onclick: askToRemove }), h('a', { class: 'btn ghost', href: `#/app/${id}` }, 'Cancelar'), save)),
  );
  return { el, title: `Editar ${app.name}`, app: id, update() {} };
}
