// What the stores said, from the Mac to the page and the command: when it is asked, what stays, and what is let in. A real
// panel and a real agent, with a stand-in for the stores.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { Agent } from '../agent/main.mjs';
import { createPanel } from '../server/panel.mjs';
import { sha256, Store } from '../server/store.mjs';
import { StoreAnswers } from '../server/stores.mjs';
import { programsIn } from './programs.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-answers-')));
const base = path.join(box, 'mac');
const shop = path.join(box, 'dev/shop');
const MINUTE = 60_000;
let panel, server, socket, port, agent, web;
/** The panel lives this much later than it is. */
let later = 0;

const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode });
  return file;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 15_000) {
  for (const ends = Date.now() + ms; Date.now() < ends; await wait(20)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`time ran out waiting for: ${what}`);
}
const call = async (method, route, json, token = web) => {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json && JSON.stringify(json) });
  return { status: response.status, body: await response.json() };
};
const now = async () => (await call('GET', '/api/state')).body.apps.find((one) => one.id === 'shop').stores;
const settled = () => until(async () => {
  const stores = await now();
  return !stores.asking && stores;
}, 'the stores to answer');
const run = async (action, inputs) => (await call('POST', '/api/runs', { app: 'shop', action, inputs })).body.run;
const ended = (id) => until(async () => {
  const { body } = await call('GET', `/api/runs/${id}`);
  return !['queued', 'running'].includes(body.run.status) && body.run;
}, `${id} to end`);

// ── the stand-in ─────────────────────────────────────────────────────────────

const release = (version, build, status = 'completed', more = {}) => ({ version, build, status, fraction: null, notes: null, language: null, at: null, ...more });
const google = (tracks, more = {}) => ({ id: 'com.example.shop', at: Date.now(), tracks: Object.entries(tracks).map(([track, releases]) => ({ track, releases })), error: null, reason: null, ...more });
const apple = (more = {}) => ({ id: 'com.example.shop', at: Date.now(), app: '77', whole: true, testflight: [{ version: '2.3.0', build: 61, state: 'ready', outside: null, at: Date.now() }], versions: [{ version: '2.2.0', build: 58, state: 'live', release: 'auto', phased: null, on: null, notes: 'Trails', at: new Date(2026, 10, 30, 12).getTime() }], error: null, reason: null, ...more });
/** What the stores say now, and every time that somebody asked them. */
let said;
const asked = [];
const count = () => asked.length;

