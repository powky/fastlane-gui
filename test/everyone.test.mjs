// What takes a version to everyone, and what registers an iPhone: from the page and the command to the lane. The whole
// thing, a real panel and a real agent, with stand-ins for fastlane and for the program of Xcode that knows the iPhones.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { Agent } from '../agent/main.mjs';
import { createPanel } from '../server/panel.mjs';
import { sha256 } from '../server/store.mjs';
import { checkDefinition as check, trimDefinition } from '../shared/definition.mjs';
import { ES } from '../shared/es.mjs';
import { approvalOf, firstOf } from '../shared/going.mjs';
import { written } from '../shared/i18n.mjs';
import { outcomeOf } from '../shared/outcome.mjs';
import { PRESETS } from '../shared/phases.mjs';
import { RECIPES, recipesFor } from '../shared/recipes.mjs';
import { suggested } from '../shared/tasks.mjs';
import { programsIn } from './programs.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-everyone-')));
const base = path.join(box, 'mac');
const tools = path.join(box, 'tools');
const PROGRAM = [process.execPath, path.join(ROOT, 'bin/fastlane-gui')];
const ENV = { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1' };
const UDID = '00008150-001A2B3C4D5E6F70';
const LATER = ['google-play-production', 'google-play-rollout', 'app-store-review', 'app-store-release', 'apple-device'];
let panel, server, socket, port, agent, web;

const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode });
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(look, what, ms = 20_000) {
  for (const ends = Date.now() + ms; Date.now() < ends; await wait(40)) {
    const value = await look();
    if (value) return value;
  }
  throw new Error(`time ran out waiting for: ${what}`);
}
async function call(method, route, json) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { Authorization: `Bearer ${web}`, ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json && JSON.stringify(json) });
  return { status: response.status, body: await response.json() };
}
const over = (id) => until(async () => {
  const { run } = (await call('GET', `/api/runs/${id}`)).body;
  return !['queued', 'running'].includes(run.status) && run;
}, `${id} to end`);
async function run(action, inputs = {}, app = 'shop') {
  const { status, body } = await call('POST', '/api/runs', { app, action, inputs });
  assert.equal(status, 200, body.error);
  return over(body.run.id);
}
const cli = (...args) => new Promise((resolve) => {
  execFile(PROGRAM[0], [PROGRAM[1], ...args], { env: ENV }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr, ...(args.includes('--json') ? { answer: JSON.parse(stdout) } : {}) }));
});
/** The same with a person at the keyboard, who says yes. */
const HAS_TERMINAL = process.platform === 'linux' && spawnSync('script', ['--version']).status === 0;
const atTerminal = (...args) => new Promise((resolve) => {
  const child = spawn('script', ['-qec', [...PROGRAM, ...args].map((part) => `'${part}'`).join(' '), '/dev/null'], { env: { ...ENV, TERM: 'dumb' } });
  let out = '';
  child.stdout.on('data', (data) => (out += data));
  setTimeout(() => child.stdin.write('y\n'), 700);
  child.on('close', (code) => resolve({ code, out }));
});
/** What the lane was called with the last time, or null when it wasn't. */
const asked = () => {
  const file = path.join(box, 'asked.json');
  const said = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  fs.rmSync(file, { force: true });
  return said;
};

const SETUP = { kind: 'expo', google: 'main', apple: 'main' };
const definition = (id, setup, actions = LATER) => ({ id, name: id, folder: path.join(box, 'dev/shop'), packages: { android: 'com.example.shop', ios: 'com.example.shop' }, versions: { version: { file: 'app.json', json: 'expo.version' }, android: { last: true }, ios: { last: true } }, setup, actions: actions.map((recipe) => ({ id: recipe, recipe })) });

