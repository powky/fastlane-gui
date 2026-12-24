// The path of a version through the stores: which places there are, what each one says, what comes next from it, and what
// is let in of what arrives. All of it without a store and without a page.

import test from 'node:test';
import assert from 'node:assert/strict';

import { inputsFor } from '../shared/definition.mjs';
import { setLanguage, t } from '../shared/i18n.mjs';
import { isBrake, RECIPES, verbWith } from '../shared/recipes.mjs';
import { buildOf, cleanStores, compareAndroid, compareIos, inputsNow, isEmpty, isMoving, isOfNow, isStopped, newsOf, onlyVersion, optionsNow, pathOf, peopleHave, refusalOf, refusalsOf, sinceWhen, stepFacts, versionName, versionThatGoes, whatIsFirst, whatToDo } from '../shared/stores.mjs';

const NOW = new Date(2026, 11, 24, 15, 0).getTime();
const DAY = 86_400e3;
const release = (build, status = 'completed', more = {}) => ({ version: { 54: '2.1.0', 55: '2.2.0' }[build] ?? '2.3.0', build, status, ...more });
const play = (tracks) => cleanStores({ android: { id: 'com.example.app', at: NOW, tracks: Object.entries(tracks).map(([track, releases]) => ({ track, releases })) } }, NOW).android;
const apple = (testflight = [], versions = [], more = {}) => cleanStores({ ios: { id: 'com.example.app', at: NOW, app: '77', whole: true, testflight, versions, ...more } }, NOW).ios;
/** The path as a few words for each stop: [place, version, what it says, its tone, what comes next]. */
const seen = (platform, said) => pathOf(platform, said, NOW).flatMap((place) => place.stops.map((stop) => [place.name + (place.own ? `: ${place.own}` : '') + (place.device ? ` (${place.device})` : ''), stop.build ?? stop.version, stop.says, stop.tone, stop.next.map((one) => (one.link ? one.label : `${one.label}: ${Object.values(one.given)}`)).join(', ')]));
const TESTERS = ['Your testers have it', 'here'];

test('a version that is ahead in testing can go to production from there', () => {
  assert.deepEqual(seen('android', play({ production: [release(55)], internal: [release(57)] })), [
    ['Internal testing', 57, ...TESTERS, 'Release to production: internal'],
    ['Production', 55, 'Reaches everyone', 'good', ''],
  ]);
  // Google calls it «qa» too.
  assert.equal(seen('android', play({ production: [release(55)], qa: [release(57)] }))[0][4], 'Release to production: internal');
});

test('the places go in their order, and only the ones that somebody uses', () => {
  const path = seen('android', play({ production: [release(55)], beta: [release(54)], alpha: [release(57)], friends: [release(58)], internal: [release(59)], empty: [] }));
  assert.deepEqual(path.map(([place, build]) => [place, build]), [['Internal testing', 59], ['Closed testing', 57], ['Closed testing: friends', 58], ['Production', 55]], 'the open one stayed behind: its testers get what is in production');
  // Whatever name somebody gave it, also one that means something to a program.
  assert.deepEqual(seen('android', play({ constructor: [release(57)], 'toString:x': [release(58)] })).map(([place]) => place), ['Closed testing: constructor', 'Closed testing: toString:x', 'Production']);
  // One that somebody gave a name to is only known by Play Console.
  assert.deepEqual(path.map((stop) => stop[4]), ['Release to production: internal', 'Release to production: alpha', 'Open Play Console', '']);
});

test('the same version in two tracks goes to production from where most testers have it', () => {
  assert.deepEqual(seen('android', play({ internal: [release(57)], beta: [release(57)], production: [release(55)] })).map((stop) => stop[4]), ['', 'Release to production: beta', '']);
  // While it only reaches some of them there, the one that goes is the one that everybody has in the other.
  assert.deepEqual(seen('android', play({ internal: [release(57)], beta: [release(57, 'inProgress', { fraction: 0.2 })], production: [release(55)] })).map((stop) => stop[4]), ['Release to production: internal', 'Open Play Console', '']);
});

test('what is already in production has nothing else to do in testing', () => {
  assert.deepEqual(seen('android', play({ internal: [release(57)], alpha: [release(54)], production: [release(57)] })), [['Internal testing', 57, 'It is already in production', 'quiet', ''], ['Production', 57, 'Reaches everyone', 'good', '']]);
  assert.deepEqual(seen('android', play({ internal: [release(54)], production: [release(55)] }))[0], ['Internal testing', 54, 'Older than the one in production', 'quiet', ''], 'without any other, it is the start of the path');
});

test('a staged release says how far it is, who has the rest, and can be raised or stopped', () => {
  const at = (fraction, status = 'inProgress') => seen('android', play({ internal: [release(57)], production: [release(55), release(57, status, { fraction })] }));
  assert.deepEqual(at(0.1).slice(1), [['Production', 57, 'Reaches 10%', 'live', 'Raise it: 25, Stop it: halt'], ['Production', 55, 'The rest have this one', 'here', '']]);
  assert.equal(at(0.1)[0][2], 'It is already in production', 'however few people have it');
  assert.deepEqual([0.005, 0.07, 0.2, 0.25, 0.5, 0.999].map((one) => at(one)[1].slice(2)), [
    ['Reaches 0.5%', 'live', 'Raise it: 10, Stop it: halt'], ['Reaches 7%', 'live', 'Raise it: 10, Stop it: halt'], ['Reaches 20%', 'live', 'Raise it: 25, Stop it: halt'],
    ['Reaches 25%', 'live', 'Raise it: 50, Stop it: halt'], ['Reaches 50%', 'live', 'Raise it: 100, Stop it: halt'], ['Reaches 99.9%', 'live', 'Raise it: 100, Stop it: halt'],
  ]);
  assert.deepEqual(at(0.2, 'halted').slice(1).map((stop) => stop.slice(2)), [['Stopped at 20%', 'wait', 'Resume it: 25'], ['The rest have this one', 'here', '']]);
  assert.deepEqual(at(null, 'halted')[1].slice(2), ['Stopped: nobody else gets it', 'wait', 'Resume it: 100']);
  assert.deepEqual(at(null)[1].slice(2), ['Reaches some people', 'live', 'Raise it: 10, Stop it: halt']);
});

