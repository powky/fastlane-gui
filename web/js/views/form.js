// What adding and configuring an app share: what its folder says of it, the ready-made actions, the lanes of the project and
// the commands written by hand. What they need to publish (accounts, signing) is in needs.js.

import { GROUPS } from '../../shared/definition.mjs';
import { KINDS, RECIPES, recipesFor } from '../../shared/recipes.mjs';
import { t } from '../../shared/i18n.mjs';
import { choiceOf, reachOf } from '../../shared/tasks.mjs';
import { button, h, icon, swap, raw } from '../dom.js';
import { platformTag, segmented } from '../parts.js';

export const field = (label, control, { help = null, wide = false, optional = false } = {}) =>
  h('label', { class: `field ${wide ? 'wide' : ''}` }, h('span', { class: 'label' }, label, optional && h('span', { class: 'optional' }, ' optional')), control, help && h('small', {}, help));

export const input = (value, onInput, props = {}) => h('input', { type: 'text', maxlength: 300, value: value ?? '', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', oninput: (event) => onInput(event.target.value.trim()), ...props });

export const select = (options, value, onChange) => h('select', { onchange: (event) => onChange(event.target.value) }, options.map(([id, label]) => h('option', { value: id, selected: id === value }, label)));

/** A button that waits for something, maybe for a yes on the Mac, and says so meanwhile. */
export async function busy(control, text, work) {
  const before = [...control.childNodes];
  const focused = control === document.activeElement;
  control.disabled = true;
  swap(control, icon('spinner', 'spin'), text);
  try {
    return await work();
  } finally {
    control.disabled = false;
    control.replaceChildren(...before);
    // A button that is off loses the focus, and whoever goes with the keyboard would start again from the top.
    if (focused && document.activeElement === document.body) control.focus({ preventScroll: true });
  }
}

function check(checked, onChange, ...content) {
  return h('label', { class: 'pick' }, h('input', { type: 'checkbox', checked, onchange: (event) => onChange(event.target.checked) }), h('span', { class: 'main' }, ...content));
}

/** What a folder can have more than one of. */
const SEVERAL = { flavors: 'Flavors', schemes: 'Schemes', profiles: 'Profiles' };

/**
 * What an app is, as its folder says it: facts, and not a form. Only its name can be changed, and only an identifier that
 * couldn't be found is asked. `app` is { name, packages, platforms, version, git, options } and changes here.
 */
export function foundCard(app, { onName = () => {} } = {}) {
  const fact = (label, ...value) => h('div', {}, h('dt', {}, label), h('dd', {}, ...value));
  const name = h('dd', {});
  const showName = () => swap(name, h('span', { class: 'strong' }, raw(app.name)), button('Change', { kind: 'link', small: true, 'aria-label': 'Change the name', onclick: () => {
    swap(name, input(app.name, (value) => {
      app.name = value;
      onName(value);
    }, { maxlength: 40, 'aria-label': 'Name in the panel' }));
    name.querySelector('input').select();
  } }));
  showName();
  const id = (platform, label) => {
    if (!app.platforms.includes(platform)) return null;
    const known = app.packages[platform];
    return fact(label, known ? h('span', { class: 'mono' }, raw(known)) : [input('', (value) => (app.packages[platform] = value || null), { class: 'mono', placeholder: 'com.yourcompany.app', 'aria-label': label }), h('small', {}, "I couldn't find it in the project")]);
  };
  return h(
    'dl',
    { class: 'card found' },
    h('div', {}, h('dt', {}, 'Name'), name),
    fact('Version', app.version ? h('span', { class: 'num' }, raw(app.version)) : h('span', { class: 'sub' }, "The project doesn't say it")),
    id('android', 'Android package'),
    id('ios', 'iOS bundle ID'),
    app.git && fact('Code', h('span', { class: 'line' }, icon('branch'), h('span', { class: 'mono' }, raw(app.git.branch)), app.git.commit && h('span', { class: 'mono sub' }, raw(app.git.commit.slice(0, 7))))),
    !app.git && fact('Code', h('span', { class: 'sub' }, "It isn't in git: without it there are no branches, and nobody can tell what changed")),
    Object.entries(SEVERAL).map(([key, label]) => app.options[key]?.length > 1 && fact(label, raw(app.options[key].join(', ')))),
  );
}

/** The ready-made actions for the platforms of a project. `chosen` is a Set that changes here. */
export function recipePicker(platforms, chosen, onChange, { except = [] } = {}) {
  const ids = recipesFor(platforms ?? []).filter((id) => !except.includes(id));
  if (!ids.length) return null;
  return h('div', { class: 'card list' }, ids.map((id) => {
    const recipe = RECIPES[id];
    return h('div', { class: 'row task' }, check(chosen.has(id), (on) => {
      if (on) chosen.add(id);
      else chosen.delete(id);
      onChange();
    }, h('span', { class: 'line' }, h('span', { class: 'strong' }, recipe.label), platformTag(recipe.platform)), h('span', { class: 'sub' }, recipe.description)));
  }));
}

const reachOptions = [{ value: '', label: 'Nobody' }, { value: 'testers', label: 'Testers' }, { value: 'everyone', label: 'Everybody' }];
const REACHES = { testers: 'reaches your testers', everyone: 'reaches everyone' };

/** Where an action goes and who gets it, for the ones that aren't recipes. */
export function placeFields(choice, onChange = () => {}) {
  const reach = h('div', { class: 'field' });
  const drawReach = () => swap(reach, ['release', 'ota'].includes(choice.group) && [h('span', { class: 'label' }, 'Who it reaches'), segmented(reachOptions, choice.audience ?? '', (value) => {
    choice.audience = value || null;
    onChange();
  }, [t('Who it reaches'), choice.label].filter(Boolean).join(': '))]);
  drawReach();
  return [
    field('Section', select(GROUPS.map(({ id, label }) => [id, label]), choice.group, (value) => {
      choice.group = value;
      choice.audience = reachOf(value, choice.label);
      drawReach();
      onChange();
    })),
    reach,
  ];
}

/** The lanes and scripts a project already has. `chosen` is a Map that changes here, and may come with some. */
export function taskPicker(tasks, chosen, onChange = () => {}) {
  if (!tasks.length) return null;
  const row = (task) => {
    const about = h('div', { class: 'task-about' });
    const fields = h('div', { class: 'task-fields', hidden: true });
    const draw = () => {
      const choice = chosen.get(task.id);
      if (!choice) fields.hidden = true;
      swap(about, choice && [
        h('span', { class: 'sub' }, GROUPS.find(({ id }) => id === choice.group).label, REACHES[choice.audience] && [' · ', REACHES[choice.audience]]),
        button('Change', { kind: 'link', small: true, 'aria-expanded': String(!fields.hidden), 'aria-label': `Change ${task.name}`, onclick: () => {
          fields.hidden = !fields.hidden;
          if (!fields.hidden) swap(fields, field('Name in the panel', input(choice.label, (value) => (choice.label = value), { maxlength: 60, onchange: draw })), placeFields(choice, draw));
          draw();
        }, data: { key: `change-${task.id}` } }),
      ]);
    };
    draw();
    return h('div', { class: 'row task' }, check(chosen.has(task.id), (on) => {
      if (on) chosen.set(task.id, choiceOf(task));
      else chosen.delete(task.id);
      draw();
      onChange();
    }, h('span', { class: 'line' }, h('span', { class: 'strong' }, raw(task.name)), platformTag(task.platform), h('span', { class: 'tag' }, task.kind === 'lane' ? 'lane' : 'script')), task.description && task.kind === 'lane' ? h('span', { class: 'sub' }, raw(task.description)) : h('code', { class: 'mono' }, raw(task.command))), about, fields);
  };
  return h('div', { class: 'card list tasks' }, [...tasks].sort((a, b) => chosen.has(b.id) - chosen.has(a.id) || (a.kind === b.kind ? 0 : a.kind === 'lane' ? -1 : 1)).map(row));
}

/** Commands written by hand. They run on the Mac, so the Mac asks before taking them. */
export function commandList(commands, onChange = () => {}) {
  const list = h('div', { class: 'card list', hidden: true });
  const add = button('Add a command', { icon: 'plus', kind: 'ghost', onclick: () => {
    const choice = { label: '', command: '', group: 'other', audience: null };
    commands.push(choice);
    const row = h('div', { class: 'row task' }, h('div', { class: 'task-fields own' },
      field('Name in the panel', input('', (value) => (choice.label = value), { maxlength: 60, placeholder: 'Upload screenshots' })),
      placeFields(choice),
      field('Command', input('', (value) => (choice.command = value), { maxlength: 400, class: 'mono', placeholder: 'fastlane ios screenshots' }), { wide: true, help: "Runs in the app's folder, without a shell: to use && or |, put it in a script." }),
      h('div', { class: 'buttons wide' }, button('Remove', { kind: 'stop', small: true, onclick: () => {
        commands.splice(commands.indexOf(choice), 1);
        row.remove();
        list.hidden = !commands.length;
        onChange();
      } }))));
    list.append(row);
    list.hidden = false;
    row.querySelector('input').focus();
    onChange();
  } });
  return h('div', { class: 'section' }, list, h('div', { class: 'with-note' }, add, h('small', {}, 'Your Mac will ask you before taking it.')));
}

export { KINDS };
