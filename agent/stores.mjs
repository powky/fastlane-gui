// What each store says of an app: which version is in each place of its path, in the shape of shared/stores.mjs. Nothing
// changes there. Google Play needs the service account of the app, and opens a draft that is thrown away. App Store
// Connect needs the key of an account. Without one, the App Store still tells anybody which version is for sale.
//
// A store that can't be asked says why in a sentence, and never takes the other one down. What a key file says doesn't go
// in it: those errors can carry a piece of the file.

import { buildOf, compareAndroid, compareIos } from '../shared/stores.mjs';
import { appStore } from './apple.mjs';
import { withDraft } from './google.mjs';
import { ask } from './web.mjs';

/** The first country is the one of this Mac: an app can be for sale only there. */
const COUNTRIES = ['us'];
const MOST = 10;
/** The builds that the lane of the review looks at. The newest version can have been uploaded before ten others. */
const MOST_BUILDS = 200;
const MOST_UPLOADS = 5;

const list = (value) => (Array.isArray(value) ? value.filter((one) => one !== null && typeof one === 'object') : []);
const moment = (value) => Date.parse(value) || null;
/** The same thing said twice counts once. */
const once = (all, same) => all.filter((one, i) => all.findIndex((other) => same(one, other)) === i);
const alike = (a, b) => a.version === b.version && a.build === b.build && a.status === b.status;

/** Why it couldn't be asked: { error, reason }. `no` turns what the store itself answered into a reason. */
function whyNot(store, error, no) {
  if (error.name === 'TimeoutError' || error.cause) return { error: `There is no connection with ${store}`, reason: 'connection' };
  const first = store[0].toUpperCase() + store.slice(1);
  if (error.status === 429 || error.status >= 500) return { error: `${first} isn't answering well right now`, reason: 'trouble' };
  if (error.status) return no(error) ?? { error: `${first} said no: ${error.message}`, reason: 'other' };
  // Its file isn't there, or isn't a key. Anything else is an answer that this doesn't know how to read.
  if (error.code || error instanceof SyntaxError) return { error: "The key of that account can't be read on your Mac", reason: 'gone' };
  return { error: `${first} answered something that I don't understand`, reason: 'other' };
}

// ── Google Play ──────────────────────────────────────────────────────────────

const codesOf = (values) => (Array.isArray(values) ? values : []).map(Number).filter(Number.isSafeInteger);
/** The name is «57 (2.3.0)» unless somebody wrote another one. */
const versionIn = (name) => /\d+(?:\.\d+)+/.exec(name ?? '')?.[0] ?? null;

function releaseOf({ name, versionCodes, status, userFraction, releaseNotes }) {
  const codes = codesOf(versionCodes);
  const [note] = list(releaseNotes);
  return {
    version: versionIn(name), build: codes.length ? Math.max(...codes) : null, status: ['completed', 'inProgress', 'halted', 'draft'].includes(status) ? status : 'unknown',
    fraction: typeof userFraction === 'number' ? userFraction : null, review: null, notes: note?.text ?? null, language: note?.language ?? null, at: null,
  };
}

/** ReleaseLifecycleState, in few words. A draft already says so, and one that isn't here isn't guessed. */
const REVIEWS = { NOT_SENT_FOR_REVIEW: 'unsent', IN_REVIEW: 'reviewing', APPROVED_NOT_PUBLISHED: 'approved', NOT_APPROVED: 'refused', PUBLISHED: 'out' };

/**
 * How Google has the releases of a track: whether it is reviewing them, turned them down or let them out. A draft shows a
 * release as it will be from the moment that somebody sends it, so this is asked apart. When it isn't answered, nobody knows.
 */
