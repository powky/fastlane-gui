// Building the page: elements, icons and small text helpers. What people read is translated here, on its way in.

import { language, t } from '../shared/i18n.mjs';

export const $ = (selector, root = document) => root.querySelector(selector);

/** Text that isn't ours, like the name of an app or a commit: it goes in as it is, without looking for a translation. */
export const raw = (text) => document.createTextNode(text ?? '');

/** Changes the text of an element that is already there. */
export const write = (el, text) => (el.textContent = t(text));

const READ = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label']);

/** An element with its attributes, listeners (onclick…) and children. Text always goes in as text. */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'data') Object.assign(el.dataset, value);
    else if (key === 'value') el.value = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : READ.has(key) ? t(value) : value);
  }
  el.append(...children.flat(3).filter((child) => child != null && child !== false && child !== '').map((child) => (child instanceof Node ? child : t(String(child)))));
  return el;
}

/** Whether they are on a keyboard. With a finger nobody needs to see where the focus went back to, and it looks chosen. */
let byKey = false;
addEventListener('keydown', () => (byKey = true), true);
addEventListener('pointerdown', () => (byKey = false), true);

/** The focus, back to a control that was drawn again. Of a choice, to the one that is chosen: it may have gone back. */
export function giveBack(control) {
  const chosen = control?.matches('[role="radio"]') ? $('[aria-checked="true"]', control.parentElement) : null;
  (chosen ?? control)?.focus({ preventScroll: true, focusVisible: byKey || control.matches(':read-write') });
}

/** Replaces what is inside, and gives the focus back to the same control. */
export function swap(el, ...children) {
  const key = el.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  el.replaceChildren(...children.flat(3).filter((child) => child != null && child !== false && child !== '').map((child) => (child instanceof Node ? child : t(String(child)))));
  if (key) giveBack(el.querySelector(`[data-key="${CSS.escape(key)}"]`));
}