before(async () => {
  write(path.join(shop, 'app.json'), { expo: { name: 'Shop', version: '2.3.0', android: { package: 'com.example.shop', versionCode: 57 }, ios: { bundleIdentifier: 'com.example.shop' } } });
  write(path.join(shop, 'package.json'), { name: 'shop', dependencies: { expo: '58' } });
  write(path.join(shop, 'publish.sh'), '#!/bin/bash\necho "$1"\n[ "$1" = fail ] && exit 1\nexit 0\n', 0o755);
  write(path.join(shop, 'slow.sh'), `#!/bin/bash\ndate +%s%N > ${path.join(box, 'started')}\nwhile [ ! -e ${path.join(box, 'go')} ]; do sleep 0.05; done\n`, 0o755);
  execFileSync('git', ['init', '-q', '-b', 'main', shop]);
  execFileSync('git', ['-C', shop, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'feat: first']);
  write(path.join(box, 'play.json'), { type: 'service_account', client_email: 'robot@example.com' });
  write(path.join(base, 'accounts.json'), { accounts: [{ type: 'google', id: 'main', name: 'Play', key: path.join(box, 'play.json') }] });
  write(path.join(base, 'config.json'), { token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] });
  const track = { id: 'track', type: 'choice', label: 'Track', options: [{ value: 'internal', label: 'Internal' }, { value: 'alpha', label: 'Closed' }] };
  write(path.join(base, 'apps/shop.json'), {
    id: 'shop', name: 'Shop', folder: shop, packages: { android: 'com.example.shop', ios: 'com.example.shop' }, versions: { version: { file: 'app.json', json: 'expo.version' }, android: { file: 'app.json', json: 'expo.android.versionCode' } },
    actions: [
      { id: 'testers', group: 'release', label: 'To testers', platform: 'android', audience: 'testers', bumps: ['android'], command: ['./publish.sh', 'ok'], inputs: [track] },
      { id: 'everyone', group: 'release', label: 'To everyone', platform: 'android', audience: 'everyone', where: 'mac-light', command: ['./publish.sh', 'ok'] },
      { id: 'fail', group: 'release', label: 'Fails', platform: 'android', audience: 'testers', command: ['./publish.sh', 'fail'] },
      { id: 'slow', group: 'build', label: 'Slow', command: ['./slow.sh'] },
    ],
  });
  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared'), now: () => Date.now() + later, moment: 60 });
  panel.store.setToken('mac', sha256(TOKEN));
  server = http.createServer(panel.handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  socket = http.createServer(panel.handle).on('connection', (connection) => (connection.fromSocket = true));
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
  agent = new Agent({ config: { url: `http://127.0.0.1:${port}`, token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] }, base, env: programsIn(path.join(box, 'programs')), confirm: async () => false, log: () => {} });
  agent.askStore = async (platform, id, account) => {
    asked.push([platform, id, account?.id ?? null]);
    return typeof said[platform] === 'function' ? said[platform]() : said[platform];
  };
  said = { android: google({ internal: [release('2.3.0', 57)], production: [release('2.2.0', 55)] }), ios: apple() };
  await agent.start();
  await until(() => agent.connected, 'the agent');
  const { code } = (await call('POST', '/mac/code', {}, TOKEN)).body;
  web = (await call('POST', '/api/enter', { code }, null)).body.token;
});

after(async () => {
  write(path.join(box, 'go'), '');
  await agent.stop();
  panel.close();
  for (const one of [server, socket]) {
    one.closeAllConnections();
    one.close();
  }
  fs.rmSync(box, { recursive: true, force: true });
});

test('the stores are asked when somebody opens an app, and what they said stays', async () => {
  assert.deepEqual(await now(), { askedAt: null, lasts: 10 * MINUTE, asking: false, trouble: null, android: null, ios: null }, 'looking at the list of apps asks nothing');
  assert.equal(count(), 0);
  const first = (await call('GET', '/api/apps/shop/stores')).body;
  assert.deepEqual([first.asking, first.askedAt], [true, null], 'it answers right away, without making anybody wait');
  const stores = await settled();
  assert.deepEqual(asked.toSorted(), [['android', 'com.example.shop', 'main'], ['ios', 'com.example.shop', null]], 'with the only account there is');
  assert.deepEqual([stores.android.tracks.map((one) => [one.track, one.releases[0].build]), stores.ios.testflight[0].build, stores.ios.versions[0].notes], [[['internal', 57], ['production', 55]], 61, 'Trails']);
  assert.ok(Math.abs(stores.askedAt - Date.now()) < 5000);
  assert.equal((await call('GET', '/api/apps/shop/stores')).body.asking, false, 'a moment later it is still good');
  assert.equal(count(), 2);
  // It is in the database, for the next time that the panel starts.
  const copy = new Store(path.join(box, 'server/panel.db'));
  assert.equal(JSON.parse(copy.setting('stores:shop')).ios.app, '77');
  copy.close();
});

test('who can ask: a session and this Mac, and nobody else', async () => {
  for (const method of ['GET', 'POST']) {
    assert.equal((await call(method, '/api/apps/shop/stores', undefined, null)).status, 401);
    assert.equal((await call(method, '/api/apps/shop/stores', undefined, 'x'.repeat(43))).status, 401);
    assert.equal((await call(method, '/api/apps/shop/stores', undefined, TOKEN)).status, 200);
    assert.equal((await call(method, '/api/apps/nope/stores')).status, 404);
  }
  assert.equal((await call('PUT', '/api/apps/shop/stores', { android: null })).status, 405, 'nobody can say what the stores said');
});