async function reviewed(see, { track, releases }) {
  const answer = await see(`tracks/${encodeURIComponent(track)}/releases`).catch(() => null);
  const said = list(answer?.releases).map((one) => ({ version: versionIn(one.releaseName), codes: codesOf(list(one.activeArtifacts).map(({ versionCode }) => versionCode)), review: REVIEWS[String(one.releaseLifecycleState).replace('RELEASE_LIFECYCLE_STATE_', '')] ?? null })).filter((one) => one.review && one.codes.length);
  for (const release of releases) {
    // A change of one that is already out is reviewed too, and that is what matters of it now.
    const mine = said.filter((one) => one.codes.includes(release.build));
    release.review = (mine.find((one) => one.review !== 'out') ?? mine[0])?.review ?? null;
  }
  // While the new one isn't out, people have the one that was there before, which the draft no longer shows.
  if (releases.every((one) => one.status === 'draft' || one.review === null || one.review === 'out')) return;
  const before = said.filter((one) => one.review === 'out' && !releases.some((release) => one.codes.includes(release.build)));
  // Google doesn't say to how many people each one goes. Of only one, it is known: to everybody.
  const whole = before.length === 1 && !releases.some((one) => one.status === 'completed' && one.review === 'out');
  releases.push(...before.map(({ version, codes }) => ({ version, build: Math.max(...codes), status: whole ? 'completed' : 'unknown', fraction: null, review: 'out', notes: null, language: null, at: null })));
  releases.sort((a, b) => compareAndroid(b, a));
}

/** What each track of Google Play has, the newest first. The ones without anything don't come. */
export async function inGooglePlay(id, keyFile) {
  try {
    const found = await withDraft(id, keyFile, async ({ get, see }) => {
      const answer = await get('tracks');
      if (!Array.isArray(answer?.tracks)) throw new TypeError('tracks');
      const tracks = Map.groupBy(list(answer.tracks).filter((one) => typeof one.track === 'string'), (one) => one.track);
      const all = [...tracks].map(([track, parts]) => ({ track, releases: once(parts.flatMap((one) => list(one.releases).map(releaseOf)), alike).sort((a, b) => compareAndroid(b, a)) }));
      await Promise.all(all.filter((one) => one.releases.length).map((one) => reviewed(see, one)));
      return all;
    });
    // Each track can call the same build in its own way: with one that says its version, it is known in all of them.
    const known = new Map(found.flatMap((one) => one.releases).filter((one) => one.version).map((one) => [one.build, one.version]));
    for (const { releases } of found) for (const one of releases) if (one.build !== null) one.version ??= known.get(one.build) ?? null;
    return { id, at: Date.now(), tracks: found.filter((one) => one.releases.length), error: null, reason: null };
  } catch (error) {
    const why = whyNot('Google Play', error, ({ status, message }) => {
      if (status === 404) return { error: `Google Play doesn't know ${id} yet`, reason: 'missing' };
      if (status === 403 && /has not been used|disabled/i.test(message)) return { error: "The API of Google Play isn't enabled in the project of that account", reason: 'disabled' };
      if (status === 403) return { error: `Google Play doesn't let that account into ${id}`, reason: 'permission' };
      if (status === 401 || /jwt|grant|client/i.test(message)) return { error: "Google Play doesn't take the key of that account", reason: 'key' };
      return null;
    });
    return { id, at: Date.now(), tracks: [], ...why };
  }
}

// ── the App Store ────────────────────────────────────────────────────────────

/** What the App Store shows to anybody: { version, notes, at }, or null when it isn't there. */
export async function onAppStore(id, countries = COUNTRIES) {
  for (const country of new Set(countries)) {
    const { results } = await ask(`https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(id)}&country=${encodeURIComponent(country)}`);
    const [found] = results ?? [];
    if (found?.version) return { version: String(found.version), build: null, notes: found.releaseNotes ?? null, language: null, at: moment(found.currentVersionReleaseDate) };
  }
  return null;
}

/** AppVersionState, in few words. The ones where a person has something to do are never mixed with the rest. */
const VERSION_STATES = {
  PREPARE_FOR_SUBMISSION: 'preparing', READY_FOR_REVIEW: 'preparing', WAITING_FOR_REVIEW: 'waiting', IN_REVIEW: 'review', WAITING_FOR_EXPORT_COMPLIANCE: 'export', ACCEPTED: 'held', PENDING_DEVELOPER_RELEASE: 'approved',
  PENDING_APPLE_RELEASE: 'releasing', PROCESSING_FOR_DISTRIBUTION: 'releasing', READY_FOR_DISTRIBUTION: 'live', REJECTED: 'rejected', METADATA_REJECTED: 'rejected', INVALID_BINARY: 'invalid', DEVELOPER_REJECTED: 'withdrawn',
};
/** What is asked for: all of them but the ones that a newer version took the place of, which can be hundreds. */
const ASKED_STATES = Object.keys(VERSION_STATES).join(',');
const IN_REVIEW = ['waiting', 'review', 'export'];
const RELEASES = { MANUAL: 'manual', AFTER_APPROVAL: 'auto', SCHEDULED: 'scheduled' };
/** InternalBetaState: for whoever is in the team. */
const BUILD_STATES = {
  PROCESSING: 'processing', PROCESSING_EXCEPTION: 'failed', MISSING_EXPORT_COMPLIANCE: 'missing-compliance', IN_EXPORT_COMPLIANCE_REVIEW: 'export', READY_FOR_BETA_TESTING: 'ready', IN_BETA_TESTING: 'ready', EXPIRED: 'expired',
};
/** ExternalBetaState: for the testers of outside, whose builds Apple reviews too. */
const OUTSIDE = { WAITING_FOR_BETA_REVIEW: 'review', IN_BETA_REVIEW: 'review', BETA_REJECTED: 'rejected', BETA_APPROVED: 'ready', IN_BETA_TESTING: 'ready' };

