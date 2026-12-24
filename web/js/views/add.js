// Adding an app: pick its folder, and the rest comes from there. What is found gets shown, and only what is missing is
// asked. Whoever has nothing connected leaves here with something that works at the first try, and knows what comes next.

import { RECIPES } from '../../shared/recipes.mjs';
import { suggested } from '../../shared/tasks.mjs';
import { api } from '../api.js';
import { button, h, icon, raw, swap, toast, write } from '../dom.js';
import { hasWindow } from '../here.js';
import { appIcon } from '../parts.js';
import { S } from '../state.js';
import { TO_TESTERS } from './connect.js';
import { busy, commandList, field, foundCard, input, KINDS, recipePicker, taskPicker } from './form.js';
import { needRows, twoWays } from './needs.js';

const linkTo = (folder) => `#/new/${encodeURIComponent(folder)}`;
/** The folder that somebody picked here. One that comes in the address, from a link of who knows where, is asked first. */
let picked = null;
const goTo = (folder) => {
  picked = folder;
  location.hash = linkTo(folder);
};
const WHAT_FIRST = 'What do you want first?';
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
    h('header', { class: 'page-head' }, h('div', { class: 'title' }, h('h1', {}, 'Add an app'), h('p', { class: 'sub' }, 'Pick its project: everything else is read from its folder.')), h('div', { class: 'links' }, hasWindow() && choose)),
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
      folder: project.folder, kind: project.kind,
      setup: { signing: project.setup?.signing ?? null }, found: { ...project.setup, google: here.google, apple: here.apple, team: here.team, appleKeys: here.appleKeys },
    };
    title = app.name;
    // A key to sign can be made right here. An account of a store takes a while, and has its own steps.
    const has = new Set(['signing', here.google && 'google', here.apple && 'apple']);
    const first = suggested(project, has);
    /** Where it can go: the stores with an account already, and the ones that still need theirs. */
    const stores = app.platforms.map((platform) => ({ ...TO_TESTERS[platform], ready: has.has({ android: 'google', ios: 'apple' }[platform]) }));
    const [connected, pending] = [stores.filter((one) => one.ready), stores.filter((one) => !one.ready)];
    const files = first.recipes.filter((id) => !stores.some((one) => one.with.includes(id)));
    let goal = connected.length ? 'testers' : 'file';
    // The ones that it starts with go first. The rest is there for whoever wants it.
    const mine = first.tasks.length > 0 && !first.recipes.length;
    const recognized = app.platforms.length > 0;
    const recipes = new Set(first.recipes);
    const tasks = new Map(first.tasks.map((choice) => [choice.task, choice]));
    const commands = [];
    const problem = h('p', { class: 'problem', role: 'alert' });
    const save = button(`Add ${app.name}`, { kind: 'primary', onclick: async () => {
      problem.textContent = '';
      if (needs.way === 'ask') {
        const question = needs.show('signing');
        question.scrollIntoView({ block: 'center' });
        question.querySelector('input').focus({ preventScroll: true });
        return toast('Say first whether it is on Google Play already: the key that signs it depends on that.');
      }
      // Where it takes afterwards is what was on the screen: with its key already made, it would be another place.
      const { to = '' } = next() ?? {};
      try {
        const missing = await busy(save, commands.length ? 'Confirm it on your Mac' : 'Adding it', makeKey);
        const wanted = { folder: project.folder, name: app.name, packages: app.packages, recipes: [...recipes], setup: needs.value, tasks: [...tasks.values()], commands };
        const { id } = await busy(save, commands.length ? 'Confirm it on your Mac' : 'Adding it', () => api.post('/api/apps', wanted));
        toast(missing ?? `${app.name} is in the panel now`);
        location.replace(`#/app/${id}${to}`);
      } catch (error) {
        write(problem, error.message);
      }
    } });
    /** An app that isn't on Google Play gets its key with everything else. Without Java it can wait: its page says so. */
    async function makeKey() {
      if (needs.way !== 'new') return null;
      try {
        app.setup.signing = (await api.post('/api/signing', { name: app.name, android: app.packages.android })).path;
        return null;
      } catch (error) {
        return `${app.name} is in the panel now, without its key: ${error.message}`;
      }
    }

    const needs = needRows(app, () => drawNext(), { onDraw: () => drawNext(), later: 'After adding the app come the steps to connect it, one by one.' });
    const needsSection = h('div', { class: 'section steps' }, h('h2', {}, "What it's published with"), needs.el);
    const drawNeeds = () => {
      needs.update(recipes);
      needsSection.hidden = needs.empty;
    };

    const names = (list) => (list.length > 1 ? 'Google Play and TestFlight' : list[0].name);
    /** What comes after adding it, said before: { text, to }. `to` is where its page opens, when it isn't the first tab. */
    function next() {
      if (mine || !recipes.size) return null;
      if (needs.way === 'same') return { text: 'Without its key it can be added, but not built: its page asks you for it.', to: '/configure/signing' };
      if (goal === 'testers' && pending.length && !connected.length) return { text: `Then come the steps to connect ${names(pending)}. Meanwhile you can already build its file.`, to: `/configure/${pending.length > 1 ? 'stores' : pending[0].recipe}` };
      if (goal === 'testers' && recipes.has('google-play') && needs.way === 'new') return { text: 'Then comes its first version, which Google Play only takes by hand. The steps are in its page.', to: '/configure/first' };
      if (goal === 'testers') return { text: 'Then you press “Publish” in its page.' };
      return { text: 'Then you press “Build” in its page. The first time takes longer, and at the end the file is there.' };
    }
    const after = h('p', { class: 'sub after' });
    const drawNext = () => {
      after.hidden = !next();
      write(after, next()?.text ?? '');
    };

    const lanes = taskPicker(project.tasks ?? [], tasks);
    const ready = h('div', { class: 'section' });
    // What goes after testers can wait until there is something to try: it is in “Add more actions”.
    const later = Object.keys(RECIPES).filter((id) => RECIPES[id].later);
    const drawReady = () => swap(ready, recipePicker(app.platforms, recipes, drawNeeds, { except: later }));

    /** The first thing to know: a file works right away, and a store takes an account. */
    const goals = h('div', { class: 'card form' });
    function drawGoals() {
      const [android, ios] = ['android', 'ios'].map((platform) => app.platforms.includes(platform));
      const file = android
        ? { label: 'A file, to try it on a phone', about: ios ? 'An APK for Android, and the app for the simulator of iPhone. It takes no account in any store.' : 'An APK signed with your key: you install it, or send it to whoever you want. It takes no account in any store.' }
        : has.has('apple') ? { label: 'A file, to try it on an iPhone', about: 'An IPA signed with your team, for the devices that you registered.' }
        : { label: 'The app, to try it in the simulator', about: 'It opens in the simulator of iPhone of your Mac, and takes no account. For a real iPhone, Apple asks for a paid one.' };
      const testers = {
        label: 'A version for your testers', about: connected.length
          ? `They get it from ${names(connected)}, with the account that is already connected.`
          : `They get it from ${names(pending)}, on their own phones. It takes an account there: the steps to connect it come after adding the app.`,
      };
      swap(goals, twoWays('goal', h('span', { class: 'sr' }, WHAT_FIRST), [{ value: 'file', ...file }, { value: 'testers', ...testers }], goal, (value) => {
        goal = value;
        recipes.clear();
        for (const id of [...files, ...(goal === 'testers' ? connected.flatMap((one) => one.with) : [])]) recipes.add(id);
        drawGoals();
        drawReady();
        drawNeeds();
      }));
    }
    drawGoals();
    drawReady();
    drawNeeds();
    const rest = [recognized && [h('h3', {}, 'Ready to use'), ready], !mine && lanes && [h('h3', {}, 'From the project'), lanes], h('h3', {}, 'A command of your own'), commandList(commands)];
    // What its folder says only goes before the rest when something of it is missing.
    const whole = app.platforms.every((platform) => app.packages[platform]);
    const facts = [recognized && whole && h('h2', {}, 'Your project'), foundCard(app, { onName: (name) => write(save, `Add ${name || project.name}`) }), h('p', { class: 'sub' }, whole ? 'All of this comes from its folder: there is nothing to fill in.' : 'The rest comes from its folder.')];

    swap(head, appIcon({ name: project.name, icon: here.icon }, 64), h('div', { class: 'title' }, h('h1', {}, raw(project.name)), h('p', { class: 'sub' }, KINDS[project.kind] ?? 'Unknown kind', raw(` · ${project.folder}`))));
    swap(
      body,
      !whole && facts,
      h('h2', {}, mine || !recognized ? 'What you want to do with it' : WHAT_FIRST),
      mine ? [h('p', { class: 'sub' }, 'It already knows how to publish. The ones chosen are its own lanes: the steps for fastlane that are written in its Fastfile.'), lanes]
        : recognized ? goals : h('p', { class: 'card empty' }, "I don't recognize this kind of project, so there is nothing ready-made for it. You can use its scripts or write the commands yourself."),
      needsSection,
      whole && facts,
      h('details', { class: 'how more-actions', open: !mine && !recognized }, h('summary', {}, mine ? 'Ready-made actions and commands of your own' : 'Choose its actions one by one', icon('down', 'chevron')), rest),
      problem,
      h('div', { class: 'last' }, after, h('div', { class: 'buttons' }, h('a', { class: 'btn ghost', href: '#/add' }, 'Choose another'), save)),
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