before(async () => {
  // It leaves next to its file what it was asked for, and what its lane says of it.
  write(path.join(tools, 'fastlane'), `#!/usr/bin/env node
const fs = require('node:fs');
const [platform, lane, settings, ...rest] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(settings.slice(9), 'utf8'));
fs.writeFileSync(${JSON.stringify(path.join(box, 'asked.json'))}, JSON.stringify({ platform, lane, rest, settings: s, argv: process.argv }));
console.log("Driving the lane '" + platform + ' ' + lane + "'");
// It goes on while somebody holds it, with its draft of the store open.
while (fs.existsSync(${JSON.stringify(path.join(box, 'hold'))})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
const summary = { en: '2.3.0 (57) now reaches 10%', es: 'La 2.3.0 (57) ya le llega al 10%' };
if (lane === 'google_play') fs.writeFileSync(s.output + '/shop.aab', 'aab');
fs.writeFileSync(s.result, JSON.stringify(lane === 'google_play' ? { android: s.lastAndroid + 1, summary } : { summary, version: '9.9.9', ios: '900', server: 'yes' }));
`, 0o755);
  write(path.join(tools, 'xcrun'), `#!/usr/bin/env node
require('node:fs').writeFileSync(process.argv.at(-1), JSON.stringify({ result: { devices: [{ hardwareProperties: { deviceType: 'iPhone', marketingName: 'iPhone 17 Pro', udid: '${UDID}' }, connectionProperties: { tunnelState: 'connected' }, deviceProperties: { name: 'Ana’s iPhone' } }] } }));
`, 0o755);
  write(path.join(tools, 'npm'), '#!/bin/sh\nmkdir -p node_modules\n', 0o755);
  write(path.join(box, 'dev/shop/app.json'), { expo: { name: 'Shop', version: '2.4.0', android: { package: 'com.example.shop' }, ios: { bundleIdentifier: 'com.example.shop' } } });
  write(path.join(box, 'dev/shop/package.json'), { name: 'shop', dependencies: { expo: '58' } });
  write(path.join(box, 'play.json'), { type: 'service_account', client_email: 'robot@example.iam.gserviceaccount.com' });
  write(path.join(box, 'AuthKey_X.p8'), 'a key');
  write(path.join(base, 'accounts.json'), { accounts: [{ type: 'google', id: 'main', name: 'Main', key: path.join(box, 'play.json') }, { type: 'apple', id: 'main', name: 'Main', team: 'AB12CD34EF', keyId: '2X9R4HXF34', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key: path.join(box, 'AuthKey_X.p8') }] });
  write(path.join(base, 'state.json'), { shop: { folder: path.join(box, 'dev/shop'), android: 57, ios: 61, ran: true } });
  write(path.join(base, 'config.json'), { token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')], source: ROOT });
  write(path.join(base, 'apps/shop.json'), definition('shop', SETUP, ['google-play-status', ...LATER]));
  write(path.join(base, 'apps/bare.json'), definition('bare', { kind: 'expo' }));

  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
  panel.store.setToken('mac', sha256(TOKEN));
  server = http.createServer(panel.handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  socket = http.createServer(panel.handle).on('connection', (connection) => (connection.fromSocket = true));
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
  const programs = programsIn(path.join(box, 'programs'));
  agent = new Agent({ config: { url: `http://127.0.0.1:${port}`, token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] }, base, env: { ...programs, PATH: `${tools}:${programs.PATH}` }, confirm: async () => true, log: () => {} });
  await agent.start();
  await until(() => agent.connected && agent.toolbox.known?.checkedAt, 'the agent');
  const { code } = await (await fetch(`http://127.0.0.1:${port}/mac/code`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } })).json();
  web = (await call('POST', '/api/enter', { code })).body.token;
});

after(async () => {
  await agent.stop();
  panel.close();
  for (const one of [server, socket]) {
    one.closeAllConnections();
    one.close();
  }
  fs.rmSync(box, { recursive: true, force: true });
});

