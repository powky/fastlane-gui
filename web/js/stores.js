// The path of a version: for each store, what goes out next from here, what its testers have, what is in review and what
// people have. The next step is a button in its place, between where a version is and where it goes.
//
// Which places there are and what each one says is in shared/stores.mjs, which the command uses too. Here it is drawn.

import { STATUS, when } from '../shared/format.mjs';
import { t } from '../shared/i18n.mjs';
import { STORE } from '../shared/notes.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { compareAndroid, compareIos, FRESH, isEmpty, newsOf, pathOf, sinceWhen, STEPS, stepFacts, versionName, whatToDo } from '../shared/stores.mjs';
import { api } from './api.js';
import { askToRun } from './ask.js';
import { button, copyText, h, icon, raw, swap, toast } from './dom.js';
import { appOf, listen, S } from './state.js';
import { releaseRow } from './views/app.js';
import { busy } from './views/form.js';

const PLATFORMS = ['android', 'ios'];
const TITLE = { android: 'On Google Play', ios: 'On the App Store' };
const ACCOUNT = { android: 'google', ios: 'apple' };
const NEWER = { android: compareAndroid, ios: compareIos };
/** The mark of each tone. Its shape says the same as its color, and the words next to it too. */
const MARKS = { good: 'check', bad: 'cross' };

/** Whether an action takes a version one step further. It has its place in the path, and in the search of the actions. */
export const isStep = (action) => Object.values(STEPS).flat().includes(action.recipe);

/** What a store says that matters before running `action` with these answers: [[label, text]…]. */
export const storeFacts = (app, action, values) => stepFacts(app.stores, action.recipe, values);

/** The account that an app is published with in a store: the one that somebody chose, or the only one there is. */
function accountOf(app, platform) {
  const all = S.accounts.filter((one) => one.type === ACCOUNT[platform]);
  const chosen = app.setup?.[ACCOUNT[platform]];
  return (chosen ? all.find((one) => one.id === chosen) : all.length === 1 && all[0]) || null;
}

/** Whether what the stores said of an app is old enough to ask again: the panel says for how long it is good. */
const isOld = (app) => Date.now() + (S.skew ?? 0) - (app?.stores?.askedAt ?? 0) > (app?.stores?.lasts ?? FRESH);

/** The panel asks by itself what is old. It only has to know that somebody is looking at that app. */
const lookAt = (id) => api.get(`/api/apps/${id}/stores`).catch(() => {});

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

/** Waits for something to be in what the page knows: the panel tells it in its own way, a moment after it answers. */
const arrives = (find) => new Promise((resolve, reject) => {
  const look = () => {
    const found = find();
    if (!found) return;
    stop();
    clearTimeout(late);
    resolve(found);
  };
  const stop = listen(look);
  const late = setTimeout(() => {
    stop();
    reject(new Error("The Mac didn't answer in time"));
  }, 8000);
  look();
});

/** Opens the question of a step. An app that doesn't have that action yet gets it first: nobody has to go and add it. */
async function take(id, platform, { recipe, given }, version, control) {
  const find = () => appOf(id)?.actions.find((one) => one.recipe === recipe);
  try {
    if (!find()) {
      const account = accountOf(appOf(id), platform);
      await busy(control, 'Getting ready', () => api.patch(`/api/apps/${id}`, { recipes: [recipe], setup: { [ACCOUNT[platform]]: account.id } }).then(() => arrives(find)));
    }
    askToRun(appOf(id), find(), given, { ask: true, version });
  } catch (error) {
    toast(error.message);
  }
}

/** What can be done from a stop. While it is being done, it says so and takes there. */
function nextSteps(app, platform, stop) {
  const name = t(versionName(stop));
  const seen = new Set();
  return stop.next.map((step) => {
    if (step.link) return h('a', { class: 'btn ghost small', href: step.link, target: '_blank', rel: 'noreferrer', data: { key: `step-${platform}-${stop.build}-${step.label}` } }, step.label, icon('link'));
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
      onclick: (event) => take(app.id, platform, step, stop.version, event.currentTarget),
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
  return h('li', { class: `path-stop ${stop.tone}${walked ? ' walked' : ''}${end ? ' end' : ''}` },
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

/** What a store that said no says, and what to do about it. */
function refusal(app, platform, said) {
  const { text, label, link } = whatToDo(platform, said);
  const email = platform === 'android' && said.reason === 'permission' && accountOf(app, platform)?.email;
  const invite = email && h('div', { class: 'invite' }, h('code', { class: 'mono' }, raw(email)), button('Copy', { icon: 'copy', small: true, onclick: () => copyText(email, 'Email copied') }));
  return lineOf(said.reason === 'missing' ? 'quiet' : 'bad', said.error, h('p', { class: 'sub' }, text), invite, link && h('div', { class: 'path-next' }, h('a', { class: 'btn ghost small', href: link, target: '_blank', rel: 'noreferrer', data: { key: `no-${platform}` } }, label, icon('link'))));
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
    // What it said before is still worth something, as long as it says from when it is.
    const before = said.whole === false ? 'What it shows to anybody' : ['What it said', ' ', h('span', { class: 'ago', data: { ts: said.at } }, when(said.at))];
    if (said.error) return [refusal(app, platform, said), !empty && [h('p', { class: 'path-before sub' }, before), pathList(app, platform, said)]];
    return empty ? lineOf('quiet', platform === 'android' ? 'Nothing on Google Play yet' : 'Nothing on the App Store yet', h('p', { class: 'sub' }, 'The first version goes to your testers.')) : pathList(app, platform, said);
  }

  /** What publishes in a store goes on top of its path: it is where a version comes from. The steps, only when there is no path. */
  function rowsOf(app, platform) {
    const said = app.stores[platform];
    const drawn = said ? !isEmpty(platform, said) : coming(app);
    return actions.filter((action) => action.platform === platform && !(drawn && isStep(action)));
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
