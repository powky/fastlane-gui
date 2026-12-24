// The path of a version: for each store, what goes out next from here, what its testers have, what is in review and what
// people have. The next step is a button in its place, between where a version is and where it goes.
//
// Which places there are and what each one says is in shared/stores.mjs, which the command uses too. Here it is drawn.

import { STATUS, when } from '../shared/format.mjs';
import { t } from '../shared/i18n.mjs';
import { lacksOf } from '../shared/lacks.mjs';
import { STORE } from '../shared/notes.mjs';
import { HOW_MANY, RECIPES } from '../shared/recipes.mjs';
import { ACCOUNT, accountFor, compareAndroid, compareIos, FRESH, isEmpty, isOfNow, newsOf, OTHER_ACCOUNT, pathOf, refusalOf, sinceWhen, STEPS, stepFacts, versionName, whatIsFirst, whatToDo } from '../shared/stores.mjs';
import { api } from './api.js';
import { askToRun } from './ask.js';
import { button, h, icon, raw, swap, toast } from './dom.js';
import { appOf, arrives, S } from './state.js';
import { releaseRow } from './views/app.js';
import { busy } from './views/form.js';
import { copyLine, stepList } from './walk.js';

const PLATFORMS = ['android', 'ios'];
const TITLE = { android: 'On Google Play', ios: 'On the App Store' };
const NEWER = { android: compareAndroid, ios: compareIos };
/** The mark of each tone. Its shape says the same as its color, and the words next to it too. */
const MARKS = { good: 'check', bad: 'cross', here: 'person' };

/** Whether an action takes a version one step further. It has its place in the path, and in the search of the actions. */
export const isStep = (action) => Object.values(STEPS).flat().includes(action.recipe);

/** What a store says that matters before running `action` with these answers: [[label, text]…]. */
export const storeFacts = (app, action, values) => stepFacts(app.stores, action.recipe, values);

/** The account that an app is published with in a store: the one that somebody chose, or the only one there is. */
const accountOf = (app, platform) => accountFor(S.accounts, app.setup, platform);

/** Whether what the stores said of an app is old enough to ask again: the panel says for how long it is good. */
const isOld = (app) => Date.now() + (S.skew ?? 0) - (app?.stores?.askedAt ?? 0) > (app?.stores?.lasts ?? FRESH);

/** The panel asks by itself what is old. It only has to know that somebody is looking at that app. */
export const lookAt = (id) => api.get(`/api/apps/${id}/stores`).catch(() => {});

/** Somebody is about to say yes to what takes a version further: which one it is has to be the one of now. */
export function askForYes(app) {
  if (S.agent.online && !app.stores.asking && !isOfNow(app.stores, Date.now() + (S.skew ?? 0))) api.post(`/api/apps/${app.id}/stores`).catch(() => {});
}

/** What matters most right now of an app in its stores, when there is something like that: «2.4.0 · In review». */
export function storeNews(app) {
  const news = newsOf(app.stores);
  if (!news) return null;
  const parts = [news.version && raw(news.version), news.text, app.packages.android && app.packages.ios && STORE[news.platform], isOld(app) && !app.stores.asking && `seen ${when(app.stores.askedAt)}`];
  return h('span', { class: `news-now ${news.tone}` }, parts.filter(Boolean).flatMap((one, i) => (i ? [raw(' · '), one] : [one])));
}

/** What is going in a store moves on its own. While somebody looks at the list, the apps that have something going are asked. */
export function keepNews() {
  const look = () => {
    if (!document.hidden && S.agent.online) for (const app of S.apps) if (newsOf(app.stores) && isOld(app)) lookAt(app.id);
  };
  look();
  const timer = setInterval(look, 60_000);
  return () => clearInterval(timer);
}

/** What the button of a step already answers. How many people get it stays in the open, unless it is to stop it. */
const settledBy = ({ given, brake }) => Object.keys(given).filter((input) => brake || !HOW_MANY.includes(input));

/**
 * Opens the question of a step, `{ recipe, given }`, of the version that is there. An app that doesn't have that action yet
 * gets it first: nobody has to go and add it.
 */
