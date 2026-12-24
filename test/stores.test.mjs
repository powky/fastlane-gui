// Asking the stores: the passes are signed on this Mac, the keys don't travel, and what they say comes out as it is.

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { appStore } from '../agent/apple.mjs';
import { withDraft } from '../agent/google.mjs';
import { inAppStore, inGooglePlay } from '../agent/stores.mjs';
import { accountFor, cleanStores, pathOf, stepFacts, versionName, whatGoes } from '../shared/stores.mjs';

const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-stores-')));
after(() => fs.rmSync(box, { recursive: true, force: true }));
const write = (name, text) => {
  fs.writeFileSync(path.join(box, name), text, { mode: 0o600 });
  return path.join(box, name);
};

/** Answers in place of the stores: `answers` is a list of [expression of the address, what it says]. Returns what was asked. */
async function instead(answers, work) {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
    asked.push({ method, url: String(url), headers, body: body ? String(body) : '' });
    const answer = answers.find(([address]) => address.test(`${method} ${url}`))?.[1];
    const said = typeof answer === 'function' ? answer(new URL(url)) : answer;
    if (said instanceof Error) throw said;
    if (method === 'DELETE') return new Response(null, { status: 204 });
    return said?.status ? Response.json(said.body, { status: said.status }) : Response.json(said ?? {});
  };
  try {
    await work(asked);
  } finally {
    globalThis.fetch = real;
  }
  return asked;
}

