// The shell of the panel: the door, the list of apps on the side, and the screen that goes with the address.

import { STATUS, duration, when } from '../shared/format.mjs';
import { language, pickLanguage, setLanguage, setMachine, t } from '../shared/i18n.mjs';
import { api, setSession, signedIn, whenSignedOut } from './api.js';
import { $, button, guide, h, icon, raw, remembered, swap, toast } from './dom.js';
import { appIcon, macLine } from './parts.js';
import { openDialog } from './sheet.js';
import { appOf, connect, launchedFrom, listen, S } from './state.js';
import { addView, newView } from './views/add.js';
import { appView } from './views/app.js';
import { configureView } from './views/configure.js';
import { doorView } from './views/door.js';
import { homeView } from './views/home.js';
import { listingView } from './views/listing.js';
import { runView } from './views/run.js';
import { applyTheme, settingsView } from './views/settings.js';

const ROUTES = [
  [/^\/?$/, homeView, null],
  [/^\/app\/([a-z0-9-]+)(?:\/(actions|history))?$/, appView, () => '#/'],
  // «edit» is what it was called before.
  [/^\/app\/([a-z0-9-]+)\/(?:configure|edit)(?:\/([a-z-]+))?$/, configureView, () => '#/'],
  [/^\/app\/([a-z0-9-]+)\/listing$/, listingView, (id) => `#/app/${id}`],
  [/^\/run\/([\w-]+)$/, runView, (id) => (!view?.app ? '#/' : appOf(view.app)?.system ? launchedFrom.get(id)?.href ?? view.up ?? '#/settings' : stepOf(id) ?? cameFrom.get(view.app) ?? `#/app/${view.app}`)],
  [/^\/add$/, addView, () => '#/'],
  [/^\/new\/(.+)$/, newView, () => '#/add'],
  [/^\/settings(?:\/(access|phone|remote|approval|accounts))?$/, settingsView, () => '#/'],
];

