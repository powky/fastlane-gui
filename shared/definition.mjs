// What an app is for the panel, and the checks its definition passes before anything uses it.
//
// A definition lives on the Mac (~/.fastlane-gui/apps/<id>.json) because it holds the commands.
// The server keeps a copy to show, and asks for actions by name: it can never send a command.
// The README describes every field.

import { ADDONS } from './addons.mjs';
import { emojisIn } from './listing.mjs';
import { KINDS, NEEDS, NOTES_LIMIT, RECIPES } from './recipes.mjs';

export const GROUPS = [
  { id: 'release', label: 'Publish' },
  { id: 'build', label: 'Build' },
  { id: 'ota', label: 'OTA updates' },
  { id: 'versions', label: 'Versions' },
  { id: 'checks', label: 'Checks' },
  { id: 'tests', label: 'Tests' },
  { id: 'other', label: 'Other' },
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
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(path, 'has to be an object');
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(path, `“${key}” is unknown`);
  return value;
}

function text(value, path, { max = 200, optional = false, pattern = null } = {}) {
  if (value == null || value === '') {
    if (optional) return null;
    fail(path, 'is missing');
  }
  if (typeof value !== 'string') fail(path, 'has to be text');
  if (value.length > max) fail(path, `is longer than ${max} characters`);
  if (CONTROL.test(value)) fail(path, 'has control characters');
  if (pattern && !pattern.test(value)) fail(path, `“${value}” isn't valid`);
  return value;
}

function list(value, path, max, each) {
  if (value == null) return [];
  if (!Array.isArray(value)) fail(path, 'has to be a list');
  if (value.length > max) fail(path, `has more than ${max} items`);
  return value.map((item, i) => each(item, `${path}[${i}]`));
}

function oneOf(value, path, options, fallback) {
  if (value == null) {
    if (fallback !== undefined) return fallback;
    fail(path, 'is missing');
  }
  if (!options.includes(value)) fail(path, `“${value}” is none of: ${options.join(', ')}`);
  return value;
}

function regex(value, path) {
  text(value, path, { max: 300 });
  try {
    new RegExp(value);
  } catch {
    fail(path, "isn't a valid regular expression");
  }
  return value;
}

/** A path inside the app's folder. */
function inside(value, path, options) {
  const file = text(value, path, { max: 300, ...options });
  if (file === null) return null;
  if (/^[/~]/.test(file) || file.split('/').includes('..')) fail(path, "has to stay inside the app's folder");
  return file;
}

function unique(items, path, key = 'id') {
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item[key])) fail(path, `“${item[key]}” is there twice`);
    seen.add(item[key]);
  }
  return items;
}

const phaseList = (value, path) =>
  list(value, path, 40, (item, at) => {
    if (!Array.isArray(item) || item.length !== 2) fail(at, 'has to be [name, expression]');
    return [text(item[0], at, { max: 60 }), regex(item[1], at)];
  });

function checkVersion(value, path) {
  if (value == null) return null;
  object(value, path, ['file', 'json', 'pattern', 'last']);
  // The last number a recipe left, which the Mac keeps.
  if (value.last === true) return { last: true };
  const file = inside(value.file, `${path}.file`);
  if (Boolean(value.json) === Boolean(value.pattern)) fail(path, 'takes “json” or “pattern”, one of the two');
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
  object(value, 'setup', ['kind', 'google', 'signing', 'apple', 'scheme', 'configuration', 'flavor', 'buildType']);
  return {
    kind: oneOf(value.kind, 'setup.kind', Object.keys(KINDS)),
    google: text(value.google, 'setup.google', { optional: true, pattern: ID }),
    signing: text(value.signing, 'setup.signing', { optional: true, max: 300, pattern: /^(~\/|\/)/ }),
    apple: text(value.apple, 'setup.apple', { optional: true, pattern: ID }),
    scheme: text(value.scheme, 'setup.scheme', { optional: true, max: 80 }),
    configuration: text(value.configuration, 'setup.configuration', { optional: true, max: 80 }),
    flavor: text(value.flavor, 'setup.flavor', { optional: true, max: 80, pattern: /^\w+$/ }),
    buildType: text(value.buildType, 'setup.buildType', { optional: true, max: 40, pattern: /^\w+$/ }),
  };
}

/** The keys that the recipes of an app need, out of its setup. */
function neededKeys(setup, actions) {
  const needs = new Set((actions ?? []).flatMap((action) => RECIPES[action?.recipe]?.needs ?? []));
  return Object.keys(NEEDS)
    .filter((need) => needs.has(need))
    .map((need) => ({ id: need, label: NEEDS[need].label, need, ...(need === 'signing' ? { files: setup?.signing ? [setup.signing] : [] } : { account: setup?.[need] ?? null }) }));
}