test('drafts and odd states send to where they are solved, and testing can be staged too', () => {
  const path = seen('android', play({ internal: [release(59, 'draft'), release(58)], beta: [release(57, 'inProgress', { fraction: 0.5 }), release(56)], production: [release(56, 'draft'), release(55)] }));
  assert.deepEqual(path, [
    ['Internal testing', 59, 'A draft: it is finished in Play Console', 'wait', 'Open Play Console'], ['Internal testing', 58, ...TESTERS, 'Release to production: internal'],
    ['Open testing', 57, 'Reaches 50% of your testers', 'live', 'Open Play Console'], ['Open testing', 56, ...TESTERS, 'Release to production: beta'],
    ['Production', 56, 'A draft: it is finished in Play Console', 'wait', 'Open Play Console'], ['Production', 55, 'Reaches everyone', 'good', ''],
  ]);
  assert.deepEqual(seen('android', play({ internal: [release(57, 'halted')], production: [release(55, 'strange')] })), [
    ['Internal testing', 57, 'Stopped: no more testers get it', 'wait', 'Open Play Console'], ['Production', 55, "I don't know this state: look at it in Play Console", 'quiet', 'Open Play Console'],
  ]);
});

test('the first version, before anybody has it, and one that never went through testing', () => {
  // Google only lets an update go out little by little.
  assert.deepEqual(seen('android', play({ internal: [release(57)] })), [['Internal testing', 57, ...TESTERS, 'Release to production: internal,100'], ['Production', null, 'Nobody has it yet', 'quiet', '']]);
  assert.deepEqual(seen('android', play({ production: [release(57)] })), [['Internal testing', null, 'Nothing here yet', 'quiet', ''], ['Production', 57, 'Reaches everyone', 'good', '']]);
  assert.deepEqual([isEmpty('android', play({})), isEmpty('android', play({ internal: [] })), isEmpty('android', play({ internal: [release(1)] }))], [true, true, false]);
});

test('what was stopped or raised says when it started, which is what is known', () => {
  const how = (platform, said) => pathOf(platform, said).at(-1).stops.map((stop) => sinceWhen(stop, NOW));
  const at = NOW - 3 * DAY;
  assert.deepEqual(how('android', play({ production: [release(57, 'halted', { fraction: 0.2, at }), release(55, 'completed', { at: NOW - DAY })] })), ['started on Dec 21', 'since yesterday']);
  assert.deepEqual(how('android', play({ production: [release(57, 'inProgress', { fraction: 0.2, at })] })), ['started on Dec 21']);
  assert.deepEqual(how('ios', apple([], [version(61, 'live', { phased: { state: 'paused', day: 5 }, at })])), ['started on Dec 21']);
  assert.deepEqual(how('ios', apple([], [version(61, 'live', { at })])), ['since Dec 21']);
});

test('when Google does not say how it has a version, what is recent says that it may be reviewing it', () => {
  const notes = (hours, tracks) => pathOf('android', play(tracks(NOW - hours * 3600e3)), NOW).flatMap((place) => place.stops.map((stop) => stop.note ?? null));
  const may = 'Google may still be reviewing it';
  assert.deepEqual(notes(3, (at) => ({ internal: [release(58, 'completed', { at })], beta: [release(57, 'completed', { at })], production: [release(56, 'inProgress', { fraction: 0.1, at }), release(55, 'completed', { at })] })), [null, may, may, null], 'the ones of the team are not reviewed, and what the rest have was before');
  assert.deepEqual(notes(3, (at) => ({ production: [release(56, 'completed', { at })] })), [null, may]);
  // «A few hours or up to seven days (or longer in exceptional cases)»: https://support.google.com/googleplay/android-developer/answer/9859654
  assert.deepEqual(notes(50, (at) => ({ production: [release(56, 'completed', { at })] })), [null, may]);
  assert.deepEqual(notes(170, (at) => ({ production: [release(56, 'completed', { at })] })), [null, null]);
  for (const review of ['out', 'reviewing']) assert.deepEqual(notes(3, (at) => ({ production: [release(56, 'completed', { at, review })] })), [null, null], `once it says how it has it, nobody guesses: ${review}`);
  assert.deepEqual(notes(3, () => ({ production: [release(56)] })), [null, null], 'without knowing when it was, nothing is made up');
  assert.deepEqual(notes(3, (at) => ({ production: [release(56, 'completed', { at, staged: true })] })), [null, null], 'and one that some people already had was reviewed before');
});

test('a watch has a path of its own', () => {
  assert.deepEqual(seen('android', play({ internal: [release(57)], production: [release(55)], 'wear:internal': [release(9)], 'wear:production': [release(8)] })).map(([place, build, , , next]) => [place, build, next]), [
    ['Internal testing', 57, 'Release to production: internal'], ['Production', 55, ''], ['Internal testing (Wear OS)', 9, 'Open Play Console'], ['Production (Wear OS)', 8, ''],
  ]);
  assert.deepEqual(seen('android', play({ production: [release(55)], 'tv:production': [release(9)] })).map(([place]) => place), ['Internal testing', 'Production', 'Production (Android TV)'], 'with only the places that it uses');
});

test('a staged release of a watch is not raised, stopped or resumed with what moves the one of the phones', () => {
  // The lane looks for what goes out little by little in «production», and never in «wear:production».
  for (const status of ['inProgress', 'halted']) {
    const path = pathOf('android', play({ production: [release(57, 'inProgress', { fraction: 0.2 }), release(55)], 'wear:production': [release(9, status, { fraction: 0.1 }), release(8)] }), NOW);
    const next = path.find((place) => place.id === 'wear:production').stops.flatMap((stop) => stop.next);
    assert.deepEqual(next.filter((one) => one.recipe).map((one) => [one.label, one.given.to]), [], `${status}: it would do it to 57, the one of the phones`);
  }
});

