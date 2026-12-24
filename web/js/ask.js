// The question before running something: which app, what goes out, for whom, and from which code.

import { duration } from '../shared/format.mjs';
import { t } from '../shared/i18n.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { api } from './api.js';
import { devicePicker } from './devices.js';
import { $, button, h, raw, remember, remembered, swap, toast, write } from './dom.js';
import { goingOut, isListing } from './listing.js';
import { notesBox } from './notes.js';
import { appIcon, nextVersion, segmented } from './parts.js';
import { openDialog } from './sheet.js';
import { keepRun, S } from './state.js';

/** The answers to one question: side by side when they fit, or in a list. */
function choice(input, value, onChange) {
  const few = input.options.length <= 4 && input.options.reduce((sum, option) => sum + t(option.label).length, 0) <= 36;
  const control = few
    ? segmented(input.options, value, onChange, input.label)
    : h('select', { 'aria-label': input.label, onchange: (event) => onChange(event.target.value) }, input.options.map((option) => h('option', { value: option.value, selected: option.value === value }, option.label)));
  return h(few ? 'div' : 'label', { class: 'field' }, h('span', { class: 'label' }, input.label), control, input.help && h('small', {}, input.help));
}

/** Which code to build: your folder as it is, or a branch, which goes to a copy of its own. `detail` says its commit. */
function branchChoice(app, input, value, onChange, detail) {
  const select = h('select', { 'aria-label': input.label, onchange: (event) => onChange(event.target.value) });
  const draw = (branches) => {
    input.options = branches;
    const now = app.git ? `Your folder as it is now (${app.git.branch})` : 'Your folder as it is now';
    const list = (remote) => branches.filter((branch) => branch.remote === remote).map((branch) => h('option', { value: branch.value, selected: branch.value === (select.value || value) }, raw(branch.label)));
    const [here, there] = [list(false), list(true)];
    swap(select, h('option', { value: '' }, now), here.length > 0 && h('optgroup', { label: 'Branches on this Mac' }, here), there.length > 0 && h('optgroup', { label: 'Branches on the server' }, there));
  };
  const look = button('Look for new branches', { kind: 'link', small: true, onclick: async () => {
    look.disabled = true;
    try {
      // The first time, the Mac asks whether the panel can build what comes from the server.
      if (!input.options.some((branch) => branch.remote)) toast('If your Mac asks something on its screen, answer it there');
      draw((await api.post(`/api/apps/${app.id}/branches`)).branches);
      toast('The branches are up to date');
    } catch (error) {
      toast(error.message);
    }
    look.disabled = false;
  } });
  draw(input.options);
  return h('div', { class: 'field' }, h('span', { class: 'label' }, input.label), select, detail, h('small', {}, "A branch is built in a copy of its own: your folder isn't touched. ", app.git && look));
}

/** What the button of an action says. One made here to build says so. What a lane of the project does, only it knows. */
export const verbOf = (action) => RECIPES[action.recipe]?.verb ?? (['release', 'ota'].includes(action.group) || action.audience === 'everyone' ? 'Publish' : action.recipe && action.group === 'build' ? 'Build' : 'Run');

/** Whether an action opens its question. A check or a test that only could take another branch just runs. */
export const asksFirst = (action) => ['release', 'ota', 'build'].includes(action.group) || action.inputs.some((input) => input.type !== 'branch') || Boolean(action.confirm) || action.bumps.length > 0;

/** The question before running something: which app, what goes out, for whom, and from which code. `given` is what another
 *  run was asked with, and `version` the one it was of: its notes say nothing about a different one. */