const NAME = 'fastlane-gui';
/** A job that was launched from a page with something half way, like the steps of a store, goes back to it and not to a tab. */
const stepOf = (id) => [launchedFrom.get(id)?.href].find((href) => /^#\/app\/[^/]+\/(configure|listing)/.test(href)) ?? null;

let view = null;
let back = null;
const root = $('#root');
const side = h('nav', { class: 'side', 'aria-label': 'Apps' });
const bar = h('header', { class: 'bar' });
const main = h('main', { id: 'main', tabindex: '-1' });
/** How far down each screen was, to find it like that when coming back. */
const places = new Map();
/** The tab of each app that was open last: a run goes back to it. */
const cameFrom = new Map();
let here = null;
let returning = false;
globalThis.navigation?.addEventListener('navigate', (event) => (returning = event.navigationType === 'traverse'));
addEventListener('scroll', () => here !== null && places.set(here, scrollY), { passive: true });

function drawShell() {
  const here = view?.app ?? null;
  const path = location.hash.slice(1) || '/';
  /** What is going in an app, and what waits for a person in it: one of them doesn't hide the other. */
  const statesIn = (id) => {
    const mine = new Set(S.active.filter((run) => run.app === id).map((run) => run.status));
    return [['running', 'queued'].find((status) => mine.has(status)), mine.has('waiting') && 'waiting'].filter(Boolean);
  };
  const { state, text, title } = macLine();
  const item = (href, current, ...content) => h('a', { href, class: 'item', 'aria-current': current ? 'page' : null, data: { key: `side-${href}` } }, ...content);
  swap(
    side,
    h('a', { class: 'home', href: '#/', data: { key: 'side-home' } }, h('img', { src: '/icon.svg', alt: '', width: 26, height: 26 }), NAME),
    item('#/', path === '/', icon('grid'), 'Your apps'),
    h('div', { class: 'apps' }, S.apps.map((app) =>
      item(`#/app/${app.id}`, here === app.id, appIcon(app, 24), h('span', { class: 'name' }, raw(app.name)), statesIn(app.id).map((status) => h('span', { class: `pulse ${status}`, title: STATUS[status] }, h('span', { class: 'sr' }, STATUS[status])))))),
    item('#/add', path === '/add' || path.startsWith('/new/'), icon('plus'), 'Add an app'),
    h('div', { class: 'foot' }, h('p', { class: `mac ${state}`, title }, h('i'), text), item('#/settings', path.startsWith('/settings'), icon('gear'), 'Settings'), h('a', { href: guide(), class: 'item', target: '_blank', rel: 'noreferrer', data: { key: 'side-help' } }, icon('help'), 'Help')),
  );
  const up = back?.();
  swap(
    bar,
    up ? h('a', { class: 'icon-btn', href: up, 'aria-label': 'Back', data: { key: 'back' } }, icon('back')) : h('img', { src: '/icon.svg', alt: '', width: 28, height: 28 }),
    h('span', { class: up ? 'strong name' : 'strong' }, up ? (here ? appOf(here)?.name ?? '' : view?.title ?? '') : NAME),
    // All right is a dot. What isn't says so, also where there is little room.
    h('span', { class: `mac ${state}`, title: text }, h('i'), state === 'on' ? h('span', { class: 'sr' }, text) : S.online ? 'Mac offline' : 'No connection'),
    h('a', { class: 'icon-btn', href: '#/settings', 'aria-label': 'Settings', data: { key: 'settings' } }, icon('gear')),
  );
  document.title = view?.title ? `${t(view.title)} · ${NAME}` : S.active.some((r) => r.status === 'running') ? `● ${NAME}` : NAME;
}

/** They said yes to losing what they had half written. */
let leaving = false;

function askToLeave(path) {
  // The address goes back to what is on the screen until they answer.
  history.replaceState(null, '', `#${here}`);
  openDialog(h('div', { class: 'ask' },
    h('header', {}, h('div', {}, h('h2', {}, 'Leave without saving?'))),
    h('p', {}, 'What you changed here will be lost.'),
    h('div', { class: 'buttons' }, button('Stay', { kind: 'ghost', onclick: () => $('#dialog').close() }), button('Leave without saving', { kind: 'danger', onclick: () => {
      leaving = true;
      location.hash = `#${path}`;
    } }))));
}

function go() {
  const path = location.hash.slice(1) || '/';
  if (view?.unsaved && !leaving && here !== null) return askToLeave(path);
  leaving = false;
  const route = ROUTES.map(([pattern, make, up]) => [pattern.exec(path), make, up]).find(([found]) => found);
  $('#dialog').open && $('#dialog').close();
  const isBack = here !== null && (returning || back?.() === `#${path}`);
  returning = false;
  const first = here === null;
  const byTab = Boolean(document.activeElement?.closest('.app-tabs'));
  const [from, job] = [/^\/app\/([a-z0-9-]+)/.exec(here ?? '')?.[1] ?? view?.app, /^\/run\/([\w-]+)$/.exec(path)?.[1]];
  // From one installation to the next, it is still for the app of the first one.
  const origin = appOf(from)?.system ? launchedFrom.get(here.slice(5)) : from && { app: from, href: `#${here}` };
  if (origin && job && !launchedFrom.has(job)) launchedFrom.set(job, origin);
  here = null;
  view?.dispose?.();
  const [found, make, up] = route ?? [[], homeView, null];
  back = up && (() => up(...found.slice(1)));
  view = make(found.slice(1));
  if (/^\/app\/[^/]+(\/(actions|history))?$/.test(path)) cameFrom.set(view.app, `#${path}`);
  main.replaceChildren(view.el);
  scrollTo(0, isBack ? places.get(path) ?? 0 : 0);
  here = path;
  drawShell();
  // Whoever goes with the keyboard, or listens to the page, goes on from the new screen.
  if (!first) ((byTab && main.querySelector('.app-tabs [aria-current]')) || main).focus({ preventScroll: true });
  // On a phone the bar takes the title when the one of the page goes out of sight.
  heading.disconnect();
  bar.classList.remove('scrolled');
  const head = view.el.querySelector('.page-head');
  if (head) heading.observe(head);
}

const heading = new IntersectionObserver(([entry]) => bar.classList.toggle('scrolled', !entry.isIntersecting), { rootMargin: '-60px 0px 0px' });

/** What waits for a yes is said when it comes, wherever they are looking. The rest, when it ends. */
function announce({ run, before }) {
  // Nobody said yes to this one: whoever is looking has to know that it goes out, while it can still be stopped.
  if (!before && run.asked?.auto && ['queued', 'running'].includes(run.status)) toast(raw(`${t(appOf(run.app)?.name ?? run.app)}: ${t(run.label)}. ${t('It goes out to everyone without waiting for you')}`));
  const asks = before?.status !== 'waiting' && run.status === 'waiting';
  if (!asks && (before?.status !== 'running' || run.status === 'running')) return;
  const text = `${t(appOf(run.app)?.name ?? run.app)}: ${t(run.label)}, ${t(STATUS[run.status]).toLowerCase()}${run.startedAt && run.endedAt ? `, ${duration(run.endedAt - run.startedAt)}` : ''}`;
  toast(raw(text));
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
    const note = new Notification(t(asks ? 'Waiting for you' : run.status === 'ok' ? 'Release ready' : 'A release needs attention'), { body: text, icon: '/icon-512.png', tag: run.id });
    note.onclick = () => {
      window.focus();
      location.hash = `#/run/${run.id}`;
      note.close();
    };
  }
}