test('they are saved short and read whole, and only take what they say', () => {
  const raw = definition('shop', SETUP);
  const app = check(raw, Object.keys(PRESETS));
  assert.deepEqual(trimDefinition(app).actions, raw.actions);
  assert.deepEqual(app.actions.map(({ id, group, audience, where, keys, bumps, artifacts, inputs }) => [id, group, audience, where, keys, bumps.length + artifacts.length, ...inputs.map((input) => (input.type === 'choice' ? `${input.id}=${input.default} of ${input.options.map((option) => option.value).join(' ')}` : `${input.id} ${input.type}${input.required ? ' required' : ''} ${input.max}`))]), [
    ['google-play-production', 'release', 'everyone', 'mac-light', ['google'], 0, 'from=internal of internal alpha beta', 'rollout=10 of 5 10 25 50 100', 'notes text 500'],
    ['google-play-rollout', 'release', 'everyone', 'mac-light', ['google'], 0, 'to=50 of 10 25 50 100 halt'],
    ['app-store-review', 'release', 'everyone', 'mac-light', ['apple'], 0, 'release=auto of auto manual phased', 'notes notes 4000'],
    ['app-store-release', 'release', 'everyone', 'mac-light', ['apple'], 0, 'what=release of release pause resume everyone'],
    ['apple-device', 'build', null, 'mac-light', ['apple'], 0, 'name text required 50', 'udid text required 60'],
  ]);
  for (const action of app.actions) {
    for (const option of action.inputs.flatMap((input) => input.options ?? [])) assert.ok(option.help, `${action.id}: somebody who never did it knows what “${option.label}” is`);
    for (const text of [RECIPES[action.recipe].verb, action.label, action.description]) assert.ok(ES[text], text);
  }
});

test('an app that is being added does not start with them, and they are added like the rest', async () => {
  const everything = new Set(['google', 'apple', 'signing']);
  assert.deepEqual(suggested({ platforms: ['android', 'ios'], tasks: [] }, everything).recipes, ['google-play', 'testflight', 'android-build', 'ios-build', 'google-play-status']);
  assert.deepEqual(LATER.filter((id) => !recipesFor(['android', 'ios']).includes(id)), []);
  const { answer } = await cli('edit', 'shop', '--add', 'google-play,google-play-rollout', '--json');
  assert.deepEqual([answer.actions.map((action) => action.id).at(-1), answer.actions.length], ['google-play', 7], 'and the one that was there is not there twice');
});

test('the lane gets its answers and the account, and touches nothing of the project', async () => {
  const done = await run('google-play-production', { from: 'alpha', rollout: '25', notes: "It's «new»: $(whoami)" });
  assert.deepEqual([done.status, done.audience, done.git, done.phases[0].label], ['ok', 'everyone', null, 'Getting ready'], done.error);
  const said = asked();
  assert.deepEqual([said.platform, said.lane, said.rest], ['android', 'google_play_production', ['from:alpha', 'rollout:25', "notes:It's «new»: $(whoami)"]]);
  assert.deepEqual([said.settings.google.key, said.settings.androidPackage, said.settings.device], [path.join(box, 'play.json'), 'com.example.shop', null]);
  assert.equal(fs.existsSync(path.join(box, 'dev/shop/node_modules')), false, 'nothing is installed');
  const state = (await call('GET', '/api/state')).body.apps.find((one) => one.id === 'shop');
  assert.ok(LATER.every((id) => !state.actions.find((action) => action.id === id).inputs.some((input) => input.type === 'branch')), 'there is no branch to choose');
});