const stroke = (body, width = 1.7) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const ICONS = {
  check: stroke('<path d="M3.5 8.5l3 3 6-7"/>', 2.2),
  cross: stroke('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>', 2.2),
  dash: stroke('<path d="M4.5 8h7"/>', 2.2),
  spinner: stroke('<path d="M14 8a6 6 0 1 1-6-6"/>', 2.1),
  clock: stroke('<circle cx="8" cy="8" r="5.8"/><path d="M8 4.8V8l2.2 1.4"/>'),
  hand: stroke('<path d="M8 2.2v6M8 11.6v.2"/><circle cx="8" cy="8" r="6.3"/>'),
  stop: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1.7" fill="currentColor"/></svg>',
  up: stroke('<path d="M8 10.5V3M4.8 6L8 2.8 11.2 6M3 10.5v1.8c0 .7.5 1.2 1.2 1.2h7.6c.7 0 1.2-.5 1.2-1.2v-1.8"/>'),
  play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.2 3.3v9.4a.6.6 0 0 0 .9.5l7.3-4.7a.6.6 0 0 0 0-1L6.1 2.8a.6.6 0 0 0-.9.5z" fill="currentColor"/></svg>',
  download: stroke('<path d="M8 2.5V10M4.8 7L8 10.2 11.2 7M3 13.5h10"/>'),
  copy: stroke('<rect x="5.2" y="5.2" width="8.2" height="8.2" rx="1.8"/><path d="M10.8 5.2V3.9c0-.7-.6-1.3-1.3-1.3H3.9c-.7 0-1.3.6-1.3 1.3v5.6c0 .7.6 1.3 1.3 1.3h1.3"/>'),
  back: stroke('<path d="M9.8 3.5L5.3 8l4.5 4.5"/>', 1.9),
  next: stroke('<path d="M6.2 3.5L10.7 8l-4.5 4.5"/>', 1.9),
  down: stroke('<path d="M3.5 6.2L8 10.7l4.5-4.5"/>', 1.9),
  plus: stroke('<path d="M8 3.2v9.6M3.2 8h9.6"/>', 1.9),
  grid: stroke('<rect x="2.6" y="2.6" width="4.4" height="4.4" rx="1.2"/><rect x="9" y="2.6" width="4.4" height="4.4" rx="1.2"/><rect x="2.6" y="9" width="4.4" height="4.4" rx="1.2"/><rect x="9" y="9" width="4.4" height="4.4" rx="1.2"/>', 1.6),
  sliders: stroke('<path d="M2.5 5h5M11.3 5h2.2M2.5 11h2.2M8.5 11h5"/><circle cx="9.4" cy="5" r="1.8"/><circle cx="6.6" cy="11" r="1.8"/>', 1.6),
  gear: stroke('<circle cx="8" cy="8" r="4.3"/><circle cx="8" cy="8" r="1.4"/><path d="M8 1.7v2M8 12.3v2M1.7 8h2M12.3 8h2M3.55 3.55l1.4 1.4M11.05 11.05l1.4 1.4M12.45 3.55l-1.4 1.4M4.95 11.05l-1.4 1.4"/>', 1.6),
  link: stroke('<path d="M6.5 3.5H4.3c-1 0-1.8.8-1.8 1.8v6.4c0 1 .8 1.8 1.8 1.8h6.4c1 0 1.8-.8 1.8-1.8V9.5M9.3 2.8h3.9v3.9M13 3L7.7 8.3"/>', 1.6),
  finder: stroke('<path d="M2 4.3c0-.5.4-.9.9-.9h3.2l1.5 1.6h5.5c.5 0 .9.4.9.9v6c0 .5-.4.9-.9.9H2.9a.9.9 0 0 1-.9-.9z"/>', 1.6),
  search: stroke('<circle cx="7" cy="7" r="4.3"/><path d="M10.3 10.3l3 3"/>'),
  branch: stroke('<circle cx="4.6" cy="3.6" r="1.7"/><circle cx="4.6" cy="12.4" r="1.7"/><circle cx="11.4" cy="5.2" r="1.7"/><path d="M4.6 5.3v5.4M11.4 6.9c0 2.4-2.6 2.6-4.3 3-1.2.3-2.1.6-2.4 1"/>', 1.5),
  bolt: stroke('<path d="M9 1.8L3.6 9h4l-.7 5.2L12.4 7h-4z"/>', 1.5),
  commit: stroke('<circle cx="8" cy="8" r="2.7"/><path d="M8 1.8v3.5M8 10.7v3.5"/>'),
  wrench: stroke('<path d="M13.6 4.3a3.4 3.4 0 0 1-4.4 4.2l-4.7 4.7a1.4 1.4 0 0 1-2-2l4.7-4.7a3.4 3.4 0 0 1 4.2-4.4L9.3 4.2l2.3 2.3z"/>', 1.4),
  eye: stroke('<path d="M1.6 8S4 3.6 8 3.6 14.4 8 14.4 8 12 12.4 8 12.4 1.6 8 1.6 8z"/><circle cx="8" cy="8" r="2"/>', 1.5),
  'eye-off': stroke('<path d="M6.3 3.9A6 6 0 0 1 8 3.6c4 0 6.4 4.4 6.4 4.4a11 11 0 0 1-1.8 2.3M4 5.1A10.7 10.7 0 0 0 1.6 8S4 12.4 8 12.4a6 6 0 0 0 3-.8M2.4 2.4l11.2 11.2"/>', 1.5),
  help: stroke('<circle cx="8" cy="8" r="6"/><path d="M6.3 6.3a1.75 1.75 0 0 1 3.4.5c0 1.2-1.7 1.4-1.7 2.5M8 11.5v.1"/>', 1.6),
  grip: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="5.7" cy="3.6" r="1.25"/><circle cx="10.3" cy="3.6" r="1.25"/><circle cx="5.7" cy="8" r="1.25"/><circle cx="10.3" cy="8" r="1.25"/><circle cx="5.7" cy="12.4" r="1.25"/><circle cx="10.3" cy="12.4" r="1.25"/></svg>',
  person: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="8" cy="4.9" r="3.1"/><path d="M2.2 14.2c0-3.3 2.6-5 5.8-5s5.8 1.7 5.8 5z"/></svg>',
  phone: stroke('<rect x="4.4" y="1.8" width="7.2" height="12.4" rx="1.8"/><path d="M7.2 11.9h1.6"/>', 1.5),
  passkey: stroke('<circle cx="6" cy="4.9" r="2.6"/><path d="M1.6 13.4c0-2.7 1.9-4.3 4.4-4.3.8 0 1.5.2 2.1.5"/><circle cx="11.9" cy="8" r="2"/><path d="M11.9 10v4M11.9 12.3h1.5"/>', 1.5),
  laptop: stroke('<rect x="3" y="3.4" width="10" height="6.8" rx="1.3"/><path d="M1.6 12.8h12.8"/>', 1.6),
};