test('of several that not everyone gets, only the one that the lane takes can be moved', () => {
  // One that everyone had was stopped, and a newer one goes out over it: https://developers.google.com/android-publisher/tracks
  const { stops } = pathOf('android', play({ production: [release(58, 'inProgress', { fraction: 0.1 }), release(57, 'halted'), release(55)] }), NOW).at(-1);
  assert.deepEqual(stops.map((stop) => [stop.build, stop.next.filter((one) => one.recipe).map((one) => one.given.to).join(' ')]), [[58, '25 halt'], [57, ''], [55, '']], 'to resume 57 at 100% would give 58 to everyone');
});

const build = (number, state = 'ready', more = {}) => ({ version: number >= 60 ? '2.3.0' : '2.2.0', build: number, state, ...more });
const version = (number, state, more = {}) => ({ version: number >= 60 ? '2.3.0' : '2.2.0', build: number, state, ...more });

test('a build of TestFlight can be sent to review when nothing else is on its way', () => {
  const live = version(58, 'live');
  assert.deepEqual(seen('ios', apple([build(61), build(58)], [live])), [['TestFlight', 61, 'Ready for your testers', 'here', 'Send to review: '], ['Review', null, 'Nothing in review', 'quiet', ''], ['App Store', 58, 'Reaches everyone', 'good', '']]);
  const next = (...versions) => seen('ios', apple([build(61)], [live, ...versions]))[0][4];
  for (const state of ['waiting', 'review', 'export', 'held', 'approved', 'releasing', 'strange']) assert.equal(next(version(60, state)), '', state);
  for (const state of ['preparing', 'withdrawn']) assert.equal(next(version(61, state)), 'Send to review: ', state);
  for (const state of ['rejected', 'withdrawn']) assert.equal(next(version(61, state)), 'Send to review: ', `the same build can go again, once what Apple asked for is solved: ${state}`);
  assert.equal(next(version(60, 'rejected')), 'Send to review: ', 'and so can a newer one');
  assert.equal(next(version(61, 'invalid')), '', 'one that Apple did not take will not be taken now either');
  assert.equal(next(version(60, 'invalid')), 'Send to review: ');
  assert.equal(next({ version: '2.4.0', build: null, state: 'preparing' }), '', 'it would go with the texts of a newer one');
  assert.deepEqual(seen('ios', apple([build(58)], [live]))[0], ['TestFlight', 58, 'It is already in the App Store', 'quiet', '']);
  assert.deepEqual(seen('ios', apple([build(61)], [])).at(-1), ['App Store', null, 'Nobody has it yet', 'quiet', '']);
});

test('another build of the version that is for sale can not go there, and it says what to do', () => {
  const [{ stops: [stop] }] = pathOf('ios', apple([build(61)], [version(60, 'live')]), NOW);
  assert.deepEqual([stop.says, stop.next, stop.note], ['Ready for your testers', [], 'The App Store already has 2.3.0: to send another one, raise the version of your project']);
  setLanguage('es');
  assert.equal(t(stop.note), 'La App Store ya tiene la 2.3.0: para mandar otra, sube la versión de tu proyecto');
  setLanguage('en');
});

test('what testers have is still there while a newer build is processed or fails', () => {
  const path = (state, more) => seen('ios', apple([build(62, state, more), build(61), build(60)], [version(58, 'live')])).filter(([place]) => place === 'TestFlight').map((stop) => stop.slice(1));
  const [before, waits] = ['Send to review: ', ''].map((next) => [61, 'Ready for your testers', 'here', next]);
  const [today, long] = [{ at: NOW - 3600e3 }, { at: NOW - 2 * DAY }];
  // The one that goes to review is the newest. The one before it only goes when that one no longer will be a build.
  assert.deepEqual(path('processing', today), [[62, 'Apple is processing it', 'live', ''], waits]);
  assert.deepEqual(path('processing', long)[1], before);
  assert.deepEqual(path('failed', today), [[62, "Apple couldn't process it: look at why in App Store Connect", 'bad', 'Open App Store Connect'], waits]);
  assert.deepEqual(path('failed', { ...long, why: 'Missing Purpose String' }), [[62, "Apple couldn't process it", 'bad', 'Open App Store Connect'], before], 'when Apple says why, that goes next to it');
  assert.deepEqual(path('missing-compliance', long), [[62, 'Apple asks about its encryption: answer it in App Store Connect', 'wait', 'Open App Store Connect'], waits]);
  assert.deepEqual(path('expired', today), [[62, 'Expired: TestFlight keeps each build for 90 days', 'quiet', ''], before]);
  assert.deepEqual([path('strange')[0].slice(2), path('strange')[1]], [['quiet', 'Open App Store Connect'], waits]);
  assert.deepEqual(path('ready', { outside: 'rejected' }), [[62, 'Ready for your team, but rejected for the rest of your testers: look at why in App Store Connect', 'bad', 'Open App Store Connect, Send to review: ']]);
  assert.deepEqual(path('ready', { outside: 'review' })[0].slice(1, 3), ['Ready for your team. Apple is reviewing it for the rest of your testers', 'live']);
  assert.deepEqual([['processing', today], ['processing', long], ['ready', today], ['processing', {}]].map(([state, more]) => isMoving(apple([build(62, state, more)]), NOW)), [true, false, false, false], 'only what changes in minutes is worth asking for again');
  assert.deepEqual([isMoving(null), isMoving(play({ internal: [release(57)] }))], [false, false]);
});

test('only what changes in minutes moves in the page: a release at 20% can be there for days', () => {
  const moving = (platform, said) => pathOf(platform, said, NOW).flatMap((place) => place.stops.filter((stop) => stop.moving).map((stop) => stop.build));
  assert.deepEqual(moving('ios', apple([build(62, 'processing', { at: NOW - 3600e3 }), build(61)], [version(60, 'review'), version(58, 'live')])), [62]);
  assert.deepEqual(moving('ios', apple([build(62, 'processing', { at: NOW - 2 * DAY })], [version(60, 'waiting')])), []);
  assert.deepEqual(moving('android', play({ internal: [release(57)], production: [release(56, 'inProgress', { fraction: 0.2 }), release(55)] })), []);
});

