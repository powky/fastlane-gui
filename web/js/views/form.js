// What creating and editing an app share: the ready-made actions, what they need (accounts, signing), the lanes of the
// project and the commands written by hand.

import { GROUPS } from '../../shared/definition.mjs';
import { KINDS, NEEDS, RECIPES, recipesFor } from '../../shared/recipes.mjs';
import { api } from '../api.js';
import { button, copyText, h, icon, swap, toast } from '../dom.js';
import { platformTag, segmented } from '../parts.js';
import { S } from '../state.js';

export const field = (label, control, { help = null, wide = false, optional = false } = {}) =>
  h('label', { class: `field ${wide ? 'wide' : ''}` }, h('span', { class: 'label' }, label, optional && h('span', { class: 'optional' }, ' opcional')), control, help && h('small', {}, help));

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

export function howTo(need) {
  const { steps, link } = NEEDS[need];
  return h('details', { class: 'how' }, h('summary', {}, 'Cómo conseguirlo', icon('down', 'chevron')), h('ol', {}, steps.map((step) => h('li', {}, step))), link && h('a', { class: 'btn ghost small', href: link.url, target: '_blank', rel: 'noreferrer' }, link.label, icon('link')));
}

/** The address of a service account, which has to be invited in Play Console. */
export const inviteLine = (email) => h('div', { class: 'invite' }, h('span', {}, 'Invita en Play Console a'), h('code', { class: 'mono' }, email), button('Copiar', { icon: 'copy', small: true, onclick: () => copyText(email, 'Correo copiado') }));

function check(checked, onChange, ...content) {
  return h('label', { class: 'pick' }, h('input', { type: 'checkbox', checked, onchange: (event) => onChange(event.target.checked) }), h('span', { class: 'main' }, ...content));
}

