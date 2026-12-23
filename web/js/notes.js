// What's new in a version: the text that its store shows. A person writes it, or the AI of the Mac drafts it from the
// commits. Either way it stays with the version, so the next build finds it written.

import { locale, t } from '../shared/i18n.mjs';
import { changeCount, countedFrom, pointName, STORE } from '../shared/notes.mjs';
import { NOTES_LIMIT } from '../shared/recipes.mjs';
import { api } from './api.js';
import { button, copyText, h, icon, raw, swap, toast, write } from './dom.js';
import { appOf, S } from './state.js';

const SAVE_AFTER = 700;
/** The panel keeps texts up to here, even if a store takes less. */
const MOST = 4000;

/** What is on its way to the panel: a box that opens meanwhile starts from it. */
const pending = new Map();
const keyOf = ({ app, version, platform }) => `${app} ${version} ${platform}`;

const day = (at) => new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });

/**
 * The box of one version. `given` is a text to start with when the version has none, and `max` what its action takes.
 * Whoever uses it calls `show` to move it, with the texts that there are of that version, `sync` when the panel has
 * news, and `save` before leaving.
 */
export function notesBox(app, { platform, given = null, max = null, required = false }) {
  let at = { app: app.id, platform, version: app.versions.version ?? '', branch: null };
  let note = null;
  /** The point to count from, when a person picks it. */
  let since = null;
  let found = null;
  let trouble = null;
  /** What is being written: where it goes, and how. Somebody may look at another store meanwhile. */
  let writing = null;
  const isHere = (where) => where !== null && ['platform', 'version', 'branch'].every((one) => where[one] === at[one]);
  let saved = false;
  /** What the box started with. Closing it without touching it leaves everything as it was. */
  let initial = '';
  let timer = null;

  const area = h('textarea', {
    rows: 5, maxlength: MOST, required, 'aria-label': "What's new", placeholder: 'What is new for the people who use the app',
    oninput: () => {
      saved = false;
      drawState();
      clearTimeout(timer);
      timer = setTimeout(save, SAVE_AFTER);
    },
    onblur: () => save(),
  });
  const state = h('p', { class: 'sub', role: 'status' });
  const count = h('span', { class: 'count num' });
  const problem = h('div', { class: 'note trouble-note', role: 'alert', hidden: true });
  const tools = h('div', { class: 'news-tools' });
  const summary = h('span', {});
  const list = h('div', { class: 'since-list' });
  const changes = h('details', { class: 'how since', ontoggle: (event) => event.target.open && !found && look() }, h('summary', {}, summary, icon('down', 'chevron')), list);
  const el = h('div', { class: 'news' }, area, h('div', { class: 'news-foot' }, tools, count), state, problem, changes);

  const limit = () => max ?? NOTES_LIMIT[at.platform] ?? NOTES_LIMIT.android;
  const tooLong = () => (area.value.length > limit() ? `${t(STORE[at.platform])} takes up to ${limit()} characters` : null);

  /** Leaves what is written in the panel. With `all`, also a text that was already there when it opened. */
  async function save(all = false) {
    clearTimeout(timer);
    const [where, text] = [at, area.value];
    if (isHere(writing) || text === (note?.text ?? '') || (!all && text === initial)) return;
    initial = text;
    pending.set(keyOf(where), text);
    try {
      const { note: kept } = await api.put(`/api/apps/${where.app}/notes`, { version: where.version, platform: where.platform, text });
      keep(where, kept);
      if (where !== at) return;
      [note, saved, trouble] = [kept, true, null];
    } catch (error) {
      if (where !== at) return;
      trouble = { text: `Couldn't save it: ${t(error.message)}` };
    } finally {
      if (pending.get(keyOf(where)) === text) pending.delete(keyOf(where));
    }
    drawState();
  }

  /** What the page knows of this version, without waiting for the panel to say it back. */
  function keep(where, kept) {
    const known = appOf(where.app);
    if (known && (known.versions.version ?? '') === where.version) known.notes = { ...known.notes, [where.platform]: kept };
  }

  /** What changed since the version that people have. It only gets asked when somebody wants to see it. */
  async function look() {
    const where = at;
    // What was there stays until the new one comes, with its choice at hand.
    if (found) list.setAttribute('aria-busy', 'true');
    else swap(list, h('p', { class: 'sub' }, icon('spinner', 'spin'), 'Looking at the commits'));
    try {
      const answer = await api.post(`/api/apps/${where.app}/changes`, { platform: where.platform, branch: where.branch, since });
      if (where !== at) return;
      found = answer;
      drawChanges();
      drawState();
    } catch (error) {
      if (where === at) swap(list, h('p', { class: 'problem' }, error.message));
    }
    list.removeAttribute('aria-busy');
  }

  /** Writes the text from the commits: with the AI, or as the list of them. */
  async function collect(how) {
    if (!S.agent.online) return toast('Your Mac is offline, and the commits are there');
    await save();
    const where = at;
    writing = { ...where, how };
    trouble = null;
    draw();
    try {
      const answer = await api.post(`/api/apps/${where.app}/notes/write`, { platform: where.platform, branch: where.branch, since, how });
      keep(where, answer.note);
      if (isHere(where)) [note, found] = [answer.note, answer];
    } catch (error) {
      if (isHere(where)) trouble = { text: t(error.message), signIn: error.body?.signIn, how };
    }
    writing = null;
    // In another store there may be something half written: only this one changes.
    if (!isHere(where)) return drawState();
    draw();
    if (!trouble) area.animate?.([{ opacity: 0.2 }, { opacity: 1 }], { duration: 320, easing: 'ease-out' });
  }

  async function goBack() {
    const where = at;
    try {
      const { note: kept } = await api.put(`/api/apps/${where.app}/notes`, { version: where.version, platform: where.platform, restore: true });
      keep(where, kept);
      if (!isHere(where)) return;
      note = kept;
      draw();
    } catch (error) {
      toast(error.message);
    }
  }

  function use(text) {
    area.value = text;
    drawState();
    save();
  }

  function drawState() {
    const text = area.value.trim();
    const busy = isHere(writing);
    const long = tooLong();
    const ai = S.ai.label;
    write(state, busy
      ? (writing.how === 'list' || !ai ? 'Reading the commits' : `${ai} is reading the commits and writing. It can take a minute.`)
      : long ? long
      : !text ? (ai ? `“Collect the changes” reads the commits since the version that people have, and ${ai} writes them up. You have the last word.` : '“Collect the changes” lists the commits since the version that people have.')
      : text !== (note?.text ?? '').trim() ? ''
      : note?.writer === 'list' ? 'These are your commits as they are. Put them in the words of your people.'
      : note?.writer ? `Written by ${note.writer}. Read it before you publish.`
      : saved ? 'Saved' : '');
    state.classList.toggle('bad', Boolean(long) && !busy);
    count.textContent = `${area.value.length}/${limit()}`;
    count.classList.toggle('bad', Boolean(long));
    area.readOnly = busy;
    area.setAttribute('aria-busy', String(busy));

    problem.hidden = !trouble;
    if (trouble) {
      swap(problem,
        trouble.signIn
          ? [h('p', {}, `${ai ?? 'That AI'} has no session open on your Mac. Open it there with this command:`), h('div', { class: 'news-tools' }, h('code', { class: 'mono' }, raw(trouble.signIn)), button('Copy', { icon: 'copy', small: true, onclick: () => copyText(trouble.signIn) }))]
          : h('p', {}, trouble.text),
        trouble.how === 'ai' && button('Use the list of changes', { kind: 'link', small: true, onclick: () => collect('list') }));
    }

    const from = found ?? note?.since;
    swap(summary, from ? [h('span', {}, countedFrom(from)), raw(' · '), h('span', {}, changeCount(from.count))] : 'See what changed');
    const here = appOf(at.app);
    const other = !text && ['android', 'ios'].filter((one) => one !== at.platform).map((one) => ({ from: t(STORE[one]), text: here?.notes?.[one]?.text })).find((one) => one.text);
    const older = !text && here?.olderNotes?.[at.platform];
    swap(
      tools,
      button(busy ? 'Collecting' : note?.since ? 'Collect them again' : 'Collect the changes', { icon: busy ? 'spinner' : 'commit', small: true, class: busy ? 'busy' : '', disabled: Boolean(writing), onclick: () => collect(ai ? 'ai' : 'list'), data: { key: 'collect' } }),
      text && !busy && button('Copy', { icon: 'copy', kind: 'ghost', small: true, class: 'tight', onclick: () => copyText(area.value), data: { key: 'copy' } }),
      note?.before && !busy && text === (note.text ?? '').trim() && button('Back to the text before', { kind: 'link', small: true, onclick: goBack, data: { key: 'back' } }),
      other && !busy && button(`Use the one of ${other.from}`, { kind: 'link', small: true, onclick: () => use(other.text) }),
      older && !busy && button(`Use the one of ${older.version}`, { kind: 'link', small: true, onclick: () => use(older.text) }),
    );
  }

  function drawChanges() {
    if (!found) return;
    const pick = h('select', { data: { key: 'since' }, onchange: (event) => {
      since = event.target.value || null;
      look();
    } },
    h('option', { value: '', selected: !since }, 'What people have now'),
    found.bases.map((base) => h('option', { value: base.commit, selected: since === base.commit }, raw(`${pointName(base)} · ${day(base.at)}`))),
    h('option', { value: 'start', selected: since === 'start' }, 'The beginning'));
    const left = found.total - found.count;
    swap(
      list,
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Count from'), pick),
      found.commits.length ? h('ul', { class: 'commits', tabindex: '0', 'aria-label': 'What changed' }, found.commits.map((one) => h('li', {}, h('span', {}, raw(one.subject)), h('span', { class: 'mono' }, raw(one.commit.slice(0, 7)))))) : h('p', { class: 'sub' }, 'There is nothing new since then'),
      left > 0 && h('p', { class: 'sub' }, left === 1 ? 'One more stays out, because nobody notices it in the app: tests, documents, dependencies…' : `${left} more stay out, because nobody notices them in the app: tests, documents, dependencies…`),
      S.ai.label && found.commits.length > 0 && button('Use this list as it is', { kind: 'ghost', small: true, onclick: () => collect('list') }),
    );
  }

  function draw() {
    if (area.value !== (note?.text ?? '')) area.value = note?.text ?? '';
    initial = area.value;
    drawState();
    drawChanges();
  }

  /** Moves to another store, version or branch. What was being written stays with the one it was for. */
  function show(where, known) {
    const next = { ...at, ...where };
    if (['platform', 'version', 'branch'].every((one) => next[one] === at[one])) return;
    save();
    at = next;
    [since, found, trouble, saved] = [null, null, null, false];
    note = known?.[at.platform] ?? null;
    changes.open = false;
    swap(list);
    start();
  }

  function start() {
    const coming = pending.get(keyOf(at));
    if (coming !== undefined) note = { ...note, text: coming };
    draw();
    if (!note?.text && given) {
      area.value = initial = given;
      drawState();
    }
  }

  note = app.notes?.[platform] ?? null;
  start();

  return {
    el,
    show,
    save,
    get text() {
      return area.value;
    },
    /** Why it can't go like this, or null. */
    get problem() {
      return tooLong();
    },
    /** The panel has news: another device wrote, the project is in another version, or the AI is another one. */
    sync(now) {
      if (at.branch) return drawState();
      const version = now.versions.version ?? '';
      if (version !== at.version) return show({ version }, now.notes);
      // What is being written here is newer than what the panel says.
      if (area.value !== (note?.text ?? '') || isHere(writing)) return drawState();
      note = now.notes?.[at.platform] ?? null;
      draw();
    },
  };
}
