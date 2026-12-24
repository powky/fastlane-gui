// Where each version of an app is in the stores: the shape in which it travels, what is let in of what arrives, and its
// path, step by step, in the words that the page and the command share.
//
//   { android: { id, at, tracks: [{ track, releases: [{ version, build, status, staged, fraction, review, notes, language, at }] }], error, reason },
//     ios: { id, at, app, whole, testflight: [{ version, build, state, outside, team, why, at }],
//            versions: [{ version, build, state, release, phased: { state, day }, shown, on, notes, at }], error, reason } }
//
// A store that nobody can ask is null. One that said no says why in `error`, a sentence, and in `reason`, a word. When the
// App Store isn't `whole`, it is only what it shows to anybody. The `at` of a version is since when it is where it is, or
// null when nobody knows, and `on` is the day it goes out. A `staged` one reached some people before everyone, and `why` is
// what Apple says of a build that it didn't take. The `review` of a release is how Google has it, or null when it doesn't
// say. A build with `team` is only for the people of the team, and a version that isn't `shown` is one that the App Store
// doesn't have on sale. The names that each store gives to its states stay in agent/stores.mjs: here there are few, and the
// ones that wait for a person are apart.

import { locale } from './i18n.mjs';
import { RECIPES } from './recipes.mjs';
import { explain } from './steps.mjs';

const DAY = 86_400e3;
/** For how long what the stores said is good. */
export const FRESH = 10 * 60e3;
/** Whether it is of this moment, for whoever is about to say yes to something of a store: which version goes can't be the one of before. */
export const isOfNow = ({ askedAt, asking, trouble }, now = Date.now()) => Boolean(askedAt) && !asking && !trouble && now - askedAt < 30e3;
/** Whether Apple is at it now. What it has had for days is stuck there. */
const isProcessed = (one, now) => one.state === 'processing' && now - one.at < DAY;
/** Whether something of what a store said changes in minutes. */
export const isMoving = (said, now = Date.now()) => Boolean(said?.testflight?.some((one) => isProcessed(one, now)));

/** The account of each store, as the setup of an app calls it. */
export const ACCOUNT = { android: 'google', ios: 'apple' };

/** The account that a store is asked with: the one of the app or, while it has none, the only one there is. */
export function accountFor(accounts, setup, platform) {
  const all = accounts.filter((one) => one.type === ACCOUNT[platform]);
  const chosen = setup?.[ACCOUNT[platform]];
  return (chosen ? all.find((one) => one.id === chosen) : all.length === 1 ? all[0] : null) ?? null;
}

/** The ready-made actions that take a version one step further in each store. */
export const STEPS = { android: ['google-play-production', 'google-play-rollout'], ios: ['app-store-review', 'app-store-release'] };

/** The store of a step, or null when that action isn't one. */
const storeOf = (recipe) => Object.keys(STEPS).find((platform) => STEPS[platform].includes(recipe)) ?? null;
export const isStep = (action) => storeOf(action?.recipe) !== null;

/**
 * The stores that an action of an app talks to, to publish something or only to look, each with the app that it is there:
 * ['android com.example.trail']. What only signs a file talks to none. Of a lane of theirs that publishes, only its platform
 * is known.
 */
export function talksTo({ id, packages }, { recipe = null, group = null, platform = null }) {
  const known = Object.hasOwn(RECIPES, recipe ?? '') ? RECIPES[recipe] : null;
  const both = known ? { android: known.needs.includes('google'), ios: known.needs.includes('apple') && known.group === 'release' } : { android: group === 'release' && platform !== 'ios', ios: group === 'release' && platform !== 'android' };
  return ['android', 'ios'].filter((one) => both[one]).map((one) => `${one} ${packages?.[one] ?? id}`);
}

const STATUS = ['completed', 'inProgress', 'halted', 'draft'];
/** How Google has a release: it is looking at it, it turned it down, or it waits for somebody to send it or to publish it. */
const REVIEWS = ['reviewing', 'refused', 'unsent', 'approved', 'out'];
const BUILD = ['processing', 'ready', 'export', 'missing-compliance', 'failed', 'expired'];
const VERSION = ['preparing', 'waiting', 'review', 'export', 'held', 'approved', 'releasing', 'live', 'rejected', 'invalid', 'withdrawn'];
const REASONS = ['permission', 'missing', 'key', 'gone', 'disabled', 'agreement', 'connection', 'trouble', 'other'];

// ── numbers and times ────────────────────────────────────────────────────────

/** -1, 0 or 1: 2.10 goes after 2.9. */
export function compareVersions(a, b) {
  const [left, right] = [a, b].map((version) => String(version).split('.').map((part) => parseInt(part, 10) || 0));
  for (let i = 0; i < Math.max(left.length, right.length); i++) if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) < (right[i] ?? 0) ? -1 : 1;
  return 0;
}

/** Which one is newer. Google goes by the number of the build, which never goes back. Apple starts it again in each version. */
export const compareAndroid = (a, b) => (a.build != null && b.build != null ? compareVersions(a.build, b.build) : compareVersions(a.version ?? 0, b.version ?? 0));
export const compareIos = (a, b) => compareVersions(a.version ?? 0, b.version ?? 0) || (a.build != null && b.build != null ? compareVersions(a.build, b.build) : 0);

/** A build is a number, except when an iOS one has dots. */
export function buildOf(value) {
  const text = String(value ?? '');
  if (/^(0|[1-9]\d{0,14})$/.test(text)) return Number(text);
  return /^\d[\w.-]{0,19}$/.test(text) ? text : null;
}

/** A version as its store shows it: 2.3.0 (57). */
export const versionName = ({ version, build }) => (version && build != null ? `${version} (${build})` : version ?? (build != null ? `Build ${build}` : 'No number'));

/** 0.1 is 10%, and 0.125 is 12.5%: it isn't rounded. */
const percent = (fraction) => `${Number((fraction * 100).toFixed(4)).toLocaleString(locale(), { maximumFractionDigits: 4 })}%`;

const dayOf = (at, now) => new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
const hourOf = (at) => new Date(at).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, '\u00a0');

