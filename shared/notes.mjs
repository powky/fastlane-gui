// What's new in a version, in the words that the page and the command share: which stores an app goes to, and from which
// version its changes count.

import { t } from './i18n.mjs';

export const STORE = { android: 'Google Play', ios: 'App Store', both: 'Both stores' };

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
  const [one, store] = [pointName(base), t(STORE[platform] ?? STORE.both)];
  return {
    store: `Since ${one}, the one on ${store}`,
    near: `Since ${one}, the closest to the one on ${store}`,
    none: `Since ${one}: ${store} doesn't have any yet`,
    chosen: `Since ${one}, chosen by hand`,
  }[why] ?? `Since ${one}, the version before`;
}

export const changeCount = (count) => (count === 1 ? '1 change' : `${count} changes`);