test('asking again asks for real, and every page hears about it', async () => {
  const stream = await fetch(`http://127.0.0.1:${port}/api/events`, { headers: { Authorization: `Bearer ${web}` } });
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  let heard = '';
  const listening = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      heard += value;
    }
  })().catch(() => {});
  const before = count();
  said.android = google({ internal: [release('2.3.0', 57)], production: [release('2.3.0', 57, 'inProgress', { fraction: 0.1 }), release('2.2.0', 55)] });
  const { status, body } = await call('POST', '/api/apps/shop/stores');
  assert.deepEqual([status, body.asking, body.android.tracks[1].releases[0].fraction, count()], [200, false, 0.1, before + 2]);
  const events = await until(() => {
    const all = heard.split('\n\n').filter((one) => one.startsWith('data: ')).map((one) => JSON.parse(one.slice(6))).filter((one) => one.type === 'app');
    return all.length >= 2 && all;
  }, 'the events');
  assert.deepEqual([events[0].app.stores.asking, events.at(-1).app.stores.asking, events.at(-1).app.stores.android.tracks[1].releases[0].fraction], [true, false, 0.1]);
  // Two at once are only one.
  const again = count();
  await Promise.all([call('POST', '/api/apps/shop/stores'), call('POST', '/api/apps/shop/stores'), call('GET', '/api/apps/shop/stores')]);
  assert.equal(count(), again + 2);
  await reader.cancel();
  await listening;
});

test('after 10 minutes it is old: it shows up at once, and is asked again meanwhile', async () => {
  const [before, { askedAt }] = [count(), await now()];
  later += 9 * MINUTE;
  assert.equal((await call('GET', '/api/apps/shop/stores')).body.asking, false);
  later += 2 * MINUTE;
  const stores = (await call('GET', '/api/apps/shop/stores')).body;
  assert.deepEqual([stores.asking, stores.askedAt, stores.android.tracks.length], [true, askedAt, 2]);
  assert.ok((await settled()).askedAt > askedAt);
  // The Mac had asked for it a moment ago, and what it knows is as good.
  assert.equal(count(), before);
  later += 11 * MINUTE;
  agent.stores.clear();
  await call('GET', '/api/apps/shop/stores');
  await settled();
  assert.equal(count(), before + 2);
});

test('where each version is, and which one people have, come out of the same answer', async () => {
  const before = count();
  const { body } = await call('POST', '/api/apps/shop/changes', { platform: 'android' });
  assert.deepEqual([body.live.version, body.live.build], ['2.2.0', 55], 'the one of most of them, and not the staged one');
  assert.equal((await call('POST', '/api/apps/shop/changes', { platform: 'ios' })).body.live.version, '2.2.0');
  assert.equal(count(), before, 'nobody asked again');
  // And the other way around: what was asked for the news is good for the path.
  agent.stores.clear();
  await call('POST', '/api/apps/shop/changes', { platform: 'both' });
  assert.equal(count(), before + 2);
  later += 11 * MINUTE;
  await call('GET', '/api/apps/shop/stores');
  await settled();
  assert.equal(count(), before + 2);
});

test('while something of the app is running nobody asks, because Google takes one draft at a time', async () => {
  fs.rmSync(path.join(box, 'go'), { force: true });
  const { id } = await run('slow');
  await until(() => fs.existsSync(path.join(box, 'started')), 'it to start');
  later += 11 * MINUTE;
  const before = count();
  const refused = await call('POST', '/api/apps/shop/stores');
  assert.deepEqual([refused.status, refused.body.error], [409, 'Something of this app is running: the stores are asked when it ends']);
  const kept = (await call('GET', '/api/apps/shop/stores')).body;
  assert.deepEqual([kept.asking, kept.android.tracks.length], [false, 2], 'what they said before is still there');
  // The Mac checks it again, whatever the panel says.
  await assert.rejects(agent.storesOf('shop', { again: true }), /Something of this app is running/);
  agent.stores.clear();
  assert.equal(await agent.live(agent.apps.get('shop'), 'android'), undefined, 'and the news go without it');
  assert.equal(asked.slice(before).some(([platform]) => platform === 'android'), false);
  write(path.join(box, 'go'), '');
  await ended(id);
  fs.rmSync(path.join(box, 'started'));
});

