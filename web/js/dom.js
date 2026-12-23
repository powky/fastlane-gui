// Building the page: elements, icons and small text helpers.

export const $ = (selector, root = document) => root.querySelector(selector);

/** An element with its attributes, listeners (onclick…) and children. Text always goes in as text. */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'data') Object.assign(el.dataset, value);
    else if (key === 'value') el.value = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(3).filter((child) => child != null && child !== false && child !== '').map((child) => (child instanceof Node ? child : String(child))));
  return el;
}

/** Replaces what is inside, and gives the focus back to the same control. */
export function swap(el, ...children) {
  const key = el.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  el.replaceChildren(...children.flat(3).filter((child) => child != null && child !== false && child !== ''));
  if (key) el.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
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
  link: stroke('<path d="M6.5 3.5H4.3c-1 0-1.8.8-1.8 1.8v6.4c0 1 .8 1.8 1.8 1.8h6.4c1 0 1.8-.8 1.8-1.8V9.5M9.3 2.8h3.9v3.9M13 3L7.7 8.3"/>', 1.6),
  finder: stroke('<path d="M2 4.3c0-.5.4-.9.9-.9h3.2l1.5 1.6h5.5c.5 0 .9.4.9.9v6c0 .5-.4.9-.9.9H2.9a.9.9 0 0 1-.9-.9z"/>', 1.6),
  search: stroke('<circle cx="7" cy="7" r="4.3"/><path d="M10.3 10.3l3 3"/>'),
  laptop: stroke('<rect x="3" y="3.4" width="10" height="6.8" rx="1.3"/><path d="M1.6 12.8h12.8"/>', 1.6),
};

export function icon(name, extra = '') {
  const el = h('span', { class: `ic ${extra}`.trim() });
  // Only the constants above end up here.
  el.innerHTML = ICONS[name];
  return el;
}

export function button(label, { icon: name, kind = 'quiet', small = false, ...props } = {}) {
  return h('button', { type: 'button', ...props, class: ['btn', kind, small && 'small', props.class].filter(Boolean).join(' ') }, name && icon(name), label);
}

let toastTimer;
export function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
}

export async function copyText(text, done = 'Copiado') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Over plain http the clipboard only opens this way.
    const area = h('textarea', { class: 'offscreen', value: text });
    document.body.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    if (!copied) return toast('No se pudo copiar');
  }
  toast(done);
}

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
