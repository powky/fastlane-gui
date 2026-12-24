// The question before running something. It tells first: what is about to happen, in a sentence, and what is new in it.
// What it goes with is a line that opens, because it is almost always the same as the last time. What nobody has chosen
// yet, or can't be known, is in the open.

import { duration } from '../shared/format.mjs';
import { aheadOf, codeOf, factsBefore, factsOfStore, NO_NOTES, seenOf, sentenceOf, stoppedFact, takesCode, versionsOver } from '../shared/going.mjs';
import { SLOTS, t, written } from '../shared/i18n.mjs';
import { lacksOf, reasonOf } from '../shared/lacks.mjs';
import { HOW_MANY, isBrake, RECIPES, verbWith } from '../shared/recipes.mjs';
import { isStep, isStopped, optionsNow, refusalsOf, talksTo, versionThatGoes } from '../shared/stores.mjs';
import { api } from './api.js';
import { devicePicker } from './devices.js';
import { $, button, h, icon, raw, swap, toast, write } from './dom.js';
import { factList, phrase } from './facts.js';
import { inputField } from './inputs.js';
import { lackButton } from './lacks.js';
import { goingOut, isListing } from './listing.js';
import { notesBox } from './notes.js';
import { appIcon } from './parts.js';
import { openDialog } from './sheet.js';
import { appOf, keepRun, listen, S } from './state.js';
import { askForYes, refusalNote } from './stores.js';
import { CONNECT } from './views/connect.js';

const [A] = SLOTS;
/** What a lane says of who gets it, which the sentence says too. Something else that somebody wrote for it is shown. */
const USUAL = new Set(['This reaches everyone.', 'This reaches your testers.']);
const ENTER = /Mac|iP(hone|ad)/.test(navigator.platform) ? '⌘↵' : 'Ctrl ↵';
/** From how long on it is worth saying what something usually takes. */
const WORTH_SAYING = 60e3;

/** What the button of an action says. One made here to build says so. What a lane of the project does, only it knows. */
export const verbOf = (action) => RECIPES[action.recipe]?.verb ?? (['release', 'ota'].includes(action.group) || action.audience === 'everyone' ? 'Publish' : action.recipe && action.group === 'build' ? 'Build' : 'Run');

/** Whether an action opens its question. A check or a test that only could take another branch just runs. */
export const asksFirst = (action) => ['release', 'ota', 'build'].includes(action.group) || action.inputs.some((input) => input.type !== 'branch') || Boolean(action.confirm) || action.bumps.length > 0;

/** The question before running something: which app, what goes out, for whom, and from which code. `given` is what another
 *  run was asked with, and `version` the one it was of: its notes say nothing about a different one. `settled` are the
 *  answers that the button already gave: they wait behind «Change», and don't stand before what is left to decide. */