export function askToRun(app, action, given = null, { ask = false, version = null } = {}) {
  // Yesterday's answer is a good first one, except for the branch: that one always starts at your folder.
  const last = given || RECIPES[action.recipe]?.fresh ? null : JSON.parse(remembered(`last:${app.id}:${action.id}`, '{}'));
  const values = Object.fromEntries(action.inputs.map((input) => {
    const said = given?.[input.id] ?? (input.type === 'choice' ? last?.[input.id] : undefined);
    const good = said !== undefined && (input.type === 'notes' ? version === app.versions.version : input.type === 'text' || said === '' || input.options.some((option) => option.value === said));
    return [input.id, good ? said : input.default ?? ''];
  }));
  const everyone = action.audience === 'everyone';
  const verb = verbOf(action);
  /** One with a verb of its own is about something else than the app: its name says it. */
  const own = Boolean(RECIPES[action.recipe]?.verb);
  const needsQuestion = ask || asksFirst(action);
  /** What changes in the page of its store, when that is what goes out. */
  const goes = isListing(action) ? goingOut(app, action) : null;
  /** The text of the version that goes out, which is the same one as in the page of the app. */
  const notes = new Map(action.inputs.filter((input) => input.type === 'notes').map((input) => [input.id, notesBox(app, { platform: action.platform ?? 'both', given: values[input.id], max: input.max, required: input.required })]));

  const start = async () => {
    const go = $('#dialog .go');
    const long = [...notes.values()].map((box) => box.problem).find(Boolean);
    if (long) return write($('#dialog .ask > .problem'), long);
    if (go) go.disabled = true;
    try {
      for (const [id, box] of notes) {
        await box.save(true);
        values[id] = box.text;
      }
      const { run } = await api.post('/api/runs', { app: app.id, action: action.id, inputs: values, ...(goes && { seen: goes.mark }) });
      remember(`last:${app.id}:${action.id}`, JSON.stringify(Object.fromEntries(action.inputs.filter((input) => input.type === 'choice').map((input) => [input.id, values[input.id]]))));
      keepRun(run);
      if ($('#dialog').open) $('#dialog').close();
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
      location.hash = `#/run/${run.id}`;
    } catch (error) {
      if (!go) return toast(error.message);
      go.disabled = false;
      write($('#dialog .ask > .problem'), error.message);
      // It changed under this question: what is in front has to be what goes out.
      if (goes && error.body?.changed) goes.look();
    }
  };
  if (!needsQuestion) return start();

  const fact = (label, ...value) => h('div', {}, h('dt', {}, label), h('dd', {}, ...value));
  const facts = h('dl', { class: 'facts' });
  const code = action.inputs.some((input) => input.type === 'branch') ? h('span', { class: 'commit' }) : null;
  let asked = 0;
  function drawFacts(branch = null) {
    // A number that already went out is never repeated, even when the branch is behind.
    const versions = branch?.versions ? { ...branch.versions, ...Object.fromEntries(action.bumps.map((one) => [one, Math.max(branch.versions[one] ?? 0, app.versions[one] ?? 0) || null])) } : app.versions;
    const version = nextVersion({ versions }, action);
    // One that only talks to a store takes nothing from the folder.
    const git = RECIPES[action.recipe]?.inside === false ? null : branch ? { branch: branch.label, commit: branch.commit, subject: branch.subject, changes: 0 } : app.git;
    const commit = git && [h('span', { class: 'mono' }, raw([!code && git.branch, git.commit?.slice(0, 7)].filter(Boolean).join(' · '))), (branch || code) && git.subject && h('span', { class: 'sub' }, raw(git.subject)), git.changes > 0 && h('span', { class: 'wait' }, git.changes === 1 ? '1 uncommitted change' : `${git.changes} uncommitted changes`)];
    if (code) swap(code, commit);
    swap(
      facts,
      version && fact('Version', h('span', { class: 'num strong' }, raw(version))),
      action.audience && !action.inputs.some((input) => input.label === 'Who gets it') && fact('Who gets it', h('span', { class: everyone ? 'bad strong' : '' }, everyone ? 'Everyone' : 'Your testers')),
      git && !code && fact('Code', ...commit.filter(Boolean)),
      action.estimateMs && fact('Usually takes', duration(action.estimateMs)),
    );
    facts.hidden = !facts.children.length;
  }
  async function pickBranch(input, value) {
    values.branch = value;
    const branch = input.options.find((option) => option.value === value) ?? null;
    drawFacts(branch);
    const turn = ++asked;
    if (!branch) for (const box of notes.values()) box.show({ branch: null, version: app.versions.version ?? '' }, app.notes);
    if (!branch || !app.git) return;
    const more = await api.get(`/api/apps/${app.id}/branch?ref=${encodeURIComponent(value)}`).catch(() => null);
    if (!more || turn !== asked) return;
    drawFacts({ ...branch, ...more });
    if (!notes.size) return;
    // A branch can be of another version, with a text of its own.
    const version = more.versions?.version ?? '';
    const kept = await api.get(`/api/apps/${app.id}/notes?version=${encodeURIComponent(version)}`).catch(() => null);
    if (kept && turn === asked) for (const box of notes.values()) box.show({ branch: value, version }, kept.notes);
  }
  drawFacts();
  // The text goes on its own side: which version it is of depends on everything else.
  const field = (input) =>
    input.type === 'choice'
      ? choice(input, values[input.id], (value) => (values[input.id] = value))
      : input.type === 'branch'
      ? branchChoice(app, input, values.branch, (value) => pickBranch(input, value), code)
      : h('label', { class: 'field', data: { input: input.id } }, h('span', { class: 'label' }, input.label, !input.required && h('span', { class: 'optional' }, ' optional')),
          h(input.max > 200 ? 'textarea' : 'input', { ...(input.max > 200 ? { rows: 3 } : { type: 'text', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }), maxlength: input.max, required: input.required, value: values[input.id], oninput: (event) => (values[input.id] = event.target.value) }), input.help && h('small', {}, input.help));
  const text = (input) => h('div', { class: 'field' }, h('span', { class: 'label' }, input.label, !input.required && h('span', { class: 'optional' }, ' optional')), notes.get(input.id).el, input.help && h('small', {}, input.help));
  const [texts, asks] = [action.inputs.filter((input) => notes.has(input.id)), action.inputs.filter((input) => !notes.has(input.id))];
  openDialog(
    h(
      'form',
      {
        class: `ask ${texts.length ? 'wide' : goes ? 'listing-ask' : ''}`.trim(),
        onsubmit: (event) => {
          event.preventDefault();
          start();
        },
      },
      h('header', {}, appIcon(app, 52), h('div', {}, h('h2', {}, app.system || own ? action.label : [verb === 'Run' ? 'Run in' : verb, ' ', raw(app.name)]), !app.system && h('p', { class: 'sub' }, own ? raw(app.name) : action.label))),
      h('div', { class: 'ask-body' },
        h('div', { class: 'ask-side' }, action.recipe === 'apple-device' && devicePicker(), asks.map(field), facts, action.confirm && h('p', { class: 'sub' }, action.confirm), !S.agent.online && h('p', { class: 'note' }, "Your Mac is offline: this stays in the queue and starts when it's back, if that's within 12h.")),
        texts.length > 0 && h('div', { class: 'ask-side' }, texts.map(text)), goes?.el),
      h('p', { class: 'problem', role: 'alert' }),
      h('div', { class: 'buttons' }, button('Cancel', { kind: 'ghost', onclick: () => $('#dialog').close() }), h('button', { type: 'submit', class: `btn go ${everyone ? 'danger' : 'primary'}` }, everyone && !own ? 'Publish to everyone' : app.system ? 'Install' : verb)),
    ),
    () => notes.forEach((box) => box.save()),
  );
  const from = action.inputs.find((input) => input.type === 'branch');
  if (values.branch) pickBranch(from, values.branch);
  if (goes) {
    const go = $('#dialog .go');
    go.disabled = true;
    goes.look().then(() => (go.disabled = !goes.mark));
  }
}