test('what they are asked with is looked at again on the Mac', async () => {
  for (const [action, inputs, why] of [['google-play-production', { rollout: '30' }, /Who gets it: choose/], ['google-play-rollout', { to: 'halt; rm -rf ~' }, /Who gets it: choose/], ['app-store-review', { release: 'now' }, /When it comes out: choose/], ['app-store-review', { notes: 'Rutas nuevas 🎉' }, /What's new: the App Store doesn't take emojis: 🎉/], ['app-store-release', { what: '' }, /What to do: choose/], ['apple-device', { name: 'Mine' }, /UDID: is missing/], ['apple-device', { name: 'x'.repeat(51), udid: UDID }, /Name: is longer/], ['google-play-rollout', { command: 'ls' }, /doesn't take “command”/]]) {
    const { status, body } = await call('POST', '/api/runs', { app: 'shop', action, inputs });
    assert.deepEqual([status, why.test(body.error)], [400, true], body.error);
    // And by the agent, when whoever sends it is a panel that doesn't look.
    const id = `20261223000000-${sha256(JSON.stringify([action, inputs])).slice(0, 4)}`;
    panel.store.addRun({ id, app: 'shop', action, label: action, group: 'release', platform: null, audience: RECIPES[action].audience, place: 'mac-light', inputs, status: 'running', requestedBy: 'web', requestedAt: Date.now(), bumps: [] });
    await agent.launch(panel.store.run(id));
    const { status: ended, error } = await over(id);
    assert.deepEqual([ended, why.test(error)], ['failed', true], error);
  }
  assert.equal(asked(), null, 'none of them got to the lane');
});

test('without the account of the store they are not launched', async () => {
  for (const [action, name] of [['google-play-production', 'Google Play'], ['google-play-rollout', 'Google Play'], ['app-store-review', 'App Store Connect'], ['app-store-release', 'App Store Connect'], ['apple-device', 'App Store Connect']]) {
    const { status, body } = await call('POST', '/api/runs', { app: 'bare', action, inputs: action === 'apple-device' ? { name: 'Mine', udid: UDID } : {} });
    assert.deepEqual([status, body.error.startsWith(`“${name}” is missing`)], [409, true], body.error);
  }
  assert.equal(asked(), null);
});

test('from the command, what reaches everyone waits for the yes of a person, also to stop it', async () => {
  for (const [action, ...inputs] of [['google-play-production', '--rollout', '100'], ['google-play-rollout', '--to', 'halt'], ['app-store-review', '--release', 'manual', '--notes', 'Hello'], ['app-store-release', '--what', 'pause']]) {
    const { code, answer } = await cli('run', 'shop', action, ...inputs, '--json');
    assert.deepEqual([code, answer.status], [3, 'waiting'], action);
    assert.equal((await cli('approve', answer.id, '--json')).code, 3);
    await wait(150);
    assert.equal(asked(), null, `${action} didn't start on its own`);
    await cli('cancel', answer.id);
  }
  // An iPhone in the account reaches nobody.
  assert.equal((await cli('run', 'shop', 'apple-device', '--name', 'Mine', '--udid', UDID, '--json')).answer.status, 'ok');
  asked();
  if (!HAS_TERMINAL) return;
  const yes = await atTerminal('run', 'shop', 'google-play-rollout', '--to', 'halt');
  assert.match(yes.out, /Staged release on Google Play \(Stop it\)[\s\S]*This reaches everyone/);
  assert.deepEqual([yes.code, asked()?.rest], [0, ['to:halt']], yes.out);
});

test('while a job of an app is talking to Google Play, the next one waits for it', async () => {
  // «Creating a new edit for an application invalidates any active edits for that application created by the same user»:
  // https://developers.google.com/android-publisher/concurrency-considerations
  asked();
  const ask = async (action, inputs) => (await call('POST', '/api/runs', { app: 'shop', action, inputs })).body.run.id;
  write(path.join(box, 'hold'), '');
  const first = await ask('google-play-production', { rollout: '10' });
  await until(asked, 'the first one to get to its lane');
  const second = await ask('google-play-rollout', { to: 'halt' });
  await wait(1500);
  const meanwhile = asked();
  // In the other store there is nothing to wait for.
  const other = await ask('app-store-release', { what: 'pause' });
  const lane = (await until(asked, 'the one of the App Store to get to its lane')).lane;
  const active = (await call('GET', '/api/state')).body.active;
  fs.rmSync(path.join(box, 'hold'));
  assert.deepEqual([(await over(first)).status, (await over(second)).status, (await over(other)).status], ['ok', 'ok', 'ok']);
  assert.equal(meanwhile, null, 'the second one opened its draft, and the one of the first was lost');
  assert.equal(lane, 'app_store_release');
  // And the queue says which one it waits for.
  const { status, asked: about, place } = active.find((run) => run.id === second);
  assert.deepEqual([status, about.stores, firstOf({ id: second, place, stores: about.stores }, active)?.id], ['queued', ['android com.example.shop'], first]);
  asked();
});

test('what stops a release doesn\'t wait for what was going to give it to more people', async () => {
  asked();
  const ask = async (inputs, token = web, action = 'google-play-rollout') => {
    const response = await fetch(`http://127.0.0.1:${port}/api/runs`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ app: 'shop', action, inputs }) });
    return { status: response.status, body: await response.json() };
  };
  const look = async ({ body }) => (await call('GET', `/api/runs/${body.run.id}`)).body.run;
  // From the command both of them wait for a person, who decides: asking to stop it takes nothing away from anybody yet.
  const more = await ask({ to: '50' }, TOKEN);
  const stop = await ask({ to: 'halt' }, TOKEN);
  assert.deepEqual([more.status, stop.status], [200, 200], stop.body.error);
  assert.deepEqual([(await look(more)).status, (await look(stop)).status], ['waiting', 'waiting']);
  // Whoever is about to say yes reads what it takes with it.
  const { active, apps } = (await call('GET', '/api/state')).body;
  const also = ({ body }) => approvalOf(body.run, apps.find((app) => app.id === 'shop'), { active }).facts.find((one) => one.id === 'stops')?.lines[0].text;
  assert.deepEqual([also(stop), also(more)], ["The job that was going to give it to more people is cancelled, as it didn't start yet.", undefined]);
  // One of each, and what gives it to more people never gets in line behind what stops it.
  assert.deepEqual([(await ask({ to: 'halt' })).status, (await ask({ to: '100' })).status], [409, 409]);
  await call('POST', `/api/runs/${more.body.run.id}/cancel`, {});
  assert.equal((await ask({ to: '100' })).status, 409);
  await call('POST', `/api/runs/${stop.body.run.id}/cancel`, {});

  // Once somebody says yes to it, the other one doesn't go out behind it.
  const [again, brake] = [await ask({ to: '50' }, TOKEN), await ask({ to: 'halt' }, TOKEN)];
  const yes = await call('POST', `/api/runs/${brake.body.run.id}/approve`, {});
  assert.equal(yes.status, 200, yes.body.error);
  const [gone, stopped] = [await look(again), await over(brake.body.run.id)];
  assert.deepEqual([gone.status, stopped.status, asked()?.rest], ['cancelled', 'ok', ['to:halt']]);
  assert.deepEqual(outcomeOf(gone).now, ['Somebody stopped that release before this started, so nobody else gets it.']);
  await wait(300);
  assert.equal(asked(), null);

  // One that already started ends, or nobody would know how far it got. What stops it goes right after.
  write(path.join(box, 'hold'), '');
  const going = await ask({ to: '50' });
  await until(asked, 'the one that gives it to more people to get to its lane');
  const next = await ask({ to: 'halt' });
  assert.deepEqual([next.status, (await look(going)).status, (await look(next)).status], [200, 'running', 'queued'], next.body.error);
  fs.rmSync(path.join(box, 'hold'));
  assert.deepEqual([(await over(going.body.run.id)).status, (await over(next.body.run.id)).status, asked()?.rest], ['ok', 'ok', ['to:halt']]);

  // In the other store it is the same, for one by phases.
  const [rest, pause] = [await ask({ what: 'everyone' }, TOKEN, 'app-store-release'), await ask({ what: 'pause' }, web, 'app-store-release')];
  assert.deepEqual([(await over(pause.body.run.id)).status, (await look(rest)).status], ['ok', 'cancelled']);
  asked();
});

