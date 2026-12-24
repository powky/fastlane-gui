// The way from an app that only gets built to its testers: what there is to connect, from where, and what is half done.

import { STORE } from '../../shared/notes.mjs';
import { RECIPES } from '../../shared/recipes.mjs';
import { h, icon, remember, remembered } from '../dom.js';

/** What each action needs before it can run, as its button says it. The store goes first: the rest comes with it. */
export const CONNECT = { google: 'Connect Google Play', apple: 'Connect the App Store', signing: 'Add the signature' };

/** What takes an app to its testers in each platform, and the actions that come with it. */
export const TO_TESTERS = {
  android: { recipe: 'google-play', with: ['google-play', 'google-play-status'], name: STORE.android, label: 'Connect Google Play' },
  ios: { recipe: 'testflight', with: ['testflight'], name: 'TestFlight', label: 'Connect TestFlight' },
};

/** The platforms that an app is for: the ones with an identifier, or with something to run. */
export const platformsOf = (app) => ['android', 'ios'].filter((platform) => app.packages[platform] || app.actions.some((action) => [platform, 'both'].includes(action.platform)));

/** Whether an action takes a new version to a store. The ones that only talk to it, to go on with one, don't. */
const takesThere = (action, platform) => action.group === 'release' && RECIPES[action.recipe]?.inside !== false && [platform, 'both'].includes(action.platform ?? 'both');
/** The stores that it doesn't go to yet. One that its own lanes already publish to counts as connected. */
export const storesLeft = (app) => platformsOf(app).filter((platform) => !app.actions.some((action) => takesThere(action, platform))).map((platform) => TO_TESTERS[platform]);

/** The store that somebody was connecting to an app in this browser, to go on from there. */
export const halfWay = (id) => remembered(`connecting:${id}`, null);
export const setHalfWay = (id, recipe) => remember(`connecting:${id}`, recipe);

const linkOf = (app, { recipe, label }, kind = 'quiet') => h('a', { class: `btn ${kind} small`, href: `#/app/${app.id}/configure/${recipe}`, data: { key: `connect-${recipe}` } }, label);

export const connectLinks = (app) => {
  const left = app ? storesLeft(app) : [];
  return left.length > 0 && h('div', { class: 'connects' }, left.map((store) => linkOf(app, store)));
};

/** Under what an app builds: how other people get to try it. If it was half way, how to go on. */
export function peopleLine(app) {
  const left = storesLeft(app);
  if (!left.length) return null;
  const begun = left.find((store) => store.recipe === halfWay(app.id));
  if (begun) return [h('p', {}, `You were connecting ${begun.name}.`), h('a', { class: 'btn quiet small', href: `#/app/${app.id}/configure/${begun.recipe}`, data: { key: 'connect-on' } }, 'Go on', icon('next'))];
  return [h('p', {}, 'Do you want other people to try it?'), left.map((store) => linkOf(app, store, 'link'))];
}