/** What happened that day, when it isn't that it has been there since then. */
const HAPPENED = {
  since: { today: (hour) => `since today at ${hour}`, yesterday: () => 'since yesterday', before: (day) => `since ${day}` },
  sent: { today: (hour) => `sent today at ${hour}`, yesterday: (hour) => `sent yesterday at ${hour}`, before: (day) => `sent on ${day}` },
  uploaded: { today: (hour) => `uploaded today at ${hour}`, yesterday: () => 'uploaded yesterday', before: (day) => `uploaded on ${day}` },
  started: { today: (hour) => `started today at ${hour}`, yesterday: () => 'started yesterday', before: (day) => `started on ${day}` },
};

/** For how long something is where it is: «since yesterday», «sent on Dec 21». Null when nobody knows. */
export function sinceWhen({ at, how = 'since' }, now = Date.now()) {
  if (!at) return null;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const day = new Date(at).toDateString();
  if (day === new Date(now).toDateString()) return HAPPENED[how].today(hourOf(at));
  return day === yesterday.toDateString() ? HAPPENED[how].yesterday(hourOf(at)) : HAPPENED[how].before(dayOf(at, now));
}

// ── what is let in ───────────────────────────────────────────────────────────

const object = (value) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null);
const list = (value, most, each) => (Array.isArray(value) ? value.slice(0, most).map(object).filter(Boolean).map(each) : []);
const among = (value, known) => (known.includes(value) ? value : 'unknown');
/** Without what can't be seen, which could turn the rest of the line around. The notes keep their lines. */
const text = (value, max, lines = false) => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(lines ? /[^\P{C}\n]+/gu : /\p{C}+/gu, lines ? '' : ' ').trim().slice(0, max) || null : null);
const time = (value) => (Number.isFinite(value) && value > 0 && value < 8.64e15 ? Math.round(value) : null);
const past = (value, now) => (time(value) === null ? null : Math.min(time(value), now));

const which = (one) => ({ version: text(one.version, 40), build: ['string', 'number'].includes(typeof one.build) ? buildOf(one.build) : null });

/** The version that a job has to take, as the panel says it: { version, build }, or null when it says none. */
export function onlyVersion(said) {
  const one = which(object(said) ?? {});
  return one.version !== null || one.build !== null ? one : null;
}

/**
 * What arrived, with only what is known and of a sane size: { android, ios }. It comes from a store, through the Mac, and
 * it is kept and shown in every page.
 */
export function cleanStores(said, now = Date.now()) {
  const about = (one) => {
    const error = text(one.error, 400);
    return { id: text(one.id, 200), at: past(one.at, now) ?? now, error, reason: error && (REASONS.includes(one.reason) ? one.reason : 'other') };
  };
  const android = object(said?.android);
  const ios = object(said?.ios);
  return {
    android: android && {
      ...about(android),
      tracks: list(android.tracks, 20, (one) => ({
        track: text(one.track, 80) ?? '?',
        releases: list(one.releases, 8, (release) => ({
          ...which(release), status: among(release.status, STATUS), staged: release.staged === true, fraction: release.fraction > 0 && release.fraction <= 1 ? Number(release.fraction) : null,
          review: REVIEWS.includes(release.review) ? release.review : null, notes: text(release.notes, 500, true), language: text(release.language, 20), at: past(release.at, now),
        })),
      })),
    },
    ios: ios && {
      ...about(ios), app: /^\d{1,20}$/.test(ios.app) ? String(ios.app) : null, whole: ios.whole === true,
      testflight: list(ios.testflight, 10, (one) => ({ ...which(one), state: among(one.state, BUILD), outside: ['review', 'rejected', 'ready'].includes(one.outside) ? one.outside : null, team: one.team === true, why: text(one.why, 300), at: past(one.at, now) })),
      versions: list(ios.versions, 8, (one) => ({
        ...which(one), state: among(one.state, VERSION), release: ['auto', 'manual', 'phased', 'scheduled'].includes(one.release) ? one.release : null,
        phased: object(one.phased) && { state: among(one.phased.state, ['inactive', 'active', 'paused', 'complete']), day: Number.isInteger(one.phased.day) && one.phased.day >= 1 && one.phased.day <= 7 ? one.phased.day : null },
        shown: one.shown !== false, on: time(one.on), notes: text(one.notes, 4000, true), at: past(one.at, now),
      })),
    },
  };
}

// ── what people have ─────────────────────────────────────────────────────────

const newest = (compare, all) => all.toSorted(compare).at(-1) ?? null;
/** Whether Google let a release out. When it doesn't say, it is taken for granted, as it always was. */
const isOut = (release) => release.review === null || release.review === undefined || release.review === 'out';
const inProductionOf = ({ tracks }) => tracks.find((one) => one.track === 'production')?.releases ?? [];

/** What most people have from a store: a version, null when it has none yet, or undefined when nobody can tell. */
export function peopleHave(platform, said) {
  if (!said) return undefined;
  if (platform === 'ios') return newest(compareIos, said.versions.filter((one) => one.state === 'live')) ?? (said.error ? undefined : null);
  // One that is only reaching some people, or that Google hasn't let out yet, is still not what most of them have.
  const out = inProductionOf(said).filter((one) => isOut(one) && one.build !== null);
  return newest(compareAndroid, out.filter((one) => one.status === 'completed')) ?? (said.error || out.some((one) => one.status === 'unknown') ? undefined : null);
}

// ── the path ─────────────────────────────────────────────────────────────────

const TRACKS = {
  internal: { name: 'Internal testing', order: 0, from: 'internal' }, qa: { name: 'Internal testing', order: 0, from: 'internal' }, alpha: { name: 'Closed testing', order: 1, from: 'alpha' },
  beta: { name: 'Open testing', order: 3, from: 'beta' }, production: { name: 'Production', order: 4, from: null },
};
/** What isn't a phone has tracks of its own, called like the others with this before. */
const DEVICES = { wear: 'Wear OS', automotive: 'Android Automotive OS', tv: 'Android TV', android_xr: 'Android XR', google_play_games_pc: 'Google Play Games on PC' };