/** What the stores have from now on, without anybody having asked yet. Without a build, nobody can ask them. */
const has = (build) => {
  agent.askStore = async (platform, id) => ({
    id, at: Date.now(), ...(build ? { error: null, reason: null } : { error: 'There is no connection with it', reason: 'connection' }),
    ...(platform === 'android'
      ? { tracks: build ? [{ track: 'internal', releases: [{ version: '2.3.0', build, status: 'completed' }] }, { track: 'production', releases: [{ version: '2.2.0', build: 155, status: 'completed' }] }] : [] }
      : { app: '77', whole: true, testflight: build ? [{ version: '2.3.0', build, state: 'ready' }] : [], versions: build ? [{ version: '2.2.0', build: 155, state: 'live' }] : [] }),
  });
  agent.stores.clear();
};
/** What the panel knows of them is of that long ago. */
const age = (seconds) => panel.store.setSetting('stores:shop', JSON.stringify({ ...JSON.parse(panel.store.setting('stores:shop')), askedAt: Date.now() - seconds * 1000 }));

test('a yes is for the version that was in front, and not for one that arrived after it', async () => {
  const real = agent.askStore;
  const look = async (build) => {
    has(build);
    assert.equal((await call('POST', '/api/apps/shop/stores')).status, 200);
  };
  try {
    for (const [action, ...inputs] of [['google-play-production', '--from', 'internal', '--rollout', '100'], ['app-store-review', '--notes', 'Hello']]) {
      await look(157);
      const { answer: waiting } = await cli('run', 'shop', action, ...inputs, '--detach', '--json');
      const { answer: question } = await cli('approve', waiting.id, '--json');
      assert.equal(question.facts.find(({ id, label }) => id.startsWith('store-') && label === 'Version')?.text, '2.3.0 (157)', 'this is what a person reads before the yes');
      // Somebody else gives another one to the testers in the meantime.
      await look(158);
      asked();
      const { status } = await call('POST', `/api/runs/${waiting.id}/approve`, { seen: { version: '2.3.0 (157)' } });
      if (status === 200) await over(waiting.id);
      else await cli('cancel', waiting.id);
      const said = asked();
      assert.ok(status === 409 || JSON.stringify([said.rest, said.settings]).includes('157'), `${action}: the lane takes the newest one, which now is 158, and nobody said yes to it`);
    }
  } finally {
    agent.askStore = real;
    agent.stores.clear();
  }
});