/** Finds what something points to, among what came included with it. */
function linked(page) {
  if (!Array.isArray(page?.data)) throw new TypeError('data');
  const all = new Map(list(page.included).map((one) => [`${one.type} ${one.id}`, one.attributes]));
  return (one, name) => {
    const to = one.relationships?.[name]?.data;
    return (to && all.get(`${to.type} ${to.id}`)) || null;
  };
}

function buildState({ expired, processingState }, internal) {
  if (expired === true) return 'expired';
  if (['FAILED', 'INVALID'].includes(processingState)) return 'failed';
  if (processingState === 'PROCESSING') return 'processing';
  return BUILD_STATES[internal] ?? (processingState === 'VALID' && internal === undefined ? 'ready' : 'unknown');
}

function buildsIn(page) {
  const of = linked(page);
  const all = list(page.data).filter((one) => one.attributes).map((one) => {
    const beta = of(one, 'buildBetaDetail');
    return {
      version: of(one, 'preReleaseVersion')?.version ?? null, build: buildOf(one.attributes.version), state: buildState(one.attributes, beta?.internalBuildState),
      outside: OUTSIDE[beta?.externalBuildState] ?? null, team: one.attributes.buildAudienceType === 'INTERNAL_ONLY', why: null, at: moment(one.attributes.uploadedDate),
    };
  });
  return once(all, alike).sort((a, b) => compareIos(b, a));
}

function versionsIn(page) {
  const of = linked(page);
  return once(list(page.data).filter((one) => one.attributes), (a, b) => a.id === b.id).map((one) => {
    const { versionString, appVersionState, releaseType, earliestReleaseDate } = one.attributes;
    const phased = of(one, 'appStoreVersionPhasedRelease');
    return {
      key: one.id, version: versionString ?? null, build: buildOf(of(one, 'build')?.version), state: VERSION_STATES[appVersionState] ?? 'unknown', release: phased ? 'phased' : RELEASES[releaseType] ?? null,
      phased: phased && { state: String(phased.phasedReleaseState).toLowerCase(), day: phased.currentDayNumber ?? null }, shown: true, on: releaseType === 'SCHEDULED' ? moment(earliestReleaseDate) : null, notes: null, at: null,
    };
  }).sort((a, b) => compareIos(b, a));
}

/** When each version was sent to review: { id of the version: at }. It is only good to know, so without it nothing fails. */
async function sentTo(store, app) {
  const page = await store.get('/v1/reviewSubmissions', { 'filter[app]': app, 'filter[platform]': 'IOS', 'filter[state]': 'WAITING_FOR_REVIEW,IN_REVIEW,UNRESOLVED_ISSUES', include: 'appStoreVersionForReview', 'fields[reviewSubmissions]': 'submittedDate,appStoreVersionForReview', 'fields[appStoreVersions]': 'versionString', limit: MOST }).catch(() => null);
  return Object.fromEntries(list(page?.data).map((one) => [one.relationships?.appStoreVersionForReview?.data?.id, moment(one.attributes?.submittedDate)]));
}

/** The last things that arrived and aren't a build yet, or never will be: then Apple says why. Without them nothing fails either. */
async function lastUploads(store, app) {
  const page = await store.get(`/v1/apps/${app}/buildUploads`, { 'filter[platform]': 'IOS', 'filter[state]': 'PROCESSING,FAILED', sort: '-uploadedDate', 'fields[buildUploads]': 'cfBundleShortVersionString,cfBundleVersion,uploadedDate,state', limit: MOST_UPLOADS }).catch(() => null);
  return list(page?.data).filter((one) => one.attributes).map(({ attributes: { cfBundleShortVersionString, cfBundleVersion, uploadedDate, state } }) => {
    const why = list(state?.errors).map((one) => one.description).filter((one) => typeof one === 'string').join(' ');
    return { version: cfBundleShortVersionString ?? null, build: buildOf(cfBundleVersion), state: state?.state === 'FAILED' ? 'failed' : 'processing', outside: null, team: false, why: why || null, at: moment(uploadedDate) };
  });
}