/** A track of Google Play: { name, own, device, order, from }. `own` is the name that somebody gave to a closed one. */
function trackOf(track) {
  const [, prefix = '', name] = /^(\w+):(.+)$/.exec(track) ?? [];
  const device = Object.hasOwn(DEVICES, prefix) ? DEVICES[prefix] : null;
  const known = device ? name : track;
  const one = Object.hasOwn(TRACKS, known) ? { ...TRACKS[known], own: null } : { name: 'Closed testing', order: 2, from: null, own: known };
  return { id: track, ...one, device, from: device ? null : one.from };
}

const PLAY_CONSOLE = { label: 'Open Play Console', link: 'https://play.google.com/console' };
const appStoreConnect = (app) => ({ label: 'Open App Store Connect', link: `https://appstoreconnect.apple.com/apps${app ? `/${app}` : ''}` });
/** How far a rollout can go from here. */
const SHARES = [10, 25, 50, 100];
/** What Apple gives a version to each day of a release by phases. */
const PHASES = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1];

/** How long Google says that a review can take, and longer in some cases. It only counts when it doesn't say how it has a version. */
const REVIEW = 7 * DAY;
const reviewing = (release, now) => (!release.review && release.at && !release.staged && now - release.at < REVIEW ? { note: 'Google may still be reviewing it' } : {});
/** What there is to say of a release that isn't out yet, by how Google has it. What waits for a person says where. */
const HELD_BACK = {
  reviewing: { tone: 'live', how: 'sent', says: 'Google is reviewing it', short: 'In review' },
  refused: { tone: 'bad', at: null, says: 'Google turned it down: look at why in Play Console', short: 'Turned down by Google', next: [PLAY_CONSOLE] },
  unsent: { tone: 'wait', at: null, says: 'Kept until somebody sends it to review: Play Console → Publishing overview', short: 'Not sent to review yet', next: [PLAY_CONSOLE] },
  approved: { tone: 'wait', at: null, says: 'Approved, and kept until somebody publishes it: Play Console → Publishing overview', short: 'Approved: it waits for you', next: [PLAY_CONSOLE] },
};
const heldBack = (release) => (isOut(release) ? null : HELD_BACK[release.review]);

const nothing = (says) => ({ version: null, build: null, at: null, tone: 'quiet', says, next: [] });
/** The ones that count in a place: up to the first that everybody in there gets. What came before it, nobody gets any more. */
const counted = (all, settled) => all.slice(0, all.some(settled) ? all.findIndex(settled) + 1 : 3);

/**
 * One release of a testing track. `there` is the newest one that production has, and `step` what taking this one there says:
 * see `whatGoes`. It is null when this isn't the place to do it from.
 */
function inTesting(release, place, { there, step, now }) {
  const against = there ? compareAndroid(release, there) : 1;
  const share = release.status !== 'completed' && release.fraction ? percent(release.fraction) : null;
  const stop = { ...release, next: [] };
  if (release.status === 'draft') return { ...stop, pending: true, tone: 'wait', says: 'A draft: it is finished in Play Console', next: [PLAY_CONSOLE] };
  if (release.status === 'unknown') return release.review === 'out' ? { ...stop, tone: 'here', says: 'Some people still have this one' } : { ...stop, tone: 'quiet', says: "I don't know this state: look at it in Play Console", next: [PLAY_CONSOLE] };
  if (against < 0) return { ...stop, at: null, tone: 'quiet', says: 'Older than the one in production' };
  if (against === 0) return { ...stop, at: null, tone: 'quiet', says: isOut(there) ? 'It is already in production' : there.review === 'refused' ? 'Google turned it down for production' : 'It is on its way to production' };
  if (!isOut(release)) return { ...stop, ...heldBack(release) };
  if (release.status === 'halted') return { ...stop, tone: 'wait', says: 'Stopped: no more testers get it', next: [PLAY_CONSOLE] };
  // What goes to the people of the team isn't reviewed.
  if (place.order !== TRACKS.internal.order) Object.assign(stop, reviewing(release, now));
  if (release.status === 'inProgress') return { ...stop, tone: 'live', share: release.fraction, says: share ? `Reaches ${share} of your testers` : 'Reaches some of your testers', next: [PLAY_CONSOLE] };
  const here = { ...stop, tone: 'here', says: 'Your testers have it' };
  if (!step) return here;
  // One that somebody gave a name to is only known by Play Console.
  if (!place.from) return { ...here, next: [PLAY_CONSOLE] };
  return step.no ? { ...here, note: step.no[1] } : { ...here, next: [{ recipe: STEPS.android[0], label: 'Release to production', given: step.given }] };
}

/**
 * One release of production. `after` is the one that goes before it to some people, `moves` whether a step moves this one, and
 * `waits` why it can't go to more people now, if there is a reason.
 */
function inProduction(release, after, { moves, waits, device, now }) {
  const { status, fraction } = release;
  // It can have been raised or stopped since: what is known is the day that it started.
  const stop = { ...release, next: [], ...(['inProgress', 'halted'].includes(status) ? { how: 'started' } : {}) };
  const rollout = (label, to, brake = false) => ({ recipe: STEPS.android[1], label, given: { to: String(to) }, ...(brake ? { brake } : {}) });
  const reached = fraction ? Number((fraction * 100).toFixed(4)) : null;
  /** The next step, unless something stops it. What isn't a phone is moved in Play Console: from here, it would be the other one. */
  const steps = (go, brake = []) => (device ? { next: [PLAY_CONSOLE] } : !moves ? {} : waits ? { note: waits, next: brake } : { next: [go, ...brake].filter(Boolean) });
  const brake = status === 'inProgress' ? [rollout('Stop it', 'halt', true)] : [];
  // Whoever wants to stop one can do it at any moment, also before Google lets it out.
  if (status !== 'draft' && !isOut(release)) return { ...stop, ...heldBack(release), next: [...(heldBack(release).next ?? []), ...(moves && !device ? brake : [])] };
  if (status === 'inProgress') {
    const more = SHARES.find((one) => one > (reached ?? 0));
    const says = reached ? `Reaches ${percent(fraction)}` : 'Reaches some people';
    return { ...stop, ...reviewing(release, now), tone: 'live', share: fraction, says, short: says, ...steps(more && rollout('Raise it', more), brake) };
  }
  if (status === 'halted') {
    const says = reached ? `Stopped at ${percent(fraction)}` : 'Stopped: nobody else gets it';
    return { ...stop, tone: 'wait', share: fraction, says, short: says, ...steps(rollout('Resume it', SHARES.find((one) => one >= (reached ?? 100)))) };
  }
  if (status === 'draft') return { ...stop, pending: true, tone: 'wait', says: 'A draft: it is finished in Play Console', next: [PLAY_CONSOLE] };
  // Of the ones that were out before the newest, Google only says that they still are.
  if (status === 'unknown' && release.review === 'out') return { ...stop, tone: 'here', says: 'Some people still have this one' };
  if (status === 'unknown') return { ...stop, tone: 'quiet', says: "I don't know this state: look at it in Play Console", next: [PLAY_CONSOLE] };
  return after && ['inProgress', 'halted'].includes(after.status) && isOut(after) ? { ...stop, tone: 'here', says: 'The rest have this one' } : { ...stop, ...reviewing(release, now), tone: 'good', says: 'Reaches everyone' };
}

