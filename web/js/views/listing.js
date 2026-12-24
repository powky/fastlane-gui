// The page of an app in each store: its texts and its pictures, in every language. What the store has is brought by the
// Mac. What is changed here is kept by itself and reaches nobody until somebody publishes it, which is a job like the others.

import { when } from '../../shared/format.mjs';
import { t } from '../../shared/i18n.mjs';
import { BIGGEST, canGo, inStore, isNameLocked, isPicture, kindFor, languageName, languagesOf, languageWord, LISTING, LONGEST, pictureIn, pictureProblems, sizesOf } from '../../shared/listing.mjs';
import { changeCount, STORE, storeName } from '../../shared/notes.mjs';
import { ACCOUNT, accountFor } from '../../shared/stores.mjs';
import { api } from '../api.js';
import { askToRun } from '../ask.js';
import { $, button, h, icon, raw, remember, remembered, swap, toast, write } from '../dom.js';
import { actionOf, isListing, listingOf, picture } from '../listing.js';
import { sortable } from '../order.js';
import { appIcon, jobList, segmented } from '../parts.js';
import { openDialog } from '../sheet.js';
import { appOf, arrives, listen, S } from '../state.js';
import { appTop, inTabs } from './app-tabs.js';
import { busy } from './form.js';
import { needRows } from './needs.js';

/** What a store said this long ago can be another thing now: it is read again when somebody comes. */
const OLD = 3600e3;
const ADD = '+';

const drawn = new WeakMap();
/** Draws a piece again only when what it `says` is another thing: a button that is being pressed has to stay where it is. */
function refresh(el, says, make) {
  const now = JSON.stringify(says);
  if (drawn.get(el) === now) return;
  drawn.set(el, now);
  swap(el, make());
}

/** What is wrong with something, or could be. The mark says the same as the color. */
const problemList = (problems) => problems.map((one) => h('p', { class: one.stops ? 'bad' : 'wait' }, icon(one.stops ? 'cross' : 'hand'), h('span', {}, one.file && [h('b', {}, raw(one.file)), raw(': ')], one.text)));

/** How the version of the App Store is, and what can be published with it: it is said before anybody writes. */
function versionNote(store) {
  if (!store.version) return 'The App Store has no version of this app yet. What you write stays here until there is one.';
  const { name, state, open } = store.version;
  if (isNameLocked(store)) return `This app is in review for another system, like the Mac. Until that ends, its name, its subtitle and its privacy policy can't change, and it takes no new language. The rest is saved in version ${name}.`;
  if (open === 'all') return `This is version ${name}, which isn't for sale yet. What you publish is saved in it, and people see it when it goes out.`;
  if (open === 'texts') return `Version ${name} is waiting for its review: its texts can change, and its screenshots can't until it ends.`;
  if (open === 'always') return `Version ${name} is for sale, and there is no other one to edit. Now only the promotional text can be published: the rest that you write stays here, and goes with the next version.`;
  return state === 'IN_REVIEW' ? `Apple is reviewing version ${name}, and until it ends nothing can change. What you write stays here.` : `Version ${name} is on its way out, and nothing in it can change. What you write stays here, and goes with the next one.`;
}

