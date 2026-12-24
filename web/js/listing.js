// The store listing of an app, as this page knows it: what each store said, what was changed here, and the pictures. What
// is written is kept by itself a moment later, and what another device changes shows up here.

import { changesOf, fieldOf, inStore, isPicture, languageName, languagesSaid, linesOf, picturesSaid, problemsIn, same } from '../shared/listing.mjs';
import { changeCount } from '../shared/notes.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { api } from './api.js';
import { button, h, icon, raw, swap } from './dom.js';
import { appOf } from './state.js';

const SAVE_AFTER = 700;

/** The actions that publish a listing have a page of their own: they aren't one more way to take a version out. */
export const isListing = (action) => RECIPES[action?.recipe]?.listing === true;
export const actionOf = (run) => appOf(run.app)?.actions.find((action) => action.id === run.action) ?? null;

// ── the pictures ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The ones that were already brought, by their address. A picture never changes: another one has another key. */
const brought = new Map();
const MOST = 160;

const addressOf = (app, platform, key, size) => `/api/apps/${app}/listing/${platform}/pictures/${encodeURIComponent(key)}?size=${size}`;

function remember(address, coming) {
  brought.set(address, coming);
  coming.catch(() => brought.delete(address));
  for (const old of [...brought.keys()].slice(0, Math.max(0, brought.size - MOST))) {
    brought.get(old).then((url) => URL.revokeObjectURL(url), () => {});
    brought.delete(old);
  }
  return coming;
}

/** Where a picture is for this page. They go with the session in a header, and an <img> can't send one. */
export function pictureUrl(app, platform, key, size = 'small') {
  const address = addressOf(app, platform, key, size);
  return brought.get(address) ?? remember(address, api.raw(address).then((answer) => answer.blob()).then((blob) => URL.createObjectURL(blob)));
}

/** One that was just added here doesn't have to come back. */
export function knowPicture(app, platform, key, file) {
  for (const size of ['small', 'big']) remember(addressOf(app, platform, key, size), Promise.resolve(URL.createObjectURL(file)));
}

const seen = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    seen.unobserve(target);
    target.dispatchEvent(new Event('seen'));
  }
}, { rootMargin: '300px' });

/** A picture that comes when somebody gets close to it. `alt` says which one it is. It is asked again with a `seen` event. */
export function picture(app, platform, key, alt, size = 'small') {
  const image = h('img', { alt, draggable: 'false' });
  const el = h('span', { class: 'shot-picture is-coming' }, image);
  const bring = async () => {
    try {
      const url = await pictureUrl(app, platform, key, size);
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error("The store didn't give back a picture"));
        image.src = url;
      });
      el.className = 'shot-picture';
    } catch (error) {
      el.className = 'shot-picture is-missing';
      el.title = error.message;
    }
  };
  el.addEventListener('seen', bring);
  seen.observe(el);
  return el;
}

// ── what the panel has of an app ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The listing of an app in each of its stores, and how to change it. `tell` runs when something of it changes, also what
 * is still on its way to the panel.
 */