/** The tracks of a phone, or the ones of one of the other devices. `said` is everything that Google Play has of the app. */
function androidPlaces(tracks, said, now) {
  const production = tracks.find((one) => one.order === TRACKS.production.order) ?? { ...trackOf('production'), device: tracks[0]?.device ?? null, releases: [] };
  const out = newest(compareAndroid, production.releases.filter((one) => ['completed', 'inProgress', 'halted'].includes(one.status)));
  const testing = tracks.filter((one) => one !== production).map((one) => {
    const releases = counted(one.releases, (release) => release.status === 'completed' && isOut(release));
    return { ...one, releases, against: out ? compareAndroid(releases[0], out) : 1 };
  });
  // A track that stayed behind is of nobody: its testers get what is in production. Without any other, it is the start.
  const used = testing.filter((one) => one.against >= 0);
  const shown = used.length ? used : testing.toSorted((a, b) => compareAndroid(b.releases[0], a.releases[0])).slice(0, 1);
  // A version goes to production from where most testers have it, and once all the ones of that track do.
  const goes = (release, place) => !shown.some((other) => other.order > place.order && other.releases.some((one) => one.build !== null && one.build === release.build && one.status === 'completed' && isOut(one)));
  // Where a version starts, although there is none. What isn't a phone only has the places that it uses.
  const start = shown.length || production.device ? shown : [{ ...trackOf('internal'), releases: [] }];
  // Google only lets an update go out little by little: the first version is for everyone.
  const given = (place) => ({ from: place.from, ...(out ? {} : { rollout: '100' }) });
  const staged = toRollout(said, {});
  return [
    ...start.map((place) => ({
      ...place,
      stops: place.releases.length ? place.releases.map((release) => inTesting(release, place, { there: out, step: goes(release, place) ? { given: given(place), no: place.from ? toProduction(said, given(place)).no : null } : null, now })) : [nothing('Nothing here yet')],
    })),
    {
      ...production,
      stops: production.releases.length
        ? counted(production.releases, (one) => one.status === 'completed' && isOut(one)).map((one, i, all) => inProduction(one, all[i - 1], { moves: one.build !== null && one.build === staged.one?.build, waits: staged.no?.[1] ?? null, device: production.device, now }))
        : [nothing('Nobody has it yet')],
    },
  ];
}

function androidPath(said, now) {
  const { tracks } = said;
  const places = tracks.filter((one) => one.releases.length).map((one) => ({ ...trackOf(one.track), releases: one.releases.toSorted((a, b) => compareAndroid(b, a)) })).sort((a, b) => a.order - b.order);
  const devices = [null, ...Object.values(DEVICES)].map((device) => places.filter((one) => one.device === device));
  return devices.filter((group, i) => i === 0 || group.length).flatMap((group) => androidPlaces(group, said, now)).map(({ id, name, own, device, stops }) => ({ id, name, own, device, stops }));
}

/** One build of TestFlight. */
function inTestFlight(build, app, { ahead, same, now }) {
  const stop = { ...build, how: 'uploaded', moving: isProcessed(build, now), next: [] };
  if (!ahead) return { ...stop, at: null, tone: 'quiet', says: same ? 'It is already in the App Store' : 'Older than the one in the App Store' };
  if (build.state === 'ready' && build.outside === 'rejected') return { ...stop, tone: 'bad', says: 'Ready for your team, but rejected for the rest of your testers: look at why in App Store Connect', short: 'Rejected in TestFlight', next: [appStoreConnect(app)] };
  if (build.state === 'ready' && build.outside === 'review') return { ...stop, tone: 'live', says: 'Ready for your team. Apple is reviewing it for the rest of your testers' };
  return {
    ...stop,
    ...{
      processing: { tone: 'live', says: 'Apple is processing it', short: 'Apple is processing it' },
      ready: { tone: 'here', says: 'Ready for your testers', ...(build.team ? { note: 'It was built only for your team: it can go neither to other testers nor to the App Store' } : {}) },
      export: { tone: 'live', says: 'Apple is reviewing its export documents' },
      'missing-compliance': { tone: 'wait', says: 'Apple asks about its encryption: answer it in App Store Connect', short: 'Apple asks about its encryption', next: [appStoreConnect(app)] },
      failed: { tone: 'bad', says: build.why ? "Apple couldn't process it" : "Apple couldn't process it: look at why in App Store Connect", short: "Apple couldn't process it", next: [appStoreConnect(app)] },
      expired: { tone: 'quiet', says: 'Expired: TestFlight keeps each build for 90 days' },
    }[build.state] ?? { tone: 'quiet', says: "I don't know this state: look at it in App Store Connect", next: [appStoreConnect(app)] },
  };
}