test('a job waits for the draft that is only looking', async () => {
  let answer;
  const slow = new Promise((resolve) => (answer = resolve));
  const [android, before] = [said.android, count()];
  said.android = () => slow;
  const asking = call('POST', '/api/apps/shop/stores');
  await until(() => asked.slice(before).some(([platform]) => platform === 'android'), 'the draft');
  const { id } = await run('slow');
  await until(async () => (await call('GET', `/api/runs/${id}`)).body.run.status === 'running', 'the Mac to take it');
  await wait(400);
  assert.equal(fs.existsSync(path.join(box, 'started')), false, 'its draft would close the other one, or the other one this one');
  answer(android);
  said.android = android;
  assert.equal((await asking).status, 200);
  await until(() => fs.existsSync(path.join(box, 'started')), 'it to start');
  assert.equal((await ended(id)).status, 'ok');
  fs.rmSync(path.join(box, 'started'));
});

test('and whoever checks an account waits for it too, because each draft closes the one before', async () => {
  let answer;
  const [android, before, order] = [said.android, count(), []];
  said.android = () => new Promise((resolve) => (answer = resolve));
  const asking = call('POST', '/api/apps/shop/stores').then(() => order.push('stores'));
  await until(() => asked.slice(before).some(([platform]) => platform === 'android'), 'the draft');
  const checking = agent.checkAccount({ type: 'google', id: 'main', app: 'com.example.shop' }).then(() => order.push('check'));
  await wait(300);
  assert.deepEqual(order, []);
  order.push('answer');
  answer(android);
  said.android = android;
  await Promise.all([asking, checking]);
  assert.equal(order[0], 'answer');
  assert.equal(agent.drafts.size, 0, 'nobody is left waiting');
});

test('a moment after something is published, the stores are asked again on their own', async () => {
  const before = count();
  const failed = await run('fail');
  assert.equal((await ended(failed.id)).status, 'failed');
  await wait(250);
  assert.equal(count(), before, 'what failed is not news for any store');

  said.android = google({ internal: [release('2.3.0', 57)], production: [release('2.2.0', 55)], alpha: [release(null, 57)] });
  const testers = await ended((await run('testers', { track: 'alpha' })).id);
  assert.equal(testers.status, 'ok');
  await until(() => count() === before + 2, 'the stores to be asked');
  const { android } = await settled();
  const of = (track) => android.tracks.find((one) => one.track === track).releases[0];
  assert.deepEqual([of('alpha').at, of('internal').at], [testers.endedAt, null], 'since when, as far as it went out from here');
  assert.equal(of('alpha').version, '2.3.0', 'and which version is a build with another name');

  said.android = google({ internal: [release('2.3.0', 57)], production: [release('2.3.0', 57, 'inProgress', { fraction: 0.1 }), release('2.2.0', 55)] });
  const everyone = await ended((await run('everyone')).id);
  await until(() => count() === before + 4, 'the stores to be asked');
  const production = async () => (await settled()).android.tracks.find((one) => one.track === 'production').releases.map((one) => [one.build, one.at]);
  assert.deepEqual(await production(), [[57, everyone.endedAt], [55, null]]);
  // With more people it is there since the same day. And with all of them, since that: it isn't when it started.
  said.android = google({ production: [release('2.3.0', 57, 'inProgress', { fraction: 0.5 }), release('2.2.0', 55)] });
  await ended((await run('everyone')).id);
  await until(() => count() === before + 6, 'the stores to be asked');
  assert.deepEqual(await production(), [[57, everyone.endedAt], [55, null]]);
  said.android = google({ production: [release('2.3.0', 57)] });
  const all = await ended((await run('everyone')).id);
  await until(() => count() === before + 8, 'the stores to be asked');
  assert.deepEqual(await production(), [[57, all.endedAt]]);
  assert.equal((await now()).android.tracks[0].releases[0].staged, true);
});

