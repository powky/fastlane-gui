// Adding an app: pick its folder, and the rest comes from there. What is found gets shown, and only what is missing is
// asked.

import { RECIPES } from '../../shared/recipes.mjs';
import { suggested } from '../../shared/tasks.mjs';
import { api } from '../api.js';
import { button, h, icon, raw, swap, toast, write } from '../dom.js';
import { appIcon } from '../parts.js';
import { S } from '../state.js';
import { busy, commandList, field, foundCard, input, KINDS, recipePicker, taskPicker } from './form.js';
import { needRows } from './needs.js';

const linkTo = (folder) => `#/new/${encodeURIComponent(folder)}`;
/** The folder that somebody picked here. One that comes in the address, from a link of who knows where, is asked first. */
let picked = null;
const goTo = (folder) => {
  picked = folder;
  location.hash = linkTo(folder);
};
/** Whether this browser is on the Mac that builds: only there somebody sees the window to choose a folder. */
const isHere = () => S.agent.platform !== 'linux' && /^(.+\.)?localhost$|^127\.0\.0\.1$/.test(location.hostname);
const loading = (rows) => h('div', { class: 'card list' }, Array.from({ length: rows }, () => h('div', { class: 'row skeleton' }, h('i'), h('span'))));

export function addView() {
  const content = h('div', { class: 'section' });
  const choose = button('Choose a folder…', { icon: 'finder', onclick: async () => {
    if (!S.agent.online) return toast('Your Mac is offline');
    try {
      const { folder } = await busy(choose, 'Choose it on your Mac', () => api.post('/api/projects/choose'));
      if (folder) goTo(folder);
    } catch (error) {
      toast(error.message);
    }
  } });
  const el = h('div', { class: 'page narrow' },
    h('header', { class: 'page-head' }, h('div', { class: 'title' }, h('h1', {}, 'Add an app'), h('p', { class: 'sub' }, 'Pick its project: everything else is read from its folder.')), h('div', { class: 'links' }, isHere() && choose)),
    content);
  let projects = null;

  async function search() {
    const again = h('div', { class: 'buttons' }, button('Search again', { onclick: search }));
    if (!S.agent.online) return swap(content, h('p', { class: 'card empty' }, 'Your Mac is offline, and the projects are there. Wake it up and try again.'), again);
    swap(content, loading(5));
    try {
      const answer = await api.get('/api/projects');
      projects = answer.projects;
      list(answer.roots);
    } catch (error) {
      swap(content, h('p', { class: 'card empty' }, error.message), again);
    }
  }

  const row = (project) => h('a', { class: 'row app', href: project.added ? `#/app/${project.added}` : linkTo(project.folder), onclick: () => (picked = project.folder), data: { key: project.folder } },
    appIcon({ name: project.name, icon: project.picture }, 40),
    h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, raw(project.name)), h('span', { class: 'tag' }, KINDS[project.kind] ?? project.kind)), h('span', { class: 'sub' }, raw(project.folder))),
    project.added && h('span', { class: 'sub' }, 'Added'),
    icon('next', 'chevron'));

  function list(roots) {
    const [fresh, added] = [projects.filter((project) => !project.added), projects.filter((project) => project.added)];
    const elsewhere = h('form', { class: 'elsewhere', onsubmit: (event) => {
      event.preventDefault();
      const folder = event.target.querySelector('input').value.trim();
      if (folder) goTo(folder);
    } }, field('Folder of the app on your Mac', input('', () => {}, { required: true, placeholder: '~/dev/my-app' })), h('button', { type: 'submit', class: 'btn' }, 'Continue'));
    swap(
      content,
      fresh.length ? h('div', { class: 'card list' }, fresh.map(row)) : h('p', { class: 'card empty' }, projects.length ? 'All the projects that I found are already in the panel.' : 'I found no projects. Say where yours is.'),
      added.length > 0 && h('details', { class: 'how' }, h('summary', {}, `Already in the panel: ${added.length}`, icon('down', 'chevron')), h('div', { class: 'card list' }, added.map(row))),
      h('details', { class: 'how', open: !projects.length }, h('summary', {}, 'Is it somewhere else?', icon('down', 'chevron')), elsewhere, h('p', { class: 'sub' }, `I looked in ${roots.join(', ')}. To always look in another place too, on your Mac: fastlane-gui projects add <folder>`)),
    );
  }

  search();
  return { el, title: 'Add an app', update(change) {
    if (change.type === 'agent' && S.agent.online && !projects) search();
  } };
}