/** A version on its way to the App Store. */
function inReview(one, app, now) {
  const stop = { ...one, at: null, next: [] };
  const release = (label) => ({ recipe: STEPS.ios[1], label, given: { what: 'release' } });
  const sent = { at: one.at, how: 'sent' };
  const goesOut = one.on && `Approved: it goes out on ${dayOf(one.on, now)} at ${hourOf(one.on)}`;
  return {
    ...stop,
    ...{
      preparing: { pending: true, tone: 'quiet', says: 'Not sent to review yet' },
      waiting: { ...sent, tone: 'live', says: 'Waiting for its review', short: 'Waiting for its review' },
      review: { ...sent, tone: 'live', says: 'In review', short: 'In review' },
      export: { ...sent, tone: 'live', says: 'Apple is reviewing its export documents', short: 'In review' },
      held: { tone: 'wait', says: 'Accepted, but something else that went with it was not: look at it in App Store Connect', short: 'Held back in its review', next: [appStoreConnect(app)] },
      approved: one.release === 'scheduled' && goesOut ? { tone: 'live', says: goesOut, short: goesOut, next: [release('Release it now')] } : { tone: 'wait', says: 'Approved: it waits for you to release it', short: 'Approved: it waits for you', next: [release('Release it')] },
      releasing: { tone: 'live', says: 'Approved: on its way to the App Store', short: 'On its way to the App Store' },
      rejected: { tone: 'bad', says: 'Rejected: look at why in App Store Connect', short: 'Rejected', next: [appStoreConnect(app)] },
      invalid: { tone: 'bad', says: "Apple didn't take its build: look at why in App Store Connect", short: "Apple didn't take its build", next: [appStoreConnect(app)] },
      withdrawn: { pending: true, tone: 'quiet', says: 'Taken out of its review' },
    }[one.state] ?? { tone: 'quiet', says: "I don't know this state: look at it in App Store Connect", next: [appStoreConnect(app)] },
  };
}

/** The version that is for sale. By phases, it reaches more phones each day. */
function inAppStore(one, app) {
  const { state, day } = one.phased ?? {};
  const stop = { ...one, next: [], ...(['active', 'inactive', 'paused'].includes(state) ? { how: 'started' } : {}) };
  const step = (label, what, brake = false) => ({ recipe: STEPS.ios[1], label, given: { what }, ...(brake ? { brake } : {}) });
  const share = PHASES[(day ?? 0) - 1] ?? null;
  const everyone = step('Release it to everyone', 'everyone');
  // Whatever its phases say, it reaches nobody who can't find it there.
  if (!one.shown) return { ...stop, tone: 'wait', says: "It is out, but the App Store doesn't show it", short: "The App Store doesn't show it", note: "It can take a day to show up. If it doesn't, look at the countries where it is for sale: App Store Connect → Pricing and Availability", next: [appStoreConnect(app)] };
  if (['active', 'inactive'].includes(state)) return { ...stop, tone: 'live', share, says: share ? `Reaches ${percent(share)}, day ${day} of 7` : 'Reaches more people each day', short: share ? `Reaches ${percent(share)}` : 'Reaches more people each day', next: [everyone, step('Pause it', 'pause', true)] };
  if (state === 'paused') return { ...stop, tone: 'wait', share, says: share ? `Paused at ${percent(share)}, day ${day} of 7` : 'Paused', short: share ? `Paused at ${percent(share)}` : 'Paused', next: [step('Resume it', 'resume'), everyone] };
  return { ...stop, tone: 'good', says: 'Reaches everyone' };
}

/** The ones that Apple has in its hands: until they get out, no other one can be sent. */
const HELD = ['waiting', 'review', 'export', 'held', 'approved', 'releasing'];
/** The ones that can still be changed: there is only one of them at a time. */
const OPEN = ['preparing', 'rejected', 'invalid', 'withdrawn'];
/** What Apple already processed. The documents of its encryption can still be waiting for somebody of Apple. */
const isReady = (build) => ['ready', 'export'].includes(build.state);

function iosPath(said, now) {
  const { app, whole, testflight, versions } = said;
  const newer = (a, b) => compareIos(b, a);
  const live = newest(compareIos, versions.filter((one) => one.state === 'live'));
  const store = { id: 'store', name: 'App Store', stops: [live ? inAppStore(live, app) : nothing('Nobody has it yet')] };
  // What only an account can see isn't empty: it isn't known.
  if (!whole) return [store];
  const going = versions.filter((one) => one.state !== 'live').sort(newer).slice(0, 2);
  // One that is only for the team isn't the last one that counts: the one before it is what can go on.
  const builds = counted(testflight.toSorted(newer), (one) => one.state === 'ready' && !one.team);
  const goes = toReview(said, {}, now);
  const stops = builds.map((build) => {
    const against = live ? compareIos(build, live) : 1;
    const stop = inTestFlight(build, app, { ahead: against > 0, same: against === 0, now });
    if (against <= 0 || !isReady(build) || build.team) return stop;
    // Another build isn't enough there: each version needs a number of its own.
    if (live && compareVersions(build.version ?? 0, live.version ?? 0) <= 0) return { ...stop, note: soldAlready(live) };
    if (compareIos(build, goes.one ?? {}) !== 0) return stop;
    if (goes.no) return goes.note ? { ...stop, note: goes.note } : stop;
    return { ...stop, next: [...stop.next, { recipe: STEPS.ios[0], label: 'Send to review', given: {} }] };
  });
  return [
    { id: 'testflight', name: 'TestFlight', stops: stops.length ? stops : [nothing('Nothing here yet')] },
    { id: 'review', name: 'Review', stops: going.length ? going.map((one) => inReview(one, app, now)) : [nothing('Nothing in review')] },
    store,
  ];
}

/**
 * The path of the versions of an app through a store, from its testers to everyone: [{ id, name, own, device, stops }]. A
 * place that nobody uses is left out. A stop is a version in a place: { version, build, at, how, tone, says, note, short,
 * share, moving, pending, next }.
 *
 * `tone` is what it is for a person: `good` everybody has it, `live` it is going, `wait` it waits for them, `bad` it went
 * wrong, `here` it is there, and `quiet` when there is nothing to look at. `says` is its state in words, `note` what has to
 * be known of it and the store doesn't say, `why` what Apple wrote, as it is, and `short` what is worth saying far from
 * there. One that is `moving` changes in minutes, and one that is `pending` is only being prepared.
 * `next` is what can be done from it: a ready-made action with its answers ({ recipe, label, given, brake }) or, when it
 * isn't done from here, where to go ({ label, link }).
 */