export async function take(id, step, version, control) {
  const { recipe, given } = step;
  const { platform } = RECIPES[recipe];
  const find = () => appOf(id)?.actions.find((one) => one.recipe === recipe);
  try {
    if (!find()) {
      const account = accountOf(appOf(id), platform);
      await busy(control, 'Getting ready', () => api.patch(`/api/apps/${id}`, { recipes: [recipe], setup: { [ACCOUNT[platform]]: account.id } }).then(() => arrives(find)));
      if (!find()) throw new Error("The Mac didn't answer in time");
    }
    askToRun(appOf(id), find(), given, { ask: true, version, settled: settledBy(step) });
  } catch (error) {
    toast(error.message);
  }
}

/** What can be done from a stop. While it is being done, it says so and takes there. */
function nextSteps(app, platform, stop) {
  const name = t(versionName(stop));
  const seen = new Set();
  return stop.next.map((step) => {
    if (step.link) return outside(step.label, step.link, `step-${platform}-${stop.build}-${step.label}`);
    const action = app.actions.find((one) => one.recipe === step.recipe);
    // Somebody took it out of sight on purpose, or there is no account to do it with.
    if (!RECIPES[step.recipe] || action?.hidden || !accountOf(app, platform)) return null;
    const run = action && S.active.find((one) => one.app === app.id && one.action === action.id);
    if (run) {
      if (seen.has(run.id)) return null;
      seen.add(run.id);
      return h('a', { class: 'btn quiet small', href: `#/run/${run.id}`, data: { key: `step-${platform}-${run.id}` } }, icon(run.status === 'running' ? 'spinner' : 'clock', run.status === 'running' ? 'spin' : ''), run.status === 'running' ? 'Running' : STATUS[run.status]);
    }
    return button(step.label, {
      kind: step.brake ? 'ghost' : 'quiet', small: true, disabled: Boolean(app.problem), 'aria-label': `${t(step.label)}: ${name}`, data: { key: `step-${platform}-${stop.build}-${step.label}` },
      onclick: (event) => take(app.id, step, stop.version, event.currentTarget),
    });
  }).filter(Boolean);
}

/** How many people it reaches, of all of them. */
function shareBar(share) {
  const filled = h('i');
  filled.style.width = `${share * 100}%`;
  return h('span', { class: 'path-share', 'aria-hidden': 'true' }, filled);
}

/**
 * A version in a place. The way to the next one is a whole line when what is here is already there (`walked`), and there is
 * none from the last place of a path (`end`): a watch has a path of its own.
 */
function stopRow(app, platform, place, stop, { walked, end }) {
  const since = sinceWhen(stop);
  const steps = nextSteps(app, platform, stop);
  const has = stop.version || stop.build != null;
  const name = [t(place.name), place.own ? `: ${place.own}` : '', place.device ? ` (${t(place.device)})` : ''].join('');
  return h('li', { class: `path-stop ${stop.tone}${stop.moving ? ' moving' : ''}${walked ? ' walked' : ''}${end ? ' end' : ''}` },
    h('i', { 'aria-hidden': 'true' }, MARKS[stop.tone] && icon(MARKS[stop.tone])),
    h('div', { class: 'path-what' },
      h('p', { class: 'path-where' }, h('span', { class: 'path-place' }, raw(name)), has && h('span', { class: 'strong num' }, raw(t(versionName(stop))))),
      h('p', { class: 'path-says' }, h('span', { class: ['bad', 'wait'].includes(stop.tone) ? stop.tone : null }, stop.says), since && [raw(' '), h('span', { class: 'path-since' }, since)]),
      stop.why && h('p', { class: 'sub' }, raw(stop.why)),
      stop.note && h('p', { class: 'sub' }, stop.note),
      stop.share > 0 && stop.share < 1 && shareBar(stop.share),
      steps.length > 0 && h('div', { class: 'path-next' }, steps)));
}

/** The path itself: every place in order, and what is in each one. */
function pathList(app, platform, said) {
  const stops = pathOf(platform, said).flatMap((place) => place.stops.map((stop) => ({ place, stop })));
  // A place without anything is walked by the ones that went through it. What is only being prepared isn't there yet.
  const isAt = ({ version, build, pending }) => (version || build != null) && !pending;
  const ways = stops.map(({ place, stop }, i) => {
    const from = isAt(stop) ? stop : stops.slice(0, i).findLast((one) => isAt(one.stop))?.stop;
    const next = stops.slice(i + 1).filter((one) => one.place.device === place.device);
    return { walked: Boolean(from) && next.some((one) => isAt(one.stop) && NEWER[platform](one.stop, from) >= 0), end: !next.length };
  });
  return h('ol', { class: 'path-stops', role: 'list' }, stops.map(({ place, stop }, i) => stopRow(app, platform, place, stop, ways[i])));
}