export function newView([encoded]) {
  let folder = '';
  try {
    folder = decodeURIComponent(encoded);
  } catch {
    /* somebody touched the address: below it says that there is no such folder */
  }
  const head = h('header', { class: 'page-head' });
  const body = h('div', { class: 'section steps' });
  const el = h('div', { class: 'page narrow' }, head, body);
  let title = 'Add an app';

  async function look() {
    const name = folder.split('/').at(-1);
    swap(head, appIcon({ name: name || '?' }, 64), h('div', { class: 'title' }, h('h1', {}, raw(name)), h('p', { class: 'sub' }, icon('spinner', 'spin'), 'Reading its folder')));
    swap(body, loading(4));
    try {
      if (!S.agent.online) throw new Error('Your Mac is offline, and the projects are there. Wake it up and try again.');
      const { project } = await api.post('/api/projects/inspect', { folder });
      if (!el.isConnected) return;
      if (!project.added) return fill(project);
      toast('That app is already in the panel');
      location.replace(`#/app/${project.added}`);
    } catch (error) {
      swap(head, h('div', { class: 'title' }, h('h1', {}, 'Add an app'), h('p', { class: 'sub' }, raw(folder))));
      swap(body, h('p', { class: 'card empty' }, error.message), h('div', { class: 'buttons' }, h('a', { class: 'btn ghost', href: '#/add' }, 'Choose another'), button('Try again', { onclick: look })));
    }
  }

  function fill(project) {
    const here = project.preview ?? {};
    const app = {
      name: project.name, platforms: project.platforms ?? [], packages: { ...project.packages }, version: here.version, git: here.git, options: project.options ?? {},
      setup: { signing: project.setup?.signing ?? null }, found: { ...project.setup, google: here.google, apple: here.apple, team: here.team, appleKeys: here.appleKeys },
    };
    title = app.name;
    // A key to sign can be made right here. An account of a store can't.
    const first = suggested(project, new Set(['signing', here.google && 'google', here.apple && 'apple']));
    const recipes = new Set(first.recipes);
    const tasks = new Map(first.tasks.map((choice) => [choice.task, choice]));
    const commands = [];
    const problem = h('p', { class: 'problem', role: 'alert' });
    const save = button(`Add ${app.name}`, { kind: 'primary', onclick: async () => {
      problem.textContent = '';
      try {
        const wanted = { folder: project.folder, name: app.name, packages: app.packages, recipes: [...recipes], setup: needs.value, tasks: [...tasks.values()], commands };
        const { id } = await busy(save, commands.length ? 'Confirm it on your Mac' : 'Adding it', () => api.post('/api/apps', wanted));
        toast(`${app.name} is in the panel now`);
        location.replace(`#/app/${id}`);
      } catch (error) {
        write(problem, error.message);
      }
    } });

    const needs = needRows(app);
    const needsSection = h('div', { class: 'section steps' }, h('h2', {}, "What it's published with"), needs.el);
    const drawNeeds = () => {
      needs.update(recipes);
      needsSection.hidden = needs.empty;
    };
    const lanes = taskPicker(project.tasks ?? [], tasks);
    // What goes after testers can wait until there is something to try: it is in “Add more actions”.
    const ready = recipePicker(app.platforms, recipes, drawNeeds, { except: Object.keys(RECIPES).filter((id) => RECIPES[id].later) });
    // The ones that it starts with go first. The rest is there for whoever wants it.
    const mine = first.tasks.length > 0 && !first.recipes.length;
    const rest = [mine ? ready : lanes, commandList(commands)];
    drawNeeds();

    swap(head, appIcon({ name: project.name, icon: here.icon }, 64), h('div', { class: 'title' }, h('h1', {}, raw(project.name)), h('p', { class: 'sub' }, KINDS[project.kind] ?? 'Unknown kind', raw(` · ${project.folder}`))));
    swap(
      body,
      foundCard(app, { onName: (name) => write(save, `Add ${name || project.name}`) }),
      h('p', { class: 'sub' }, 'All of this comes from its folder: there is nothing to fill in.'),
      h('h2', {}, 'What you want to do with it'),
      mine ? [h('p', { class: 'sub' }, 'It already knows how to publish, so its own lanes are the ones chosen.'), lanes]
        : ready ?? h('p', { class: 'card empty' }, "I don't recognize this kind of project, so there is nothing ready-made for it. You can use its scripts or write the commands yourself."),
      needsSection,
      h('details', { class: 'how more-actions', open: !mine && !ready }, h('summary', {}, mine ? 'Ready-made actions and commands of your own' : lanes ? 'Its own lanes and scripts, and commands of yours' : 'Commands of your own', icon('down', 'chevron')), rest),
      problem,
      h('div', { class: 'buttons' }, h('a', { class: 'btn ghost', href: '#/add' }, 'Choose another'), save),
    );
    scrollTo(0, 0);
  }

  if (folder && folder === picked) look();
  else {
    swap(head, h('div', { class: 'title' }, h('h1', {}, 'Add an app')));
    swap(body, h('div', { class: 'card form' }, h('p', {}, 'Do you want to add the app of this folder? Its files are read to fill it in, and nothing of it runs.'), h('code', { class: 'mono' }, raw(folder)), h('div', { class: 'buttons' }, h('a', { class: 'btn ghost', href: '#/add' }, 'Choose another folder'), button('Read the folder', { kind: 'primary', onclick: look }))));
  }
  return {
    el,
    get title() {
      return title;
    },
    update() {},
  };
}