test('each state of a review, and the ones that wait for a person have where to go', () => {
  const review = (state, more) => seen('ios', apple([], [version(58, 'live'), version(61, state, more)]))[1].slice(2);
  assert.deepEqual(review('preparing'), ['Not sent to review yet', 'quiet', '']);
  assert.deepEqual(review('waiting'), ['Waiting for its review', 'live', '']);
  assert.deepEqual(review('review'), ['In review', 'live', '']);
  assert.deepEqual(review('export'), ['Apple is reviewing its export documents', 'live', '']);
  assert.deepEqual(review('held').slice(1), ['wait', 'Open App Store Connect']);
  assert.deepEqual(review('approved', { release: 'manual' }), ['Approved: it waits for you to release it', 'wait', 'Release it: release']);
  assert.deepEqual(review('approved', { release: 'scheduled', on: new Date(2027, 0, 5, 9, 0).getTime() }), ['Approved: it goes out on Jan 5, 2027 at 9:00\u00a0AM', 'live', 'Release it now: release']);
  assert.deepEqual(review('releasing'), ['Approved: on its way to the App Store', 'live', '']);
  assert.deepEqual(review('rejected'), ['Rejected: look at why in App Store Connect', 'bad', 'Open App Store Connect']);
  assert.deepEqual(review('invalid').slice(1), ['bad', 'Open App Store Connect']);
  assert.deepEqual(review('withdrawn'), ['Taken out of its review', 'quiet', '']);
  assert.deepEqual(review('strange').slice(1), ['quiet', 'Open App Store Connect']);
  assert.equal(pathOf('ios', apple([], [version(61, 'rejected')]))[1].stops[0].next[0].link, 'https://appstoreconnect.apple.com/apps/77');
});

test('a release by phases says its day, and can be paused, resumed or given to everyone', () => {
  const phased = (state, day) => seen('ios', apple([], [version(61, 'live', { release: 'phased', phased: { state, day } })])).at(-1).slice(2);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((day) => phased('active', day)[0]), ['1%', '2%', '5%', '10%', '20%', '50%', '100%'].map((share, i) => `Reaches ${share}, day ${i + 1} of 7`));
  assert.deepEqual(phased('active', 4).slice(1), ['live', 'Release it to everyone: everyone, Pause it: pause']);
  assert.deepEqual(phased('paused', 4), ['Paused at 10%, day 4 of 7', 'wait', 'Resume it: resume, Release it to everyone: everyone']);
  assert.deepEqual(phased('complete', 7), ['Reaches everyone', 'good', '']);
  assert.deepEqual(phased('active', null)[0], 'Reaches more people each day');
});

test('without an account there is only what is for sale, and an app that is only being prepared has no path', () => {
  assert.deepEqual(seen('ios', apple([], [version(58, 'live')], { whole: false })), [['App Store', 58, 'Reaches everyone', 'good', '']]);
  assert.deepEqual([isEmpty('ios', apple()), isEmpty('ios', apple([], [version(1, 'preparing')])), isEmpty('ios', apple([build(1, 'processing')])), isEmpty('ios', apple([], [version(1, 'review')]))], [true, true, false, false]);
});

test('what people have is what most of them have, and it is not made up', () => {
  assert.equal(peopleHave('android', play({ production: [release(57, 'inProgress', { fraction: 0.5 }), release(55), release(54)] })).build, 55);
  assert.equal(peopleHave('android', play({ internal: [release(57)] })), null, 'nobody has it yet');
  assert.equal(peopleHave('ios', apple([build(61)], [version(58, 'live'), version(61, 'review')])).build, 58);
  assert.equal(peopleHave('android', null), undefined);
  assert.equal(peopleHave('android', { ...play({}), error: 'No' }), undefined, 'a store that said no is not an empty one');
});

test('from far away, only what matters most right now', () => {
  const news = (android, ios) => {
    const one = newsOf({ android, ios });
    return one && [one.platform, one.version, one.text, one.tone];
  };
  const quiet = [play({ internal: [release(57)], production: [release(55)] }), apple([build(61)], [version(58, 'live')])];
  assert.equal(news(...quiet), null);
  assert.equal(newsOf(null), null);
  const staged = play({ production: [release(57, 'inProgress', { fraction: 0.1 }), release(55)] });
  assert.deepEqual(news(staged, quiet[1]), ['android', '2.3.0', 'Reaches 10%', 'live']);
  assert.deepEqual(news(staged, apple([], [version(61, 'approved')])), ['ios', '2.3.0', 'Approved: it waits for you', 'wait'], 'what waits for a person goes before what is going');
  assert.deepEqual(news(play({ production: [release(57, 'halted', { fraction: 0.1 })] }), apple([], [version(61, 'rejected')])), ['ios', '2.3.0', 'Rejected', 'bad']);
  assert.deepEqual(news(null, apple([], [version(61, 'review')])), ['ios', '2.3.0', 'In review', 'live']);
});