export function icon(name, extra = '') {
  const el = h('span', { class: `ic ${extra}`.trim() });
  // Only the constants above end up here.
  el.innerHTML = ICONS[name];
  return el;
}

/** An identifier or a folder, which has no spaces: without room for it, it goes on under its name from one of its dots or slashes. */
export const inParts = (text) => String(text).split(/(?=[./])/).flatMap((part, i) => (i ? [h('wbr'), raw(part)] : [raw(part)]));

/** The guide, in the language of the page: `part` is the heading to open it at, in each language. */
export const guide = (part = {}) => `https://github.com/powky/fastlane-gui/blob/main/README${language() === 'es' ? '.es' : ''}.md${part[language()] ? `#${part[language()]}` : ''}`;

export function button(label, { icon: name, kind = 'quiet', small = false, ...props } = {}) {
  return h('button', { type: 'button', ...props, class: ['btn', kind, small && 'small', props.class].filter(Boolean).join(' ') }, name && icon(name, name === 'spinner' ? 'spin' : ''), label);
}

/**
 * A box for a password, which can be looked at while it is written: on a phone it is the only way to know what was typed.
 * Where there are several, `of` is the name of this one. Returns { el, input }.
 */
export function secretInput({ of = null, ...props } = {}) {
  const input = h('input', { required: true, maxlength: 200, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', ...props, type: 'password' });
  const show = (on) => {
    input.type = on ? 'text' : 'password';
    see.setAttribute('aria-pressed', String(on));
    see.replaceChildren(icon(on ? 'eye-off' : 'eye'));
  };
  const see = h('button', { type: 'button', class: 'see', 'aria-pressed': 'false', 'aria-label': `${t('Show the password')}${of ? `: ${t(of)}` : ''}`, onclick: () => show(input.type === 'password') }, icon('eye'));
  return { el: h('span', { class: 'secret' }, input, see), input };
}

// It is sent covered: that is how a password manager knows what to keep.
document.addEventListener('submit', (event) => event.target.querySelectorAll('.see[aria-pressed="true"]').forEach((see) => see.click()), { capture: true });

let notice;
let toastTimer;
/** A notice that goes away on its own. */
export function toast(message) {
  const el = (notice ??= $('#toast'));
  const question = $('#dialog');
  // With a question open, whatever is outside of it is covered and is not read aloud: the notice goes in, and out with it.
  if (question.open && el.parentElement !== question) {
    question.append(el);
    question.addEventListener('close', () => document.body.append(el), { once: true });
  }
  swap(el, message);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
}

export async function copyText(text, done = 'Copied') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Over plain http the clipboard only opens this way.
    const area = h('textarea', { class: 'offscreen', value: text });
    document.body.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    if (!copied) return toast("Couldn't copy it");
  }
  toast(done);
}

/**
 * The button that takes a text somewhere else, which looks the same wherever it is. `of` says of what it is to whoever
 * listens, and `tight` leaves only its icon where there is no room for its name.
 */
export const copyButton = (text, { done = 'Copied', of = null, tight = false, key = null } = {}) =>
  button('Copy', { icon: 'copy', small: true, class: tight ? 'tight' : '', title: tight ? 'Copy' : null, 'aria-label': of && `${t('Copy')}: ${of}`, data: key && { key }, onclick: () => copyText(typeof text === 'function' ? text() : text, done) });

export function remembered(key, fallback) {
  try {
    return localStorage.getItem(`fastlane-gui:${key}`) ?? fallback;
  } catch {
    return fallback;
  }
}

export function remember(key, value) {
  try {
    if (value == null) localStorage.removeItem(`fastlane-gui:${key}`);
    else localStorage.setItem(`fastlane-gui:${key}`, value);
  } catch {
    /* a private window: it just won't be remembered */
  }
}
