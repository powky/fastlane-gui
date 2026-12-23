// What an app is for the panel, and the checks its definition passes before anything uses it.
//
// A definition lives on the Mac (~/.fastlane-gui/apps/<id>.json) because it holds the commands.
// The server keeps a copy to show, and asks for actions by name: it can never send a command.
// The README describes every field.

import { KINDS, NEEDS, RECIPES } from './recipes.mjs';

export const GROUPS = [
  { id: 'release', label: 'Publicar' },
  { id: 'build', label: 'Compilar' },
  { id: 'ota', label: 'Actualizaciones OTA' },
  { id: 'versions', label: 'Versiones' },
  { id: 'checks', label: 'Chequeos' },
  { id: 'tests', label: 'Pruebas' },
  { id: 'other', label: 'Otros' },
];

export const PLATFORMS = ['android', 'ios', 'both'];
/**
 * How an action runs: one at a time, for what compiles (`mac`); right away, for what takes seconds and changes nothing
 * (`mac-light`); or wherever your own queue decides, which without one is the same as `mac-light` (`auto`).
 */
export const PLACES = ['mac', 'mac-light', 'auto'];
/** Who gets what an action publishes. `everyone` always waits for a click in the panel. */
export const AUDIENCES = ['testers', 'everyone'];

export const ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const INPUT_ID = /^[a-z][a-z0-9_]{0,19}$/;
const PLACEHOLDER = /\{([a-z][a-z0-9_]*)\}/g;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;

export class DefinitionError extends Error {}

function fail(path, message) {
  throw new DefinitionError(`${path}: ${message}`);
}

function object(value, path, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(path, 'tiene que ser un objeto');
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(path, `no conozco «${key}»`);
  return value;
}

function text(value, path, { max = 200, optional = false, pattern = null } = {}) {
  if (value == null || value === '') {
    if (optional) return null;
    fail(path, 'falta');
  }
  if (typeof value !== 'string') fail(path, 'tiene que ser un texto');
  if (value.length > max) fail(path, `pasa de ${max} caracteres`);
  if (CONTROL.test(value)) fail(path, 'tiene caracteres de control');
  if (pattern && !pattern.test(value)) fail(path, `«${value}» no sirve`);
  return value;
}

function list(value, path, max, each) {
  if (value == null) return [];
  if (!Array.isArray(value)) fail(path, 'tiene que ser una lista');
  if (value.length > max) fail(path, `pasa de ${max} elementos`);
  return value.map((item, i) => each(item, `${path}[${i}]`));
}

function oneOf(value, path, options, fallback) {
  if (value == null) {
    if (fallback !== undefined) return fallback;
    fail(path, 'falta');
  }
  if (!options.includes(value)) fail(path, `«${value}» no es ninguno de: ${options.join(', ')}`);
  return value;
}

function regex(value, path) {
  text(value, path, { max: 300 });
  try {
    new RegExp(value);
  } catch {
    fail(path, 'no es una expresión regular válida');
  }
  return value;
}

/** A path inside the app's folder. */
function inside(value, path, options) {
  const file = text(value, path, { max: 300, ...options });
  if (file === null) return null;
  if (/^[/~]/.test(file) || file.split('/').includes('..')) fail(path, 'tiene que quedar dentro de la carpeta de la app');
  return file;
}

function unique(items, path, key = 'id') {
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item[key])) fail(path, `«${item[key]}» está repetido`);
    seen.add(item[key]);
  }
  return items;
}

const phaseList = (value, path) =>
  list(value, path, 40, (item, at) => {
    if (!Array.isArray(item) || item.length !== 2) fail(at, 'tiene que ser [nombre, expresión]');
    return [text(item[0], at, { max: 60 }), regex(item[1], at)];
  });

function checkVersion(value, path) {
  if (value == null) return null;
  object(value, path, ['file', 'json', 'pattern', 'last']);
  // The last number a recipe left, which the Mac keeps.
  if (value.last === true) return { last: true };
  const file = inside(value.file, `${path}.file`);
  if (Boolean(value.json) === Boolean(value.pattern)) fail(path, 'lleva «json» o «pattern», uno de los dos');
  return value.json
    ? { file, json: text(value.json, `${path}.json`) }
    : { file, pattern: regex(value.pattern, `${path}.pattern`) };
}