test('before saying yes, which version it is, since when it is tried and what people have', () => {
  const stores = {
    android: play({ internal: [release(57, 'completed', { at: NOW - 3 * DAY })], production: [release(56, 'inProgress', { fraction: 0.1 }), release(55)] }),
    ios: apple([build(61, 'ready', { at: new Date(2026, 11, 21, 9).getTime() })], [version(60, 'approved'), version(58, 'live')]),
  };
  const facts = (recipe, values) => Object.fromEntries(stepFacts(stores, recipe, values, NOW));
  // What it does and who gets it, the question already says it in its sentence.
  assert.deepEqual(facts('google-play-production', { from: 'internal', rollout: '10' }), { Version: '2.3.0 (57)', 'Your testers have it': 'since Dec 21', 'Now people have': '2.2.0 (55)', 'It takes the place of': '2.3.0 (56), going out at 10%' });
  assert.deepEqual(facts('google-play-rollout', { to: 'halt' }), { Version: '2.3.0 (56), going out at 10%', 'Now people have': '2.2.0 (55)' });
  assert.deepEqual(facts('google-play-rollout', { to: '10' }), facts('google-play-rollout', { to: '100' }));
  assert.deepEqual(facts('app-store-review', { release: 'auto' }), { Version: '2.3.0 (61)', 'Your testers have it': 'since Dec 21', 'Now in review': '2.3.0 (60)', 'Now people have': '2.2.0 (58)' });
  assert.deepEqual(facts('app-store-release', { what: 'release' }), { Version: '2.3.0 (60)', 'Now people have': '2.2.0 (58)' });
  assert.equal(facts('app-store-release', { what: 'pause' }).Version, 'No version is going out by phases now');
  const phased = (state) => stepFacts({ ios: apple([], [version(61, 'live', { phased: { state, day: 4 } })]) }, 'app-store-release', { what: 'pause' }, NOW);
  assert.deepEqual([phased('active'), phased('inactive'), phased('paused')], [[['Version', '2.3.0 (61), going out at 10%']], [['Version', '2.3.0 (61), going out at 10%']], [['Version', '2.3.0 (61), stopped at 10%']]]);
  // An action that isn't one of these says nothing of a store.
  assert.deepEqual([stepFacts(stores, 'testflight'), stepFacts(stores, undefined)], [[], []]);
  setLanguage('es');
  assert.deepEqual(stepFacts({ android: play({ internal: [release(57, 'completed', { at: NOW - 3 * DAY })], production: [release(55)] }) }, 'google-play-production', { from: 'internal', rollout: '10' }, NOW).map((pair) => pair.map(t)), [
    ['Versión', '2.3.0 (57)'], ['La tienen tus testers', 'desde el 21 dic'], ['La gente tiene ahora', '2.2.0 (55)'],
  ]);
  setLanguage('en');
});

test('the version that a job has to take is only a version', () => {
  assert.deepEqual(onlyVersion({ version: '2.3.0', build: 57, more: 'x' }), { version: '2.3.0', build: 57 });
  assert.deepEqual([onlyVersion({ version: '2.3.0', build: '1.10' }), onlyVersion({ version: null, build: 57 })], [{ version: '2.3.0', build: '1.10' }, { version: null, build: 57 }]);
  for (const nothing of [null, undefined, {}, [], 'x', { version: {}, build: [] }, { build: '$(ls)' }]) assert.equal(onlyVersion(nothing), null, JSON.stringify(nothing));
});

test('for a yes, an answer is only good for a moment, and not when somebody is asking or could not ask', () => {
  const is = (more) => isOfNow({ askedAt: NOW - 10_000, asking: false, trouble: null, ...more }, NOW);
  assert.deepEqual([is(), is({ askedAt: NOW - 31_000 }), is({ askedAt: null }), is({ asking: true }), is({ trouble: 'The Mac took too long' })], [true, false, false, false, false]);
});

test('of one that Google is reviewing, it is not said that anybody has it, and what stops a step waits for a person', () => {
  const stores = { android: play({ internal: [release(57)], production: [release(57, 'inProgress', { fraction: 0.2, review: 'reviewing' }), release(55)] }) };
  const have = ['Now people have', '2.2.0 (55)'];
  assert.deepEqual(stepFacts(stores, 'google-play-rollout', { to: 'halt' }, NOW), [['Version', '2.3.0 (57), for 20% once Google lets it out'], have], 'stopping it can be done now');
  assert.deepEqual(stepFacts(stores, 'google-play-rollout', { to: '50' }, NOW), [['Version', '2.3.0 (57), for 20% once Google lets it out'], ['Before that', 'Google is reviewing it', 'wait'], have]);
  // Only stopping it is possible, and there is why.
  assert.deepEqual(asked(stores, 'google-play-rollout').to, ['halt', 'halt', 'Google is reviewing it']);
});

test('when nobody knows which version it is, that is what is said, and a person decides', () => {
  const said = (stores, recipe = 'google-play-production', values = { from: 'internal' }) => [stepFacts(stores, recipe, values, NOW), versionThatGoes(stores, recipe, values, NOW)];
  const android = play({ internal: [release(57)], production: [release(55)] });
  assert.deepEqual(said({ android }), [[['Version', '2.3.0 (57)'], ['Now people have', '2.2.0 (55)']], '2.3.0 (57)'], 'the yes goes with this name');
  // What a person has to decide on is told apart. While somebody is asking, there is nothing to decide yet.
  assert.deepEqual(said(null), [[['Version', "It isn't known: nobody has asked the store yet", 'wait']], '']);
  assert.deepEqual(said({ android: null, asking: true }), [[['Version', 'Asking the store which one it is now']], '']);
  assert.deepEqual(said({ android: null, trouble: "The Mac isn't connected" }), [[['Version', "It isn't known. The Mac isn't connected", 'wait']], '']);
  // What it had the last time says something, but it isn't what it has now.
  const no = { ...android, error: 'There is no connection with Google Play', reason: 'connection' };
  assert.deepEqual(said({ android: no }), [[['Version', "It isn't known. There is no connection with Google Play", 'wait'], ['The last time', '2.3.0 (57)'], ['Now people have', '2.2.0 (55)']], '']);
  // The same when it was the Mac that couldn't ask: what it said before that is of before.
  assert.deepEqual(said({ android, trouble: 'The Mac took too long' }), [[['Version', "It isn't known. The Mac took too long", 'wait'], ['The last time', '2.3.0 (57)'], ['Now people have', '2.2.0 (55)']], '']);
  // Without an account there is only what the App Store shows to anybody.
  assert.deepEqual(said({ ios: apple([], [version(58, 'live')], { whole: false }) }, 'app-store-review', { release: 'auto' })[1], '');
  setLanguage('es');
  assert.equal(t(said({ android: no })[0][0][1]), 'No se sabe. No hay conexión con Google Play');
  setLanguage('en');
});

