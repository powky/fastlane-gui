// What's new in a version, in the words that the page and the command share: which stores an app goes to, and from which
// version its changes count.

import { SLOTS, t } from './i18n.mjs';

export const STORE = { android: 'Google Play', ios: 'App Store', both: 'Both stores' };
const INSIDE = { android: 'Google Play', ios: 'the App Store', both: 'both stores' };
/** A store inside of a sentence, where the App Store goes with its article. With `first`, the sentence starts with it. */
export function storeName(platform, { first = false } = {}) {
  const name = INSIDE[platform] ?? INSIDE.both;
  return first ? name[0].toUpperCase() + name.slice(1) : name;
}

/** Where an app can go, which is how many texts each version of it has. */
export function storesOf(app) {
  const places = app.actions.filter((action) => ['release', 'build'].includes(action.group)).map((action) => action.platform ?? 'both');
  return ['android', 'ios', 'both'].filter((platform) => places.includes(platform) && (platform !== 'both' || !places.some((one) => one !== 'both')));
}

/** A version as a store shows it: 2.4.1 (34). One without a number goes by its commit. */
export const pointName = ({ version, build, commit }) => (version ? `${version}${build ? ` (${build})` : ''}` : commit.slice(0, 7));

/** From which version the changes count, and why that one. */
export function countedFrom({ base, why, platform }) {
  if (!base) return why === 'chosen' ? 'Since the beginning' : 'Since the beginning, because there is no version before';
  const [one, store] = [pointName(base), t(storeName(platform))];
  return {
    store: `Since ${one}, the one on ${store}`,
    near: `Since ${one}, the closest to the one on ${store}`,
    none: `Since ${one}: ${store} doesn't have any yet`,
    chosen: `Since ${one}, chosen by hand`,
  }[why] ?? `Since ${one}, the version before`;
}

export const changeCount = (count) => (count === 1 ? '1 change' : `${count} changes`);

const [A, B, C] = SLOTS;
/**
 * The text is of a version, and two branches can be of the same one: what is said of one goes out with the other. `here`
 * is the branch that goes out, and `shared` says that it isn't the one of the folder but has its version. Null when there is
 * nothing to say.
 */
export function writtenElsewhere(note, { here, version, shared = false }) {
  const from = note?.since?.branch;
  if (!note?.text || !here || from === here) return null;
  if (from) return { text: `It was written from ${A}, and what goes out is ${B}. Both are ${C}, so it is the same text: check that it goes with it.`, data: [from, here, version] };
  return shared ? { text: `${A} is also ${B}, so it takes the text that this version already had: check that it goes with it.`, data: [here, version] } : null;
}
