// What shared/going.mjs says, on the page: sentences with things of others inside, and facts in two columns.

import { pieces, t } from '../shared/i18n.mjs';
import { stepFacts } from '../shared/stores.mjs';
import { h, icon, raw } from './dom.js';

/** A sentence in the language of the page. What isn't ours, like a branch, goes in as it is, inside of `tag` if it says one. */
export const phrase = (one, tag = null) => (typeof one === 'string' ? [raw(t(one))] : pieces(one, (thing) => (tag ? h(tag, {}, raw(thing)) : raw(thing))).map((part) => (part instanceof Node ? part : raw(part))));

/** What the store says of an action with these answers, to go with the rest of its facts. */
export const factsOfStore = (app, action, values) => stepFacts(app.stores, action.recipe, values).map(([label, text, kind], i) => ({ id: `store-${i}`, label, lines: [{ text, kind }] }));

const LOOK = { strong: 'strong', mono: 'mono', sub: 'sub', notes: 'notes', wait: 'wait' };

/** Facts, each one with its name on a side. What isn't committed has a line of its own, which nobody passes over. */
export const factList = (facts) =>
  h('dl', { class: 'known' }, facts.map(({ id, label, lines }) =>
    h('div', { data: { fact: id } }, h('dt', { class: id === 'loose' ? 'sr' : null }, label), h('dd', {}, id === 'loose' && icon('hand'), h('span', { class: 'lines' }, lines.map((line) => h('span', { class: LOOK[line.kind] ?? null }, phrase(line))))))));