export function listingOf(id, tell) {
  let stores = null;
  /** What was written and isn't in the panel yet, by store and by «es-419 title». */
  const waiting = { android: new Map(), ios: new Map() };
  /** Why a store couldn't be read, why there is nothing to show, or why something couldn't be kept. */
  const trouble = { android: null, ios: null, loading: null, saving: null };
  const reading = new Set();
  let timer;
  let sending = null;
  let loading = null;

  async function load() {
    loading ??= api.get(`/api/apps/${id}/listing`).finally(() => (loading = null));
    try {
      ({ stores } = await loading);
      trouble.loading = null;
    } catch (error) {
      trouble.loading = error.message;
    }
    tell();
  }

  /** What is changed, with what the panel still doesn't know. */
  function draftOf(platform) {
    const { draft, store } = stores[platform];
    const out = Object.fromEntries(Object.entries(draft).map(([language, fields]) => [language, { ...fields }]));
    for (const { language, field, value, keep } of waiting[platform].values()) {
      const old = out[language]?.[field];
      const present = inStore(platform, store, language, field);
      const next = keep ? old?.value : value;
      if (next == null || same(platform, field, next, present)) delete out[language]?.[field];
      else (out[language] ??= {})[field] = { value: next, base: old && !keep ? old.base : present };
    }
    return out;
  }

  async function send(platform, batch) {
    try {
      const answer = await api.put(`/api/apps/${id}/listing/${platform}`, { changes: batch.map(([, change]) => change) });
      Object.assign(stores[platform], answer);
      trouble.saving = null;
    } catch (error) {
      trouble.saving = error.message;
      // What the panel turns down isn't worth sending again. One of them doesn't take the others with it.
      const no = error.status >= 400 && error.status < 500 && ![401, 408, 429].includes(error.status);
      if (no && batch.length > 1) {
        for (const one of batch) await send(platform, [one]);
        return;
      }
      if (!no) return;
    }
    for (const [key, change] of batch) if (waiting[platform].get(key) === change) waiting[platform].delete(key);
  }

  /** Leaves in the panel what was written. */
  async function flush() {
    clearTimeout(timer);
    if (sending) await sending;
    const platform = Object.keys(waiting).find((one) => waiting[one].size);
    if (!platform) return;
    const before = waiting[platform].size;
    sending = send(platform, [...waiting[platform]]).finally(() => (sending = null));
    await sending;
    tell();
    // More of it may have been written meanwhile. If it didn't go, the next change takes it along.
    if (waiting[platform].size < before && Object.values(waiting).some((one) => one.size)) await flush();
  }

  function change(platform, changes, { soon = false } = {}) {
    for (const one of changes) waiting[platform].set(`${one.language} ${one.field}`, one);
    clearTimeout(timer);
    timer = setTimeout(flush, soon ? 0 : SAVE_AFTER);
    tell();
  }

  async function ask(platform, work) {
    reading.add(platform);
    trouble[platform] = null;
    tell();
    try {
      await flush();
      ({ stores } = await work());
    } catch (error) {
      trouble[platform] = error.message;
    }
    reading.delete(platform);
    tell();
  }

  return {
    get stores() {
      return stores;
    },
    trouble,
    reading,
    /** Whether something is still on its way to the panel. */
    get unsaved() {
      return sending !== null || Object.values(waiting).some((one) => one.size > 0);
    },
    load,
    flush,
    change,
    draftOf,
    changes: (platform) => changesOf(platform, stores[platform].store, draftOf(platform)),
    problems: (platform) => problemsIn(platform, stores[platform].store, draftOf(platform), stores[platform].files),
    /** Asks the store again, through the Mac. */
    read: (platform) => (reading.has(platform) ? null : ask(platform, () => api.post(`/api/apps/${id}/listing/read`, { platform }))),
    async discard(platform) {
      waiting[platform].clear();
      await ask(platform, () => api.delete(`/api/apps/${id}/listing/${platform}`));
    },
    async upload(platform, kind, file) {
      const { key, flattened, picture: facts } = await api.upload(`/api/apps/${id}/listing/${platform}/pictures?kind=${kind}`, file);
      stores[platform].files[key] = facts;
      knowPicture(id, platform, key, file);
      return { key, flattened };
    },
    /** The panel has news of the app: they are only asked for when they are of its listing. */
    sync() {
      const now = appOf(id)?.listing;
      if (stores && !sending && now && Object.entries(now).some(([platform, { stamp }]) => stores[platform]?.stamp !== stamp)) load();
    },
  };
}

// ── what changes, before and after ───────────────────────────────────────────────────────────────────────────────────

const MARK = { out: '−', in: '+', same: '', more: '…' };
const SAYS = { out: 'Before: ', in: 'After: ' };

function textChange({ before, after }) {
  // A long one has its own scroll, and whoever goes with the keyboard has to be able to get there.
  const long = before.length + after.length > 1200;
  return [
    !after && h('p', { class: 'sub' }, 'It is left empty'),
    h('div', { class: `text-diff ${long ? 'is-long' : ''}`.trim(), ...(long ? { tabindex: '0', role: 'group', 'aria-label': 'Before and after' } : {}) }, linesOf(before, after).map(({ is, text }) =>
      h('p', { class: `line-${is}` }, h('span', { class: 'line-sign', 'aria-hidden': 'true' }, raw(MARK[is])), SAYS[is] && h('span', { class: 'sr' }, SAYS[is]), h(is === 'out' ? 'del' : is === 'in' ? 'ins' : 'span', {}, raw(text || ' '))))),
  ];
}

function pictureChange(app, platform, { before, after }) {
  const strip = (label, list, isNew) => list.length > 0 && h('div', { class: 'shots-row' }, h('span', { class: 'sub' }, label), h('ol', { tabindex: '0', 'aria-label': label }, list.map((key, i) => h('li', {}, picture(app, platform, key, `Picture ${i + 1}`), isNew(key) && h('span', { class: 'tag' }, label === 'After' ? 'new one' : 'goes away')))));
  return [h('p', { class: 'sub' }, picturesSaid(before, after)), strip('Before', before, (key) => !after.includes(key)), after.length ? strip('After', after, (key) => !before.includes(key)) : h('p', { class: 'sub' }, 'There will be none left')];
}