export function pathOf(platform, said, now = Date.now()) {
  const path = platform === 'android' ? androidPath(said, now) : iosPath(said, now);
  return path.map((place) => ({ own: null, device: null, ...place }));
}

/** Whether a store has anything of an app yet. One that is only being prepared has nothing to draw a path with. */
export const isEmpty = (platform, said) => (platform === 'android' ? !said.tracks.some((one) => one.releases.length) : !said.testflight.length && said.versions.every((one) => one.state === 'preparing'));

/** What matters most of an app in its stores right now, or null: { platform, version, text, tone }. */
export function newsOf(stores) {
  const rank = ['bad', 'wait', 'live'];
  return ['android', 'ios']
    .flatMap((platform) => (stores?.[platform] ? pathOf(platform, stores[platform]) : []).flatMap((place) => place.stops).filter((stop) => stop.short).map((stop) => ({ platform, version: stop.version, text: stop.short, tone: stop.tone })))
    .sort((a, b) => rank.indexOf(a.tone) - rank.indexOf(b.tone))[0] ?? null;
}

// ── which version a step takes ───────────────────────────────────────────────

/** A testing track, inside of a sentence. */
const INSIDE = { internal: 'internal testing', alpha: 'closed testing', beta: 'open testing' };
const isStaged = (release) => ['inProgress', 'halted'].includes(release.status);
const FIRST_IS_WHOLE = 'Google only lets an update go out little by little: the first version has to go to everyone';
const IN_LINE = 'Google is reviewing something else of this app. This can go when that ends';
/** Anything that Google is looking at: whatever goes out now would take it out of its review, and start it again. */
const underReview = ({ tracks }) => tracks.some((track) => track.releases.some((one) => one.review === 'reviewing'));

/** The newest one that all the testers of a track have, to take it to production. */
function toProduction(said, { from, rollout }) {
  const name = Object.hasOwn(INSIDE, from ?? '') ? INSIDE[from] : null;
  const one = name && newest(compareAndroid, said.tracks.filter((track) => trackOf(track.track).from === from).flatMap((track) => track.releases).filter((release) => release.status === 'completed'));
  if (!one) return { one: null, no: ['Version', `There is no version in ${name ?? 'that track'} that all of its testers have`] };
  if (!isOut(one)) return { one, no: ['Before that', heldBack(one).says] };
  const there = inProductionOf(said).filter((release) => ['completed', 'inProgress', 'halted'].includes(release.status));
  if (there.some((release) => compareAndroid(release, one) >= 0)) return { one, no: ['Version', `${versionName(one)}: production already has it, or a newer one`] };
  // Google only lets an update go out little by little.
  if (!there.length && Number(rollout) > 0 && Number(rollout) < 100) return { one, no: ['Who gets it', FIRST_IS_WHOLE] };
  return { one, no: underReview(said) ? ['Before that', IN_LINE] : null };
}

/** The one that is going out little by little, or was stopped, while nobody has a newer one whole. */
function toRollout(said, { to }) {
  const all = inProductionOf(said).filter((one) => one.build !== null);
  const whole = newest(compareAndroid, all.filter((one) => one.status === 'completed'));
  const one = newest(compareAndroid, all.filter((release) => isStaged(release) && !(whole && compareAndroid(release, whole) <= 0)));
  if (!one) return { one: null, no: ['Version', 'No version is reaching only some people now'] };
  if (to === 'halt') return { one, no: null };
  if (!isOut(one)) return { one, no: ['Before that', heldBack(one).says] };
  if (one.fraction && Number(to) < one.fraction * 100) return { one, no: ['Who gets it', `It already got to ${percent(one.fraction)}, and this is less`] };
  return { one, no: underReview(said) ? ['Before that', IN_LINE] : null };
}

const soldAlready = (live) => `The App Store already has ${live.version}: to send another one, raise the version of your project`;

/**
 * The newest build that can go to the App Store. When a newer one arrived after it, and Apple is still processing it or has
 * just refused it, that is the one that they want to send, so this one doesn't go in its place. After a day like that it no
 * longer counts.
 */
function toReview({ testflight, versions }, { release }, now) {
  const builds = testflight.filter((one) => one.state !== 'expired' && !one.team).toSorted((a, b) => compareIos(b, a));
  const one = builds.find(isReady) ?? null;
  const newer = builds.find((build) => one && compareIos(build, one) > 0 && (!['processing', 'failed'].includes(build.state) || (now - build.at < DAY && !(one.at >= build.at))));
  const live = newest(compareIos, versions.filter((version) => version.state === 'live'));
  if (!one) return { one: null, no: ['Version', 'There is no build ready in TestFlight'] };
  if (live && compareIos(one, live) <= 0) return { one, no: ['Version', `${versionName(one)}: the App Store already has it, or a newer one`] };
  if (newer) return { one, no: ['Newer, but not ready', versionName(newer)] };
  if (live && compareVersions(one.version ?? 0, live.version ?? 0) <= 0) return { one, no: ['Before that', soldAlready(live)] };
  const busy = newest(compareIos, versions.filter((version) => HELD.includes(version.state) || version.state === 'unknown'));
  if (busy) return { one, no: ['Now in review', versionName(busy)] };
  const draft = newest(compareIos, versions.filter((version) => OPEN.includes(version.state)));
  if (draft && compareVersions(draft.version ?? 0, one.version ?? 0) > 0) {
    const note = `${draft.version} is being prepared in the App Store, and this one is older`;
    return { one, note, no: ['Before that', note] };
  }
  if (draft?.state === 'invalid' && draft.build !== null && compareIos(draft, one) === 0) return { one, no: ['Before that', "Apple didn't take this build: it needs another one"] };
  if (!live && release === 'phased') return { one, no: ['When it comes out', 'The first version of an app goes out to everyone at once'] };
  // It isn't always the build that has to change: whoever solved the rest can send the same one again.
  const again = draft?.state === 'rejected' && draft.build !== null && compareIos(draft, one) === 0;
  return { one, no: null, after: again || one.outside === 'rejected' ? 'Apple turned this one down: solve first what it says in App Store Connect' : null };
}