test('what a store takes a while to notice is asked for again, and what is raised by hand has no date', async () => {
  // The first answer after a job can be from before it, so a minute later it is no longer good.
  assert.equal((await now()).lasts, MINUTE);
  later += 2 * MINUTE;
  const before = count();
  assert.equal((await call('GET', '/api/apps/shop/stores')).body.asking, true);
  assert.equal((await settled()).lasts, 10 * MINUTE);
  assert.equal(count(), before + 2);

  // While Apple processes a build there is news in minutes. Google has none, so the Mac doesn't open another draft for it.
  said.ios = () => apple({ testflight: [{ version: '2.4.0', build: 62, state: 'processing', outside: null, at: Date.now() }] });
  assert.equal((await call('POST', '/api/apps/shop/stores')).body.lasts, MINUTE);
  const known = [...agent.stores.values()];
  assert.deepEqual(known.map((one) => one.lasts).sort((a, b) => a - b), [MINUTE, 10 * MINUTE]);
  said.ios = apple();

  said.android = google({ production: [release('2.4.0', 58, 'inProgress', { fraction: 0.2 }), release('2.3.0', 57)] });
  await call('POST', '/api/apps/shop/stores');
  said.android = google({ production: [release('2.4.0', 58)] });
  const { android } = (await call('POST', '/api/apps/shop/stores')).body;
  assert.deepEqual([android.tracks[0].releases[0].at, android.tracks[0].releases[0].staged], [null, true], 'somebody did it in Play Console, and nobody knows when');
});

test('only a job that moves versions says since when one is there', () => {
  // One that changes something else for everyone found it like that: somebody released it by hand, and nobody knows when.
  const actions = [{ id: 'page', recipe: 'google-play-status' }, { id: 'up', recipe: 'google-play-production' }, { id: 'raise', recipe: 'google-play-rollout' }, { id: 'lane', recipe: null }];
  const answers = new StoreAnswers({ store: { releases: () => [], app: () => ({ definition: { actions } }) } });
  const since = (action) => answers.withPast('shop', 'android', google({ production: [release('2.3.0', 57)] }), google({ production: [release('2.2.0', 55)] }), { app: 'shop', action, audience: 'everyone', endedAt: 5 }).tracks[0].releases[0].at;
  assert.deepEqual(actions.map(({ id }) => since(id)), [null, 5, 5, 5]);
});

test('a store that says no keeps what it said before, and never takes the other one down', async () => {
  const before = await now();
  said.android = google({}, { error: "Google Play doesn't let that account into com.example.shop", reason: 'permission' });
  later += MINUTE;
  const { body } = await call('POST', '/api/apps/shop/stores');
  assert.deepEqual([body.android.error, body.android.reason, body.android.at, body.android.tracks], ["Google Play doesn't let that account into com.example.shop", 'permission', before.android.at, before.android.tracks]);
  assert.deepEqual([body.ios.error, body.ios.testflight.length], [null, 1]);
  said.android = google({ production: [release('2.3.0', 57)] });
  assert.equal((await call('POST', '/api/apps/shop/stores')).body.android.error, null);
  // Without a connection it is worth trying before 10 minutes.
  said.ios = apple({ testflight: [], versions: [], error: 'There is no connection with App Store Connect', reason: 'connection' });
  await call('POST', '/api/apps/shop/stores');
  const tried = count();
  assert.equal((await call('GET', '/api/apps/shop/stores')).body.asking, false);
  later += 2 * MINUTE;
  agent.stores.clear();
  said.ios = apple();
  assert.equal((await call('GET', '/api/apps/shop/stores')).body.asking, true);
  assert.equal((await settled()).ios.error, null);
  assert.equal(count(), tried + 2);
});