/** What some recipes were called in the first version. */
const RENAMED = { 'android-bundle': 'android-build', 'android-apk': 'android-build' };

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
    // `notes` is a text too: the one that the store shows with a version. The panel keeps it and can write it.
    type: oneOf(value.type, `${path}.type`, ['choice', 'text', 'notes']),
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
    if (input.options.length < 2) fail(`${path}.options`, 'takes at least two');
    unique(input.options, `${path}.options`, 'value');
    input.default = oneOf(value.default, `${path}.default`, input.options.map((o) => o.value), input.options[0].value);
  } else {
    input.max = Number.isInteger(value.max) && value.max > 0 && value.max <= 4000 ? value.max : input.type === 'notes' ? null : 500;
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
  // Each store takes its own length.
  for (const input of inputs) if (input.type === 'notes') input.max ??= NOTES_LIMIT[value.platform] ?? NOTES_LIMIT.android;
  const command = list(value.command, `${path}.command`, 40, (part, at) => text(part, at, { max: 400 }));
  if (!command.length) fail(`${path}.command`, 'is missing');
  if (/[{}]/.test(command[0])) fail(`${path}.command[0]`, "the program can't come from an input");
  for (const part of command) {
    for (const [, id] of part.matchAll(PLACEHOLDER)) if (!inputs.some((i) => i.id === id)) fail(`${path}.command`, `uses {${id}}, which isn't in inputs`);
  }
  if (typeof value.phases === 'string' && !app.phases[value.phases] && !app.presets.includes(value.phases)) {
    fail(`${path}.phases`, `“${value.phases}” is unknown`);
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

/** What each add-on is for this app: on (true), or not wanted (false), so it isn't suggested again. */
function checkAddons(value) {
  if (value == null) return {};
  object(value, 'addons', Object.keys(ADDONS));
  for (const [id, on] of Object.entries(value)) if (typeof on !== 'boolean') fail(`addons.${id}`, 'has to be true or false');
  return value;
}

/** The definition with every field present, or a DefinitionError that says what is wrong and where. */
export function checkDefinition(given, presets = []) {
  const raw = Array.isArray(given?.actions) ? { ...given, actions: given.actions.map((action) => (RENAMED[action?.recipe] ? { ...action, recipe: RENAMED[action.recipe] } : action)) } : given;
  object(raw, 'app', ['id', 'name', 'folder', 'icon', 'packages', 'links', 'versions', 'setup', 'keys', 'phases', 'actions', 'addons', 'carry', 'prepare', 'system', 'autoApprove']);
  const packages = raw.packages == null ? {} : object(raw.packages, 'packages', ['android', 'ios']);
  const versions = raw.versions == null ? {} : object(raw.versions, 'versions', ['version', 'runtime', 'android', 'ios']);
  const phases = {};
  for (const [name, value] of Object.entries(raw.phases ?? {})) phases[text(name, 'phases', { pattern: ID })] = phaseList(value, `phases.${name}`);
  const setup = checkSetup(raw.setup);
  if (!setup && (raw.actions ?? []).some((action) => action?.recipe)) fail('setup', 'is missing, and the ready-made actions need it');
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
    addons: checkAddons(raw.addons),
    // For the builds of another branch: files that git ignores and the build needs, besides the usual ones.
    carry: list(raw.carry, 'carry', 40, (item, at) => inside(item, at)),
    // Commands to run before building, for a project that needs something out of the ordinary.
    prepare: list(raw.prepare, 'prepare', 10, (command, at) => list(command, at, 40, (part, place) => text(part, place, { max: 400 }))),
    // This Mac itself, whose actions install what is missing. Only the agent makes it.
    system: raw.system === true,
    // What an AI or a terminal asks for goes out to everyone without waiting for the yes of a person. Only a person says so.
    autoApprove: raw.autoApprove === true,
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
  const { addons = {}, ...rest } = app;
  // The keys that its recipes ask for come back on their own. One written by hand stays, whatever it needs.
  const back = new Set(neededKeys(app.setup, app.actions).map((key) => key.id));
  const out = compact({ ...rest, keys: (app.keys ?? []).filter((key) => !back.has(key.id)), actions });
  // Here a no counts as much as a yes: it is what keeps an add-on from being suggested again.
  return Object.keys(addons).length ? { ...out, addons } : out;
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

/**
 * The questions that depend on the project: where its answers come from, and which one is the usual. The ones of a `variant`
 * are different apps, or go to different servers: what somebody gets never starts at the first one that there is.
 */
const ASK = {
  flavor: { label: 'Flavor', from: 'flavors', variant: true, help: 'A variant of your app, with its own name, package or server. Your project is the one that defines them.' },
  buildType: { label: 'Build type', from: 'buildTypes', usual: 'release', help: 'release is the one that goes to people. The rest are for developing, or for trying something.' },
  scheme: { label: 'Scheme', from: 'schemes', variant: true, help: 'What Xcode builds. When there are several, each one is usually a variant of the app.' },
  configuration: { label: 'Configuration', from: 'configurations', usual: 'Release', help: 'Release is the one that goes to people. Debug is for developing.' },
  // Without one, the app is built without its variables, and nobody finds out until it talks to nowhere: there is no usual.
  profile: { label: 'Profile', from: 'profiles', none: 'It is built without any of those variables.', help: 'The variables of a build profile of eas.json, like the server that the app talks to.' },
};

/**
 * Everything an action asks: its own inputs, plus what `options` says of the project: flavors, schemes, branches…
 *
 * `last` is what it was asked with the last time, and where the next one starts. An answer that nobody gave yet says so
 * with `open`: its default is only the first one that there is, or null when it has to be chosen. The branch always starts
 * at the folder, and what only is about how a store is right now starts anew each time.
 */
export function inputsFor(app, action, options = {}, last = {}) {
  const recipe = RECIPES[action.recipe];
  const answers = recipe?.fresh ? {} : last;
  const from = (input, known = [], sure = true) => {
    const said = known.find((value) => typeof value === 'string' && input.options.some((option) => option.value === value));
    return { ...input, default: said ?? input.default, usual: input.default, open: said === undefined && !sure };
  };
  const asks = (recipe?.asks ?? []).flatMap((id) => {
    const { label, from: list, usual, none, variant, help } = ASK[id];
    const values = options[list] ?? [];
    if (values.length < (none ? 1 : 2)) return [];
    const input = { id, type: 'choice', label, help, options: [...values.map((value) => ({ value, label: value })), ...(none ? [{ value: '', label: 'None', help: none }] : [])] };
    // A build that nobody gets can be of the first one. What is published says which one it is.
    const first = none || (variant && recipe.group === 'release') ? null : values[0];
    return [from({ ...input, default: values.includes(usual) ? usual : first }, [answers[id], app.setup?.[id]], values.includes(usual))];
  });
  // What each answer of a ready-made one means is known, and so is the usual one. Of a lane, only its project knows.
  const own = action.inputs.map((input) => (input.type === 'choice' ? from(input, [answers[input.id]], Boolean(recipe)) : input));
  const branches = recipe?.inside === false || action.where === 'mac-light' || app.system ? [] : options.branches ?? [];
  return [...asks, ...own, ...(branches.length ? [{ id: 'branch', type: 'branch', label: 'Code', options: branches, default: '' }] : [])];
}

/** A mistake in what an action was asked with. `input` is the one that has it, to say it next to it. */
export class InputError extends Error {
  constructor(message, input = null) {
    super(message);
    this.input = input;
  }
}

/** The inputs of a run: every one the action takes, with its default when it wasn't given. */
export function checkInputs(action, given = {}, inputs = action.inputs) {
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new InputError('The inputs have to be an object');
  for (const id of Object.keys(given)) if (!inputs.some((i) => i.id === id)) throw new InputError(`“${action.label}” doesn't take “${id}”`, id);
  const out = {};
  for (const input of inputs) {
    const value = given[input.id];
    if (input.type === 'branch') {
      // By its name too, which is what somebody writes in the terminal. Empty is the folder as it is.
      const found = value ? input.options.find((o) => o.value === value) ?? input.options.find((o) => o.label === value || o.also === value) : { value: '' };
      // The ones of the server aren't in the list until this Mac allows them.
      const server = /^(refs\/remotes\/)?origin\//.test(value) && !input.options.some((o) => o.remote);
      if (!found) throw new InputError(server ? 'The branches of the server have to be allowed once on the Mac: ask for new branches first' : `“${String(value).slice(0, 80)}” isn't a branch of this project`, input.id);
      out[input.id] = found.value;
      continue;
    }
    if (input.type === 'choice') {
      // Without any of them it is empty, and an empty text is easy to lose on its way through a terminal.
      const none = value === 'none' && !input.options.some((o) => o.value === 'none');
      out[input.id] = none ? '' : value ?? input.default;
      if (!input.options.some((o) => o.value === out[input.id])) {
        // One that is impossible right now isn't offered, and whoever says it gets through: its store may have changed.
        throw new InputError(`${input.label}: choose one of ${input.options.filter((o) => o.now !== false).map((o) => o.value || 'none').join(', ')}`, input.id);
      }
      continue;
    }
    if (value != null && typeof value !== 'string') throw new InputError(`${input.label}: has to be text`, input.id);
    const said = String(value ?? '').replace(/\r\n?/g, '\n').trim();
    // What comes from a commit or from the name of a file can have its accents apart from their letters, and Apple turns that down.
    const clean = input.type === 'notes' ? said.normalize('NFC') : said;
    const emojis = input.type === 'notes' && RECIPES[action.recipe]?.emojis === false ? emojisIn(clean) : null;
    if (emojis !== null) throw new InputError(emojis ? `${input.label}: the App Store doesn't take emojis: ${emojis}` : `${input.label}: the App Store doesn't take emojis`, input.id);
    if (CONTROL.test(clean)) throw new InputError(`${input.label}: has control characters`, input.id);
    if (clean.length > input.max) throw new InputError(`${input.label}: is longer than ${input.max} characters`, input.id);
    if (!clean && input.required) throw new InputError(`${input.label}: is missing`, input.id);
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
    if (/^\{\w+\}$/.test(part) && value.startsWith('-')) throw new InputError(`“${value.slice(0, 20)}” can't start with a dash`);
    command.push(value);
  }
  return command;
}
