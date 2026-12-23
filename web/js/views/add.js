// Adding an app: from the projects of the Mac, or by hand. Both ways end in the same form.

import { api } from '../api.js';
import { button, h, icon, swap, toast } from '../dom.js';
import { S } from '../state.js';
import { busy, commandList, field, input, KINDS, recipePicker, setupFields, taskPicker } from './form.js';

/** The project chosen from the list, for the form that opens next. */
let picked = null;

export function addView() {
  const content = h('div', { class: 'section' });
  const byHand = button('Crear a mano', { icon: 'plus', onclick: () => {
    picked = null;
    location.hash = '#/new';
  } });
  const el = h('div', { class: 'page narrow' }, h('header', { class: 'page-head' }, h('div', { class: 'title' }, h('h1', {}, 'Agregar app'), h('p', { class: 'sub' }, 'Elige un proyecto de tu Mac, o escribe tú dónde está.')), h('div', { class: 'links' }, byHand)), content);
  let projects = null;

  async function search() {
    const again = h('div', { class: 'buttons' }, button('Buscar otra vez', { onclick: search }));
    if (!S.agent.online) return swap(content, h('p', { class: 'card empty' }, 'Tu Mac no está conectada, y los proyectos están ahí. Ábrela y vuelve a intentarlo.'), again);
    swap(content, h('div', { class: 'card list' }, [1, 2, 3, 4].map(() => h('div', { class: 'row skeleton' }, h('i'), h('span')))));
    try {
      const answer = await api.get('/api/projects');
      projects = answer.projects;
      list(answer.roots);
    } catch (error) {
      swap(content, h('p', { class: 'card empty' }, error.message), again);
    }
  }

  function list(roots) {
    const lanes = (project) => project.tasks.filter((task) => task.kind === 'lane').length;
    // The ones that aren't here yet go first, and among them the ones that already know how to publish.
    const sorted = [...projects].sort((a, b) => Number(Boolean(a.added)) - Number(Boolean(b.added)) || lanes(b) - lanes(a) || b.tasks.length - a.tasks.length);
    swap(
      content,
      sorted.length
        ? h('div', { class: 'card list' }, sorted.map((project) =>
            h('div', { class: 'row' },
              h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, project.name), h('span', { class: 'tag' }, KINDS[project.kind] ?? project.kind)), h('span', { class: 'sub' }, `${project.folder}${lanes(project) ? ` · ${lanes(project)} ${lanes(project) === 1 ? 'lane' : 'lanes'}` : ''}`)),
              project.added ? h('a', { class: 'btn ghost small', href: `#/app/${project.added}` }, 'Ya está') : button('Agregar', { small: true, 'aria-label': `Agregar ${project.name}`, onclick: () => {
                picked = project;
                location.hash = '#/new';
              } }))))
        : h('p', { class: 'card empty' }, 'No encontré ningún proyecto. Puedes crear la app a mano.'),
      h('p', { class: 'sub' }, `Busco dentro de ${roots.join(' y ')}. Se cambia en «projects», en ~/.fastlane-gui/config.json de tu Mac.`),
    );
  }

  search();
  return { el, title: 'Agregar app', update(change) {
    if (change.type === 'agent' && S.agent.online && !projects) search();
  } };
}

export function newView() {
  const form = h('div', { class: 'section steps' });
  const head = h('div', { class: 'title' });
  const el = h('div', { class: 'page narrow' }, h('header', { class: 'page-head' }, head), form);

  function askFolder(value = '') {
    let folder = value;
    const problem = h('p', { class: 'problem', role: 'alert' });
    const next = h('button', { type: 'submit', class: 'btn primary' }, 'Seguir');
    swap(head, h('h1', {}, 'Crear a mano'), h('p', { class: 'sub' }, 'Empieza por la carpeta: de ahí salen el tipo de proyecto, sus identificadores y su versión.'));
    swap(form, h('form', { class: 'card form', onsubmit: async (event) => {
      event.preventDefault();
      problem.textContent = '';
      if (!S.agent.online) return (problem.textContent = 'Tu Mac no está conectada');
      try {
        const { project } = await busy(next, 'Mirando la carpeta', () => api.post('/api/projects/inspect', { folder }));
        if (project.added) {
          toast('Esa app ya está en el panel');
          location.hash = `#/app/${project.added}`;
        } else fill(project);
      } catch (error) {
        problem.textContent = error.message;
      }
    } }, field('Carpeta de la app en tu Mac', input(folder, (text) => (folder = text), { required: true, placeholder: '~/dev/mi-app' }), { help: 'Si no está entre los proyectos que encuentra el panel, tu Mac te va a preguntar si la permites.' }), problem, h('div', { class: 'buttons' }, h('a', { class: 'btn ghost', href: '#/add' }, 'Cancelar'), next)));
    form.querySelector('input').focus();
  }

  function fill(project) {
    const app = { name: project.name, kind: project.kind, packages: { ...project.packages }, setup: { signing: project.setup?.signing ?? null }, schemes: project.setup?.schemes ?? [], found: project.setup ?? {} };
    const recipes = new Set();
    const tasks = new Map();
    const commands = [];
    const needs = setupFields(app);
    const problem = h('p', { class: 'problem', role: 'alert' });
    const save = button('Crear app', { kind: 'primary', onclick: async () => {
      problem.textContent = '';
      try {
        const body = { folder: project.folder, name: app.name, packages: app.packages, recipes: [...recipes], setup: needs.value, tasks: [...tasks.values()], commands };
        const { id } = await busy(save, commands.length ? 'Confírmalo en tu Mac' : 'Creando', () => api.post('/api/apps', body));
        toast(`${app.name} ya está en el panel`);
        location.hash = `#/app/${id}`;
      } catch (error) {
        problem.textContent = error.message;
      }
    } });
    const lanes = taskPicker(project.tasks ?? [], tasks);
    const ready = recipePicker(project.kind, recipes, () => {
      needs.update(recipes);
      needsTitle.hidden = !recipes.size;
    });
    const needsTitle = h('h2', { hidden: true }, 'Con qué se publica');
    swap(head, h('h1', {}, app.name), h('p', { class: 'sub' }, [KINDS[project.kind], project.folder].filter(Boolean).join(' · ')));
    swap(
      form,
      h('div', { class: 'card form' }, field('Nombre', input(app.name, (value) => {
        app.name = value;
        head.querySelector('h1').textContent = value || project.name;
      }, { maxlength: 40 }))),
      h('h2', {}, 'Qué quieres hacer con ella'),
      ready ? [h('p', { class: 'sub' }, 'Listo para usar: no hace falta que el proyecto tenga fastlane.'), ready] : h('p', { class: 'card empty' }, 'No reconozco qué tipo de proyecto es, así que no tengo nada listo para él. Puedes escribir tú los comandos.'),
      needsTitle,
      needs.el,
      lanes && [h('h2', {}, 'Lo que el proyecto ya sabe hacer'), h('p', { class: 'sub' }, 'Sus lanes de fastlane y sus scripts.'), lanes],
      h('h2', {}, 'Algo más'),
      commandList(commands),
      problem,
      h('div', { class: 'buttons' }, h('a', { class: 'btn ghost', href: '#/add' }, icon('back'), 'Volver'), save),
    );
    scrollTo(0, 0);
  }

  if (picked) fill(picked);
  else askFolder();
  return { el, title: 'Agregar app', update() {} };
}