export function askToRun(app, action, given = null, { ask = false, version = null, settled = [] } = {}) {
  /** The app as the panel tells it: somebody can go on working in its folder with this open. */
  let now = app;
  /** What is known of the branch that was chosen, once the Mac says it. */
  let branch = null;
  /** Without anybody saying otherwise, it starts from the last answers, wherever they were given. The panel knows them. */
  const startOf = (input) => {
    const said = given?.[input.id];
    const good = said !== undefined && { notes: () => version === app.versions.version, text: () => true, branch: () => said === '' || input.options.some((one) => one.value === said), choice: () => input.options.some((one) => one.value === said) }[input.type]();
    return good ? said : input.default ?? (input.type === 'choice' ? null : '');
  };
  /** What it asks. An answer that is impossible right now, like raising a release to less than it has, isn't there. */
  const inputs = action.inputs.map((input) => (input.type === 'choice' ? { ...input, options: optionsNow(input) } : input));
  const values = Object.fromEntries(inputs.map((input) => [input.id, startOf(input)]));
  const everyone = action.audience === 'everyone';
  const verb = verbOf(action);
  const withCode = takesCode(app, action);
  /** Whether it takes a version further in a store. Which one it is, only the store knows. */
  const step = isStep(action);
  /** What changes in the page of its store, when that is what goes out. */
  const goes = isListing(action) ? goingOut(app, action) : null;
  const run = (asked, more = {}) => api.post('/api/runs', { app: app.id, action: action.id, inputs: asked, ...more });
  const started = (one) => {
    keepRun(one);
    if ($('#dialog').open) $('#dialog').close();
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    location.hash = `#/run/${one.id}`;
  };
  if (!ask && !asksFirst(action)) return run(values).then((answer) => started(answer.run), (error) => toast(error.message));

  // ── what it asks ───────────────────────────────────────────────────────────

  let drawn = false;
  const notes = inputs.find((input) => input.type === 'notes');
  /** The text of the version that goes out, which is the same one as in the page of the app. */
  const box = notes && notesBox(app, { platform: action.platform ?? 'both', given: values[notes.id], max: notes.max, required: notes.required, asked: true, onChange: () => drawn && draw() });
  /** What a ready-made action asks by itself. The rest is about the project: its variants, its profiles and its code. */
  const own = new Set(RECIPES[action.recipe]?.inputs.map((input) => input.id));
  const rank = ({ id, type }) => (type === 'branch' ? 2 : own.has(id) ? 0 : 1);
  const others = inputs.filter((input) => input !== notes).sort((a, b) => rank(a) - rank(b));
  /** What nobody answered yet goes in the open, and so does what an action that builds nothing is all about. */
  const isOpen = (input) => input.type === 'text' || (input.type === 'choice' && (values[input.id] === null || (withCode ? input.open && given?.[input.id] === undefined : !settled.includes(input.id))));
  const why = (input) => (!withCode || input.type === 'text' ? null : input.default === null ? 'Nobody has chosen it for this action yet, so say which one.' : 'Nobody has chosen it yet: this is only the first one of your project.');
  const front = others.filter(isOpen);
  // Behind the line goes what can be changed. When only one answer is possible, the sentence already says it.
  const behind = others.filter((input) => !front.includes(input) && !(input.type === 'choice' && input.options.length === 1));
  const fields = new Map(others.map((input) => [input.id, inputField(app, input, values[input.id], (value) => {
    values[input.id] = value;
    if (input.type === 'branch') pickBranch(input, value);
    draw();
  }, { why: front.includes(input) ? why(input) : null, row: Boolean(action.recipe) && HOW_MANY.includes(input.id) })]));

  // ── what it says ───────────────────────────────────────────────────────────

  const lead = h('p', { class: 'lead', id: 'question-lead', 'aria-live': 'polite' });
  const refused = h('div', { class: 'refused', role: 'status' });
  const facts = h('div', { class: 'told' });
  const none = h('span', { class: 'none wait' }, NO_NOTES);
  const summary = h('span', { class: 'main' });
  const choices = behind.length > 0 && h('details', { class: 'choices' }, h('summary', { data: { key: 'choices' } }, summary, h('span', { class: 'change' }, 'Change'), icon('down', 'chevron')), h('div', { class: 'choices-list' }, behind.map((input) => fields.get(input.id).el)));
  const remarks = h('div', { class: 'remarks' });
  const problem = h('div', { class: 'problem', role: 'alert' });
  const waiting = h('p', { class: 'note', role: 'status', hidden: true });
  const buttons = h('div', { class: 'buttons' });
  const go = h('button', { type: 'submit', 'aria-keyshortcuts': 'Meta+Enter Control+Enter' });
  const cancel = button('Cancel', { kind: 'ghost', onclick: () => $('#dialog').close() });
  const without = button('Publish without it', { onclick: () => start(true) });

  /** The code that goes out: the folder as it is right now, or the branch as the Mac says that it is. */
  const code = () => (values.branch ? branch ?? codeOf(now, values) : now.git ?? null);
  const versions = () => (!values.branch ? now.versions : branch?.versions ? versionsOver(now.versions, branch.versions, action.bumps) : null);

  /** Installing everything that is missing says what it is. */
  const absent = () => (app.system && action.id === 'install-missing' ? [...new Set(S.apps.flatMap((one) => one.tools.filter((tool) => tool.missing).map((tool) => tool.label)))].join(', ') : '');

  let told = null;
  function drawFacts() {
    const known = { code: code(), versions: versions() };
    const sentence = sentenceOf(now, action, values, known);
    // It is read aloud each time that it says something else, and only then.
    if (written(sentence) !== told) swap(lead, phrase(sentence, 'b'));
    told = written(sentence);
    swap(facts, factList([
      ...(absent() ? [{ id: 'absent', label: 'What is missing', lines: [{ text: A, data: [absent()], kind: 'strong' }] }] : []),
      ...factsBefore(now, action, values, known),
      ...factsOfStore(now, action, values),
      ...[stoppedFact({ app: app.id }, action, values, S.active)].filter(Boolean),
      ...(action.estimateMs >= WORTH_SAYING ? [{ id: 'time', label: 'Usually takes', lines: [{ text: A, data: [duration(action.estimateMs)], kind: 'num' }] }] : []),
    ]));
    facts.hidden = !facts.querySelector('dt');
    // Nobody finds out in the store that a version went out without a word.
    none.hidden = !box || box.writing || notes.required || Boolean(box.text.trim());
  }

  let warned = null;
  /** What a store said that would stop it. It doesn't stop anybody here: since then it can have changed. */
  function drawRefusals() {
    const all = refusalsOf(now.stores, action);
    const told = JSON.stringify(all.map(({ platform, title, at }) => [platform, title, at]));
    if (told === warned) return;
    warned = told;
    refused.hidden = !all.length;
    swap(refused, all.map((one) => refusalNote(now, action, one)));
  }

  /**
   * What it goes with, in a line: everything that is behind it, or nobody would know that it can be changed. What a
   * ready-made action asks explains itself, and what only the project knows goes with its name.
   */
  function drawChoices() {
    if (!choices) return;
    const line = (input) => {
      const isCode = input.type === 'branch';
      const option = input.options.find((one) => one.value === values[input.id]);
      const folder = isCode && !option && (now.git?.branch ? raw(now.git.branch) : 'Your folder as it is now');
      const said = folder || (option && (isCode || option.label === option.value ? raw(option.label) : option.label));
      // On its own, the name of a branch could be of anything.
      const plain = own.has(input.id) || (isCode && (behind.length > 1 || !now.git));
      return said && h('span', {}, !plain && `${t(input.label)}: `, h('b', {}, said));
    };
    swap(summary, behind.map(line).filter(Boolean).flatMap((one, i) => (i ? [raw(' · '), one] : [one])));
  }

  /** What can go wrong, or make it wait. It doesn't stop anybody. */
  function drawRemarks() {
    const { maybe } = lacksOf(now, action);
    const ahead = aheadOf({ place: action.where, stores: talksTo(app, action), takes: withCode && !values.branch }, S.active, (id) => appOf(id)?.name ?? id);
    const said = (...content) => h('p', { class: 'note' }, ...content);
    swap(remarks,
      action.confirm && !app.system && !USUAL.has(action.confirm) && said(action.confirm),
      maybe.length > 0 && h('div', { class: 'note with-button' }, h('span', {}, `${reasonOf(maybe)}, and this may need it.`), lackButton(maybe, askToRun, { kind: 'quiet', small: true })),
      !S.agent.online
        ? said("Your Mac is offline: this stays in the queue and starts when it's back, if that's within 12h.")
        : ahead && said(phrase(ahead)));
    remarks.hidden = !remarks.childNodes.length;
  }

  /** The buttons say what can be done now: publish, wait for the text or go without it, or install what is missing. */
  function drawButtons() {
    const { keys, tools } = lacksOf(now, action);
    const writing = Boolean(box?.writing) && !keys.length && !tools.length;
    // Nobody says yes to a version that isn't in front yet, while its store is asked which one it is.
    const asking = step && now.stores.asking && !versionThatGoes(now.stores, action.recipe, values);
    const deletes = app.system && action.id === 'free-space';
    const label = app.system ? (deletes ? 'Delete them' : 'Install') : verbWith(action, values, { stopped: isStopped(now.stores) }) ?? (everyone ? 'Publish to everyone' : verb);
    // What reaches everyone looks like it. What stops something doesn't: nobody has to think twice before the brake.
    go.className = `btn go ${deletes ? 'danger' : everyone && !isBrake(action, values) ? 'yes' : 'primary'}`;
    // Nobody says yes to a list that isn't in front yet, or that has nothing in it.
    go.disabled = writing || sending || asking || keys.length > 0 || Boolean(goes && !goes.mark);
    swap(go, writing || asking ? [icon('spinner', 'spin'), writing ? 'Waiting for the text' : 'Asking the store'] : [label, h('span', { class: 'shortcut', 'aria-hidden': 'true' }, raw(ENTER))]);
    write(waiting, keys.length ? `Missing: ${keys.map((key) => key.label).join(', ')}` : tools.length ? `${reasonOf(tools)}. Without it, this can't start.` : writing ? "What's new is being written. Wait and read it before it goes out, or publish without it." : '');
    waiting.hidden = !waiting.textContent;
    const { need } = keys.find((key) => CONNECT[key.need]) ?? {};
    const next = need ? h('a', { class: 'btn primary', href: `#/app/${app.id}/configure/${need}` }, CONNECT[need]) : tools.length && !keys.length ? lackButton(tools, askToRun) : go;
    // The same ones stay in their place: whoever is on one of them goes on there.
    const wanted = [cancel, writing && !notes.required && without, next].filter(Boolean);
    if (wanted.length !== buttons.children.length || wanted.some((one, i) => one !== buttons.children[i])) buttons.replaceChildren(...wanted);
  }

  function draw() {
    drawFacts();
    drawRefusals();
    drawChoices();
    drawRemarks();
    drawButtons();
  }

  let asked = 0;
  async function pickBranch(input, value) {
    branch = null;
    const chosen = input.options.find((option) => option.value === value) ?? null;
    const turn = ++asked;
    if (!chosen) return box?.show({ branch: null, label: null, version: now.versions.version ?? '' }, now.notes);
    const more = now.git ? await api.get(`/api/apps/${app.id}/branch?ref=${encodeURIComponent(value)}`).catch(() => null) : null;
    if (!more || turn !== asked) return;
    branch = { branch: chosen.label, changes: 0, ...more };
    draw();
    if (!box) return;
    // A branch can be of another version, with a text of its own.
    const of = more.versions?.version ?? '';
    const kept = await api.get(`/api/apps/${app.id}/notes?version=${encodeURIComponent(of)}`).catch(() => null);
    if (kept && turn === asked) box.show({ branch: value, label: chosen.label, version: of }, kept.notes);
  }

  // ── sending it ─────────────────────────────────────────────────────────────

  let sending = false;
  /** The first thing that is wrong, said next to it. What is behind the line comes to the front. */
  function isWrong() {
    for (const input of others) {
      const value = values[input.id];
      const wrong = input.type === 'choice' && value === null ? 'Choose one of them' : input.type === 'text' && input.required && !value.trim() ? 'This one is needed' : null;
      if (!wrong) continue;
      if (behind.includes(input)) choices.open = true;
      fields.get(input.id).fail(wrong);
      return true;
    }
    return false;
  }

  /** `bare` is without what is new, because somebody said so while it was being written. */
  async function start(bare = false) {
    if (sending || (go.disabled && !bare) || !(bare || go.isConnected) || isWrong()) return;
    write(problem, '');
    if (!bare && box?.problem) return box.fail();
    sending = true;
    drawButtons();
    try {
      if (box && !bare) await box.save(true);
      // For everybody, this button is already the yes: it is to what is in front.
      const { run: one } = await run({ ...values, ...(notes ? { [notes.id]: bare ? '' : box.text } : {}) }, everyone ? { seen: { ...seenOf(now, action, values, { code: code() }), ...(goes && { listing: goes.mark }) } } : {});
      started(one);
    } catch (error) {
      sending = false;
      drawButtons();
      // It changed under this question: what is in front has to be what goes out.
      if (goes && error.body?.changed) goes.look().then(draw);
      const field = fields.get(error.body?.input);
      if (field) return field.fail(error.message);
      swap(problem, error.message, error.body?.run && [' ', h('a', { href: `#/run/${error.body.run}` }, 'See it')]);
    }
  }

  const field = (input) => fields.get(input.id).el;
  const dialog = openDialog(
    h('form', { class: 'ask question', novalidate: true, onsubmit: (event) => {
      event.preventDefault();
      start();
    } },
    h('header', {}, appIcon(app, 52), h('div', {},
      // One that takes no code is about something else than the app: its own name says it.
      h('h2', {}, withCode ? [verb === 'Run' ? 'Run in' : verb, ' ', raw(app.name)] : action.label),
      !app.system && h('p', { class: 'sub' }, withCode ? action.label : raw(app.name)))),
    // What is about to happen is always in sight, as the button that does it is. What is between them goes by.
    lead,
    h('div', { class: 'ask-body' },
      refused, facts, goes?.el,
      front.length > 0 && h('div', { class: 'front' }, action.recipe === 'apple-device' && devicePicker(), front.map(field)),
      box && h('div', { class: 'field' }, h('span', { class: 'label' }, notes.label, none), box.el,
        // Without its code, the version that goes out may not be the one of the folder, and this text is of that one.
        !withCode && notes.help && h('small', {}, notes.help)),
      choices, remarks),
    h('div', { class: 'foot' }, problem, waiting, buttons)),
    () => {
      left.abort();
      stop();
      grows.disconnect();
      box?.save();
      dialog.removeAttribute('aria-describedby');
      dialog.style.height = '';
    },
  );
  dialog.setAttribute('aria-describedby', lead.id);

  const left = new AbortController();
  const on = (type, work, options) => dialog.addEventListener(type, work, { ...options, signal: left.signal });
  // From the keyboard it takes two presses: the one that opens it, and this one.
  on('keydown', (event) => {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.repeat) return;
    event.preventDefault();
    start();
  });
  // The list of what changed opens inside of the window, which stays as it is: what somebody was reading doesn't move.
  on('click', (event) => event.target.closest?.('.since > summary') && (dialog.style.height = getComputedStyle(dialog).height), { capture: true });
  addEventListener('resize', () => (dialog.style.height = ''), { signal: left.signal });
  /** What somebody just opened comes in sight as it grows, until they do something else. */
  let opened = null;
  for (const type of ['pointerdown', 'wheel', 'keydown']) on(type, () => (opened = null), { passive: true, capture: true });
  on('toggle', (event) => (opened = event.target.open ? event.target : null), { capture: true });
  const grows = new ResizeObserver((all) => all.some(({ target }) => target === opened) && opened.scrollIntoView({ block: 'nearest' }));
  for (const one of dialog.querySelectorAll('details')) grows.observe(one);

  const stop = listen((change) => {
    if (!['all', 'apps', 'ai', 'agent', 'run'].includes(change.type)) return;
    now = appOf(app.id) ?? now;
    box?.sync(now);
    draw();
  });
  drawn = true;
  draw();
  goes?.look().then(draw);
  const from = inputs.find((input) => input.type === 'branch');
  if (values.branch) pickBranch(from, values.branch);
  // It says how the folder is now, and what the Mac said last can be a minute old. What takes a version further goes by its store.
  if (withCode) api.post('/api/refresh').catch(() => {});
  if (step) askForYes(app);
}