/** The one that Apple approved and that waits, or the one that goes out by phases. */
function toRelease({ versions }, { what }) {
  const one = what === 'release'
    ? newest(compareIos, versions.filter((version) => version.state === 'approved'))
    : [newest(compareIos, versions.filter((version) => version.state === 'live'))].find((version) => ['active', 'inactive', 'paused'].includes(version?.phased?.state)) ?? null;
  return { one, no: one ? null : ['Version', what === 'release' ? 'No version is approved and waiting' : 'No version is going out by phases now'] };
}

const CHOOSE = { 'google-play-production': toProduction, 'google-play-rollout': toRollout, 'app-store-review': toReview, 'app-store-release': toRelease };
const chosenIn = (said, recipe, values, now) => CHOOSE[recipe](said, values, now);

/**
 * Which version a step takes with these answers, by what its store said: { one, no }. `no` is what stops it, as a fact:
 * [label, text]. It is null when nobody knows: the store wasn't asked, it said no, or the last time nobody could ask it.
 *
 * The page, the command, the panel and the Mac ask here, so what is offered and what is said before a yes is one and the
 * same. The lanes look at the store by themselves before they change anything, and choose alike: the cases of both are in
 * test/steps.json.
 */
export function whatGoes(stores, recipe, values = {}, now = Date.now()) {
  const said = stores?.[storeOf(recipe)];
  if (!said || said.error || stores.trouble || said.whole === false) return null;
  return chosenIn(said, recipe, values, now);
}

/**
 * Whether a step takes now another version than `goes`, the one that somebody said yes to: { version, build }. When nobody
 * knows which one it takes, it isn't said that it is another. In Google Play the number is enough: a release can have any name.
 */
export function takesAnother(stores, recipe, values, goes, now) {
  const { one = null } = whatGoes(stores, recipe, values, now) ?? {};
  return one !== null && (storeOf(recipe) === 'android' ? compareAndroid : compareIos)(one, goes) !== 0;
}

/** The version that a step takes, with its name: «2.3.0 (57)», or '' when nobody knows. A yes goes with the one that was in front. */
export function versionThatGoes(stores, recipe, values, now) {
  const { one = null } = whatGoes(stores, recipe, values, now) ?? {};
  return one ? versionName(one) : '';
}

// ── when a store says no, and before doing something ─────────────────────────

/** Each reason, as the check of an account calls it: what to do about it is said once, in steps.mjs. */
const CHECKED = {
  android: { permission: 'invite', missing: 'first', nothing: 'draft', key: 'key', gone: 'gone', disabled: 'api', connection: 'offline' },
  ios: { permission: 'role', missing: 'first', key: 'key', gone: 'gone', agreement: 'agreement', connection: 'offline' },
};

/** What a person can do about a store that said no: { text, note, link, more, does }. See `explain` in steps.mjs. */
export function whatToDo(platform, { reason, id = null, app = null }) {
  const why = CHECKED[platform][reason];
  if (why) return explain(platform === 'android' ? 'google' : 'apple', { ok: false, why }, id ?? '');
  if (reason === 'trouble') return { text: 'Ask again in a while.' };
  const { label, link } = platform === 'android' ? PLAY_CONSOLE : appStoreConnect(app);
  return { text: 'Ask again and, if it goes on, look at it there.', link: { label, url: link } };
}

/** What comes first in a store that knows the app and has nothing of it: { title, text, note, link, does }. */
export function whatIsFirst(platform, { id = null, tracks = [] }) {
  // Until its first version went out by hand, Google only takes drafts from anybody else.
  if (platform === 'android') return { ...whatToDo('android', { reason: 'nothing', id }), title: tracks.some((one) => one.releases.length) ? 'None of its versions went out yet' : 'Nothing on Google Play yet' };
  return { title: 'Nothing on the App Store yet', text: 'The first version goes to your testers.' };
}

/** What stops whatever is published in a store until a person solves it. What is over in a while doesn't. */
const STOPS = ['missing', 'permission', 'key', 'gone', 'disabled', 'agreement'];
/** The ones that are about the account that asked, and not about the app. */
const OF_ACCOUNT = ['permission', 'key', 'gone', 'disabled'];
/** Whether some version of an app went out on Google Play, and wasn't only left as a draft. */
const wentOut = ({ tracks }) => tracks.some(({ releases }) => releases.some(({ status }) => status !== 'draft'));

/**
 * The «no» of a store that would stop whatever is published there, with what to do about it, or null: { platform, at,
 * title, ofAccount, text, steps, note, link, more, does }. It is the last thing that it said, at `at`, so it can be old
 * news: nobody is kept from trying.
 */
export function refusalOf(stores, platform) {
  const said = stores?.[platform];
  const no = !said ? null
    : said.error ? STOPS.includes(said.reason) && { ...whatToDo(platform, said), title: said.error }
    : platform === 'android' && !wentOut(said) && whatIsFirst(platform, said);
  return no ? { ...no, platform, at: stores.askedAt ?? null, ofAccount: OF_ACCOUNT.includes(said.reason) } : null;
}

/** A lane of the project can go in with an account that nobody told the panel about. */
export const OTHER_ACCOUNT = 'That is the account of the panel: if your project publishes with another one, it goes out all the same.';

/** The stores where an action publishes something. The page of an app there says by itself what it lacks. */
const storesTo = ({ recipe, group, platform }) => (group !== 'release' || RECIPES[recipe]?.listing ? [] : ['android', 'ios'].includes(platform) ? [platform] : ['android', 'ios']);
/** What the stores said that would stop an action, one for each store: see `refusalOf`. */
export const refusalsOf = (stores, action) => storesTo(action).map((platform) => refusalOf(stores, platform)).filter(Boolean);

/** Every version of the path of a phone, with the place where it is. */
const stopsOf = (platform, said, now) => pathOf(platform, said, now).filter((place) => !place.device).flatMap((place) => place.stops.map((stop) => ({ ...stop, place: place.id })));
/** Whether what was going out little by little on Google Play is stopped now, as far as it is known. */
export const isStopped = (stores) => Boolean(stores?.android) && toRollout(stores.android, { to: 'halt' }).one?.status === 'halted';