/** Each thing that changes, with how it is in the store and how it will be. */
export const changeList = (app, platform, changes) => h('ul', { class: 'listing-changes' }, changes.map((change) =>
  h('li', {}, h('p', { class: 'change-of' }, h('span', { class: 'strong' }, fieldOf(platform, change.field).label), h('span', { class: 'sub' }, raw(languageName(change.language))), change.added && h('span', { class: 'tag' }, 'new language')), isPicture(platform, change.field) ? pictureChange(app, platform, change) : textChange(change))));

/**
 * What goes out, for the question before publishing it: { el, mark, look }. `look` brings what there is at this moment,
 * and `mark` ties the yes to it: without it there is nothing to say yes to, or nobody has seen it yet.
 */
export function goingOut(app, action) {
  const { platform } = action;
  const el = h('div', { class: 'listing-goes' }, h('p', { class: 'sub' }, icon('spinner', 'spin'), 'Looking at what changed'));
  const goes = { el, mark: null };
  goes.look = () => api.get(`/api/apps/${app.id}/listing`).then(({ stores }) => {
    const { store, draft, files, mark } = stores[platform];
    const all = store ? changesOf(platform, store, draft) : [];
    const changes = all.filter((change) => !change.waits);
    const warnings = store ? problemsIn(platform, store, draft, files).filter(({ language, field }) => changes.some((one) => one.language === language && one.field === field)) : [];
    goes.mark = changes.length ? mark : null;
    swap(el,
      h('h3', {}, changes.length ? changeCount(changes.length) : 'There is nothing to publish'),
      warnings.length > 0 && h('ul', { class: 'listing-warnings' }, warnings.map((one) => h('li', { class: one.stops ? 'bad' : 'wait' }, icon(one.stops ? 'cross' : 'hand'), h('span', {}, h('b', {}, fieldOf(platform, one.field).label), raw(` (${languageName(one.language)}): `), one.text)))),
      changeList(app.id, platform, changes),
      changes.length < all.length && h('p', { class: 'note' }, all.length - changes.length === 1 ? 'One more change waits for the next version of the App Store' : `${all.length - changes.length} more changes wait for the next version of the App Store`));
  }, (error) => swap(el, h('p', { class: 'problem' }, error.message)));
  return goes;
}

/** What a job takes to a store, by the job: it was set apart when somebody asked for it, so it never changes. */
const taken = new Map();
/** The jobs whose changes are in front of whoever looks. Nobody says yes to what couldn't be brought. */
const shown = new Set();
export const isInFront = (run) => !isListing(actionOf(run)) || shown.has(run.id);
export function takenBy(run) {
  if (!isListing(actionOf(run))) return null;
  if (!taken.has(run.id)) {
    const el = h('div', { class: 'listing-taken' });
    taken.set(run.id, el);
    const bring = () => api.get(`/api/runs/${run.id}/listing`).then(({ platform, changes }) => {
      swap(el, changeList(run.app, platform, changes));
      shown.add(run.id);
      document.querySelectorAll(`[data-key="allow-${run.id}"]`).forEach((one) => (one.disabled = false));
    }, (error) => {
      if (run.status === 'waiting') return swap(el, h('p', { class: 'problem' }, error.message), button('Try again', { small: true, onclick: bring }));
      el.hidden = true;
      taken.delete(run.id);
    });
    bring();
  }
  return taken.get(run.id);
}

// ── the way in ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The line that takes there from the first tab of an app: in which languages it is, and whether something waits. */
export function listingLine(app) {
  const stores = Object.entries(app.listing ?? {});
  if (!stores.length) return null;
  const languages = [...new Set(stores.flatMap(([, one]) => one.languages))];
  const changes = stores.reduce((sum, [, one]) => sum + one.changes, 0);
  return h('a', { class: 'card row listing-line', href: `#/app/${app.id}/listing`, data: { key: 'listing' } },
    h('span', { class: 'main' }, h('span', { class: 'strong' }, 'Store listing'), h('span', { class: 'sub' }, languages.length ? `Languages: ${languagesSaid(languages)}` : 'Its name, its texts and its screenshots, as people see them.')),
    changes > 0 && h('span', { class: 'tag wait' }, `${changes} to publish`), icon('next', 'chevron'));
}
