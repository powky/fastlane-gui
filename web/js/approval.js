// What a person needs in front to say yes to something that reaches everyone: what goes out, and in what it is no longer
// what was asked for. It is only in the page of its job, with the button that says it.

import { approvalOf } from '../shared/going.mjs';
import { isBrake, verbWith } from '../shared/recipes.mjs';
import { isStep, isStopped, refusalsOf } from '../shared/stores.mjs';
import { api } from './api.js';
import { button, h, icon, raw, swap, toast } from './dom.js';
import { factList, factsOfStore, phrase } from './facts.js';
import { isInFront } from './listing.js';
import { appOf, S } from './state.js';
import { askForYes, refusalNote } from './stores.js';

/** What happened in the code of each job since it was asked, for the code that it has now: it is asked to the Mac once. */
const looked = new Map();
/** The ones that somebody opened. The page is drawn again with each news, and stays as they left it. */
const open = new Set();
/** The ones whose store was asked for whoever has to say yes, which is done once: the panel asks again when it is said. */
const asked = new Set();

const commits = (list, mark, name) => list.length > 0 && h('ul', { class: 'commits', 'aria-label': name }, list.map((one) => h('li', {}, h('span', {}, raw(`${mark} ${one.subject}`)), h('span', { class: 'mono' }, raw(one.commit.slice(0, 7))))));

/** The commits that came since it was asked, and the ones that are no longer there. */
function whatMoved(run, commit) {
  const key = `${run.id} ${commit}`;
  const list = h('div', { class: 'since-list' });
  const show = ({ came, gone }) => swap(list, commits(came, '+', 'What came'), commits(gone, '−', 'What is gone'), !came.length && !gone.length && h('p', { class: 'sub' }, 'Nothing of this app changed in those commits'));
  const look = async () => {
    if (looked.has(key)) return show(looked.get(key));
    swap(list, h('p', { class: 'sub' }, icon('spinner', 'spin'), 'Looking at the commits'));
    try {
      looked.set(key, await api.get(`/api/runs/${run.id}/moved`));
      show(looked.get(key));
    } catch (error) {
      swap(list, h('p', { class: 'problem' }, error.message));
    }
  };
  return h('details', { class: 'how since', open: open.has(run.id), ontoggle: (event) => {
    if (!event.target.open) return void open.delete(run.id);
    open.add(run.id);
    look();
  } }, h('summary', { data: { key: `moved-${run.id}` } }, 'See what changed', icon('down', 'chevron')), list);
}

const nameOf = (id) => appOf(id)?.name ?? id;

/** The facts of a job that waits for permission, as an element, or null when it doesn't wait for anybody. */
export function approvalFacts(run) {
  if (run.status !== 'waiting') return null;
  const app = appOf(run.app);
  const action = app?.actions.find((one) => one.id === run.action);
  if (isStep(action) && S.agent.online && !asked.has(run.id)) {
    asked.add(run.id);
    askForYes(app);
  }
  const { facts, moved, commit, ahead } = approvalOf(run, app, { active: S.active, nameOf });
  return h('div', { class: 'approval' },
    action && refusalsOf(app.stores, action).map((one) => refusalNote(app, action, one)),
    factList([...facts, ...(action ? factsOfStore(app, action, run.inputs) : [])]),
    !S.agent.online ? h('p', { class: 'sub' }, 'Your Mac is offline: this is what it said last.') : ahead && h('p', { class: 'sub' }, phrase(ahead)),
    moved.length > 0 && h('div', { class: 'moved', role: 'status' },
      h('p', { class: 'strong' }, icon('hand'), h('span', {}, 'It is no longer as it was when it was asked. What goes out is how it is now.')),
      h('ul', {}, moved.map((one) => h('li', {}, phrase(one)))),
      commit && whatMoved(run, commit)));
}

/** The ones whose yes is on its way. Their facts can be drawn again meanwhile, and the same press doesn't count twice. */
const saying = new Set();

/**
 * The button that says yes, to the code or to the version that is in front with it. The Mac is asked first whether it is
 * still that one: it takes a moment, and when it isn't, the facts change and the yes has to be said again. It says what it
 * does, as the one of the question, and what stops something doesn't look like what lets it out.
 */
export function allowButton(run) {
  const app = appOf(run.app);
  const { seen } = approvalOf(run, app);
  const action = app?.actions.find((one) => one.id === run.action) ?? {};
  // Nobody says yes to a version that isn't in front yet, while somebody is asking which one it is.
  const early = isStep(action) && !seen.version && app.stores.asking;
  const key = `allow-${run.id}`;
  const stop = (on) => document.querySelectorAll(`[data-key="${key}"]`).forEach((one) => (one.disabled = on));
  const kind = isBrake(action, run.inputs) ? 'primary' : 'yes';
  if (early) return button('Asking the store', { icon: 'spinner', kind, class: 'busy', disabled: true, data: { key } });
  return button(verbWith(action, run.inputs, { stopped: isStopped(app?.stores) }) ?? 'Allow and publish', { kind, data: { key }, disabled: saying.has(run.id) || !isInFront(run), onclick: async () => {
    saying.add(run.id);
    stop(true);
    await api.post(`/api/runs/${run.id}/approve`, { seen }).catch((error) => toast(error.message));
    saying.delete(run.id);
    stop(false);
  } });
}