test('nothing that arrives from the Mac can break the page, or fill the panel', async () => {
  const huge = 'x'.repeat(20_000);
  const odd = [
    { android: 'x', ios: 7 }, 'x', null, { android: { tracks: 'x' }, ios: { versions: { a: 1 }, testflight: null } },
    { android: google({ [huge]: Array.from({ length: 60 }, () => release(huge, 1e400, '<img src=x onerror=alert(1)>', { notes: huge })) }), ios: apple({ error: huge, reason: 'x', versions: Array.from({ length: 500 }, () => ({ version: { toString: 1 }, state: 'constructor' })) }) },
  ];
  const real = agent.storesOf;
  for (const answer of odd) {
    agent.storesOf = async () => answer;
    const { status, body } = await call('POST', '/api/apps/shop/stores');
    assert.equal(status, 200, JSON.stringify(body).slice(0, 200));
    assert.ok(JSON.stringify(body).length < 100_000);
    assert.doesNotMatch(JSON.stringify(body), /onerror|constructor/);
    assert.equal((await call('GET', '/api/state')).body.apps.find((one) => one.id === 'shop').name, 'Shop');
  }
  // What a Mac without this knows how to do says so, and it isn't asked again at every step.
  agent.storesOf = () => { throw new Error("I don't know how to do that; update fastlane-gui on the Mac"); };
  assert.equal((await call('POST', '/api/apps/shop/stores')).status, 422);
  assert.match((await now()).trouble, /update fastlane-gui on the Mac/);
  assert.equal((await call('GET', '/api/apps/shop/stores')).body.asking, false);
  agent.storesOf = real;
  // One so big that it would not get there is cut on the Mac.
  const good = said;
  said = { ...said, android: google({ internal: [release('2.3.0', 57, 'completed', { notes: 'x'.repeat(9e6) })] }) };
  const { body } = await call('POST', '/api/apps/shop/stores');
  assert.deepEqual([body.trouble, body.android.tracks[0].releases[0].notes.length], [null, 500]);
  said = good;
});

test('an app that changed its identifier starts again, and one without accounts has nothing of Google', async () => {
  const definition = agent.apps.get('shop');
  agent.apps.save({ ...definition, packages: { android: 'com.example.other', ios: null } });
  await agent.sync();
  const moved = await now();
  assert.deepEqual([moved.android, moved.ios], [null, null], 'what was said of the other one is not of this one');
  said.android = google({ internal: [release('1.0.0', 1)] }, { id: 'com.example.other' });
  assert.equal((await call('GET', '/api/apps/shop/stores')).body.asking, true, 'and it does not wait for 10 minutes');
  assert.equal((await settled()).android.tracks[0].releases[0].build, 1);
  assert.deepEqual(asked.at(-1), ['android', 'com.example.other', 'main']);
  agent.apps.save(definition);
  await agent.sync();
  said.android = google({ internal: [release('2.3.0', 57)], production: [release('2.2.0', 55)] });
  await call('POST', '/api/apps/shop/stores');
});

// ── the command ──────────────────────────────────────────────────────────────

const cli = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [path.join(ROOT, 'bin/fastlane-gui'), ...args], { env: { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1' } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout, err: stderr, ...(args.includes('--json') ? { answer: JSON.parse(stdout) } : {}) }));
});