/** The ready-made actions for a kind of project. `chosen` is a Set that changes here. */
export function recipePicker(kind, chosen, onChange, { except = [] } = {}) {
  const ids = kind ? recipesFor(kind).filter((id) => !except.includes(id)) : [];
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
export function accountForm(type, onSaved, onCancel) {
  const values = { type };
  const problem = h('p', { class: 'problem', role: 'alert' });
  const set = (name) => (value) => (values[name] = value);
  const save = button('Guardar cuenta', { kind: 'primary', small: true, onclick: async () => {
    problem.textContent = '';
    try {
      const { id } = await busy(save, 'Revisando', () => api.post('/api/accounts', values));
      toast('Cuenta guardada');
      onSaved(id);
    } catch (error) {
      problem.textContent = error.message;
    }
  } });
  return h(
    'div',
    { class: 'inline-form' },
    field('Nombre', input('', set('name'), { placeholder: type === 'google' ? 'Mi Play Console' : 'Mi cuenta de Apple', maxlength: 40 }), { help: 'Para reconocerla: la puedes usar en varias apps.' }),
    type === 'google'
      ? field('Ruta de la llave JSON en tu Mac', input('', set('key'), { placeholder: '~/llaves/play.json' }))
      : [
          field('Team ID', input('', set('team'), { placeholder: 'AB12CD34EF', maxlength: 10 })),
          field('Key ID', input('', set('keyId'), { placeholder: '2X9R4HXF34', maxlength: 14 })),
          field('Issuer ID', input('', set('issuerId'), { placeholder: '57246542-96fe-…', maxlength: 36 }), { wide: true }),
          field('Ruta de la llave .p8 en tu Mac', input('', set('key'), { placeholder: '~/llaves/AuthKey_2X9R4HXF34.p8' }), { wide: true }),
        ],
    problem,
    h('div', { class: 'buttons wide' }, button('Cancelar', { kind: 'ghost', small: true, onclick: onCancel }), save),
  );
}

/** What the chosen recipes need. `app` is { name, kind, packages, setup, schemes } and changes here. */
export function setupFields(app) {
  const el = h('div', { class: 'needs' });
  let needs = [];
  let adding = null;

  function account(type) {
    const options = S.accounts.filter((a) => a.type === type);
    if (!options.some((a) => a.id === app.setup[type])) app.setup[type] = options[0]?.id ?? null;
    const chosen = options.find((a) => a.id === app.setup[type]);
    if (adding === type || !options.length) {
      return accountForm(type, (id) => {
        app.setup[type] = id;
        adding = null;
        draw();
      }, () => {
        adding = null;
        draw();
      });
    }
    return h('div', { class: 'fields' },
      field('Cuenta', select([...options.map((a) => [a.id, a.name]), ['', 'Otra cuenta…']], app.setup[type], (value) => {
        if (value) app.setup[type] = value;
        else adding = type;
        draw();
      })),
      chosen && !chosen.ok && h('p', { class: 'wait wide' }, `No encuentro su archivo: ${chosen.missing.join(', ')}`),
      chosen?.email && h('div', { class: 'wide' }, inviteLine(chosen.email)));
  }

  function signing() {
    const make = button('Crear una llave nueva', { icon: 'plus', small: true, onclick: async () => {
      try {
        const { path, created } = await busy(make, 'Creando', () => api.post('/api/signing', { name: app.name, android: app.packages.android }));
        app.setup.signing = path;
        toast(created ? 'Llave creada. Guarda una copia en tu gestor de contraseñas.' : 'Ya tenías una llave para este paquete: uso esa.');
        draw();
      } catch (error) {
        toast(error.message);
      }
    } });
    return h('div', { class: 'fields' },
      field('Archivo key.properties en tu Mac', input(app.setup.signing, (value) => (app.setup.signing = value || null), { placeholder: '~/dev/mi-app/android/key.properties' }), { wide: true, help: app.found?.signing && app.setup.signing === app.found.signing ? 'Lo encontré en el proyecto.' : 'Si la app ya está en Google Play, tiene que ser la misma llave de siempre.' }),
      !app.setup.signing && h('div', { class: 'wide' }, make));
  }

  const block = (need, content) => h('section', { class: 'need' }, h('h3', {}, NEEDS[need].label), content, howTo(need));

  function draw() {
    const android = needs.some((need) => need !== 'apple');
    const ios = needs.includes('apple');
    if (!needs.length) return swap(el);
    const more = [
      android && field('Paquete de Android', input(app.packages.android, (value) => (app.packages.android = value || null), { placeholder: 'com.tuempresa.app' })),
      ios && field('Bundle ID de iOS', input(app.packages.ios, (value) => (app.packages.ios = value || null), { placeholder: 'com.tuempresa.app' })),
      ios && app.kind !== 'flutter' && (app.schemes?.length > 1 ? field('Esquema de Xcode', select(app.schemes.map((name) => [name, name]), app.setup.scheme ?? app.schemes[0], (value) => (app.setup.scheme = value))) : field('Esquema de Xcode', input(app.setup.scheme, (value) => (app.setup.scheme = value || null), { placeholder: app.schemes?.[0] ?? app.name, maxlength: 80 }), { optional: true })),
      field('Variante o flavor', input(app.setup.flavor, (value) => (app.setup.flavor = value || null), { placeholder: 'production', maxlength: 40 }), { optional: true }),
    ].filter(Boolean);
    if (ios && app.schemes?.length > 1) app.setup.scheme ??= app.schemes[0];
    swap(
      el,
      h('section', { class: 'need' }, h('h3', {}, 'Identificadores'), h('div', { class: 'fields' }, more)),
      needs.includes('google') && block('google', account('google')),
      needs.includes('signing') && block('signing', signing()),
      needs.includes('apple') && block('apple', account('apple')),
    );
  }

  return {
    el,
    /** Shows what these recipes need. */
    update(recipes) {
      needs = Object.keys(NEEDS).filter((need) => [...recipes].some((id) => RECIPES[id]?.needs.includes(need)));
      draw();
    },
    /** The setup to send: only what applies. */
    get value() {
      return Object.fromEntries(Object.entries(app.setup).filter(([name, value]) => value && (name !== 'google' || needs.includes('google')) && (name !== 'apple' || needs.includes('apple')) && (name !== 'signing' || needs.includes('signing'))));
    },
  };
}

/** Who gets it, unless the person says otherwise. An OTA reaches everybody, so from the terminal it waits for a click. */
const REACH = { release: 'testers', ota: 'everyone' };
const reachOptions = [{ value: '', label: 'Nadie' }, { value: 'testers', label: 'Testers' }, { value: 'everyone', label: 'Todos' }];

/** Where an action goes and who gets it, for the ones that aren't recipes. */
export function placeFields(choice) {
  const reach = h('div', { class: 'field' });
  const drawReach = () => swap(reach, ['release', 'ota'].includes(choice.group) && [h('span', { class: 'label' }, 'A quién llega'), segmented(reachOptions, choice.audience ?? '', (value) => (choice.audience = value || null), 'A quién llega')]);
  drawReach();
  return [
    field('Sección', select(GROUPS.map(({ id, label }) => [id, label]), choice.group, (value) => {
      choice.group = value;
      choice.audience = REACH[value] ?? null;
      drawReach();
    })),
    reach,
  ];
}

/** A first guess of where a lane goes; the person decides. */
function guess(name) {
  const text = name.toLowerCase();
  if (/ota/.test(text)) return 'ota';
  if (/beta|testflight|internal|release|publish|deploy|store|play(?!_aab)/.test(text) && !/check|status/.test(text)) return 'release';
  if (/bump|version/.test(text)) return 'versions';
  if (/build|aab|apk|ipa|archive/.test(text)) return 'build';
  if (/test/.test(text)) return 'tests';
  if (/lint|check|typecheck|review|metadata/.test(text)) return 'checks';
  return 'other';
}

const pretty = (name) => {
  const words = name.replace(/[_:-]+/g, ' ').trim();
  return words[0].toUpperCase() + words.slice(1);
};

/** The lanes and scripts a project already has. `chosen` is a Map that changes here. */
export function taskPicker(tasks, chosen) {
  if (!tasks.length) return null;
  const row = (task) => {
    const fields = h('div', { class: 'task-fields' });
    return h('div', { class: 'row task' }, check(false, (on) => {
      if (!on) {
        chosen.delete(task.id);
        return swap(fields);
      }
      const choice = { task: task.id, label: pretty(task.name), group: guess(task.name), platform: task.platform };
      choice.audience = REACH[choice.group] ?? null;
      chosen.set(task.id, choice);
      swap(fields, field('Nombre en el panel', input(choice.label, (value) => (choice.label = value), { maxlength: 60 })), placeFields(choice));
    }, h('span', { class: 'line' }, h('span', { class: 'strong' }, task.name), h('span', { class: 'tag' }, task.kind === 'lane' ? 'lane' : 'script')), task.description && h('span', { class: 'sub' }, task.description), h('code', { class: 'mono' }, task.command)), fields);
  };
  return h('div', { class: 'card list tasks' }, [...tasks].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'lane' ? -1 : 1)).map(row));
}