function checkKey(value, path) {
  object(value, path, ['id', 'label', 'files', 'env', 'hint', 'need', 'account']);
  const env = value.env == null ? null : object(value.env, `${path}.env`, ['file', 'names', 'paths']);
  return {
    id: text(value.id, `${path}.id`, { pattern: ID }),
    label: text(value.label, `${path}.label`, { max: 60 }),
    files: list(value.files, `${path}.files`, 10, (file, at) => text(file, at, { max: 300, pattern: /^(~\/|\/)/ })),
    env: env && {
      file: inside(env.file, `${path}.env.file`),
      names: list(env.names, `${path}.env.names`, 20, (name, at) => text(name, at, { pattern: /^[A-Za-z_]\w*$/ })),
      // Variables whose value is a file that has to exist.
      paths: list(env.paths, `${path}.env.paths`, 20, (name, at) => text(name, at, { pattern: /^[A-Za-z_]\w*$/ })),
    },
    hint: text(value.hint, `${path}.hint`, { optional: true }),
    // From the setup of the app: what a recipe needs, and which account has it.
    need: oneOf(value.need, `${path}.need`, Object.keys(NEEDS), null),
    account: text(value.account, `${path}.account`, { optional: true, pattern: ID }),
  };
}

function checkSetup(value) {
  if (value == null) return null;
  object(value, 'setup', ['kind', 'google', 'signing', 'apple', 'scheme', 'flavor']);
  return {
    kind: oneOf(value.kind, 'setup.kind', Object.keys(KINDS)),
    google: text(value.google, 'setup.google', { optional: true, pattern: ID }),
    signing: text(value.signing, 'setup.signing', { optional: true, max: 300, pattern: /^(~\/|\/)/ }),
    apple: text(value.apple, 'setup.apple', { optional: true, pattern: ID }),
    scheme: text(value.scheme, 'setup.scheme', { optional: true, max: 80 }),
    flavor: text(value.flavor, 'setup.flavor', { optional: true, max: 40, pattern: /^\w+$/ }),
  };
}

/** The keys that the recipes of an app need, out of its setup. */
function neededKeys(setup, actions) {
  const needs = new Set((actions ?? []).flatMap((action) => RECIPES[action?.recipe]?.needs ?? []));
  return Object.keys(NEEDS)
    .filter((need) => needs.has(need))
    .map((need) => ({ id: need, label: NEEDS[need].label, need, ...(need === 'signing' ? { files: setup?.signing ? [setup.signing] : [] } : { account: setup?.[need] ?? null }) }));
}

/** An action made from a recipe: everything comes from it, except how you want to call it and where it goes. */
function fromRecipe(value, path) {
  object(value, path, ['id', 'recipe', 'label', 'description', 'group', 'hidden']);
  const recipe = RECIPES[oneOf(value.recipe, `${path}.recipe`, Object.keys(RECIPES))];
  return {
    ...value, group: value.group ?? recipe.group, label: value.label ?? recipe.label, description: value.description ?? recipe.description, platform: recipe.platform, where: recipe.where,
    command: ['fastlane', ...recipe.lane], inputs: recipe.inputs, audience: recipe.audience, bumps: recipe.bumps, keys: recipe.needs, phases: recipe.phases, artifacts: recipe.files.map((kind) => ({ kind, path: `*.${kind}` })),
  };
}

function checkInput(value, path) {
  object(value, path, ['id', 'type', 'label', 'help', 'options', 'default', 'max', 'required']);
  const input = {
    id: text(value.id, `${path}.id`, { pattern: INPUT_ID }),
    type: oneOf(value.type, `${path}.type`, ['choice', 'text']),
    label: text(value.label, `${path}.label`, { max: 60 }),
    help: text(value.help, `${path}.help`, { optional: true }),
  };
  if (input.type === 'choice') {
    input.options = list(value.options, `${path}.options`, 12, (option, at) => {
      object(option, at, ['value', 'label', 'help']);
      return {
        value: text(option.value, `${at}.value`, { max: 60, pattern: /^[\w.:/-]+$/ }),
        label: text(option.label, `${at}.label`, { max: 60 }),
        help: text(option.help, `${at}.help`, { optional: true }),
      };
    });
    if (input.options.length < 2) fail(`${path}.options`, 'lleva al menos dos');
    unique(input.options, `${path}.options`, 'value');
    input.default = oneOf(value.default, `${path}.default`, input.options.map((o) => o.value), input.options[0].value);
  } else {
    input.max = Number.isInteger(value.max) && value.max > 0 && value.max <= 4000 ? value.max : 500;
    input.required = value.required === true;
  }
  return input;
}