/** What is in TestFlight, with what is on its way there. Once the one that can go on arrived, what happened before is over. */
function withUploads(builds, uploads) {
  const last = builds.find((one) => one.state === 'ready' && !one.team) ?? builds[0];
  const coming = uploads.filter((upload) => !builds.some((one) => one.version === upload.version && one.build === upload.build) && !(last?.at >= upload.at));
  return [...coming, ...builds].sort((a, b) => compareIos(b, a));
}

async function inAppStoreConnect(id, account) {
  const store = appStore(account);
  const app = await store.app(id);
  if (!app) return null;
  const [builds, uploads, versions] = await Promise.all([
    store.get('/v1/builds', { 'filter[app]': app.id, 'filter[preReleaseVersion.platform]': 'IOS', sort: '-uploadedDate', include: 'preReleaseVersion,buildBetaDetail', 'fields[builds]': 'version,uploadedDate,expired,processingState,buildAudienceType,preReleaseVersion,buildBetaDetail', 'fields[preReleaseVersions]': 'version', 'fields[buildBetaDetails]': 'internalBuildState,externalBuildState', limit: MOST_BUILDS }).then(buildsIn),
    lastUploads(store, app.id),
    store.get(`/v1/apps/${app.id}/appStoreVersions`, { 'filter[platform]': 'IOS', 'filter[appVersionState]': ASKED_STATES, include: 'build,appStoreVersionPhasedRelease', 'fields[appStoreVersions]': 'versionString,appVersionState,releaseType,earliestReleaseDate,build,appStoreVersionPhasedRelease', 'fields[builds]': 'version', 'fields[appStoreVersionPhasedReleases]': 'phasedReleaseState,currentDayNumber', limit: MOST }).then(versionsIn),
  ]);
  const sent = versions.some((one) => IN_REVIEW.includes(one.state)) ? await sentTo(store, app.id) : {};
  return { app: app.id, testflight: withUploads(builds, uploads), versions: versions.map(({ key, ...one }) => ({ ...one, at: IN_REVIEW.includes(one.state) ? sent[key] ?? null : null })) };
}

/**
 * TestFlight and the versions of the App Store. `account` is { keyId, issuerId, key }, or null: then it is only the version
 * that is for sale, which is also what is left when the account says no.
 */
export async function inAppStore(id, account, countries) {
  const shop = onAppStore(id, countries).then((found) => ({ found }), (error) => ({ error }));
  const [said, { found, error: closed }] = await Promise.all([account ? inAppStoreConnect(id, account).catch((error) => ({ error })) : {}, shop]);
  const forSale = found ? [{ ...found, state: 'live', release: null, phased: null, shown: true, on: null }] : [];
  const base = { id, at: Date.now(), app: said?.app ?? null, whole: false, testflight: [], versions: forSale, error: null, reason: null };
  // Without an account there is nothing else to say than what the shop answered.
  if (!account) return closed ? { ...base, ...whyNot('the App Store', closed, () => null) } : base;
  if (!said) return { ...base, error: `App Store Connect has no app with ${id}`, reason: 'missing' };
  if (said.error) {
    return { ...base, ...whyNot('App Store Connect', said.error, ({ status, message }) => {
      if (status === 401) return { error: "App Store Connect doesn't take the key of that account", reason: 'key' };
      if (status === 403 && /agreement/i.test(message)) return { error: 'An agreement with Apple is missing or expired', reason: 'agreement' };
      if (status === 403) return { error: `App Store Connect doesn't let that account see ${id}`, reason: 'permission' };
      return null;
    }) };
  }
  // Apple says which one it is, and the shop since when, and with which notes. One that is out can also not be for sale: then
  // the shop, which was asked for the country of this Mac too, has no app like that.
  return { ...base, ...said, whole: true, versions: said.versions.map((one) => (one.state !== 'live' ? one : one.version === found?.version ? { ...one, notes: found.notes, at: found.at } : { ...one, shown: Boolean(found || closed) })) };
}
