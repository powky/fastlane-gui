// Steps that somebody takes in other places, like the console of a store, and comes back from. One is open. The ones that
// are done close, and this browser remembers which one they were at: tomorrow it goes on from there.

import { button, copyButton, h, icon, raw, remember, remembered } from './dom.js';

export const linkTo = ({ label, url }, kind = 'quiet') => h('a', { class: `btn ${kind} small`, href: url, target: '_blank', rel: 'noreferrer' }, label, icon('link'));

/** Something to take somewhere else as it is: an email, an identifier, a command. */
export const copyLine = (text, done = 'Copied') => h('div', { class: 'copy-line' }, h('code', { class: 'mono' }, raw(text)), copyButton(text, { done, of: text }));

/** A few steps that are done in one go: a list is enough. What the first one takes somewhere else goes right under it. */
export const stepList = (steps, taken = null) => h('ol', { class: 'few-steps' }, steps.map((step, i) => h('li', {}, step, i === 0 && taken)));

export const placeOf = (name) => Number(remembered(`walk:${name}`, 0)) || 0;
export const forget = (name) => remember(`walk:${name}`, null);

/**
 * `steps` are { title, text, note, link }. `inside(step)` is what the panel puts in one of them, and `press(step)` the
 * button of something that is done right here, which is a quiet one (`ghost`) once it is done. `end` goes in the last one
 * instead of its «Done»: a form that ends it all.
 * `onMove` hears about each step that is taken.
 */
export function walk(name, steps, { inside = () => null, press = () => null, end = null, onMove = () => {} } = {}) {
  const el = h('ol', { class: 'walk' });
  let at = Math.min(placeOf(name), end ? steps.length - 1 : steps.length);

  function go(next, focus = true) {
    at = next;
    remember(`walk:${name}`, at || null);
    draw();
    // Whoever goes with the keyboard goes on from the step that comes.
    if (focus) (el.children[Math.min(at, steps.length - 1)]?.querySelector('summary'))?.focus({ preventScroll: true });
    onMove(at);
  }

  function draw() {
    el.replaceChildren(...steps.map((step, i) => {
      const last = i === steps.length - 1;
      const state = i < at ? 'done' : i === at ? 'now' : 'next';
      const pressed = press(step);
      // What is to be done now is the main thing here. When that is already done, going on is.
      const waits = Boolean(step.link || (pressed && !pressed.classList.contains('ghost')));
      const body = last && end ? end : [
        h('div', { class: 'buttons' },
          pressed,
          step.link && linkTo(step.link, state === 'now' ? 'primary' : 'quiet'),
          step.more && linkTo(step.more, 'ghost'),
          state !== 'done' && button(last ? 'Done' : 'Done, next', { icon: 'check', kind: state === 'now' && !waits ? 'primary' : 'ghost', small: true, onclick: () => go(i + 1), data: { key: `walk-${name}-${i}` } })),
      ];
      return h('li', { class: state, 'aria-current': state === 'now' ? 'step' : null },
        h('details', { open: state === 'now' },
          h('summary', { data: { key: `walk-${name}-${i}-title` } }, h('i', { 'aria-hidden': 'true' }, state === 'done' ? icon('check') : String(i + 1)), h('span', { class: 'strong' }, step.title), state === 'done' && h('span', { class: 'sr' }, ', done')),
          h('div', { class: 'step' }, h('p', {}, step.text), inside(step), step.note && h('p', { class: 'sub' }, step.note), last && end && step.link && h('div', { class: 'buttons' }, linkTo(step.link, 'ghost')), body)));
    }));
  }

  draw();
  return {
    el,
    /** Straight to the last one, for who already has what the others get. */
    skip: () => go(steps.length - 1),
    get at() {
      return at;
    },
  };
}