function checkAction(raw, path, app) {
  const value = raw?.recipe ? fromRecipe(raw, path) : raw;
  object(value, path, [
    'id', 'group', 'label', 'description', 'platform', 'where', 'command', 'inputs', 'audience', 'confirm', 'bumps', 'keys', 'artifacts', 'phases', 'hidden', 'recipe',
  ]);
  const inputs = unique(list(value.inputs, `${path}.inputs`, 8, checkInput), `${path}.inputs`);
  const command = list(value.command, `${path}.command`, 40, (part, at) => text(part, at, { max: 400 }));
  if (!command.length) fail(`${path}.command`, 'falta');
  if (/[{}]/.test(command[0])) fail(`${path}.command[0]`, 'el programa no puede salir de un dato');
  for (const part of command) {
    for (const [, id] of part.matchAll(PLACEHOLDER)) if (!inputs.some((i) => i.id === id)) fail(`${path}.command`, `usa {${id}}, que no está en inputs`);
  }
  if (typeof value.phases === 'string' && !app.phases[value.phases] && !app.presets.includes(value.phases)) {
    fail(`${path}.phases`, `no conozco «${value.phases}»`);
  }
  return {
    id: text(value.id, `${path}.id`, { pattern: ID }),
    group: oneOf(value.group, `${path}.group`, GROUPS.map((g) => g.id), 'other'),
    label: text(value.label, `${path}.label`, { max: 60 }),
    description: text(value.description, `${path}.description`, { max: 300, optional: true }),
    platform: oneOf(value.platform, `${path}.platform`, PLATFORMS, null),
    where: oneOf(value.where, `${path}.where`, PLACES, 'mac'),
    command,
    inputs,
    audience: oneOf(value.audience, `${path}.audience`, AUDIENCES, null),
    confirm: text(value.confirm, `${path}.confirm`, { max: 400, optional: true }),
    bumps: list(value.bumps, `${path}.bumps`, 2, (item, at) => oneOf(item, at, ['android', 'ios'])),
    keys: list(value.keys, `${path}.keys`, 10, (id, at) => oneOf(id, at, app.keys.map((k) => k.id))),
    artifacts: list(value.artifacts, `${path}.artifacts`, 10, (item, at) => {
      object(item, at, ['kind', 'path']);
      return { kind: text(item.kind, `${at}.kind`, { max: 12, pattern: /^[a-z0-9]+$/ }), path: inside(item.path, `${at}.path`) };
    }),
    phases: typeof value.phases === 'string' ? value.phases : phaseList(value.phases, `${path}.phases`),
    hidden: value.hidden === true,
    recipe: value.recipe ?? null,
  };
}