test('the command says where each version is in a few lines, and what can be done now', async () => {
  const before = count();
  const { code, out } = await cli('stores', 'shop');
  assert.equal(code, 0, out);
  assert.equal(count(), before + 2, 'it asks again');
  assert.match(out, /^Shop {2}What the stores said just now\n\nGoogle Play\n {2}● Internal testing {2}2\.3\.0 \(57\) {2}Your testers have it.*\n {2}✓ Production {8}2\.2\.0 \(55\) {2}Reaches everyone.*\n\nApp Store\n/);
  assert.match(out, /● TestFlight {2}2\.3\.0 \(61\) {2}Ready for your testers, uploaded today at/);
  assert.match(out, /○ Review {18}Nothing in review\n {2}✓ App Store {3}2\.2\.0 \(58\) {2}Reaches everyone, since Nov 30(, 2026)?\n/);
  assert.match(out, /What can be done now\n {2}fastlane-gui edit shop --add google-play-production\n {2}fastlane-gui edit shop --add app-store-review\n {2}fastlane-gui run shop google-play-production --from internal {2}Release to production\n {2}fastlane-gui run shop app-store-review {2}Send to review\n/);
  const kept = await cli('stores', 'shop', '--kept', '--platform', 'ios');
  assert.equal(count(), before + 2, 'and with --kept it does not');
  assert.doesNotMatch(kept.out, /Google Play/);
});

test('and with --json, the state as it is, and what comes next', async () => {
  const { code, answer } = await cli('stores', 'shop', '--json');
  assert.deepEqual([code, answer.app, answer.android.tracks.length, answer.ios.testflight[0].state], [0, 'shop', 2, 'ready']);
  assert.deepEqual(answer.next[0], { platform: 'android', label: 'Release to production', action: 'google-play-production', inputs: { from: 'internal' }, added: false });
  const { answer: one } = await cli('stores', 'shop', '--platform', 'android', '--json');
  assert.deepEqual([one.ios, one.next.length], [null, 1]);
  assert.deepEqual([(await cli('stores', 'shop', '--platform', 'windows', '--json')).code, (await cli('stores', '--json')).code, (await cli('stores', 'shop', '--nope', 'x', '--json')).code], [2, 2, 2]);
});