test('what an action would refuse is said before anybody says yes to it', () => {
  const facts = (stores, recipe, values) => Object.fromEntries(stepFacts(stores, recipe, values, NOW));
  const android = (tracks, values) => facts({ android: play(tracks) }, 'google-play-production', values);
  const whole = { production: [release(55)], beta: [release(57, 'inProgress', { fraction: 0.2 })] };
  assert.equal(android(whole, { from: 'beta' }).Version, 'There is no version in open testing that all of its testers have');
  assert.equal(android({ ...whole, beta: [...whole.beta, release(56)] }, { from: 'beta' }).Version, '2.3.0 (56)', 'the one that goes, and not the newest one');
  for (const from of [undefined, 'testflight', 'constructor', 'production']) assert.match(android(whole, { from }).Version, /^There is no version in that track /, `${from}`);
  for (const build of [57, 58]) assert.equal(android({ internal: [release(57)], production: [release(build, 'inProgress', { fraction: 0.1 }), release(55)] }, { from: 'internal' }).Version, '2.3.0 (57): production already has it, or a newer one');
  const first = (rollout) => android({ internal: [release(57)] }, { from: 'internal', rollout });
  assert.deepEqual(first('100'), { Version: '2.3.0 (57)', 'Now people have': 'Nothing: this is the first one' });
  assert.equal(first('10')['Who gets it'], 'Google only lets an update go out little by little: the first version has to go to everyone');
  const rollout = (to) => facts({ android: play({ production: [release(57, 'halted', { fraction: 0.2 }), release(55)] }) }, 'google-play-rollout', { to })['Who gets it'];
  assert.deepEqual(['10', '25', '100', 'halt'].map(rollout), ['It already got to 20%, and this is less', undefined, undefined, undefined]);

  const ios = (builds, ...versions) => facts({ ios: apple(builds, versions) }, 'app-store-review', { release: 'auto' });
  assert.deepEqual(ios([build(62, 'processing', { at: NOW - 3600e3 }), build(61)], version(58, 'live')), { Version: '2.3.0 (61)', 'Newer, but not ready': '2.3.0 (62)', 'Now people have': '2.2.0 (58)' });
  assert.equal(ios([build(61)], version(60, 'live'))['Before that'], 'The App Store already has 2.3.0: to send another one, raise the version of your project');
  assert.equal(ios([build(58)], version(58, 'live')).Version, '2.2.0 (58): the App Store already has it, or a newer one');
  assert.equal(ios([], version(58, 'live')).Version, 'There is no build ready in TestFlight');
});

test('for how long it has been there, as far as it is known', () => {
  const at = (day, hour, how) => sinceWhen({ at: new Date(2026, 11, day, hour).getTime(), how }, NOW)?.replace(/\u00a0/g, ' ');
  assert.deepEqual([at(24, 9), at(23, 9), at(21, 9)], ['since today at 9:00 AM', 'since yesterday', 'since Dec 21']);
  assert.deepEqual([at(24, 9, 'sent'), at(23, 17, 'sent'), at(21, 9, 'sent')], ['sent today at 9:00 AM', 'sent yesterday at 5:00 PM', 'sent on Dec 21']);
  assert.deepEqual([at(23, 9, 'uploaded'), at(21, 9, 'started')], ['uploaded yesterday', 'started on Dec 21']);
  assert.equal(sinceWhen({ at: new Date(2025, 11, 21).getTime() }, NOW), 'since Dec 21, 2025');
  assert.equal(sinceWhen({ at: null }), null);
  setLanguage('es');
  assert.deepEqual([t(at(24, 9)), t(at(23, 9)), t(at(23, 17, 'sent'))].map((text) => text.replace(/\u00a0/g, ' ')), ['desde hoy a las 9:00 a. m.', 'desde ayer', 'se mandó ayer a las 5:00 p. m.']);
  setLanguage('en');
});

test('each store counts in its own way, and a build can have dots', () => {
  assert.ok(compareAndroid({ version: '2.0.0', build: 100 }, { version: '3.0.0', build: 99 }) > 0, 'Google only looks at the number');
  assert.ok(compareIos({ version: '3.0.0', build: 1 }, { version: '2.0.0', build: 100 }) > 0, 'Apple starts again in each version');
  assert.ok(compareIos({ version: '2.0.0', build: '1.10' }, { version: '2.0.0', build: '1.9' }) > 0);
  assert.deepEqual(['61', '1.2.3', '007', 61, null, 'x', '<b>'].map(buildOf), [61, '1.2.3', '007', 61, null, null, null]);
  assert.deepEqual([versionName({ version: '2.3.0', build: 57 }), versionName({ version: '2.3.0', build: null }), versionName({ version: null, build: 57 }), versionName({ version: null, build: null })], ['2.3.0 (57)', '2.3.0', 'Build 57', 'No number']);
});