test('App Store Connect is asked with a pass signed here, page by page, and the key stays', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const account = { keyId: 'ABC123DEFG', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key: write('AuthKey.p8', pem) };
  const asked = await instead([
    [/\/v1\/apps\?/, { data: [{ id: '2', attributes: { bundleId: 'com.example.app.beta', name: 'Beta', primaryLocale: 'en-US' } }, { id: '1', attributes: { bundleId: 'com.example.app', name: 'App', primaryLocale: 'es-MX' } }] }],
    [/cursor=2/, { data: [{ id: 'b2' }], included: [{ id: 'v2' }], links: { next: 'https://elsewhere.example.com/steal' } }],
    [/\/v1\/builds/, { data: [{ id: 'b1' }], links: { next: 'https://api.appstoreconnect.apple.com/v1/builds?cursor=2' } }],
  ], async () => {
    const store = appStore(account);
    assert.deepEqual(await store.app('com.example.app'), { id: '1', name: 'App', language: 'es-MX' });
    const { data, included } = await store.all('/v1/builds', { 'filter[app]': '1' });
    assert.deepEqual([data.map(({ id }) => id), included.map(({ id }) => id)], [['b1', 'b2'], ['v2']]);
  });
  assert.equal(asked.some(({ url }) => url.includes('elsewhere')), false, 'the pass goes only to Apple');
  const [head, claim, signature] = asked[0].headers.Authorization.replace('Bearer ', '').split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { alg: 'ES256', kid: account.keyId, typ: 'JWT' });
  const said = JSON.parse(Buffer.from(claim, 'base64url'));
  assert.equal(said.iss, account.issuerId);
  assert.ok(said.exp - said.iat <= 1200, 'Apple takes no longer ones');
  assert.ok(verify('SHA256', Buffer.from(`${head}.${claim}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  assert.doesNotMatch(JSON.stringify(asked), /PRIVATE KEY/);
});

test('a draft of Google Play is thrown away, also when something in it fails, and says why', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = write('play.json', JSON.stringify({ type: 'service_account', client_email: 'robot@example.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  const asked = await instead([[/oauth2/, { access_token: 'pass' }], [/POST .*\/edits$/, { id: 'draft' }], [/\/tracks$/, { status: 403, body: { error: { message: 'The caller does not have permission' } } }]], async () => {
    await assert.rejects(withDraft('com.example.app', key, ({ get }) => get('tracks')), (error) => error.status === 403 && /permission/.test(error.message));
  });
  assert.deepEqual([asked.at(-1).method, asked.at(-1).url.endsWith('/edits/draft')], ['DELETE', true]);
  assert.doesNotMatch(JSON.stringify(asked), /PRIVATE KEY/);
});

// ── what each store says of an app ───────────────────────────────────────────

const { privateKey: rsa } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const { privateKey: ec } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pem = { type: 'pkcs8', format: 'pem' };
const play = write('robot.json', JSON.stringify({ type: 'service_account', client_email: 'robot@example.com', private_key: rsa.export(pem) }));
const apple = { keyId: 'ABC123DEFG', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key: write('AuthKey_ABC.p8', ec.export(pem)) };
const GOOGLE = [[/oauth2/, { access_token: 'pass' }], [/POST .*\/edits$/, { id: 'draft' }]];
const noShop = [/itunes/, { results: [] }];
/** What Google would answer if its tracks were these. `reviews` is how it has their releases: { production: { 57: 'IN_REVIEW' } }. */
const inPlay = async (tracks, reviews = null) => {
  let said;
  const summary = ([code, state]) => ({ releaseName: `${code} (2.3.0)`, activeArtifacts: [{ versionCode: Number(code) }], releaseLifecycleState: `RELEASE_LIFECYCLE_STATE_${state}` });
  const asked = await instead([
    ...GOOGLE, [/\/edits\/draft\/tracks$/, { tracks }],
    // Without anything in a track, Google leaves the list out.
    [/\/tracks\/[^/]+\/releases$/, reviews ? ({ pathname }) => ({ releases: Object.entries(reviews[decodeURIComponent(/tracks\/([^/]+)\/releases$/.exec(pathname)[1])] ?? {}).map(summary) }) : { status: 404, body: { error: { message: 'Not found' } } }],
  ], async () => (said = await inGooglePlay('com.example.app', play)));
  return { said, asked };
};

test('the tracks of Google Play come out of one draft, in few words, the newest first', async () => {
  const { said, asked } = await inPlay([
    { track: 'production', releases: [{ name: '55 (2.2.0)', versionCodes: ['55'], status: 'completed', releaseNotes: [{ language: 'es-419', text: 'Antes' }] }, { name: '57 (2.3.0)', versionCodes: ['56', '57'], status: 'inProgress', userFraction: 0.1 }] },
    { track: 'beta' },
    { track: 'alpha', releases: [] },
    // Somebody gave it a name, and another track says which version it is.
    { track: 'friends', releases: [{ name: 'Summer update', versionCodes: ['57'], status: 'halted', userFraction: 0.5 }] },
    { track: 'internal', releases: [{ name: '2.4.0', status: 'draft' }] },
    // Said twice, and a state that isn't in its documentation.
    { track: 'internal', releases: [{ name: '58 (2.3.0)', versionCodes: ['58'], status: 'completed' }, { name: '58 (2.3.0)', versionCodes: ['58'], status: 'completed' }, { versionCodes: ['3'], status: 'statusUnspecified' }] },
    { track: 'wear:production', releases: [{ name: '1.0.0', versionCodes: ['9'], status: 'completed' }] },
  ]);
  assert.equal(said.error, null);
  const brief = Object.fromEntries(said.tracks.map(({ track, releases }) => [track, releases.map((one) => [one.version, one.build, one.status, one.fraction])]));
  assert.deepEqual(brief, {
    production: [['2.3.0', 57, 'inProgress', 0.1], ['2.2.0', 55, 'completed', null]], friends: [['2.3.0', 57, 'halted', 0.5]],
    internal: [['2.4.0', null, 'draft', null], ['2.3.0', 58, 'completed', null], [null, 3, 'unknown', null]], 'wear:production': [['1.0.0', 9, 'completed', null]],
  });
  assert.deepEqual([said.tracks[0].releases[1].notes, said.tracks[0].releases[1].language], ['Antes', 'es-419']);
  const of = (path) => `/androidpublisher/v3/applications/com.example.app/${path}`;
  assert.deepEqual(asked.map(({ method, url }) => `${method} ${url.replace(/^https:\/\/[^/]+/, '')}`), [
    'POST /token', `POST ${of('edits')}`, `GET ${of('edits/draft/tracks')}`, ...['production', 'friends', 'internal', 'wear%3Aproduction'].map((track) => `GET ${of(`tracks/${track}/releases`)}`), `DELETE ${of('edits/draft')}`,
  ], 'only one draft, and it only looks');
});

test('an answer of Google that is not the one that was expected does not go for a good one', async () => {
  for (const tracks of [undefined, 'x', { a: 1 }]) assert.deepEqual([(await inPlay(tracks)).said.reason, (await inPlay(tracks)).said.tracks], ['other', []], JSON.stringify(tracks));
  const { said } = await inPlay([null, 'x', { releases: [{}] }, { track: 7 }, { track: 'internal', releases: [null, 'x', { versionCodes: 'x', name: 7, releaseNotes: 'x' }] }, { track: 'beta', releases: 'x' }]);
  assert.deepEqual(said.tracks, [{ track: 'internal', releases: [{ version: null, build: null, status: 'unknown', fraction: null, review: null, notes: null, language: null, at: null }] }]);
  const { tracks, error } = (await inPlay([])).said;
  assert.deepEqual([tracks, error], [[], null], 'an app without anything yet is not a mistake');
});

/** The path of what Google says, as each stop has it: [number, what it says, its steps]. */
const drawn = async (tracks, reviews) => pathOf('android', cleanStores({ android: (await inPlay(tracks, reviews)).said }).android).at(-1).stops.map((stop) => [stop.build, stop.says, stop.next.map((one) => one.label).join(', ')]);
const [staged, whole] = [{ name: '57 (2.3.0)', versionCodes: ['57'], status: 'inProgress', userFraction: 0.1 }, { name: '55 (2.2.0)', versionCodes: ['55'], status: 'completed' }];

test('what Google is still reviewing, or turned down, reaches nobody yet', async () => {
  // Since March 2026 it says how each release is: https://developers.google.com/android-publisher/api-ref/rest/v3/applications.tracks.releases
  const first = async (state) => (await drawn([{ track: 'production', releases: [staged, whole] }], { production: { 57: state, 55: 'PUBLISHED' } }))[0].slice(1);
  assert.deepEqual(await first('PUBLISHED'), ['Reaches 10%', 'Raise it, Stop it']);
  assert.deepEqual(await first('IN_REVIEW'), ['Google is reviewing it', 'Stop it']);
  assert.deepEqual(await first('NOT_APPROVED'), ['Google turned it down: look at why in Play Console', 'Open Play Console, Stop it']);
  assert.deepEqual(await first('NOT_SENT_FOR_REVIEW'), ['Kept until somebody sends it to review: Play Console → Publishing overview', 'Open Play Console, Stop it']);
  assert.deepEqual(await first('APPROVED_NOT_PUBLISHED'), ['Approved, and kept until somebody publishes it: Play Console → Publishing overview', 'Open Play Console, Stop it']);
  // One that it doesn't know, or no answer at all, changes nothing of what was said without asking.
  for (const reviews of [{ production: { 57: 'SOMETHING_NEW' } }, {}, null]) assert.deepEqual((await drawn([{ track: 'production', releases: [staged, whole] }], reviews))[0].slice(1), ['Reaches 10%', 'Raise it, Stop it'], JSON.stringify(reviews));
});

test('until the new one is out, people have the one of before, which the draft no longer shows', async () => {
  const next = { name: '58 (2.4.0)', versionCodes: ['58'], status: 'completed' };
  const reviews = (more) => ({ production: { 58: 'IN_REVIEW', ...more } });
  assert.deepEqual(await drawn([{ track: 'production', releases: [next] }], reviews({ 55: 'PUBLISHED' })), [[58, 'Google is reviewing it', ''], [55, 'Reaches everyone', '']]);
  const facts = async (more) => Object.fromEntries(stepFacts(cleanStores({ android: (await inPlay([{ track: 'internal', releases: [{ name: '59 (2.5.0)', versionCodes: ['59'], status: 'completed' }] }, { track: 'production', releases: [next] }], reviews(more))).said }), 'google-play-production', { from: 'internal', rollout: '10' }))['Now people have'];
  assert.equal(await facts({ 55: 'PUBLISHED' }), '2.3.0 (55)');
  assert.equal(await facts({}), 'Nothing: this is the first one', 'Google says how it has all of them, and there is no other');
  // With one that some people had and another one that the rest did, it doesn't say which is which.
  assert.deepEqual(await drawn([{ track: 'production', releases: [next] }], reviews({ 57: 'PUBLISHED', 55: 'PUBLISHED' })), [[58, 'Google is reviewing it', ''], [57, 'Some people still have this one', ''], [55, 'Some people still have this one', '']]);
  assert.equal(await facts({ 57: 'PUBLISHED', 55: 'PUBLISHED' }), undefined, 'so nobody makes up what most of them have');
});

test('what the page offers is what the lanes take, case by case', async () => {
  const { google, apple: ofApple } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'steps.json'), 'utf8'));
  const hours = (count) => new Date(Date.now() - count * 3600e3).toISOString();
  const check = (step, stores, name) => {
    const { one, no } = whatGoes(stores, step.step, step.given);
    assert.equal(no ? null : name(one), step.goes, step.case);
    // In the path, that step is next to that version and to no other. To how many people it goes is chosen afterwards.
    const isIt = ({ recipe, given }) => recipe === step.step && Object.entries(given).every(([id, value]) => (id === 'to' ? (value === 'halt') === (step.given.to === 'halt') : step.given[id] === value));
    const offered = Object.entries(stores).filter(([, said]) => said).flatMap(([platform, said]) => pathOf(platform, said)).flatMap((place) => place.stops).filter((stop) => stop.next.some(isIt)).map(name);
    if (!no) assert.deepEqual(offered, [step.goes], `${step.case}: where it is offered`);
    // With another answer it would go.
    else if (!['Who gets it', 'When it comes out'].includes(no[0])) assert.deepEqual(offered, [], `${step.case}: it isn't offered`);
  };
  for (const step of google) {
    const tracks = Object.entries(step.tracks).map(([track, releases]) => ({ track, releases: releases.map((one) => [one].flat()).map(([codes, status = 'completed', userFraction]) => ({ name: `${codes.split(',').at(-1)} (2.3.0)`, versionCodes: codes.split(','), status, ...(userFraction ? { userFraction } : {}) })) }));
    check(step, cleanStores({ android: (await inPlay(tracks, step.reviews ?? null)).said }), (one) => one.build);
  }
  for (const step of ofApple) {
    const { said } = await inStore({
      builds: step.builds.map(([version, build, { hours: ago = 48, processing = 'VALID', internal = 'IN_BETA_TESTING', external, expired = false, team = false } = {}]) => [version, build, { uploadedDate: hours(ago), processingState: processing, expired, buildAudienceType: team ? 'INTERNAL_ONLY' : 'APP_STORE_ELIGIBLE' }, internal, external]),
      uploads: (step.uploads ?? []).map(([version, build, state, ago]) => [version, build, state, hours(ago)]),
      versions: step.versions.map(([version, state, build, phased]) => [version, state, {}, build, phased && { phasedReleaseState: phased[0], currentDayNumber: phased[1] }]), shop: [{ version: '2.2.0' }],
    });
    check(step, cleanStores({ ios: said }), versionName);
  }
});