/** One line instead of a path: why there is none, or what comes first. */
const lineOf = (tone, text, ...more) => h('div', { class: `path-none ${tone}` }, h('i', { 'aria-hidden': 'true' }, MARKS[tone] && icon(MARKS[tone])), h('div', { class: 'path-what' }, h('p', {}, text), ...more));

/** Somewhere to do it by hand. */
const outside = (label, url, key, kind = 'ghost') => h('a', { class: `btn ${kind} small`, href: url, target: '_blank', rel: 'noreferrer', data: { key } }, label, icon('link'));

/** Where a «no» is solved in here: in its first version, or in the account of its store. */
const placeToSolve = (app, platform, does) => `#/app/${app.id}/configure/${does === 'first' ? 'first' : ACCOUNT[platform]}`;

/**
 * Why there is no path, or what comes before it, with what to do as steps.mjs explains it. When it is what stops whatever is
 * published there, what solves it is the main button, and not the one that would fail.
 */
function explained(app, platform, tone, title, { text, steps, note, link, more, does }, { main = false, account = false } = {}) {
  const carry = { email: accountOf(app, platform)?.email, bundle: app.packages.ios }[does];
  const taken = carry && copyLine(carry, does === 'email' ? 'Email copied' : 'Copied');
  const here = (label, kind, key) => h('a', { class: `btn ${kind} small`, href: placeToSolve(app, platform, does), data: { key: `${key}-${platform}` } }, label);
  const first = main ? 'primary' : 'quiet';
  return lineOf(tone, title,
    steps ? stepList(steps, taken) : [h('p', { class: 'sub' }, text), taken],
    note && h('p', { class: 'sub' }, note),
    (link || more || account) && h('div', { class: 'path-next' },
      does === 'first' ? here('See the steps', first, 'no') : link && outside(link.label, link.url, `no-${platform}`, main ? 'primary' : 'ghost'),
      account && here('Check the account', link ? 'ghost' : first, 'account'),
      more && outside(more.label, more.url, `more-${platform}`)));
}

/** The «no» of a store before something goes there: what it said, since when it is known, and where it is solved. */
export function refusalNote(app, action, { title, at, platform, does, ofAccount }) {
  return h('div', { class: 'heed' }, icon('hand'),
    h('div', { class: 'main' },
      h('p', { class: 'strong' }, title),
      at && h('p', {}, 'It said so', ' ', h('span', { class: 'ago', data: { ts: at } }, when(at))),
      ofAccount && !action.recipe && h('p', {}, OTHER_ACCOUNT)),
    h('a', { class: 'btn small', href: placeToSolve(app, platform, does), data: { key: `solve-${platform}` } }, 'See how to solve it'));
}

/**
 * The stores of an app, for its first tab. `draw(app, actions)` draws them with the actions that publish; without actions,
 * they go away. `takes(action)` says whether an action has its place in there, and `answered(platform)` whether that store
 * already said something, also when it was no.
 */