export function listingView([id]) {
  const tabs = inTabs();
  const [saidStore, saidLanguage] = (remembered(`listing:${id}`, '') ?? '').split(' ');
  let platform = saidStore || 'android';
  let language = saidLanguage || null;
  /** A language that somebody is adding, until something is written in it. */
  let extra = null;
  /** The kinds of pictures that somebody asked for, besides the usual ones. */
  const asked = new Set();
  /** What couldn't be added, by kind: the names of the files and why. */
  const refused = new Map();
  let fields = new Map();
  let kinds = new Map();
  let built = null;

  const listing = listingOf(id, () => draw());
  // Its tab already looks chosen, so nobody thinks of pressing it to go back. On a phone, the bar has its own way.
  const up = h('a', { class: 'way-back', href: `#/app/${id}`, data: { key: 'up' } });
  const top = tabs ? appTop(id, '') : { el: h('header', { class: 'page-head' }), draw() {
    const app = appOf(id);
    swap(this.el, app && appIcon(app, 48), h('div', { class: 'title' }, h('h1', {}, 'Store listing'), h('p', { class: 'sub' }, h('a', { href: `#/app/${id}` }, raw(app?.name ?? id)))));
  } };
  // The other jobs of the app are in its tabs: here, on a phone, they would be the whole first screen.
  const jobs = jobList({ app: id, only: (run) => isListing(actionOf(run)) });
  const gone = h('p', { class: 'empty' }, 'This app is no longer in the panel.');
  const where = h('div', { class: 'listing-where' });
  const status = h('p', { class: 'sub listing-status' });
  const head = h('section', { class: 'section' },
    h('div', { class: 'listing-head' }, h('div', { class: 'title' }, up, tabs && h('h2', {}, 'Store listing'), h('p', { class: 'sub' }, 'What people see in the store before they install the app. Nothing changes there until you publish it.')), where),
    status);
  const note = h('p', { class: 'note' });
  const connect = h('section', { class: 'section steps' });
  const soon = h('div', { class: 'card list' });
  const news = h('div', { class: 'note listing-new' });
  const texts = h('div', { class: 'card listing-texts' });
  const shots = h('div', { class: 'card list listing-kinds' });
  const more = h('div', { class: 'listing-more' });
  const part = (label, about, ...content) => h('section', { class: 'part' }, h('div', { class: 'part-about' }, h('h2', {}, label), h('p', { class: 'sub' }, about)), h('div', { class: 'section' }, ...content));
  const textPart = part('Texts', 'It is saved as you write.', texts);
  const shotPart = part('Screenshots', 'They go in this order. The first ones are the ones that people see when they search.', shots, more);
  const parts = h('div', { class: 'parts' }, news, textPart, shotPart);
  const says = h('div', { class: 'bar-says' });
  const acts = h('div', { class: 'buttons' });
  const bar = h('div', { class: 'savebar listing-bar', role: 'region', 'aria-label': 'Not published yet', hidden: true }, says, acts);
  /** What a move left, and how reading the store goes, for whoever doesn't see it. */
  const live = h('p', { class: 'sr', 'aria-live': 'assertive' });
  const calm = h('p', { class: 'sr', role: 'status' });
  const body = h('div', { class: 'tab' }, head, note, connect, soon, parts, bar, live, calm);
  const el = h('div', { class: 'page listing' }, top.el, gone, jobs.el, body);

  const here = () => listing.stores?.[platform] ?? null;
  const valueOf = (field, lang = language, at = platform) => listing.draftOf(at)[lang]?.[field]?.value ?? inStore(at, listing.stores[at].store, lang, field);
  const picturesOf = (kind, lang, at) => valueOf(kind, lang, at) ?? [];
  const accountIn = (app) => accountFor(S.accounts, app.setup, platform);
  const stay = () => remember(`listing:${id}`, `${platform} ${language ?? ''}`);

  // ── a text ────────────────────────────────────────────────────────────────

  function textBox(field) {
    const about = LISTING[platform].texts[field];
    const name = `listing-${field}`;
    const props = {
      id: name, data: { key: name, field }, maxlength: LONGEST, 'aria-describedby': `${name}-says`, ...(about.address ? { inputmode: 'url', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'https://' } : { lang: language, spellcheck: 'true' }),
      oninput: () => listing.change(platform, [{ language, field, value: area.value }]),
      onblur: () => listing.flush(),
    };
    // One of a single line that is long is seen whole on a phone too: its box grows, and Enter does nothing in it.
    const grows = !about.lines && about.max > 60;
    const area = about.lines ? h('textarea', { ...props, rows: about.max > 1000 ? 8 : 3 })
      : grows ? h('textarea', { ...props, rows: 1, class: 'one-line', onkeydown: (event) => /^Enter$/.test(event.key) && !event.isComposing && event.preventDefault() }) : h('input', { type: 'text', ...props });
    const marks = h('span', { class: 'field-marks' });
    const count = h('span', { class: 'field-count num' });
    const under = h('div', { class: 'field-under', id: `${name}-says` });
    const undo = button('Back to what the store has', { kind: 'link', small: true, 'aria-label': `${t('Back to what the store has')}: ${t(about.label)}`, data: { key: `${name}-undo` }, onclick: () => {
      area.value = inStore(platform, here().store, language, field) ?? '';
      listing.change(platform, [{ language, field, value: null }], { soon: true });
      area.focus();
    } });
    return {
      el: h('div', { class: `field ${about.lines || about.address || grows ? 'wide' : ''}` }, h('div', { class: 'field-head' }, h('label', { class: 'label', for: name }, about.label), marks, count), area, under),
      area,
      sync({ store, change, problems }) {
        const value = change ? change.after : inStore(platform, store, language, field) ?? '';
        // What is being written here is newer than what the panel says.
        if (area.value !== value && document.activeElement !== area) area.value = value;
        count.textContent = about.max ? `${area.value.length}/${about.max}` : '';
        count.classList.toggle('bad', area.value.trim().length > about.max);
        const later = !canGo(platform, store, field, inStore(platform, store, language, field) === null);
        const stops = problems.some((one) => one.stops);
        area.setAttribute('aria-invalid', String(stops));
        drawMarks(marks, change, later, store);
        refresh(under, [problems, change?.stale && [change.before, change.after], !change], () => [
          change?.stale ? staleBox(field, change, about.label) : problemList(problems),
          !problems.length && !change && about.help && h('p', { class: 'sub' }, about.help),
          change && !change.stale && undo,
        ]);
      },
    };
  }

  const drawMarks = (el, change, later, store) => refresh(el, [Boolean(change), later, isNameLocked(store)], () => [change && h('span', { class: 'tag' }, 'changed'), later && h('span', { class: 'tag' }, isNameLocked(store) ? 'after that review' : 'with the next version')]);

  /** One that has its own scroll, where whoever goes with the keyboard has to be able to get. */
  const isLong = (text) => text.length > 250 || text.split('\n').length > 8;
  /** Somebody changed it in the store after this was written: a person says which one stays. */
  const staleBox = (field, change, label) => h('div', { class: 'note trouble-note' },
    h('p', {}, 'Somebody changed it in the store after you wrote this. Now it has:'),
    isPicture(platform, field) ? h('ol', { class: 'shots-now', tabindex: '0', 'aria-label': 'What the store has now' }, change.before.map((key, i) => h('li', {}, picture(id, platform, key, `Picture ${i + 1}`)))) : h('p', { class: 'notes', ...(isLong(change.before) ? { tabindex: '0', role: 'group', 'aria-label': 'What the store has now' } : {}) }, change.before ? raw(change.before) : h('span', { class: 'sub' }, 'Nothing')),
    h('div', { class: 'news-tools' },
      button('Keep mine', { small: true, 'aria-label': `${t('Keep mine')}: ${t(label)}`, onclick: () => listing.change(platform, [{ language, field, value: change.after, keep: true }], { soon: true }) }),
      button('Use the one of the store', { small: true, 'aria-label': `${t('Use the one of the store')}: ${t(label)}`, onclick: () => listing.change(platform, [{ language, field, value: null }], { soon: true }) })));

  // ── the pictures of a device ──────────────────────────────────────────────

  const setPictures = (kind, value, lang = language, at = platform) => listing.change(at, [{ language: lang, field: kind, value }], { soon: true });

  function move(kind, from, to) {
    const list = [...picturesOf(kind)];
    list.splice(to, 0, ...list.splice(from, 1));
    setPictures(kind, list);
    write(live, `Now it is ${to + 1} of ${list.length}`);
  }

  function kindBox(kind) {
    const about = LISTING[platform].pictures[kind];
    const marks = h('span', { class: 'field-marks' });
    const count = h('span', { class: 'field-count num' });
    const list = h('ol', { class: 'shots', 'aria-label': about.label });
    const under = h('div', { class: 'field-under' });
    const tiles = new Map();
    const coming = [];
    const files = h('input', { type: 'file', class: 'sr', accept: 'image/png,image/jpeg', multiple: about.most > 1, data: { key: `add-${kind}` }, onchange: () => {
      add(kind, [...files.files]);
      files.value = '';
    } });
    const word = h('span', {});
    const [more, other] = [icon('plus'), icon('up')];
    const adding = h('li', { class: 'shot-adding' }, h('label', { class: 'shot-add' }, files, more, other, word));
    const order = about.most > 1 && sortable(list, { item: '.shot:not(.is-coming)', handle: '.shot-grip', onMove: (from, to) => move(kind, from, to) });

    function tileOf(key) {
      if (!tiles.has(key)) {
        const see = h('button', { type: 'button', class: 'shot-see', data: { key: `see-${kind}-${key}` }, onclick: () => seeBig(kind, key) }, picture(id, platform, key, ''));
        const grip = about.most > 1 && h('button', { type: 'button', class: 'shot-grip', data: { key: `move-${kind}-${key}` } }, icon('grip'));
        const drop = h('button', { type: 'button', class: 'shot-drop', data: { still: '', key: `drop-${kind}-${key}` }, onclick: () => take(key) }, icon('cross'));
        tiles.set(key, { el: h('li', { class: 'shot' }, see, h('div', { class: 'shot-tools' }, grip, drop)), see, grip, drop });
      }
      return tiles.get(key);
    }

    /** Takes one out, and leaves the keyboard on the next one. */
    function take(key) {
      const now = picturesOf(kind);
      const at = now.indexOf(key);
      const next = now[at + 1] ?? now[at - 1];
      setPictures(kind, now.filter((one) => one !== key));
      (next ? tiles.get(next).drop : files).focus({ preventScroll: true });
      write(live, `Removed. There are ${now.length - 1} left`);
    }

    const box = h('div', { class: 'shot-kind', data: { field: kind } },
      h('div', { class: 'field-head' }, h('h3', {}, about.label), about.like && h('span', { class: 'sub' }, raw(about.like)), marks, count),
      list, under);
    // Files that come from another window go to the device they are dropped on.
    const isFile = (event) => event.dataTransfer?.types.includes('Files');
    box.addEventListener('dragover', (event) => isFile(event) && (event.preventDefault(), box.classList.add('is-over')));
    box.addEventListener('dragleave', (event) => !box.contains(event.relatedTarget) && box.classList.remove('is-over'));
    box.addEventListener('drop', (event) => {
      if (!isFile(event)) return;
      event.preventDefault();
      event.stopPropagation();
      box.classList.remove('is-over');
      add(kind, [...event.dataTransfer.files]);
    });

    return {
      el: box,
      take,
      /** Holds the place of one that is on its way, with what is in the file. */
      wait(file) {
        const image = h('img', { alt: '', src: URL.createObjectURL(file) });
        const one = h('li', { class: 'shot is-coming', 'aria-busy': 'true' }, h('span', { class: 'shot-see' }, h('span', { class: 'shot-picture' }, image)), h('div', { class: 'shot-tools' }, icon('spinner', 'spin'), h('span', { class: 'sr' }, 'Uploading')));
        coming.push(one);
        draw();
        return () => {
          coming.splice(coming.indexOf(one), 1);
          URL.revokeObjectURL(image.src);
          draw();
        };
      },
      sync({ store, change, problems }) {
        const now = change ? change.after : inStore(platform, store, language, kind) ?? [];
        const later = !canGo(platform, store, kind, inStore(platform, store, language, kind) === null);
        if (!order?.busy) {
          const wanted = [...now.map((key) => tileOf(key).el), ...coming, adding];
          if (wanted.length !== list.children.length || wanted.some((one, i) => list.children[i] !== one)) swap(list, wanted);
        }
        now.forEach((key, i) => {
          const { see, grip, drop } = tileOf(key);
          see.setAttribute('aria-label', t(`See picture ${i + 1} of ${now.length}: ${t(about.label)}`));
          drop.setAttribute('aria-label', t(`Remove picture ${i + 1}: ${t(about.label)}`));
          if (grip) {
            grip.setAttribute('aria-label', t(`Move picture ${i + 1} of ${now.length} with the arrow keys`));
            grip.title = t('Drag it, or use the arrow keys');
            grip.hidden = now.length < 2;
          }
        });
        const empty = !now.length && !coming.length;
        list.classList.toggle('is-empty', empty);
        list.classList.toggle('is-one', about.most === 1 && !empty);
        adding.hidden = about.most > 1 && now.length + coming.length >= about.most;
        [more.hidden, other.hidden] = [about.most === 1 && !empty, about.most > 1 || empty];
        write(word, about.most === 1 && now.length ? 'Change it' : empty ? (about.most === 1 ? 'Add the picture' : 'Add screenshots') : 'Add');
        files.setAttribute('aria-label', `${t(word.textContent)}: ${t(about.label)}`);
        count.textContent = `${now.length}/${about.most}`;
        count.classList.toggle('bad', now.length > about.most);
        drawMarks(marks, change, later, store);
        const wrong = [...(refused.get(kind) ?? []), ...problems];
        refresh(under, [wrong, change?.stale && [change.before, change.after], !change], () => [
          change?.stale ? staleBox(kind, change, about.label) : problemList(wrong),
          !change?.stale && !problems.length && h('p', { class: 'sub' }, raw([sizesOf(about), about.help].filter(Boolean).map(t).join('. '))),
          change && !change.stale && button('Back to what the store has', { kind: 'link', small: true, 'aria-label': `${t('Back to what the store has')}: ${t(about.label)}`, data: { key: `undo-${kind}` }, onclick: () => setPictures(kind, null) }),
        ]);
      },
    };
  }

  /** Adds the files that somebody chose or dropped. In the App Store each one goes to the device of its size. */
  async function add(kind, files) {
    const [at, lang] = [platform, language];
    refused.delete(kind);
    const no = (file, text) => {
      refused.set(kind, [...(refused.get(kind) ?? []), { stops: true, file: file.name, text }]);
      draw();
    };
    for (const file of files) {
      if (file.size > BIGGEST) {
        no(file, `It weighs too much: here they can be up to ${BIGGEST / 1024 / 1024}MB`);
        continue;
      }
      const found = pictureIn(new Uint8Array(await file.arrayBuffer()));
      if (!found) {
        no(file, 'It has to be a PNG or a JPEG');
        continue;
      }
      const to = at === 'ios' ? kindFor(found, kind) ?? kind : kind;
      const about = LISTING[at].pictures[to];
      // The panel takes the transparency out by itself.
      const wrong = pictureProblems(at, to, { ...found, size: file.size, alpha: false }).find((one) => one.stops);
      if (wrong) {
        no(file, wrong.text);
        continue;
      }
      if (to !== kind) asked.add(to);
      if (platform === at && language === lang) sheet();
      const done = platform === at && language === lang ? kinds.get(to)?.wait(file) : null;
      try {
        const { key } = await listing.upload(at, to, file);
        const now = picturesOf(to, lang, at);
        if (now.includes(key)) no(file, 'That picture is already there');
        else if (about.most > 1 && now.length >= about.most) no(file, `Up to ${about.most} go here`);
        else {
          setPictures(to, about.most === 1 ? [key] : [...now, key], lang, at);
          if (to !== kind) toast(`It went to ${about.label}, which is its size`);
        }
      } catch (error) {
        no(file, error.message);
      }
      done?.();
    }
  }

  /** One of them in big, with what can be done with it: it is also the way to move it without dragging. */
  function seeBig(kind, first) {
    const about = LISTING[platform].pictures[kind];
    let key = first;
    const title = h('h2', {});
    const frame = h('div', { class: 'shot-big' });
    const tools = h('div', { class: 'buttons' });
    const go = (step) => {
      const now = picturesOf(kind);
      const next = now[now.indexOf(key) + step];
      if (!next) return;
      key = next;
      show();
    };
    const shift = (step) => {
      const at = picturesOf(kind).indexOf(key);
      move(kind, at, at + step);
      show();
    };
    let shown = null;
    function show() {
      const now = picturesOf(kind);
      const at = now.indexOf(key);
      write(title, now.length > 1 ? `Picture ${at + 1} of ${now.length}` : about.label);
      if (shown !== key) swap(frame, picture(id, platform, key, `Picture ${at + 1}`, 'big'));
      shown = key;
      const arrow = (label, name, step) => h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, disabled: !now[at + step], data: { key: name }, onclick: () => go(step) }, icon(name));
      swap(tools,
        now.length > 1 && [arrow('Previous', 'back', -1), arrow('Next', 'next', 1), h('span', { class: 'left' }),
          button('Move earlier', { kind: 'ghost', disabled: at === 0, data: { key: 'earlier' }, onclick: () => shift(-1) }), button('Move later', { kind: 'ghost', disabled: at === now.length - 1, data: { key: 'later' }, onclick: () => shift(1) })],
        button('Remove', { kind: 'stop', class: 'shot-out', onclick: () => {
          dialog.close();
          kinds.get(kind)?.take(key);
        } }));
    }
    show();
    const content = h('div', { class: 'ask shot-view', onkeydown: (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (step) go(step);
    } }, h('header', {}, h('div', {}, title, h('p', { class: 'sub' }, about.label))), frame, tools);
    const dialog = openDialog(content);
  }

  // ── which store, and in which language ────────────────────────────────────

  function drawWhere(app) {
    const platforms = Object.keys(app.listing);
    const { store } = here();
    const draft = listing.draftOf(platform);
    const all = languagesOf(store, draft);
    const [there, fresh] = [all.filter((code) => store?.languages[code]), [...new Set([...all, ...(extra ? [extra] : [])])].filter((code) => !store?.languages[code])];
    const option = (code) => {
      const count = Object.keys(draft[code] ?? {}).length;
      return h('option', { value: code, selected: code === language }, raw([languageName(code), count > 0 && t(changeCount(count))].filter(Boolean).join(' · ')));
    };
    refresh(where, [platforms, platform, language, extra, all, store?.language, Object.entries(draft).map(([code, one]) => [code, Object.keys(one).length])], () => [
      platforms.length > 1 && segmented(platforms.map((value) => ({ value, label: STORE[value] })), platform, (next) => {
        listing.flush();
        platform = next;
        [language, extra] = [null, null];
        refused.clear();
        stay();
        draw();
        readIfOld();
      }, 'Store'),
      store && h('select', { 'aria-label': 'Language', data: { key: 'language' }, onchange: (event) => {
        listing.flush();
        if (event.target.value === ADD) {
          event.target.value = language;
          return addLanguage();
        }
        language = event.target.value;
        refused.clear();
        stay();
        draw();
      } }, fresh.length ? [h('optgroup', { label: STORE[platform] }, there.map(option)), h('optgroup', { label: 'Not published yet' }, fresh.map(option))] : there.map(option), h('option', { value: ADD }, 'Add a language…')),
    ]);
  }

  function addLanguage() {
    const { store } = here();
    const taken = new Set(languagesOf(store, listing.draftOf(platform)));
    const left = LISTING[platform].languages.filter((code) => !taken.has(code)).map((code) => [code, languageName(code)]).sort(([, a], [, b]) => a.localeCompare(b));
    const pick = h('select', { required: true }, h('option', { value: '' }, 'Choose a language'), left.map(([code, name]) => h('option', { value: code }, raw(name))));
    let copies = true;
    const main = store.language;
    const start = segmented([{ value: 'copy', label: 'With a copy' }, { value: 'empty', label: 'Empty' }], 'copy', (value) => (copies = value === 'copy'), 'How it starts');
    const dialog = openDialog(h('form', { class: 'ask', onsubmit: (event) => {
      event.preventDefault();
      const code = pick.value;
      if (!code) return pick.focus();
      if (copies) listing.change(platform, Object.keys(LISTING[platform].texts).map((field) => ({ language: code, field, value: valueOf(field, main) ?? '' })), { soon: true });
      [language, extra] = [code, code];
      stay();
      dialog.close();
      draw();
      texts.querySelector(':is(input,textarea)')?.focus();
    } },
    h('header', {}, h('div', {}, h('h2', {}, 'Add a language'), h('p', { class: 'sub' }, STORE[platform]))),
    h('label', { class: 'field' }, h('span', { class: 'label' }, 'Language'), pick),
    h('div', { class: 'field' }, h('span', { class: 'label' }, 'How it starts'), start, h('small', {}, 'The copy has the texts in ', raw(languageWord(main)), ', to write the new ones over them. The screenshots are added apart.')),
    h('div', { class: 'buttons' }, button('Cancel', { kind: 'ghost', onclick: () => dialog.close() }), h('button', { type: 'submit', class: 'btn primary' }, 'Add it'))));
  }

  // ── reading the store ─────────────────────────────────────────────────────

  function readIfOld() {
    const app = appOf(id);
    const { readAt } = here() ?? {};
    if (!app || !here() || !S.agent.online || !accountIn(app)?.ok || listing.reading.has(platform) || listing.trouble[platform]) return;
    if (!readAt || Date.now() + (S.skew ?? 0) - readAt > OLD) listing.read(platform);
  }

  function drawStatus(account) {
    const { readAt } = here();
    const reads = listing.reading.has(platform) && `Reading ${storeName(platform)}. With many languages it takes a while.`;
    const wrong = listing.trouble[platform];
    status.hidden = !account?.ok && !readAt;
    refresh(status, [platform, readAt, reads, wrong, S.agent.online, account?.ok], () => {
      write(calm, reads || wrong || '');
      const again = (label) => account?.ok && button(label, { kind: 'link', small: true, data: { key: 'again' }, onclick: () => listing.read(platform) });
      const ago = readAt && h('span', {}, `What ${storeName(platform)} had`, ' ', h('span', { class: 'ago', data: { ts: readAt } }, when(readAt)));
      if (reads) return [icon('spinner', 'spin'), h('span', {}, reads)];
      // What an account lacks, and how to solve it, is said where it is set up.
      if (wrong) return [h('span', { class: 'bad' }, wrong), again('Try again'), S.agent.online && h('a', { class: 'btn link small', href: `#/app/${id}/configure/${ACCOUNT[platform]}`, data: { key: 'account' } }, 'Check the account')];
      return S.agent.online ? [ago, readAt && again('Read it again')] : [h('span', {}, 'Your Mac is offline, and it is the one that reads the stores.'), ago];
    });
  }

  // ── an account that isn't there ───────────────────────────────────────────

  let connecting = null;
  function drawConnect(app, account) {
    connect.hidden = Boolean(account?.ok);
    if (connect.hidden) return void (connecting = null);
    const now = JSON.stringify([platform, account, S.accounts, app.setup]);
    if (now === connecting) return;
    connecting = now;
    const recipe = LISTING[platform].action;
    const setup = { id, name: app.name, platforms: [platform], packages: { ...app.packages }, version: app.versions.version, git: app.git, setup: { ...app.setup }, options: app.options ?? {}, found: {} };
    /** With its account, the app gets the action that publishes its listing. `more` are the ones that a step asks for. */
    const join = async (more = []) => {
      await api.patch(`/api/apps/${id}`, { setup: { [ACCOUNT[platform]]: needs.value[ACCOUNT[platform]] }, recipes: [recipe, ...more].filter((one) => !app.actions.some((action) => action.recipe === one)) });
      await arrives(() => more.every((one) => appOf(id)?.actions.some((action) => action.recipe === one)));
      await listing.load();
      listing.read(platform);
    };
    const look = () => (save.disabled = !ready());
    const needs = needRows(setup, look, { onDraw: look, keep: (made, more) => join(more) });
    const ready = () => S.accounts.some((one) => one.type === ACCOUNT[platform] && one.id === setup.setup[ACCOUNT[platform]] && one.ok);
    const problem = h('p', { class: 'problem', role: 'alert' });
    const save = button('Connect', { kind: 'primary', onclick: async () => {
      problem.textContent = '';
      try {
        await busy(save, 'Connecting', () => join());
      } catch (error) {
        write(problem, error.message);
      }
    } });
    needs.update(new Set([recipe]));
    save.disabled = !ready();
    swap(connect,
      h('div', { class: 'title' }, h('h3', {}, account ? `The key of ${account.name} isn't on your Mac` : `Connect ${storeName(platform)} to bring what it has`), h('p', { class: 'sub' }, platform === 'android' ? 'The app has to be there already. Its account needs the permission “Manage store presence”.' : 'The app has to be there already. Its key needs the role “App Manager”.')),
      needs.el, problem, h('div', { class: 'buttons' }, save));
  }

  // ── what isn't published ──────────────────────────────────────────────────

  /** Takes them to where something is wrong. */
  function goTo(problem) {
    [language, extra] = [problem.language, here().store.languages[problem.language] ? extra : problem.language];
    draw();
    const box = parts.querySelector(`[data-field="${problem.field}"]`);
    box?.scrollIntoView({ block: 'center' });
    (box?.matches('.shot-kind') ? box.querySelector('button,input') : box)?.focus({ preventScroll: true });
  }

  /** What is on its way, while there is nothing else to show. */
  function drawSoon(on) {
    soon.hidden = !on;
    refresh(soon, Boolean(on), () => on && [1, 2, 3].map(() => h('div', { class: 'row skeleton' }, h('i'), h('span'))));
  }

  const actionNow = () => appOf(id)?.actions.find((action) => action.recipe === LISTING[platform].action);

  async function publish(control) {
    const wrong = listing.problems(platform).find((one) => one.stops && canGo(platform, here().store, one.field));
    if (wrong) {
      goTo(wrong);
      return toast(wrong.text);
    }
    try {
      await busy(control, 'Getting ready', async () => {
        await listing.flush();
        if (listing.trouble.saving) throw new Error(listing.trouble.saving);
        if (actionNow()) return;
        // An app from before this was here doesn't have that action yet: nobody has to go and add it.
        await api.patch(`/api/apps/${id}`, { recipes: [LISTING[platform].action], setup: { [ACCOUNT[platform]]: accountIn(appOf(id)).id } });
        await new Promise((resolve, reject) => {
          const late = setTimeout(() => (stop(), reject(new Error("The Mac didn't answer in time"))), 8000);
          const stop = listen(() => actionNow() && (stop(), clearTimeout(late), resolve()));
          if (actionNow()) (stop(), clearTimeout(late), resolve());
        });
      });
      askToRun(appOf(id), actionNow());
    } catch (error) {
      toast(error.message);
    }
  }

  function askToDiscard(count) {
    const dialog = openDialog(h('div', { class: 'ask' },
      h('header', {}, h('div', {}, h('h2', {}, count === 1 ? 'Discard the change?' : `Discard the ${count} changes?`), h('p', { class: 'sub' }, STORE[platform]))),
      h('p', {}, 'Everything goes back to what the store has, in every language. There is no way back.'),
      h('div', { class: 'buttons' }, button('Keep them', { kind: 'ghost', onclick: () => dialog.close() }), button('Discard', { kind: 'danger', onclick: () => {
        dialog.close();
        [extra, built] = [null, null];
        refused.clear();
        listing.discard(platform);
      } }))));
  }

  function drawBar() {
    const { store } = here();
    const changes = store ? listing.changes(platform) : [];
    const [go, wait] = [changes.filter((one) => !one.waits), changes.filter((one) => one.waits)];
    const wrong = listing.problems(platform).filter((one) => one.stops && canGo(platform, store, one.field));
    const run = S.active.find((one) => one.app === id && one.action === actionNow()?.id);
    bar.hidden = !changes.length && !run;
    if (bar.hidden) return;
    const waits = wait.length > 0 && (isNameLocked(store) ? 'What waits goes after that review' : go.length ? `${changeCount(wait.length)} for the next version` : wait.length === 1 ? 'It goes with the next version' : 'They go with the next version');
    const about = [waits, listing.unsaved ? 'Saving…' : 'Saved'].filter(Boolean);
    refresh(says, [changes.length, Boolean(run), listing.trouble.saving, wrong.map(({ language: code, field }) => [code, field]), about], () => [
      h('span', { class: 'strong' }, run ? 'It is being published' : `${changeCount(changes.length)} to publish`),
      listing.trouble.saving ? h('span', { class: 'bad' }, `Couldn't save it: ${t(listing.trouble.saving)}`)
        : wrong.length > 0 && !run ? button(wrong.length === 1 ? 'One thing to fix' : `${wrong.length} things to fix`, { kind: 'link', small: true, class: 'bad', data: { key: 'fix' }, onclick: () => goTo(wrong[0]) })
        : h('span', { class: 'sub' }, about.flatMap((one, i) => (i ? [raw(' · '), one] : [one]))),
    ]);
    refresh(acts, [run?.id, run?.status, changes.length, go.length > 0], () =>
      (run ? h('a', { class: 'btn quiet', href: `#/run/${run.id}`, data: { key: 'run' } }, run.status === 'waiting' ? 'It waits for you' : 'See how it goes')
        : [button('Discard', { kind: 'ghost', data: { key: 'discard' }, onclick: () => askToDiscard(changes.length) }), go.length > 0 && button('Publish the listing', { kind: 'primary', data: { key: 'publish' }, onclick: (event) => publish(event.currentTarget) })]));
  }

  // ── all of it ─────────────────────────────────────────────────────────────

  /** The boxes of one store in one language. They stay while somebody writes in them. */
  function sheet() {
    const about = LISTING[platform];
    const now = `${platform} ${language}`;
    if (built !== now) {
      built = now;
      fields = new Map(Object.keys(about.texts).map((field) => [field, textBox(field)]));
      kinds = new Map();
      swap(texts, [...fields.values()].map((box) => box.el));
      swap(shots);
    }
    const has = (kind) => picturesOf(kind).length > 0 || (inStore(platform, here().store, language, kind) ?? []).length > 0;
    const shown = Object.keys(about.pictures).filter((kind) => !about.pictures[kind].rare || asked.has(kind) || has(kind));
    if ([...kinds.keys()].join() !== shown.join()) {
      kinds = new Map(shown.map((kind) => [kind, kinds.get(kind) ?? kindBox(kind)]));
      swap(shots, [...kinds.values()].map((box) => box.el));
      const rest = Object.keys(about.pictures).filter((kind) => !kinds.has(kind));
      swap(more, h('select', { 'aria-label': 'Add another device', data: { key: 'more' }, onchange: (event) => {
        const kind = event.target.value;
        asked.add(kind);
        draw();
        kinds.get(kind).el.querySelector('input').focus();
      } }, h('option', { value: '' }, 'Another device…'), rest.map((kind) => h('option', { value: kind }, about.pictures[kind].label))));
    }
  }

  function draw() {
    const app = appOf(id);
    top.draw();
    gone.hidden = Boolean(app);
    body.hidden = !app;
    if (!app) return;
    swap(up, icon('back'), `Back to ${app.name}`);
    const platforms = Object.keys(app.listing ?? {});
    if (!platforms.includes(platform)) platform = platforms[0] ?? 'android';
    const ready = here();
    if (!ready) {
      drawSoon(!listing.trouble.loading && platforms.length > 0);
      for (const one of [note, connect, parts, bar]) one.hidden = true;
      status.hidden = !listing.trouble.loading && platforms.length > 0;
      write(status, platforms.length ? listing.trouble.loading ?? '' : 'This app has neither an Android package nor an iOS bundle ID: say them in “Configure”.');
      return;
    }
    const { store } = ready;
    const account = accountIn(app);
    const draft = listing.draftOf(platform);
    const languages = languagesOf(store, draft);
    if (extra && store?.languages[extra]) extra = null;
    if (!language || (!languages.includes(language) && language !== extra)) language = languages[0] ?? store?.language ?? null;
    drawWhere(app);
    drawStatus(account);
    drawConnect(app, account);
    drawSoon(!store && account?.ok && S.agent.online && !listing.trouble[platform]);
    note.hidden = !store || platform !== 'ios';
    if (!note.hidden) write(note, versionNote(store));
    parts.hidden = !store || !language;
    if (!parts.hidden) {
      sheet();
      const isNew = !store.languages[language];
      news.hidden = !isNew;
      if (isNew) {
        refresh(news, [platform, language, Boolean(draft[language])], () => [
          h('p', {}, h('b', {}, raw(languageName(language))), ' ', `isn't in ${storeName(platform)} yet. It goes with everything that the store asks for, or it doesn't go.`),
          draft[language] && button('Take it out', { kind: 'link', small: true, data: { key: 'take-out' }, onclick: () => {
            const [code, written] = [language, Object.keys(listing.draftOf(platform)[language] ?? {})];
            [language, extra] = [here().store.language, null];
            listing.change(platform, written.map((field) => ({ language: code, field, value: null })), { soon: true });
          } }),
        ]);
      }
      const [changes, problems] = [listing.changes(platform), listing.problems(platform)];
      for (const [field, box] of [...fields, ...kinds]) box.sync({ store, change: changes.find((one) => one.language === language && one.field === field), problems: problems.filter((one) => one.language === language && one.field === field) });
    }
    drawBar();
  }

  const hidden = () => document.hidden && listing.flush();
  document.addEventListener('visibilitychange', hidden);
  // A picture that misses its place doesn't take the page away.
  const astray = (event) => event.dataTransfer?.types.includes('Files') && event.preventDefault();
  for (const type of ['dragover', 'drop']) el.addEventListener(type, astray);

  draw();
  jobs.update();
  listing.load().then(readIfOld);
  return {
    el,
    get title() {
      return `${t('Store listing')} · ${appOf(id)?.name ?? id}`;
    },
    app: id,
    update(change) {
      jobs.update(change);
      if (change.type === 'phases') return;
      if (change.type === 'all') listing.flush();
      // The pictures that couldn't come without the Mac.
      if (S.agent.online) for (const one of el.querySelectorAll('.shot-picture.is-missing')) one.dispatchEvent(new Event('seen'));
      listing.sync();
      draw();
      readIfOld();
    },
    dispose() {
      document.removeEventListener('visibilitychange', hidden);
      jobs.dispose();
      listing.flush();
    },
  };
}
