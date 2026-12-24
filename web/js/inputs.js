// What a question asks, one control for each thing: a choice with what each answer means, a text, or the code to build.
// What is wrong is said next to it, and not by the browser.

import { t } from '../shared/i18n.mjs';
import { api } from './api.js';
import { button, h, raw, swap, toast, write } from './dom.js';
import { segmented } from './parts.js';

let made = 0;
/** A longer list goes in a menu: there would be no room for what each answer means. */
const MOST_ROWS = 5;
/** Up to here a text is a line. */
const ONE_LINE = 200;

/** A name that the project gave goes as it is. */
const labelOf = ({ value, label }) => (label === value ? raw(label) : label);

/** The answers one under another, each one with what it means. */
const rows = (input, value, onChange, { id, ...about }) =>
  h('div', { class: 'options', role: 'radiogroup', ...about }, input.options.map((option) =>
    h('label', { class: 'option' }, h('input', { type: 'radio', name: id, value: option.value, checked: option.value === value, onchange: () => onChange(option.value) }), h('span', { class: 'main' }, h('span', { class: 'strong' }, labelOf(option)), option.help && h('span', { class: 'sub' }, option.help)))));

function menu(input, value, onChange, about) {
  const meaning = h('small', {});
  const say = (now) => write(meaning, input.options.find((option) => option.value === now)?.help ?? '');
  say(value);
  return [
    h('select', { ...about, onchange: (event) => (say(event.target.value), onChange(event.target.value)) }, value === null && h('option', { disabled: true, selected: true }, 'Choose'), input.options.map((option) => h('option', { value: option.value, selected: option.value === value }, labelOf(option)))),
    input.options.some((option) => option.help) && meaning,
  ];
}

/**
 * The answers side by side, with what the chosen one means under them: all of them are in sight, and which one is chosen
 * too. Whatever is chosen, it takes the same room: what is under a finger doesn't move.
 */
function inARow(input, value, onChange, { id, ...about }) {
  const meanings = input.options.map((option) => h('small', { data: { of: option.value } }, option.help));
  const say = (now) => meanings.forEach((one) => one.classList.toggle('on', one.dataset.of === now));
  say(value);
  const el = segmented(input.options, value, (next) => (say(next), onChange(next)), input.label);
  for (const [name, said] of Object.entries(about)) el.setAttribute(name, said);
  return h('div', { class: 'in-a-row' }, el, h('div', { class: 'meanings' }, meanings));
}

/** When only one answer is possible there is nothing to choose: what it is, and why. */
const settled = ({ options: [only], why }) => h('p', { class: 'only' }, h('span', { class: 'strong' }, labelOf(only)), h('span', { class: 'sub' }, why ?? only.help));

function choice(input, value, onChange, about, { row }) {
  if (input.options.length === 1) return settled(input);
  if (row) return inARow(input, value, onChange, about);
  const tells = value === null || input.options.some((option) => option.help);
  if (tells && input.options.length <= MOST_ROWS) return rows(input, value, onChange, about);
  const short = input.options.length <= 4 && input.options.reduce((sum, option) => sum + t(option.label).length, 0) <= 46;
  return short && !tells ? segmented(input.options, value, onChange, input.label) : menu(input, value, onChange, about);
}

function text(input, value, onChange, { id, ...about }) {
  const props = { ...about, id, maxlength: input.max, 'aria-required': input.required ? 'true' : null, value, oninput: (event) => onChange(event.target.value) };
  return input.max <= ONE_LINE ? h('input', { type: 'text', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', ...props }) : h('textarea', { rows: 3, ...props });
}

/** Which code to build: the folder as it is, or a branch, which goes to a copy of its own. */
function branches(input, value, onChange, about, { app }) {
  const select = h('select', { ...about, onchange: (event) => onChange(event.target.value) });
  const draw = (all) => {
    input.options = all;
    const chosen = select.value || value;
    const list = (remote) => all.filter((branch) => branch.remote === remote).map((branch) => h('option', { value: branch.value, selected: branch.value === chosen }, raw(branch.label)));
    const [here, there] = [list(false), list(true)];
    swap(select, h('option', { value: '' }, app.git ? `Your folder as it is now (${app.git.branch})` : 'Your folder as it is now'), here.length > 0 && h('optgroup', { label: 'Branches on this Mac' }, here), there.length > 0 && h('optgroup', { label: 'Branches on the server' }, there));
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
  return [select, h('small', {}, "A branch is built in a copy of its own: your folder isn't touched. ", app.git && look)];
}

/**
 * The control of an input, with its name, what it is, and room for what is wrong: { el, fail }. `why` is the reason to have
 * it in front, when nobody has answered it yet, and with `row` its answers go side by side.
 */
export function inputField(app, input, value, onChange, { why = null, row = false } = {}) {
  const id = `input-${++made}`;
  const problem = h('p', { class: 'problem', id: `${id}-problem`, role: 'alert' });
  const change = (next) => {
    fail(null);
    onChange(next);
  };
  const about = { id, 'aria-labelledby': `${id}-label`, 'aria-describedby': [`${id}-help`, `${id}-problem`].join(' ') };
  const control = { choice, text, branch: branches }[input.type](input, value, change, about, { app, row });
  // Of what is one control, pressing its name goes to it.
  const single = [control].flat().some((one) => one?.id === id);
  const name = h(single ? 'label' : 'span', { class: 'label', id: `${id}-label`, for: single ? id : null }, input.label, input.type === 'text' && !input.required && h('span', { class: 'optional' }, ' optional'));
  const el = h('div', { class: 'field entry', data: { input: input.id } }, name, (why || input.help) && !(input.type === 'choice' && input.options.length === 1) && h('small', { id: `${id}-help` }, input.help, input.help && why && ' ', why && h('span', { class: 'why' }, why)), control, problem);

  /** Says what is wrong with it, and takes whoever is there to it. Without a text, it is right again. */
  function fail(message) {
    write(problem, message ?? '');
    el.classList.toggle('wrong', Boolean(message));
    const first = el.querySelector(':is(input,select,textarea,button)');
    if (message) first?.setAttribute('aria-invalid', 'true');
    else el.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid');
    if (message) first?.focus();
  }
  return { el, fail };
}