test('nothing that arrives can break who shows it: it is only what is known, and of a sane size', () => {
  const huge = 'x'.repeat(1e6);
  const odd = [undefined, null, 7, 'x', [], { android: 'x', ios: [] }, { android: {}, ios: {} }, { android: { tracks: 'x' }, ios: { testflight: {}, versions: 'x' } }, { android: { tracks: [null, 'x', { track: {}, releases: 'x' }] }, ios: { testflight: [null, []], versions: [{ phased: 'x' }] } }];
  for (const said of odd) {
    const clean = cleanStores(said, NOW);
    assert.deepEqual(Object.keys(clean), ['android', 'ios']);
    for (const platform of ['android', 'ios']) if (clean[platform]) assert.doesNotThrow(() => [pathOf(platform, clean[platform]), peopleHave(platform, clean[platform]), isEmpty(platform, clean[platform]), whatToDo(platform, clean[platform])], JSON.stringify(said));
    assert.doesNotThrow(() => [newsOf(clean), ...['google-play-production', 'google-play-rollout', 'app-store-review', 'app-store-release'].map((one) => stepFacts(clean, one, {}))]);
  }
  const many = (one) => Array.from({ length: 5000 }, () => one);
  const { android, ios } = cleanStores({
    android: { id: huge, at: NOW + DAY, error: `${huge}`, reason: '<script>', extra: huge, tracks: many({ track: huge, releases: many({ version: huge, build: 1e300, status: 'evil', fraction: 7, notes: huge, language: huge, at: 'x', __proto__: { a: 1 } }) }) },
    ios: { app: '77/../../x', whole: 'yes', testflight: many({ version: ['1'], build: {}, state: 'x', outside: 'x', why: { x: 1 }, at: Infinity }), versions: many({ version: huge, build: '1; rm', state: 'live', release: 'x', phased: { state: 'x', day: 99 }, on: -1, notes: huge }) },
  }, NOW);
  assert.ok(JSON.stringify({ android, ios }).length < 200_000);
  assert.deepEqual([android.tracks.length, android.tracks[0].releases.length, android.at, android.reason, android.error.length, 'extra' in android], [20, 8, NOW, 'other', 400, false]);
  assert.deepEqual({ ...android.tracks[0].releases[0], version: null, notes: null, language: null }, { version: null, build: null, status: 'unknown', staged: false, fraction: null, review: null, notes: null, language: null, at: null });
  assert.deepEqual([ios.app, ios.whole, ios.testflight.length, ios.versions.length], [null, false, 10, 8]);
  assert.deepEqual(ios.testflight[0], { version: null, build: null, state: 'unknown', outside: null, team: false, why: null, at: null });
  assert.deepEqual([ios.versions[0].phased, ios.versions[0].build, ios.versions[0].on, ios.versions[0].release], [{ state: 'unknown', day: null }, null, null, null]);
  // What can't be seen could turn a line around, and the lines of the notes stay.
  const { tracks: [one] } = play({ 'fri\u202eends\u0007': [release(57, 'completed', { version: '2.3\u200b.0', notes: 'One\u001b[31m\r\n\r\nTwo\u202e' })] });
  assert.deepEqual([one.track, one.releases[0].version, one.releases[0].notes], ['fri ends', '2.3 .0', 'One[31m\n\nTwo']);
});

test('when a store says no there is always something to do, in both languages', () => {
  for (const platform of ['android', 'ios']) {
    for (const reason of ['permission', 'missing', 'key', 'gone', 'disabled', 'agreement', 'connection', 'trouble', 'other', null]) {
      const { text, steps = [text], link } = whatToDo(platform, { reason, id: 'com.example.app' });
      for (const one of steps) assert.ok(one.endsWith('.') && !one.includes('undefined'), `${platform} ${reason}: ${one}`);
      if (link) assert.match(link.url, /^https:\/\/(play\.google\.com|console\.cloud\.google\.com|appstoreconnect\.apple\.com)(\/|$)/);
      setLanguage('es');
      for (const said of [...steps, link?.label].filter(Boolean)) assert.notEqual(t(said), said, `${platform} ${reason}`);
      setLanguage('en');
    }
  }
  // It is said with the words of the check of an account: what to take there, and where its steps are.
  assert.deepEqual([whatToDo('android', { reason: 'permission' }).does, whatToDo('android', { reason: 'missing' }).does, whatToDo('ios', { reason: 'missing' }).does], ['email', 'first', 'bundle']);
});

test('a store that has nothing yet says what comes first', () => {
  // Google knows the app, but until its first version goes out by hand it only takes drafts.
  const google = whatIsFirst('android', { id: 'com.example.app' });
  assert.deepEqual([google.title, google.does], ['Nothing on Google Play yet', 'first']);
  assert.match(google.text, /Until then Google only takes drafts/);
  assert.equal(whatIsFirst('android', play({ internal: [release(57, 'draft')] })).title, 'None of its versions went out yet', 'and there is something there');
  assert.deepEqual(whatIsFirst('ios', {}), { title: 'Nothing on the App Store yet', text: 'The first version goes to your testers.' });
});

test('the last «no» of a store says what would stop a job, since when it is known, and who solves it', () => {
  const said = (platform, more) => ({ askedAt: NOW - 60e3, android: null, ios: null, [platform]: { ...(platform === 'android' ? play({}) : apple()), ...more } });
  const no = (platform, reason) => refusalOf(said(platform, { error: 'No.', reason }), platform);
  for (const reason of ['missing', 'permission', 'key', 'gone', 'disabled']) {
    const one = no('android', reason);
    assert.deepEqual([one.title, one.at, one.platform, one.ofAccount], ['No.', NOW - 60e3, 'android', reason !== 'missing'], reason);
    assert.ok(one.text || one.steps.length, reason);
  }
  assert.deepEqual([no('ios', 'agreement').ofAccount, no('ios', 'missing').does], [false, 'bundle']);
  // What is over in a while, or nobody knows what it is, is no reason to put something else first.
  for (const reason of ['connection', 'trouble', 'other', null]) assert.equal(no('android', reason), null, `${reason}`);
  // Google knows the app, and none of its versions went out: until then it only takes drafts.
  for (const tracks of [{}, { internal: [release(57, 'draft')] }]) assert.equal(refusalOf({ askedAt: NOW, android: play(tracks), ios: null }, 'android').does, 'first');
  assert.deepEqual([refusalOf({ android: play({ internal: [release(57)] }) }, 'android'), refusalOf({ ios: apple() }, 'ios'), refusalOf(null, 'ios'), refusalOf({}, 'android')], [null, null, null, null]);
});

test('it counts for whatever publishes there, also a lane, and not for what only builds or changes its page', () => {
  const stores = { askedAt: NOW, android: { ...play({}), error: 'No.', reason: 'permission' }, ios: { ...apple(), error: 'Neither.', reason: 'key' } };
  const titles = (action) => refusalsOf(stores, action).map((one) => one.title);
  assert.deepEqual(titles({ group: 'release', platform: 'android', recipe: 'google-play' }), ['No.']);
  assert.deepEqual(titles({ group: 'release', platform: 'both' }), ['No.', 'Neither.']);
  assert.deepEqual(titles({ group: 'release', platform: 'ios', recipe: 'app-store-review' }), ['Neither.']);
  for (const action of [{ group: 'build', platform: 'android', recipe: 'android-build' }, { group: 'ota', platform: 'both' }, { group: 'check', platform: 'android' }, { group: 'release', platform: 'android', recipe: 'google-play-listing' }]) assert.deepEqual(titles(action), [], action.group);
});