/**
 * What the answers of a step can be right now, by input: { only, starts, why }. `only` are the ones that aren't impossible,
 * `starts` the one that comes next, and `why` the reason, when there is a single one. What isn't known isn't there.
 */
function answersNow(stores, recipe, now) {
  const platform = storeOf(recipe);
  const said = stores?.[platform];
  // What it said before a «no», or what it shows to anybody, isn't enough to rule anything out.
  if (!said || said.error || stores.trouble || said.whole === false) return {};
  const stops = stopsOf(platform, said, now);
  if (recipe === 'google-play-production') {
    const from = stops.findLast((stop) => stop.next.some((step) => step.recipe === recipe))?.next[0].given.from;
    const isFirst = !stops.some((stop) => stop.place === 'production' && ['completed', 'inProgress', 'halted'].includes(stop.status));
    return { ...(from ? { from: { starts: from } } : {}), ...(isFirst ? { rollout: { only: ['100'], why: FIRST_IS_WHOLE } } : {}) };
  }
  if (recipe === 'google-play-rollout') {
    const { one } = toRollout(said, { to: 'halt' });
    if (!one || (one.status === 'inProgress' && !one.fraction)) return {};
    const halted = one.status === 'halted';
    const { no } = toRollout(said, { to: '100' });
    if (no) return { to: { only: halted ? [] : ['halt'], starts: 'halt', why: no[1] } };
    // One that was stopped when it was already for everyone says no part, and can come back to any of them.
    const more = SHARES.filter((part) => !one.fraction || (halted ? part >= one.fraction * 100 : part > one.fraction * 100)).map(String);
    return { to: { only: halted ? more : [...more, 'halt'], starts: one.fraction ? more[0] : '100' } };
  }
  if (recipe === 'app-store-review') return stops.some((stop) => stop.place === 'store' && stop.state === 'live') ? {} : { release: { only: ['auto', 'manual'] } };
  const going = stops.find((stop) => stop.place === 'store')?.phased?.state;
  const only = [
    stops.some((stop) => stop.place === 'review' && stop.state === 'approved') && 'release', ['active', 'inactive'].includes(going) && 'pause', going === 'paused' && 'resume', ['active', 'inactive', 'paused'].includes(going) && 'everyone',
  ].filter(Boolean);
  return only.length ? { what: { only, starts: only[0] } } : {};
}

/**
 * The inputs of an action as its store is now: it starts at what comes next, and an answer that is impossible has `now:
 * false`, like raising to 10% a release that reaches 20%. Whoever shows them leaves those out. When there is only one left,
 * `why` says the reason. It is what the store said the last time, so nobody is turned down for it: the lane has the last word.
 */
export function inputsNow(stores, { recipe }, inputs, now = Date.now()) {
  const known = answersNow(stores, recipe, now);
  return inputs.map((input) => {
    const { only = null, starts = null, why = null } = known[input.id] ?? {};
    if (!input.options || (!only && !starts)) return input;
    const options = input.options.map((option) => (!only || only.includes(option.value) ? option : { ...option, now: false }));
    const left = options.filter((option) => option.now !== false);
    if (!left.length) return input;
    const first = starts ?? (left.some((option) => option.value === input.default) ? input.default : left[0].value);
    return { ...input, options, default: first, usual: first, ...(why && left.length === 1 ? { why } : {}) };
  });
}
/** The answers of a choice that aren't impossible right now. */
export const optionsNow = (input) => input.options.filter((option) => option.now !== false);

/**
 * What the stores say that matters before running one of STEPS with those answers: [[label, text, kind]…]. What the step
 * does, its own sentence already says it. This is what only a store knows: which version it is, since when testers have it,
 * what people have, and what would be refused. When nobody knows which one it is, that is said, and a person decides: what
 * waits for them has `wait` for its kind, as in the facts of going.mjs.
 */
export function stepFacts(stores, recipe, values = {}, now = Date.now()) {
  const platform = storeOf(recipe);
  if (!platform) return [];
  const said = stores?.[platform];
  const people = peopleHave(platform, said);
  const have = people === undefined ? [] : [['Now people have', people ? versionName(people) : 'Nothing: this is the first one']];
  const found = whatGoes(stores, recipe, values, now);
  if (!found) {
    const last = said && said.whole !== false ? chosenIn(said, recipe, values, now).one : null;
    const why = stores?.asking ? 'Asking the store which one it is now' : said?.error ? `It isn't known. ${said.error}` : stores?.trouble ? `It isn't known. ${stores.trouble}` : "It isn't known: nobody has asked the store yet";
    return [['Version', why, ...(stores?.asking ? [] : ['wait'])], ...(last ? [['The last time', versionName(last)]] : []), ...have];
  }

  const { one, after = null } = found;
  const no = found.no && [...found.no, 'wait'];
  if (!one) return [no, ...have];
  /** How far one that reaches only some people is, or how far it will be. */
  const inStages = (release, share = release.fraction) => {
    const name = versionName(release);
    if (!share) return name;
    if (release.status === 'halted' || release.phased?.state === 'paused') return `${name}, stopped at ${percent(share)}`;
    return isOut(release) ? `${name}, going out at ${percent(share)}` : `${name}, for ${percent(share)} once Google lets it out`;
  };
  const stops = [...(no ? [no] : []), ...(after ? [['Before that', after, 'wait']] : [])];
  // It is about the version itself, so it goes in its place.
  if (no?.[0] === 'Version') return [no, ...have];
  const tried = one.at ? [['Your testers have it', sinceWhen({ at: one.at }, now)]] : [];
  if (recipe === 'google-play-production') {
    const going = inProductionOf(said).find((release) => release.status === 'inProgress');
    return [['Version', versionName(one)], ...tried, ...have, ...(going ? [['It takes the place of', inStages(going)]] : []), ...stops];
  }
  if (recipe === 'google-play-rollout') return [['Version', inStages(one)], ...stops, ...have];
  if (recipe === 'app-store-review') return [['Version', versionName(one)], ...tried, ...stops, ...have];
  // The one that goes out by phases is the one that people have.
  return values.what === 'release' ? [['Version', versionName(one)], ...have] : [['Version', inStages(one, PHASES[(one.phased.day ?? 0) - 1] ?? null)]];
}
