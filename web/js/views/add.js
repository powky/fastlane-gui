// Adding an app: from the projects of the Mac, or by hand. Both ways end in the same form.

import { api } from '../api.js';
import { button, h, icon, raw, swap, toast, write } from '../dom.js';
import { S } from '../state.js';
import { busy, commandList, field, input, KINDS, recipePicker, setupFields, taskPicker } from './form.js';

/** The project chosen from the list, for the form that opens next. */
let picked = null;

export function addView() {
  const content = h('div', { class: 'section' });
  const byHand = button('Create by hand', { icon: 'plus', onclick: () => {
    picked = null;
    location.hash = '#/new';
  } });
  const el = h('div', { class: 'page narrow' }, h('header', { class: 'page-head' }, h('div', { class: 'title' }, h('h1', {}, 'Add an app'), h('p', { class: 'sub' }, 'Pick a project from your Mac, or type where it is.')), h('div', { class: 'links' }, byHand)), content);
  let projects = null;

  async function search() {
    const again = h('div', { class: 'buttons' }, button('Search again', { onclick: search }));
    if (!S.agent.online) return swap(content, h('p', { class: 'card empty' }, 'Your Mac is offline, and the projects are there. Wake it up and try again.'), again);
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
              h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, raw(project.name)), h('span', { class: 'tag' }, KINDS[project.kind] ?? project.kind)), h('span', { class: 'sub' }, raw(`${project.folder}${lanes(project) ? ` · ${lanes(project)} ${lanes(project) === 1 ? 'lane' : 'lanes'}` : ''}`))),
              project.added ? h('a', { class: 'btn ghost small', href: `#/app/${project.added}` }, 'Added') : button('Add', { small: true, 'aria-label': `Add ${project.name}`, onclick: () => {
                picked = project;
                location.hash = '#/new';
              } }))))
        : h('p', { class: 'card empty' }, 'No projects found. You can create the app by hand.'),
      h('p', { class: 'sub' }, `Searching in ${roots.join(', ')}. To look somewhere else, on your Mac: fastlane-gui projects add <folder>`),
    );
  }

  search();
  return { el, title: 'Add an app', update(change) {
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
    const next = h('button', { type: 'submit', class: 'btn primary' }, 'Continue');
    swap(head, h('h1', {}, 'Create by hand'), h('p', { class: 'sub' }, 'Start with the folder: the kind of project, its identifiers and its version come from there.'));
    swap(form, h('form', { class: 'card form', onsubmit: async (event) => {
      event.preventDefault();
      problem.textContent = '';
      if (!S.agent.online) return write(problem, 'Your Mac is offline');
      try {
        const { project } = await busy(next, 'Looking at the folder', () => api.post('/api/projects/inspect', { folder }));
        if (project.added) {
          toast('That app is already in the panel');
          location.hash = `#/app/${project.added}`;
        } else fill(project);
      } catch (error) {
        write(problem, error.message);
      }
    } }, field('Folder of the app on your Mac', input(folder, (text) => (folder = text), { required: true, placeholder: '~/dev/my-app' }), { help: "If it isn't one of the projects the panel finds, your Mac will ask you to allow it." }), problem, h('div', { class: 'buttons' }, h('a', { class: 'btn ghost', href: '#/add' }, 'Cancel'), next)));
    form.querySelector('input').focus();
  }

  function fill(project) {
    const app = { name: project.name, kind: project.kind, packages: { ...project.packages }, setup: { signing: project.setup?.signing ?? null }, options: project.options ?? {}, found: project.setup ?? {} };
    const recipes = new Set();
    const tasks = new Map();
    const commands = [];
    const needs = setupFields(app);
    const problem = h('p', { class: 'problem', role: 'alert' });
    const save = button('Create app', { kind: 'primary', onclick: async () => {
      problem.textContent = '';
      try {
        const body = { folder: project.folder, name: app.name, packages: app.packages, recipes: [...recipes], setup: needs.value, tasks: [...tasks.values()], commands };
        const { id } = await busy(save, commands.length ? 'Confirm it on your Mac' : 'Creating', () => api.post('/api/apps', body));
        toast(`${app.name} is in the panel now`);
        location.hash = `#/app/${id}`;
      } catch (error) {
        write(problem, error.message);
      }
    } });
    const lanes = taskPicker(project.tasks ?? [], tasks);
    const ready = recipePicker(project.platforms, recipes, () => {
      needs.update(recipes);
      needsTitle.hidden = !recipes.size;
    });
    const needsTitle = h('h2', { hidden: true }, "What it's published with");
    swap(head, h('h1', {}, raw(app.name)), h('p', { class: 'sub' }, KINDS[project.kind], ` · ${project.folder}`));
    swap(
      form,
      h('div', { class: 'card form' }, field('Name', input(app.name, (value) => {
        app.name = value;
        head.querySelector('h1').textContent = value || project.name;
      }, { maxlength: 40 }))),
      h('h2', {}, 'What you want to do with it'),
      ready ? [h('p', { class: 'sub' }, "Ready to use: the project doesn't need to have fastlane."), ready] : h('p', { class: 'card empty' }, "I don't recognize this kind of project, so there is nothing ready-made for it. You can write the commands yourself."),
      needsTitle,
      needs.el,
      lanes && [h('h2', {}, 'What the project already knows how to do'), h('p', { class: 'sub' }, 'Its fastlane lanes and its scripts.'), lanes],
      h('h2', {}, 'Anything else'),
      commandList(commands),
      problem,
      h('div', { class: 'buttons' }, h('a', { class: 'btn ghost', href: '#/add' }, icon('back'), 'Back'), save),
    );
    scrollTo(0, 0);
  }

  if (picked) fill(picked);
  else askFolder();
  return { el, title: 'Add an app', update() {} };
}