/** The definition with every field present, or a DefinitionError that says what is wrong and where. */
export function checkDefinition(raw, presets = []) {
  object(raw, 'app', ['id', 'name', 'folder', 'icon', 'packages', 'links', 'versions', 'setup', 'keys', 'phases', 'actions']);
  const packages = raw.packages == null ? {} : object(raw.packages, 'packages', ['android', 'ios']);
  const versions = raw.versions == null ? {} : object(raw.versions, 'versions', ['version', 'runtime', 'android', 'ios']);
  const phases = {};
  for (const [name, value] of Object.entries(raw.phases ?? {})) phases[text(name, 'phases', { pattern: ID })] = phaseList(value, `phases.${name}`);
  const setup = checkSetup(raw.setup);
  if (!setup && (raw.actions ?? []).some((action) => action?.recipe)) fail('setup', 'falta, y las recetas lo necesitan');
  const keys = unique(list([...(raw.keys ?? []), ...neededKeys(setup, raw.actions)], 'keys', 12, checkKey), 'keys');
  return {
    id: text(raw.id, 'id', { pattern: ID }),
    name: text(raw.name, 'name', { max: 40 }),
    folder: text(raw.folder, 'folder', { max: 300, pattern: /^(~\/|\/)/ }),
    icon: inside(raw.icon, 'icon', { optional: true }),
    packages: {
      android: text(packages.android, 'packages.android', { optional: true, pattern: /^[\w.]+$/ }),
      ios: text(packages.ios, 'packages.ios', { optional: true, pattern: /^[\w.-]+$/ }),
    },
    links: list(raw.links, 'links', 8, (item, at) => {
      object(item, at, ['label', 'url']);
      return { label: text(item.label, `${at}.label`, { max: 40 }), url: text(item.url, `${at}.url`, { max: 500, pattern: /^https:\/\// }) };
    }),
    versions: Object.fromEntries(['version', 'runtime', 'android', 'ios'].map((name) => [name, checkVersion(versions[name], `versions.${name}`)])),
    setup,
    keys,
    phases,
    actions: unique(list(raw.actions, 'actions', 80, (item, at) => checkAction(item, at, { keys, phases, presets })), 'actions'),
  };
}

/** The same definition as it goes in its file: without what is empty, and without what its recipes already say. */
export function trimDefinition(app) {
  const actions = (app.actions ?? []).map((action) => {
    if (!action.recipe) return action;
    const recipe = RECIPES[action.recipe];
    const own = { id: action.id, recipe: action.recipe, hidden: action.hidden };
    for (const field of ['label', 'description', 'group']) if (action[field] !== recipe[field]) own[field] = action[field];
    return own;
  });
  return compact({ ...app, keys: (app.keys ?? []).filter((key) => !key.need), actions });
}

function compact(value) {
  if (Array.isArray(value)) return value.map(compact);
  if (value === null || typeof value !== 'object') return value;
  const empty = (item) => item === null || item === undefined || item === false || (typeof item === 'object' && !Object.keys(item).length);
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, item]) => [key, compact(item)])
      .filter(([, item]) => !empty(item)),
  );
}

export class InputError extends Error {}

/** The inputs of a run: every one the action takes, with its default when it wasn't given. */
export function checkInputs(action, given = {}) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new InputError('Los datos tienen que ser un objeto');
  for (const id of Object.keys(given)) if (!action.inputs.some((i) => i.id === id)) throw new InputError(`«${action.label}» no lleva «${id}»`);
  const out = {};
  for (const input of action.inputs) {
    const value = given[input.id];
    if (input.type === 'choice') {
      out[input.id] = value ?? input.default;
      if (!input.options.some((o) => o.value === out[input.id])) {
        throw new InputError(`${input.label}: elige ${input.options.map((o) => o.value).join(' o ')}`);
      }
      continue;
    }
    if (value != null && typeof value !== 'string') throw new InputError(`${input.label}: tiene que ser un texto`);
    const clean = String(value ?? '').replace(/\r\n?/g, '\n').trim();
    if (CONTROL.test(clean)) throw new InputError(`${input.label}: tiene caracteres de control`);
    if (clean.length > input.max) throw new InputError(`${input.label}: pasa de ${input.max} caracteres`);
    if (!clean && input.required) throw new InputError(`${input.label}: falta`);
    out[input.id] = clean;
  }
  return out;
}

/** The command of an action with its inputs in place, as separate arguments: nothing goes through a shell. */
export function buildCommand(action, inputs) {
  const command = [];
  for (const part of action.command) {
    const used = [...part.matchAll(PLACEHOLDER)].map(([, id]) => id);
    // «notes:{notes}» without notes is left out whole.
    if (used.length && used.some((id) => !inputs[id])) continue;
    const value = part.replace(PLACEHOLDER, (_, id) => inputs[id]);
    if (/^\{\w+\}$/.test(part) && value.startsWith('-')) throw new InputError(`«${value.slice(0, 20)}» no puede empezar con un guion`);
    command.push(value);
  }
  return command;
}