const offline = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
const late = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });

test('when Google Play says no, it says why, and nothing of the key comes out', async () => {
  const no = (status, message) => ({ status, body: { error: { message } } });
  const cases = [
    [[...GOOGLE.slice(0, 1), [/\/edits$/, no(404, 'Package not found: com.example.app.')]], 'missing', /doesn't know com\.example\.app yet/],
    [[...GOOGLE.slice(0, 1), [/\/edits$/, no(403, 'The caller does not have permission')]], 'permission', /doesn't let that account into com\.example\.app/],
    [[...GOOGLE.slice(0, 1), [/\/edits$/, no(403, 'Google Play Android Developer API has not been used in project 1234 before or it is disabled.')]], 'disabled', /isn't enabled/],
    [[[/oauth2/, { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } }]], 'key', /doesn't take the key/],
    [[...GOOGLE.slice(0, 1), [/\/edits$/, no(401, 'Request had invalid authentication credentials')]], 'key', /doesn't take the key/],
    [[...GOOGLE.slice(0, 1), [/\/edits$/, no(503, 'Backend error')]], 'trouble', /isn't answering well/],
    [[...GOOGLE.slice(0, 1), [/\/edits$/, no(429, 'Quota exceeded')]], 'trouble', /isn't answering well/],
    [[...GOOGLE.slice(0, 1), [/\/edits$/, no(400, 'Something new')]], 'other', /Google Play said no: Something new/],
    [[[/oauth2/, offline]], 'connection', /no connection with Google Play/],
    [[...GOOGLE, [/\/tracks$/, late]], 'connection', /no connection with Google Play/],
  ];
  for (const [answers, reason, says] of cases) {
    let said;
    await instead(answers, async () => (said = await inGooglePlay('com.example.app', play)));
    assert.deepEqual([said.reason, said.tracks], [reason, []], said.error);
    assert.match(said.error, says);
  }
  // Its mistakes carry a piece of what they were reading.
  for (const [name, text] of [['broken.json', 'very-secret-words that are not JSON'], ['odd.json', JSON.stringify({ client_email: 'x', private_key: 'very-secret-words' })], ['none.json', '{}']]) {
    let said;
    await instead(GOOGLE, async () => (said = await inGooglePlay('com.example.app', write(name, text))));
    assert.deepEqual([said.reason, /can't be read/.test(said.error), JSON.stringify(said).includes('secret')], ['gone', true, false], name);
  }
  assert.equal((await inGooglePlay('com.example.app', path.join(box, 'not-there.json'))).reason, 'gone');
});

/** What App Store Connect would answer with these builds and versions, each one in the words of Apple. */
const connect = ({ builds = [], uploads = [], versions = [], sent = [], shop = [], more = [] }) => {
  const link = (type, id) => ({ data: { type, id } });
  return [
    ...more,
    [/itunes/, { results: shop }],
    [/\/v1\/apps\?/, { data: [{ id: '77', attributes: { bundleId: 'com.example.app', name: 'App', primaryLocale: 'en-US' } }] }],
    // The last ones that were uploaded, and no more than the ones that somebody asks for.
    [/\/v1\/builds\?/, ({ searchParams }) => ({
      data: builds.slice(0, Number(searchParams.get('limit')) || 50).map(([, build, attributes], i) => ({ type: 'builds', id: `b${i}`, attributes: { version: build, uploadedDate: '2026-12-20T10:00:00-07:00', expired: false, processingState: 'VALID', ...attributes }, relationships: { preReleaseVersion: link('preReleaseVersions', `p${i}`), buildBetaDetail: link('buildBetaDetails', `d${i}`) } })),
      included: builds.flatMap(([version, , , internal, external], i) => [{ type: 'preReleaseVersions', id: `p${i}`, attributes: { version } }, { type: 'buildBetaDetails', id: `d${i}`, attributes: { internalBuildState: internal, externalBuildState: external } }]),
    })],
    [/\/v1\/apps\/77\/buildUploads\?/, { data: uploads.map(([version, build, state, uploadedDate, ...errors]) => ({ type: 'buildUploads', attributes: { cfBundleShortVersionString: version, cfBundleVersion: build, uploadedDate, state: { state, errors: errors.map((description) => ({ code: '90683', description })), warnings: [], infos: [] } } })) }],
    [/\/v1\/apps\/77\/appStoreVersions\?/, {
      data: versions.map(([version, state, attributes, , phased], i) => ({ type: 'appStoreVersions', id: `v${i}`, attributes: { versionString: version, appVersionState: state, releaseType: 'AFTER_APPROVAL', ...attributes }, relationships: { build: link('builds', `vb${i}`), appStoreVersionPhasedRelease: phased ? link('appStoreVersionPhasedReleases', `f${i}`) : { data: null } } })),
      included: versions.flatMap(([, , , build, phased], i) => [{ type: 'builds', id: `vb${i}`, attributes: { version: build } }, ...(phased ? [{ type: 'appStoreVersionPhasedReleases', id: `f${i}`, attributes: phased }] : [])]),
    }],
    [/\/v1\/reviewSubmissions\?/, { data: sent.map(([version, submittedDate]) => ({ attributes: { submittedDate }, relationships: { appStoreVersionForReview: link('appStoreVersions', version) } })) }],
  ];
};
const inStore = async (what, account = apple) => {
  let said;
  const asked = await instead(connect(what), async () => (said = await inAppStore('com.example.app', account, ['do', 'us'])));
  return { said, asked };
};

test('each state of a build of TestFlight, in few words', async () => {
  const states = [
    [{ processingState: 'PROCESSING' }, 'PROCESSING', 'PROCESSING', 'processing', null], [{}, 'PROCESSING', 'PROCESSING', 'processing', null], [{}, 'IN_EXPORT_COMPLIANCE_REVIEW', undefined, 'export', null],
    [{ processingState: 'FAILED' }, undefined, undefined, 'failed', null], [{ processingState: 'INVALID' }, undefined, undefined, 'failed', null], [{}, 'PROCESSING_EXCEPTION', undefined, 'failed', null],
    [{}, 'MISSING_EXPORT_COMPLIANCE', 'MISSING_EXPORT_COMPLIANCE', 'missing-compliance', null], [{}, 'READY_FOR_BETA_TESTING', 'READY_FOR_BETA_SUBMISSION', 'ready', null], [{}, 'IN_BETA_TESTING', 'IN_BETA_TESTING', 'ready', 'ready'],
    [{}, 'IN_BETA_TESTING', 'WAITING_FOR_BETA_REVIEW', 'ready', 'review'], [{}, 'IN_BETA_TESTING', 'IN_BETA_REVIEW', 'ready', 'review'], [{}, 'IN_BETA_TESTING', 'BETA_REJECTED', 'ready', 'rejected'], [{}, 'IN_BETA_TESTING', 'BETA_APPROVED', 'ready', 'ready'],
    [{ expired: true }, 'IN_BETA_TESTING', undefined, 'expired', null], [{}, 'EXPIRED', undefined, 'expired', null], [{}, undefined, undefined, 'ready', null], [{}, 'SOMETHING_NEW', 'NOT_APPLICABLE', 'unknown', null], [{ processingState: undefined }, undefined, undefined, 'unknown', null],
  ];
  for (const [attributes, internal, external, state, outside] of states) {
    const { said } = await inStore({ builds: [['2.3.0', '61', attributes, internal, external]] });
    assert.deepEqual([said.testflight[0].state, said.testflight[0].outside], [state, outside], JSON.stringify([attributes, internal, external]));
  }
});

test('what was just uploaded is there before it is a build, and when Apple refuses it, with its reason', async () => {
  const builds = [['2.3.0', '61', {}, 'IN_BETA_TESTING']];
  const uploaded = async (...uploads) => (await inStore({ builds, uploads })).said.testflight.map((one) => [one.version, one.build, one.state, one.why]);
  const [before, later] = ['2026-12-19T10:00:00-07:00', '2026-12-21T10:00:00-07:00'];
  const ready = ['2.3.0', 61, 'ready', null];
  assert.deepEqual(await uploaded(['2.3.0', '62', 'PROCESSING', later]), [['2.3.0', 62, 'processing', null], ready]);
  assert.deepEqual(await uploaded(['2.3.0', '62', 'FAILED', later, 'Missing Purpose String.', 'Invalid Icon.']), [['2.3.0', 62, 'failed', 'Missing Purpose String. Invalid Icon.'], ready]);
  assert.deepEqual(await uploaded(['2.4.0', '1', 'FAILED', before, 'Invalid Icon.']), [ready], 'another one arrived since: it is over');
  assert.deepEqual(await uploaded(['2.3.0', '61', 'PROCESSING', later]), [ready], 'it already is a build');
  // An account that can't see them, or an answer that isn't the one of always, takes nothing away.
  for (const odd of [{ status: 403, body: { errors: [{ detail: 'no' }] } }, { data: 'x' }, { data: [{}] }, {}]) {
    const { said } = await inStore({ builds, more: [[/buildUploads/, odd]] });
    assert.deepEqual([said.error, said.testflight.length], [null, 1], JSON.stringify(odd));
  }
});

test('each state of a version of the App Store, with the ones that wait for a person apart', async () => {
  const states = {
    PREPARE_FOR_SUBMISSION: 'preparing', READY_FOR_REVIEW: 'preparing', WAITING_FOR_REVIEW: 'waiting', IN_REVIEW: 'review', WAITING_FOR_EXPORT_COMPLIANCE: 'export', ACCEPTED: 'held', PENDING_DEVELOPER_RELEASE: 'approved', PENDING_APPLE_RELEASE: 'releasing',
    PROCESSING_FOR_DISTRIBUTION: 'releasing', READY_FOR_DISTRIBUTION: 'live', REJECTED: 'rejected', METADATA_REJECTED: 'rejected', INVALID_BINARY: 'invalid', DEVELOPER_REJECTED: 'withdrawn', SOMETHING_NEW: 'unknown',
  };
  const { said, asked } = await inStore({ versions: Object.keys(states).map((state, i) => [`1.${100 - i}`, state, {}, String(i)]) });
  assert.deepEqual(said.versions.map((one) => one.state), Object.values(states));
  // The ones that another took the place of can be hundreds, and nobody asks for them. The state of before is deprecated.
  const { searchParams } = new URL(asked.find(({ url }) => url.includes('appStoreVersions?')).url);
  assert.equal(searchParams.get('filter[appVersionState]').split(',').length, 14);
  assert.doesNotMatch(searchParams.get('filter[appVersionState]'), /REPLACED/);
  assert.doesNotMatch(asked.map(({ url }) => url).join(), /appStoreState/);
  assert.ok(asked.every(({ method }) => method === 'GET'), 'it only looks');
});

test('what Apple says comes together: builds, versions, when each one was sent, and since when it is for sale', async () => {
  const { said } = await inStore({
    builds: [['2.4.0', '9', {}, 'IN_BETA_TESTING'], ['2.3.0', '62', {}, 'IN_BETA_TESTING'], ['2.3.0', '62', {}, 'IN_BETA_TESTING'], ['2.10.0', '1.2.3', {}, 'PROCESSING']],
    versions: [
      ['2.2.0', 'READY_FOR_DISTRIBUTION', { releaseType: 'MANUAL' }, '58', { phasedReleaseState: 'ACTIVE', currentDayNumber: 4 }], ['2.4.0', 'IN_REVIEW', { releaseType: 'MANUAL' }, '9'],
      ['2.5.0', 'PENDING_DEVELOPER_RELEASE', { releaseType: 'SCHEDULED', earliestReleaseDate: '2027-01-05T09:00:00Z' }, '10'],
    ],
    sent: [['v1', '2026-12-23T17:20:00Z'], ['of-another', '2020-01-01T00:00:00Z']], shop: [{ version: '2.2.0', releaseNotes: 'Trails', currentVersionReleaseDate: '2026-11-29T08:00:00Z' }],
  });
  assert.deepEqual([said.app, said.whole, said.error], ['77', true, null]);
  assert.deepEqual(said.testflight.map((one) => [one.version, one.build]), [['2.10.0', '1.2.3'], ['2.4.0', 9], ['2.3.0', 62]], 'the newest version first, and each one once');
  assert.equal(said.testflight[0].at, Date.parse('2026-12-20T17:00:00Z'));
  assert.deepEqual(said.versions, [
    { version: '2.5.0', build: 10, state: 'approved', release: 'scheduled', phased: null, shown: true, on: Date.parse('2027-01-05T09:00:00Z'), notes: null, at: null },
    { version: '2.4.0', build: 9, state: 'review', release: 'manual', phased: null, shown: true, on: null, notes: null, at: Date.parse('2026-12-23T17:20:00Z') },
    { version: '2.2.0', build: 58, state: 'live', release: 'phased', phased: { state: 'active', day: 4 }, shown: true, on: null, notes: 'Trails', at: Date.parse('2026-11-29T08:00:00Z') },
  ]);
});

/** The builds that the path offers to send to review. */
const canGo = async (what) => {
  const { said } = await inStore(what);
  return pathOf('ios', cleanStores({ ios: said }).ios).flatMap((place) => place.stops).filter((stop) => stop.next.some((one) => one.recipe === 'app-store-review')).map((stop) => `${stop.version} (${stop.build})`);
};
const LIVE = ['2.2.0', 'READY_FOR_DISTRIBUTION', {}, '58'];

test('the one that can be sent to review is the newest version, however many came after it', async () => {
  // The lane takes the newest build of the newest version, among all the ones that did not expire. These ones are of a fix.
  const fixes = Array.from({ length: 10 }, (_, i) => ['2.2.1', `${80 - i}`, { uploadedDate: `2026-12-22T${20 - i}:00:00-07:00` }, 'IN_BETA_TESTING']);
  assert.deepEqual(await canGo({ builds: [...fixes, ['2.3.0', '61', {}, 'IN_BETA_TESTING']], versions: [LIVE] }), ['2.3.0 (61)']);
});

test('a version that was turned down for its listing can go again with the same build', async () => {
  // «Edit the metadata to resolve the issue, and reply to the message from App Review»: https://developer.apple.com/help/app-store-connect/reference/app-information/app-and-submission-statuses
  assert.deepEqual(await canGo({ builds: [['2.3.0', '61', {}, 'IN_BETA_TESTING']], versions: [['2.3.0', 'METADATA_REJECTED', {}, '61'], LIVE] }), ['2.3.0 (61)']);
});

test('a version that no store shows does not reach everyone', async () => {
  // «Accepted and is ready for distribution» is how it stays when the app is not for sale. Where it is, only the shop says.
  const { said } = await inStore({ versions: [LIVE], shop: [] });
  const [stop] = pathOf('ios', cleanStores({ ios: said }).ios).at(-1).stops;
  assert.deepEqual([stop.says, stop.tone, stop.next.map((one) => one.label)], ["It is out, but the App Store doesn't show it", 'wait', ['Open App Store Connect']]);
  // One of before is still there for a while, and without an answer of the shop nothing is made up.
  for (const more of [{ shop: [{ version: '2.1.0' }] }, { more: [[/itunes/, offline]] }]) {
    const { said: other } = await inStore({ versions: [LIVE], ...more });
    assert.equal(pathOf('ios', cleanStores({ ios: other }).ios).at(-1).stops[0].says, 'Reaches everyone', JSON.stringify(more).slice(0, 40));
  }
});

test('a build that is only for the team is not offered to send to review', async () => {
  // «You can’t submit them for external testing or to customers»: https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers
  assert.deepEqual(await canGo({ builds: [['2.3.0', '61', { buildAudienceType: 'INTERNAL_ONLY' }, 'IN_BETA_TESTING']], versions: [LIVE] }), []);
});

test('without knowing when it was sent, or with the shop closed, everything else is still there', async () => {
  const versions = [['2.4.0', 'WAITING_FOR_REVIEW', {}, '9'], ['2.2.0', 'READY_FOR_DISTRIBUTION', {}, '58']];
  const { said } = await inStore({ versions, more: [[/reviewSubmissions/, { status: 403, body: { errors: [{ detail: 'no' }] } }], [/itunes/, offline]] });
  assert.deepEqual([said.error, said.versions.map((one) => [one.state, one.at])], [null, [['waiting', null], ['live', null]]]);
  const quiet = await inStore({ versions: versions.slice(1) });
  assert.equal(quiet.asked.some(({ url }) => url.includes('reviewSubmissions')), false, 'and with nothing in review nobody asks when');
});

test('without an account, only what the App Store shows to anybody', async () => {
  const shop = [{ version: '2.2.0', releaseNotes: 'Trails', currentVersionReleaseDate: '2026-11-29T08:00:00Z' }];
  const { said, asked } = await inStore({ shop }, null);
  assert.deepEqual([said.whole, said.testflight, said.versions.map((one) => [one.version, one.build, one.state, one.notes])], [false, [], [['2.2.0', null, 'live', 'Trails']]]);
  assert.ok(asked.every(({ url, headers }) => url.startsWith('https://itunes.apple.com/') && !headers.Authorization));
  assert.deepEqual([(await inStore({}, null)).said.versions, (await inStore({}, null)).said.error], [[], null], 'it isn\'t for sale, and that is not a mistake');
  assert.equal((await inStore({ more: [[/itunes/, offline]] }, null)).said.reason, 'connection');
});

test('when App Store Connect says no, it says why, and what anybody can see is still there', async () => {
  const shop = [{ version: '2.2.0', currentVersionReleaseDate: '2026-11-29T08:00:00Z' }];
  const no = (status, detail) => ({ status, body: { errors: [{ status: String(status), detail }] } });
  const cases = [
    [[[/\/v1\/apps\?/, no(401, 'Provide a properly configured and signed bearer token')]], 'key', /doesn't take the key/],
    [[[/\/v1\/apps\?/, no(403, 'The API key in use does not allow this request')]], 'permission', /doesn't let that account see com\.example\.app/],
    [[[/\/v1\/builds/, no(403, 'A required agreement is missing or has expired. This request requires an in-effect agreement that has not been signed or has expired.')]], 'agreement', /agreement with Apple/],
    [[[/\/v1\/apps\?/, { data: [] }]], 'missing', /has no app with com\.example\.app/],
    [[[/\/v1\/apps\?/, { data: [{ id: '5', attributes: { bundleId: 'com.example.app.beta' } }] }]], 'missing', /has no app with com\.example\.app/],
    [[[/appStoreVersions/, no(500, 'An unexpected error occurred')]], 'trouble', /isn't answering well/],
    [[[/\/v1\/builds/, late]], 'connection', /no connection with App Store Connect/],
    [[[/\/v1\/apps\?/, {}]], 'other', /something that I don't understand/],
    [[[/\/v1\/builds/, { data: 'x' }]], 'other', /something that I don't understand/],
    [[[/\/v1\/builds/, no(409, 'Something new')]], 'other', /App Store Connect said no: Something new/],
  ];
  for (const [more, reason, says] of cases) {
    const { said } = await inStore({ shop, more });
    assert.deepEqual([said.reason, said.whole, said.testflight, said.versions.map((one) => one.version)], [reason, false, [], ['2.2.0']], said.error);
    assert.match(said.error, says);
  }
  for (const key of [write('odd.p8', 'very-secret-words'), path.join(box, 'nothing.p8')]) {
    const { said } = await inStore({}, { ...apple, key });
    assert.deepEqual([said.reason, JSON.stringify(said).includes('secret')], ['gone', false]);
  }
  const { said } = await inStore({ builds: [['2.3.0', '61', {}, 'IN_BETA_TESTING']], more: [[/appStoreVersions/, { data: [null, {}, 'x', { id: 'v', attributes: {} }] }]] });
  assert.deepEqual([said.testflight.length, said.versions.map((one) => [one.version, one.state])], [1, [[null, 'unknown']]], 'what can be read is read');
});

test('a store is asked with the account of the app or, while it has none, with the only one there is', () => {
  const [one, two, apple] = [{ type: 'google', id: 'one' }, { type: 'google', id: 'two' }, { type: 'apple', id: 'mine' }];
  assert.equal(accountFor([one, apple], null, 'android'), one);
  assert.equal(accountFor([one, two], null, 'android'), null, 'with two of them somebody has to say which');
  assert.equal(accountFor([one, two], { google: 'two' }, 'android'), two);
  assert.equal(accountFor([one], { google: 'gone' }, 'android'), null, 'another one is never taken in place of the one that was chosen');
  assert.equal(accountFor([one, apple], {}, 'ios'), apple);
});
