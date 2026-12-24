// What adding and configuring an app share: what its folder says of it, the ready-made actions, what they need (accounts,
// signing), the lanes of the project and the commands written by hand.

import { GROUPS } from '../../shared/definition.mjs';
import { KINDS, NEEDS, RECIPES, recipesFor } from '../../shared/recipes.mjs';
import { choiceOf, REACH } from '../../shared/tasks.mjs';
import { api } from '../api.js';
import { button, copyText, h, icon, swap, toast, raw, write } from '../dom.js';
import { platformTag, segmented } from '../parts.js';
import { S } from '../state.js';

export const field = (label, control, { help = null, wide = false, optional = false } = {}) =>
  h('label', { class: `field ${wide ? 'wide' : ''}` }, h('span', { class: 'label' }, label, optional && h('span', { class: 'optional' }, ' optional')), control, help && h('small', {}, help));

export const input = (value, onInput, props = {}) => h('input', { type: 'text', maxlength: 300, value: value ?? '', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', oninput: (event) => onInput(event.target.value.trim()), ...props });

const select = (options, value, onChange) => h('select', { onchange: (event) => onChange(event.target.value) }, options.map(([id, label]) => h('option', { value: id, selected: id === value }, label)));

/** A button that waits for something, maybe for a yes on the Mac, and says so meanwhile. */
export async function busy(control, text, work) {
  const before = [...control.childNodes];
  control.disabled = true;
  swap(control, icon('spinner', 'spin'), text);
  try {
    return await work();
  } finally {
    control.disabled = false;
    control.replaceChildren(...before);
  }
}

function howTo(need) {
  const { steps, link } = NEEDS[need];
  return h('details', { class: 'how' }, h('summary', {}, 'How to get it', icon('down', 'chevron')), h('ol', {}, steps.map((step) => h('li', {}, step))), link && h('a', { class: 'btn ghost small', href: link.url, target: '_blank', rel: 'noreferrer' }, link.label, icon('link')));
}

/** The address of a service account, which has to be invited in Play Console. */
export const inviteLine = (email) => h('div', { class: 'invite' }, h('span', {}, 'In Play Console, invite'), h('code', { class: 'mono' }, raw(email)), button('Copy', { icon: 'copy', small: true, onclick: () => copyText(email, 'Email copied') }));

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

/** A new store account, right where it is needed. The files stay on the Mac: here you only say where they are. */
export function accountForm(type, onSaved, onCancel, { team = '', keys = [] } = {}) {
  // What the project and the Mac already say doesn't have to be written again.
  const [key] = keys.length === 1 ? keys : [];
  const values = { type, ...(type === 'apple' ? { team, keyId: key?.keyId ?? '', key: key?.path ?? '' } : { key: '' }) };
  const problem = h('p', { class: 'problem', role: 'alert' });
  const set = (name) => (value) => (values[name] = value);
  const save = button('Save account', { kind: 'primary', small: true, onclick: async () => {
    problem.textContent = '';
    try {
      const { id } = await busy(save, 'Checking', () => api.post('/api/accounts', values));
      toast('Account saved');
      onSaved(id);
    } catch (error) {
      write(problem, error.message);
    }
  } });
  return h(
    'div',
    { class: 'inline-form' },
    field('Name', input('', set('name'), { placeholder: type === 'google' ? 'My Play Console' : 'My Apple account', maxlength: 40 }), { help: 'So you can tell it apart: several apps can use it.' }),
    type === 'google'
      ? field('Path of the JSON key on your Mac', input('', set('key'), { placeholder: '~/llaves/play.json' }))
      : [
          field('Team ID', input(values.team, set('team'), { placeholder: 'AB12CD34EF', maxlength: 10 })),
          field('Key ID', input(values.keyId, set('keyId'), { placeholder: '2X9R4HXF34', maxlength: 14 })),
          field('Issuer ID', input('', set('issuerId'), { placeholder: '57246542-96fe-…', maxlength: 36 }), { wide: true }),
          field('Path of the .p8 key on your Mac', input(values.key, set('key'), { placeholder: '~/llaves/AuthKey_2X9R4HXF34.p8' }), { wide: true }),
        ],
    problem,
    h('div', { class: 'buttons wide' }, onCancel && button('Cancel', { kind: 'ghost', small: true, onclick: onCancel }), save),
  );
}

/**
 * What the chosen recipes need: a line for each thing, that says which one it uses or that it is missing, and opens to
 * choose another. `app` is { name, packages, setup, options, found, edited } and changes here.
 */
export function needRows(app, onChange = () => {}, { later: canWait = true } = {}) {
  const el = h('div', { class: 'card list needs' });
  /** The lines that somebody opened or closed. Until they do, the first one with something missing is open. */
  const open = new Map();
  let needs = [];
  let adding = null;
  let guessed = false;
  const lacks = (need) => (need === 'signing' ? !app.setup.signing : !S.accounts.find((one) => one.type === need && one.id === app.setup[need])?.ok);

  const changed = () => {
    draw();
    onChange();
  };

  function row(need, { ready, text }, ...content) {
    return h(
      'details',
      { class: 'row task', open: open.get(need) ?? need === needs.find(lacks) },
      h('summary', { data: { key: `need-${need}` }, onclick: (event) => open.set(need, !event.currentTarget.parentElement.open) }, h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, NEEDS[need].label), !ready && h('span', { class: 'tag wait' }, 'missing')), h('span', { class: 'sub' }, text)), icon('down', 'chevron')),
      h('div', { class: 'need' }, ...content, howTo(need)),
    );
  }
  const later = canWait ? 'You can add it now, or later from “Configure”.' : 'Add it here: every app of yours can use it.';

  function account(need) {
    const options = S.accounts.filter((one) => one.type === need);
    if (!options.some((one) => one.id === app.setup[need])) {
      app.setup[need] = options.find((one) => one.id === app.found?.[need])?.id ?? (options.length === 1 ? options[0].id : null);
      guessed ||= Boolean(app.setup[need]);
    }
    const chosen = options.find((one) => one.id === app.setup[need]);
    const about = need === 'google' ? {} : { team: app.found?.team ?? '', keys: app.found?.appleKeys ?? [] };
    const stop = (id) => {
      if (typeof id === 'string') app.setup[need] = id;
      adding = null;
      changed();
    };
    const text = chosen ? raw([chosen.name, chosen.email ?? chosen.team].filter(Boolean).join(' · ')) : options.length ? 'Choose one of your accounts.' : later;
    return row(need, { ready: chosen?.ok, text },
      adding === need || !options.length
        ? accountForm(need, stop, options.length ? stop : null, about)
        : h('div', { class: 'fields' },
            field('Account', select([...(chosen ? [] : [['', 'Choose one']]), ...options.map((one) => [one.id, one.name]), ['+', 'Another account…']], app.setup[need] ?? '', (value) => {
              if (value === '+') adding = need;
              else app.setup[need] = value || null;
              changed();
            })),
            chosen && !chosen.ok && h('p', { class: 'wait wide' }, `Can't find its file: ${chosen.missing.join(', ')}`),
            chosen?.email && h('div', { class: 'wide' }, inviteLine(chosen.email))),
      // The ones it finds are chosen when building. This is for a project that makes them in a way of its own.
      need === 'apple' && app.edited && !app.options.schemes?.length && field('Xcode scheme', input(app.setup.scheme, (value) => (app.setup.scheme = value || null), { placeholder: app.name, maxlength: 80 }), { optional: true }));
  }

  function signing() {
    const make = button('Create a new key', { icon: 'plus', small: true, onclick: async () => {
      try {
        const { path, created } = await busy(make, 'Creating', () => api.post('/api/signing', { name: app.name, android: app.packages.android }));
        app.setup.signing = path;
        toast(created ? 'Key created. Keep a copy in your password manager.' : 'You already had a key for this package: using that one.');
        changed();
      } catch (error) {
        toast(error.message);
      }
    } });
    return row('signing', { ready: Boolean(app.setup.signing), text: app.setup.signing ? raw(app.setup.signing) : 'Create one here, or say where yours is.' },
      h('div', { class: 'fields' },
        field('key.properties file on your Mac', input(app.setup.signing, (value) => (app.setup.signing = value || null), { placeholder: '~/dev/mi-app/android/key.properties' }), { wide: true, help: app.found?.signing && app.setup.signing === app.found.signing ? 'Found in the project.' : 'If the app is already on Google Play, it has to be the same key as always.' }),
        !app.setup.signing && h('div', { class: 'wide' }, make),
        app.edited && !app.options.flavors?.length && field('Flavor', input(app.setup.flavor, (value) => (app.setup.flavor = value || null), { placeholder: 'production', maxlength: 80 }), { optional: true })));
  }

  function draw() {
    swap(el, needs.includes('google') && account('google'), needs.includes('signing') && signing(), needs.includes('apple') && account('apple'));
  }

  return {
    el,
    /** Shows what these recipes need. */
    update(recipes) {
      needs = Object.keys(NEEDS).filter((need) => [...recipes].some((id) => RECIPES[id]?.needs.includes(need)));
      draw();
    },
    get empty() {
      return !needs.length;
    },
    /** Whether it chose an account by itself, which nobody has saved yet. */
    get guessed() {
      return guessed;
    },
    /** The setup to send: only what applies. What was left empty goes as null, or the old one would stay. */
    get value() {
      return Object.fromEntries(Object.entries(app.setup).filter(([name, value]) => value !== undefined && (!NEEDS[name] || needs.includes(name))));
    },
  };
}

const reachOptions = [{ value: '', label: 'Nobody' }, { value: 'testers', label: 'Testers' }, { value: 'everyone', label: 'Everybody' }];
const REACHES = { testers: 'reaches your testers', everyone: 'reaches everyone' };

/** Where an action goes and who gets it, for the ones that aren't recipes. */
export function placeFields(choice, onChange = () => {}) {
  const reach = h('div', { class: 'field' });
  const drawReach = () => swap(reach, ['release', 'ota'].includes(choice.group) && [h('span', { class: 'label' }, 'Who it reaches'), segmented(reachOptions, choice.audience ?? '', (value) => {
    choice.audience = value || null;
    onChange();
  }, 'Who it reaches')]);
  drawReach();
  return [
    field('Section', select(GROUPS.map(({ id, label }) => [id, label]), choice.group, (value) => {
      choice.group = value;
      choice.audience = REACH[value] ?? null;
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