/** Commands written by hand. They run on the Mac, so the Mac asks before taking them. */
export function commandList(commands) {
  const list = h('div', { class: 'card list', hidden: true });
  const add = button('Agregar un comando', { icon: 'plus', kind: 'ghost', onclick: () => {
    const choice = { label: '', command: '', group: 'other', audience: null };
    commands.push(choice);
    const row = h('div', { class: 'row task' }, h('div', { class: 'task-fields own' },
      field('Nombre en el panel', input('', (value) => (choice.label = value), { maxlength: 60, placeholder: 'Subir capturas' })),
      placeFields(choice),
      field('Comando', input('', (value) => (choice.command = value), { maxlength: 400, class: 'mono', placeholder: 'fastlane ios screenshots' }), { wide: true, help: 'Corre en la carpeta de la app, sin shell: para usar && o |, ponlo en un script.' }),
      h('div', { class: 'buttons wide' }, button('Quitar', { kind: 'stop', small: true, onclick: () => {
        commands.splice(commands.indexOf(choice), 1);
        row.remove();
        list.hidden = !commands.length;
      } }))));
    list.append(row);
    list.hidden = false;
    row.querySelector('input').focus();
  } });
  return h('div', { class: 'section' }, list, h('div', { class: 'with-note' }, add, h('small', {}, 'Tu Mac te va a preguntar antes de aceptarlo.')));
}

export { KINDS };