export function storePath(id) {
  const cards = h('div', { class: 'path-stores' });
  const foot = h('p', { class: 'sub path-asked' });
  const el = h('div', { class: 'store-path', hidden: true }, cards, foot);
  let shown = [];
  let actions = null;
  /** Until the panel says whether it is asking, it is taken for granted that it will. */
  let looked = false;

  const working = () => S.active.some((run) => run.app === id && run.status === 'running');

  async function look() {
    if (!appOf(id)) return;
    await lookAt(id);
    if (looked) return;
    looked = true;
    redraw();
  }
  const timer = setInterval(() => !document.hidden && S.agent.online && isOld(appOf(id)) && look(), 60_000);

  async function askAgain() {
    try {
      await api.post(`/api/apps/${id}/stores`);
      toast('The stores have answered');
    } catch (error) {
      toast(error.message);
    }
  }

  /** The stores that have something to say of this app. Without an account, the App Store only when it is for sale there. */
  const storesIn = (app) => PLATFORMS.filter((platform) => {
    if (!app.packages[platform]) return false;
    const said = app.stores[platform];
    if (platform === 'ios' && said && !said.whole && !said.versions.length) return Boolean(said.error) && accountOf(app, platform) !== null;
    // One that was never asked, and can be, has its place from the start: nothing moves when the answer comes.
    return Boolean(said) || (app.stores.askedAt === null && accountOf(app, platform) !== null);
  });

  const coming = (app) => app.stores.asking || !looked;

  function body(app, platform) {
    const said = app.stores[platform];
    if (!said) {
      if (coming(app)) return h('div', { class: 'path-stops' }, [1, 2].map(() => h('div', { class: 'path-stop skeleton end' }, h('i'), h('span'))));
      return lineOf('quiet', 'Nobody has asked it yet');
    }
    const empty = isEmpty(platform, said);
    const no = refusalOf(app.stores, platform);
    // What an action lacks on this Mac comes before what its store says: there is one main button, the one of what is next.
    const main = Boolean(no) && !actions.some((action) => action.platform === platform && !isStep(action) && ['keys', 'tools'].some((one) => lacksOf(app, action)[one].length));
    // What it said before is still worth something, as long as it says from when it is.
    const before = said.whole === false ? 'What it shows to anybody' : ['What it said', ' ', h('span', { class: 'ago', data: { ts: said.at } }, when(said.at))];
    if (said.error) {
      // Somebody has to do something about it, and then it lets them in. The rest went wrong by itself.
      const tone = said.reason === 'missing' ? 'quiet' : no ? 'wait' : 'bad';
      return [explained(app, platform, tone, said.error, whatToDo(platform, said), { main, account: ['key', 'gone'].includes(said.reason) }), !empty && [h('p', { class: 'path-before sub' }, before), pathList(app, platform, said)]];
    }
    const first = no ?? (empty && whatIsFirst(platform, said));
    return first ? [explained(app, platform, 'quiet', first.title, first, { main }), !empty && pathList(app, platform, said)] : pathList(app, platform, said);
  }

  /**
   * What publishes in a store goes on top of its path: it is where a version comes from. The steps are in the path, and
   * there are none when that store has nothing yet. They are rows when nobody knows what it has.
   */
  function rowsOf(app, platform) {
    const said = app.stores[platform];
    const known = said ? !said.error || said.reason === 'missing' || !isEmpty(platform, said) : coming(app);
    return actions.filter((action) => action.platform === platform && !(known && isStep(action)));
  }

  function drawFoot(app) {
    const { askedAt, asking, trouble } = app.stores;
    const ago = askedAt && h('span', { class: 'ago', data: { ts: askedAt } }, when(askedAt));
    const again = (label, props) => h('button', { type: 'button', class: 'btn link small', data: { key: 'ask-stores' }, ...props }, label);
    swap(
      foot,
      asking ? again([icon('spinner', 'spin'), 'Asking the stores'], { 'aria-disabled': 'true' })
        : [
            !S.agent.online ? h('span', {}, ago ? 'Your Mac is offline.' : 'Your Mac is offline, and it is the one that asks the stores') : trouble && h('span', {}, trouble, raw('.')),
            ago && h('span', {}, S.agent.online && !trouble ? 'What the stores said' : 'This is what the stores said', ' ', ago),
            S.agent.online && (working() ? 'They are asked again when what is running ends' : again('Ask again', { onclick: askAgain })),
          ],
    );
    foot.hidden = !foot.childNodes.length;
  }

  function draw(app, publish) {
    actions = publish;
    shown = actions ? storesIn(app) : [];
    el.hidden = !shown.length;
    swap(cards, shown.map((platform) => {
      const rows = rowsOf(app, platform);
      return h('section', { class: 'card path-store', data: { store: platform } }, rows.length > 0 && h('div', { class: 'path-rows' }, rows.map((action) => releaseRow(app, action))), h('div', {}, h('h3', { class: 'path-title' }, TITLE[platform]), body(app, platform)));
    }));
    if (shown.length) drawFoot(app);
  }
  const redraw = () => appOf(id) && draw(appOf(id), actions);

  look();
  return {
    el, draw,
    takes: (action) => shown.includes(action.platform),
    answered(platform) {
      const said = shown.includes(platform) && appOf(id)?.stores[platform];
      return Boolean(said) && !['connection', 'trouble'].includes(said.reason);
    },
    /** The Mac came or went, or another job of the app started. */
    update: (change) => change.type === 'agent' && redraw(),
    dispose: () => clearInterval(timer),
  };
}