test('a store that said no is seen in the command too, with what to do', async () => {
  const good = said;
  agent.apps.save({ ...agent.apps.get('shop'), packages: { android: 'com.example.new', ios: null } });
  await agent.sync();
  said = { android: google({}, { id: 'com.example.new', error: "Google Play doesn't know com.example.new yet", reason: 'missing' }), ios: null };
  const { code, out } = await cli('stores', 'shop');
  assert.equal(code, 1);
  assert.match(out, /○ Google Play doesn't know com\.example\.new yet\n {4}Its first version goes up by hand[^\n]*\n[\s\S]*accounts steps google\n {4}https:\/\/play\.google\.com\/console\n/);
  // An account that isn't invited, with the email to invite.
  said = { android: google({}, { id: 'com.example.new', error: "Google Play doesn't let that account into com.example.new", reason: 'permission' }), ios: null };
  assert.match((await cli('stores', 'shop')).out, /✗ Google Play doesn't let that account into com\.example\.new\n {4}1\. Press “Invite new users”[^\n]*\n {4}2\. In “App permissions”[^\n]*\n {4}3\. At the end[^\n]*\n {4}robot@example\.com\n/);
  said = good;
});

test('before something goes there, whoever asks for it knows that the store said no the last time, and can go on', async () => {
  const good = said;
  const shop = agent.apps.get('shop');
  agent.apps.save({ ...shop, packages: { android: 'com.example.shop', ios: null }, setup: { kind: 'expo', google: 'main' }, actions: [...shop.actions, { id: 'production', recipe: 'google-play-production' }] });
  await agent.sync();
  said = { android: google({}, { id: 'com.example.shop', error: "Google Play doesn't let that account into com.example.shop", reason: 'permission' }), ios: null };
  await call('POST', '/api/apps/shop/stores');
  const actions = (await cli('actions', 'shop', '--json')).answer;
  assert.deepEqual(['testers', 'slow'].map((id) => actions.find((one) => one.id === id).refused), [["Google Play doesn't let that account into com.example.shop"], []]);
  assert.match((await cli('actions', 'shop')).out, /testers {2}To testers[^\n]*\n {4}! Google Play doesn't let that account into com\.example\.shop \(just now\): fastlane-gui accounts steps google\n[\s\S]*if your project publishes with another one, it goes out all the same/);
  // It is said, and it goes out: the answer can be old, and that lane can have an account of its own.
  const { code, out, err } = await cli('run', 'shop', 'testers');
  assert.equal(code, 0, out);
  assert.match(err, /^! Google Play doesn't let that account into com\.example\.shop \([^)]*\): fastlane-gui accounts steps google\n/);
  write(path.join(box, 'go'), '');
  assert.equal((await cli('run', 'shop', 'slow')).err, '', 'what only builds has nothing to do with it');
  // Whoever can't say yes gets it too, to tell it to a person.
  const { answer: waiting } = await cli('run', 'shop', 'production', '--from', 'internal', '--rollout', '10', '--detach', '--json');
  assert.deepEqual((await cli('approve', waiting.id, '--json')).answer.refused, ["Google Play doesn't let that account into com.example.shop"]);
  await cli('cancel', waiting.id);
  agent.apps.save(shop);
  await agent.sync();
  said = good;
});

/** A person at the keyboard, who writes `text` when they are asked. */
const HAS_TERMINAL = process.platform === 'linux' && spawnSync('script', ['--version']).status === 0;
const atTerminal = (args, text) => new Promise((resolve) => {
  const child = spawn('script', ['-qec', [process.execPath, path.join(ROOT, 'bin/fastlane-gui'), ...args].map((part) => `'${part}'`).join(' '), '/dev/null'], { env: { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1', TERM: 'dumb' } });
  let out = '';
  child.stdout.on('data', (data) => {
    out += data;
    if (/\[y\/N\] $/.test(out)) child.stdin.write(`${text}\n`);
  });
  child.on('close', (code) => resolve({ code, out: out.replaceAll('\r', '') }));
});

test('whoever says yes in a terminal reads which version it is, and what people have', { skip: HAS_TERMINAL ? false : 'there is no terminal here' }, async () => {
  const definition = agent.apps.get('shop');
  agent.apps.save({ ...definition, packages: { android: 'com.example.shop', ios: 'com.example.shop' }, setup: { kind: 'expo', google: 'main' }, actions: [...definition.actions, { id: 'production', recipe: 'google-play-production' }] });
  await agent.sync();
  await call('POST', '/api/apps/shop/stores');
  const { out } = await atTerminal(['run', 'shop', 'production', '--from', 'internal', '--rollout', '10'], 'n');
  assert.match(out, /Version +2\.3\.0 \(57\)\n *Now people have +2\.2\.0 \(55\)\n[\s\S]*This reaches everyone\. Release it to 10%\?/, 'and what the yes does');
  assert.match(out, /It wasn't published/);
});

test('and who can not say yes gets the same, to tell it to a person', async () => {
  const definition = agent.apps.get('shop');
  if (!definition.actions.some((one) => one.id === 'production')) {
    agent.apps.save({ ...definition, setup: { kind: 'expo', google: 'main' }, actions: [...definition.actions, { id: 'production', recipe: 'google-play-production' }] });
    await agent.sync();
  }
  const { answer: waiting } = await cli('run', 'shop', 'production', '--from', 'internal', '--rollout', '10', '--detach', '--json');
  assert.equal(waiting.status, 'waiting');
  const { code, answer } = await cli('approve', waiting.id, '--json');
  assert.equal(code, 3, 'it is not given');
  assert.deepEqual(answer.facts.filter(({ id }) => id.startsWith('store-')).map(({ label, text }) => [label, text]), [['Version', '2.3.0 (57)'], ['Now people have', '2.2.0 (55)']]);
  await cli('cancel', waiting.id);
});

test('without the Mac it says from when it is, and asks nothing', async () => {
  await agent.stop();
  await until(async () => !(await call('GET', '/api/state')).body.agent.online, 'the Mac to be offline');
  later += 11 * MINUTE;
  const before = count();
  assert.equal((await call('POST', '/api/apps/shop/stores')).status, 503);
  assert.deepEqual([(await call('GET', '/api/apps/shop/stores')).body.asking, count()], [false, before]);
});