/** What a step asks as its store is: { input: [the answers that there are, the one that it starts with, why there is only one] }. */
const asked = (stores, recipe) => {
  const action = { id: recipe, recipe, inputs: RECIPES[recipe].inputs };
  return Object.fromEntries(inputsNow(stores, action, inputsFor({ setup: {} }, action), NOW).filter((input) => input.options).map((input) => [input.id, [optionsNow(input).map((option) => option.value).join(' '), input.default, ...(input.why ? [input.why] : [])]]));
};

test('a part that is impossible right now is not offered, and it starts at the next one', () => {
  const at = (status, fraction) => asked({ android: play({ production: [release(57, status, { fraction }), release(55)] }) }, 'google-play-rollout').to;
  assert.deepEqual(at('inProgress', 0.05), ['10 25 50 100 halt', '10']);
  assert.deepEqual(at('inProgress', 0.2), ['25 50 100 halt', '25']);
  assert.deepEqual(at('inProgress', 0.5), ['100 halt', '100']);
  // One that is stopped can go on from where it was, and there is nothing to stop. When it was already for everyone it can come
  // back to any part: https://support.google.com/googleplay/android-developer/answer/16285429
  assert.deepEqual([at('halted', 0.2), at('halted', 0.25), at('halted', null)], [['25 50 100', '25'], ['25 50 100', '25'], ['10 25 50 100', '100']]);
  // While Google is reviewing it, or something else of the app, it can only be stopped.
  const reviewed = (review, more = {}) => asked({ android: play({ ...more, production: [release(57, 'inProgress', { fraction: 0.2, review }), release(55)] }) }, 'google-play-rollout').to;
  assert.deepEqual([reviewed('reviewing').slice(0, 2), reviewed('out').slice(0, 2), reviewed('out', { beta: [release(58, 'completed', { review: 'reviewing' })] }).slice(0, 2)], [['halt', 'halt'], ['25 50 100 halt', '25'], ['halt', 'halt']]);
  // What isn't known rules nothing out: the lane has the last word.
  const every = ['10 25 50 100 halt', '50'];
  assert.deepEqual([at('inProgress', null), asked(null, 'google-play-rollout').to, asked({ android: play({ production: [release(55)] }) }, 'google-play-rollout').to, asked({ android: { ...play({ production: [release(57, 'inProgress', { fraction: 0.2 })] }), error: 'No', reason: 'key' } }, 'google-play-rollout').to], [every, every, every, every]);
});

test('a release to production starts at a few people, but for the first one, which Google wants whole', () => {
  const production = (tracks) => asked({ android: play(tracks) }, 'google-play-production');
  assert.deepEqual(production({ internal: [release(57)], production: [release(55)] }), { from: ['internal alpha beta', 'internal'], rollout: ['5 10 25 50 100', '10'] });
  assert.equal(production({ internal: [release(57)], beta: [release(57)], production: [release(55)] }).from[1], 'beta', 'from where most testers have it');
  assert.deepEqual(production({ alpha: [release(57)] }), { from: ['internal alpha beta', 'alpha'], rollout: ['100', '100', 'Google only lets an update go out little by little: the first version has to go to everyone'] });
  assert.deepEqual(asked(null, 'google-play-production'), { from: ['internal alpha beta', 'internal'], rollout: ['5 10 25 50 100', '10'] });
});

test('and what can be done with a review, or with a release by phases, is what there is now', () => {
  const what = (...versions) => asked({ ios: apple([build(61)], versions) }, 'app-store-release').what;
  assert.deepEqual(what(version(61, 'approved', { release: 'manual' }), version(58, 'live')), ['release', 'release']);
  assert.deepEqual(what(version(61, 'live', { release: 'phased', phased: { state: 'active', day: 3 } })), ['pause everyone', 'pause']);
  assert.deepEqual(what(version(61, 'live', { release: 'phased', phased: { state: 'paused', day: 3 } })), ['resume everyone', 'resume']);
  assert.deepEqual(what(version(58, 'live')), ['release pause resume everyone', 'release'], 'with nothing going out, all of them are there');
  const how = (...versions) => asked({ ios: apple([build(61)], versions) }, 'app-store-review').release;
  assert.deepEqual([how(version(58, 'live')), how()], [['auto manual phased', 'auto'], ['auto manual', 'auto']], 'by phases only goes out what somebody already has');
  assert.deepEqual(asked({ ios: apple([], [version(58, 'live')], { whole: false }) }, 'app-store-review').release, ['auto manual phased', 'auto'], 'what anybody can see is not enough to know');
});

test('the button says who gets it, and a brake never looks like letting it go on', () => {
  const says = (recipe, values, stores = null) => [verbWith({ recipe }, values, { stopped: isStopped(stores) }), isBrake({ recipe }, values)];
  assert.deepEqual(says('google-play-production', { from: 'internal', rollout: '10' }), ['Release it to 10%', false]);
  assert.deepEqual(says('google-play-production', { rollout: '100' }), ['Release it to everyone', false]);
  assert.deepEqual(says('google-play-rollout', { to: '50' }), ['Raise it to 50%', false]);
  assert.deepEqual(says('google-play-rollout', { to: '50' }, { android: play({ production: [release(57, 'halted', { fraction: 0.2 })] }) }), ['Resume it at 50%', false], 'one that was stopped goes on');
  assert.deepEqual(says('google-play-rollout', { to: 'halt' }), ['Stop it', true]);
  assert.deepEqual([says('app-store-release', { what: 'pause' }), says('app-store-release', { what: 'resume' }), says('app-store-release', { what: 'everyone' })], [['Pause it', true], ['Resume it', false], ['Release it to everyone', false]]);
  // It goes by its input: what somebody writes can be the same as an answer.
  assert.deepEqual(says('google-play-production', { rollout: '25', notes: 'halt' }), ['Release it to 25%', false]);
  assert.deepEqual([verbWith({ recipe: null }, { to: 'halt' }), isBrake({ recipe: null }, { to: 'halt' })], [null, false], 'of a lane, nothing is known');
});