async function enter() {
  // With the keyboard, the list of apps is a dozen presses before anything of the page.
  const skip = button('Skip to the page', { kind: 'primary', small: true, class: 'skip', onclick: () => main.focus() });
  root.replaceChildren(h('div', { class: 'shell' }, skip, side, h('div', { class: 'content' }, bar, main)));
  main.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'card list' }, [1, 2, 3].map(() => h('div', { class: 'row skeleton' }, h('i'), h('span'))))));
  let started = false;
  listen((change) => {
    if (!started) {
      if (change.type !== 'all') return;
      started = true;
      window.addEventListener('hashchange', go);
      go();
      return;
    }
    view.update?.(change);
    if (change.type === 'run') announce(change);
    if (change.type === 'door' && change.came) toast(cameIn(change.came));
    if (change.type !== 'phases') drawShell();
  });
  connect();
}

/** Who just signed in, for whoever has the page open: with a code of this page, or from outside. */
const cameIn = ({ device, how }) => (how === 'device' ? `${device.replace(' on ', ' · ')} signed in with your code` : `${device.replace(' on ', ' · ')} signed in from outside`);

async function door(message, start = null) {
  // With another tab of this browser in, this one is in too.
  addEventListener('storage', ({ key, newValue }) => key === 'fastlane-gui:session' && newValue && location.reload());
  root.replaceChildren(await doorView({ onEnter: () => location.reload(), message, start }));
}

setLanguage(remembered('language', null) ?? document.documentElement.dataset.language ?? pickLanguage(navigator.languages));
setMachine(document.documentElement.dataset.machine);
document.documentElement.lang = language();
document.title = NAME;
applyTheme();
whenSignedOut(() => door('Your session ended. Sign in again.'));
setInterval(() => {
  for (const el of document.querySelectorAll('.ago[data-ts]')) el.textContent = t(when(Number(el.dataset.ts)));
}, 30_000);

// «/» goes to what looks for something in the page, as in most tools of whoever writes code.
addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || $('#dialog').open || ['input', 'textarea', 'select'].includes(event.target.localName)) return;
  const search = [...main.querySelectorAll('input[type="search"]')].find((one) => one.checkVisibility());
  if (!search) return;
  event.preventDefault();
  search.focus();
});

addEventListener('beforeunload', (event) => view?.unsaved && event.preventDefault());

// Whoever has the page open and uses it isn't gone, although it asks the panel for nothing: it says so now and then.
let toldAt = Date.now();
for (const what of ['pointerdown', 'keydown']) {
  addEventListener(what, () => {
    if (!signedIn() || Date.now() - toldAt < 5 * 60_000) return;
    toldAt = Date.now();
    api.get('/api/session').catch(() => {});
  }, { passive: true, capture: true });
}

// `start` creates the first password, and `enter` lets this device in with the code that another one shows.
const LINK = /^#\/(start|enter)\/([\w-]+)$/;
const [, how, code] = LINK.exec(location.hash) ?? [];
// With the page open already, a link like that only changes the end of its address: it is loaded again to go in by it.
addEventListener('hashchange', (event) => {
  if (!LINK.test(location.hash)) return;
  event.stopImmediatePropagation();
  location.reload();
});
// They work once, and must not stay in the history.
if (code) history.replaceState(null, '', '/');
// Safari on an iPhone brings that address back when the page is loaded again: whoever is in by then has nothing to create.
const isIn = how === 'start' && signedIn() && (await api.get('/api/session').then(({ ok }) => ok, () => false));
if (how === 'enter') {
  try {
    setSession((await api.post('/api/enter', { code })).token);
    enter();
  } catch (error) {
    signedIn() ? enter() : door(error.message);
  }
} else if (signedIn() && (!code || isIn)) enter();
else door(null, code);