test('the store is asked again before a yes, and the version goes with the job to its lane', async () => {
  const real = agent.askStore;
  const ask = (seen) => call('POST', '/api/runs', { app: 'shop', action: 'google-play-production', inputs: { rollout: '25' }, seen: { version: seen } });
  try {
    has(157);
    await call('POST', '/api/apps/shop/stores');
    // Of a moment ago it is good. Of a minute ago somebody can have given another one to the testers.
    has(158);
    age(60);
    asked();
    const late = await ask('2.3.0 (157)');
    assert.deepEqual([late.status, late.body.changed, /has another version now/.test(late.body.error)], [409, true, true], late.body.error);
    const { run: one } = (await ask('2.3.0 (158)')).body;
    assert.equal((await over(one.id)).status, 'ok');
    assert.deepEqual(asked().settings.goes, { version: '2.3.0', build: 158 }, 'the lane looks at it again');

    // When nobody can ask, that is what is said, and whoever says yes to that takes the newest one.
    has(null);
    age(60);
    const blind = await ask('2.3.0 (158)');
    assert.deepEqual([blind.status, blind.body.changed, /can't be asked now/.test(blind.body.error)], [409, true, true], blind.body.error);
    const { run: other } = (await ask('')).body;
    assert.equal((await over(other.id)).status, 'ok');
    assert.equal(asked().settings.goes, null);

    // And when it is known again, it is looked at before the yes.
    has(159);
    age(60);
    assert.match((await ask('')).body.error, /Now it is known/);
  } finally {
    agent.askStore = real;
    agent.stores.clear();
  }
});

test('what is asked for in a terminal finds out by itself which version it is, for whoever has to say yes', async () => {
  const real = agent.askStore;
  const state = async () => (await call('GET', '/api/state')).body;
  try {
    has(160);
    panel.store.setSetting('stores:shop', 'null');
    const { answer: waiting } = await cli('run', 'shop', 'google-play-production', '--rollout', '25', '--detach', '--json');
    assert.deepEqual([waiting.status, waiting.asked.goes], ['waiting', null]);
    const app = await until(async () => (await state()).apps.find((one) => one.id === 'shop' && one.stores.android), 'the panel to ask');
    const { seen, moved } = approvalOf(waiting, app);
    assert.deepEqual([seen.version, moved], ['2.3.0 (160)', []]);
    asked();
    assert.equal((await call('POST', `/api/runs/${waiting.id}/approve`, { seen })).status, 200);
    await over(waiting.id);
    assert.deepEqual(asked().settings.goes, { version: '2.3.0', build: 160 });

    // What it was when it was asked for is said too, once it is another one.
    const { answer: next } = await cli('run', 'shop', 'google-play-production', '--rollout', '50', '--detach', '--json');
    has(161);
    await call('POST', '/api/apps/shop/stores');
    const now = approvalOf(next, (await state()).apps.find((one) => one.id === 'shop'));
    assert.deepEqual([now.seen.version, now.moved.map(written)], ['2.3.0 (161)', ['The version was 2.3.0 (160).']]);
    await cli('cancel', next.id);
  } finally {
    agent.askStore = real;
    agent.stores.clear();
  }
});

test('what got another version while it waited in the queue goes back to wait for a yes, instead of failing', async () => {
  const real = agent.askStore;
  const state = async () => (await call('GET', '/api/state')).body;
  try {
    has(162);
    await call('POST', '/api/apps/shop/stores');
    asked();
    // Something else is in that store, and the yes comes while it is there.
    write(path.join(box, 'hold'), '');
    const { run: first } = (await call('POST', '/api/runs', { app: 'shop', action: 'google-play-status' })).body;
    await until(asked, 'the first one to get to its lane');
    const { answer: waiting } = await cli('run', 'shop', 'google-play-production', '--rollout', '25', '--detach', '--json');
    const { body } = await call('POST', `/api/runs/${waiting.id}/approve`, { seen: { version: '2.3.0 (162)' } });
    assert.deepEqual([body.run?.status, body.run?.asked.agreed.goes], ['queued', { version: '2.3.0', build: 162 }], body.error);
    has(163);
    fs.rmSync(path.join(box, 'hold'));
    await over(first.id);
    const back = await until(async () => (await state()).active.find((one) => one.id === waiting.id && one.status === 'waiting'), 'it to come back');
    assert.equal(asked(), null, 'its lane never started');
    assert.deepEqual([back.asked.goes, back.asked.agreed, back.command, /nothing was done/.test(back.note)], [{ version: '2.3.0', build: 162 }, undefined, null, true], back.note);
    // And whoever has to say yes again has the new one in front.
    const now = await until(async () => {
      const one = approvalOf(back, (await state()).apps.find(({ id }) => id === 'shop'));
      return one.seen.version === '2.3.0 (163)' && one;
    }, 'the panel to ask');
    assert.deepEqual(now.moved.map(written), ['The version was 2.3.0 (162).']);
    assert.equal((await call('POST', `/api/runs/${waiting.id}/approve`, { seen: now.seen })).status, 200);
    assert.equal((await over(waiting.id)).status, 'ok');
    assert.deepEqual(asked().settings.goes, { version: '2.3.0', build: 163 });
  } finally {
    fs.rmSync(path.join(box, 'hold'), { force: true });
    agent.askStore = real;
    agent.stores.clear();
  }
});

test('an app that goes out alone takes the version that its store has at that moment, or none', async () => {
  const real = agent.askStore;
  const alone = async (autoApprove) => assert.equal((await call('PATCH', '/api/apps/shop', { autoApprove })).status, 200);
  try {
    await alone(true);
    has(170);
    await call('POST', '/api/apps/shop/stores');
    // What the panel knows is of a minute ago, and there is nobody to look at it before it goes.
    has(171);
    age(60);
    asked();
    const { code, answer } = await cli('run', 'shop', 'google-play-production', '--rollout', '10', '--json');
    assert.deepEqual([code, answer.status, asked()?.settings.goes], [0, 'ok', { version: '2.3.0', build: 171 }]);
    // To stop something nobody waits either.
    assert.deepEqual([(await cli('run', 'shop', 'google-play-rollout', '--to', 'halt', '--json')).code, asked()?.rest], [0, ['to:halt']]);

    // Another one gets to the testers while it is in the queue.
    write(path.join(box, 'hold'), '');
    const { run: first } = (await call('POST', '/api/runs', { app: 'shop', action: 'google-play-status' })).body;
    await until(asked, 'the first one to get to its lane');
    const { answer: queued } = await cli('run', 'shop', 'google-play-production', '--rollout', '25', '--detach', '--json');
    assert.deepEqual([queued.status, queued.asked.auto], ['queued', true]);
    has(172);
    fs.rmSync(path.join(box, 'hold'));
    await over(first.id);
    const end = await over(queued.id);
    assert.deepEqual([end.status, asked()], ['failed', null], 'nothing goes out, and nothing stays waiting for somebody who said that they would not come');
    assert.match(end.error, /changed after it was asked/);
  } finally {
    fs.rmSync(path.join(box, 'hold'), { force: true });
    agent.askStore = real;
    agent.stores.clear();
    await alone(false);
  }
});

test('a version that moves on leaves the last number that the Mac knows as it was', async () => {
  const numbers = () => ['android', 'ios'].map((platform) => agent.last('shop')[platform]);
  assert.deepEqual(numbers(), [57, 61]);
  await run('app-store-review', { notes: 'Cami\u0301na' });
  assert.deepEqual(asked().rest.at(-1), 'notes:Cam\u00edna', 'the App Store asks for each accent in its letter');
  assert.deepEqual([numbers(), agent.last('shop').server, agent.last('shop').summary], [[57, 61], undefined, undefined], 'what a lane says is not a number');
  await call('PATCH', '/api/apps/shop', { setup: { signing: path.join(box, 'play.json') } });
  const built = await run('google-play');
  assert.deepEqual([built.status, numbers(), agent.last('shop').summary], ['ok', [58, 61], undefined], built.error);
});

test('the iPhones that this Mac knows are there to choose one, and which one it was is not in the command', async () => {
  // In a machine without Xcode nothing has that list, and nobody is asked for it.
  agent.toolbox.known.xcodes = [];
  assert.deepEqual((await call('GET', '/api/devices')).body, { xcode: false, devices: [] });
  assert.match((await cli('iphones')).out, /Only Xcode knows which iPhones there are[\s\S]*UDID: The number that only that iPhone has/);
  agent.toolbox.known.xcodes = [{ developer: path.join(box, 'Xcode'), version: '27.1', selected: true }];
  const known = { xcode: true, devices: [{ name: 'Ana’s iPhone', model: 'iPhone 17 Pro', udid: UDID, connected: true }] };
  assert.deepEqual((await call('GET', '/api/devices')).body, known);
  assert.deepEqual((await cli('iphones', '--json')).answer, known);
  assert.match((await cli('iphones')).out, new RegExp(`Ana’s iPhone {2}iPhone 17 Pro {2}${UDID} {2}connected now\\n\\nTo register one: fastlane-gui run <app> apple-device`));
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/devices`)).status, 401, 'only for who is signed in');

  asked();
  const done = await run('apple-device', { name: 'Ana’s iPhone', udid: ` ${UDID} ` });
  const said = asked();
  assert.deepEqual([done.status, said.settings.device, said.rest], ['ok', { name: 'Ana’s iPhone', udid: UDID }, []]);
  assert.doesNotMatch(done.command + said.argv.join(' '), new RegExp(UDID));
});
