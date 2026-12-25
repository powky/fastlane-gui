// Before something runs: what stops it, what it starts with, what it says that is about to happen, and what a person has
// in front to say yes to what reaches everyone. The whole thing: a panel, an agent and the command.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { Agent } from '../agent/main.mjs';
import { PLACES } from '../agent/tools.mjs';
import { createPanel } from '../server/panel.mjs';
import { sha256 } from '../server/store.mjs';
import { checkDefinition, inputsFor } from '../shared/definition.mjs';
import { aheadOf, approvalOf, factsBefore, firstOf, lookAgain, movedOf, sentenceOf, stampOf } from '../shared/going.mjs';
import { setLanguage, written } from '../shared/i18n.mjs';
import { installOf, lacksOf, reasonOf } from '../shared/lacks.mjs';
import { writtenElsewhere } from '../shared/notes.mjs';
import { PRESETS } from '../shared/phases.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { talksTo } from '../shared/stores.mjs';
import { failureOf, MOVED } from '../shared/troubles.mjs';
import { programsIn } from './programs.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-question-')));
const base = path.join(box, 'mac');
const trail = path.join(box, 'dev/trail');
const orchard = path.join(box, 'dev/orchard');
const programs = path.join(box, 'programs');
let panel, server, socket, port, agent;
/** Two devices of the same person. */
let computer, phone;

const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode });
};
const git = (folder, ...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (message) => {
  fs.appendFileSync(path.join(trail, 'work.txt'), `${message}\n`);
  git(trail, 'add', 'work.txt');
  git(trail, 'commit', '-q', '-m', message);
  return git(trail, 'rev-parse', '--short', 'HEAD');
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 20_000) {
  for (const ends = Date.now() + ms; Date.now() < ends; await wait(40)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`time ran out waiting for: ${what}`);
}
async function call(method, route, json, token = computer) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json && JSON.stringify(json) });
  return { status: response.status, body: await response.json() };
}
const ask = (app, action, inputs, token) => call('POST', '/api/runs', { app, action, ...(inputs ? { inputs } : {}) }, token);
const finished = (id) => until(async () => {
  const { run } = (await call('GET', `/api/runs/${id}`)).body;
  return !['waiting', 'queued', 'running'].includes(run.status) && run;
}, `${id} to end`);
const appNow = async (id, token) => (await call('GET', '/api/state', undefined, token)).body.apps.find((one) => one.id === id);
const actionNow = async (id, action, token) => (await appNow(id, token)).actions.find((one) => one.id === action);
const inputOf = (action, id) => action.inputs.find((one) => one.id === id);

const ENV = { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1' };
const PROGRAM = [process.execPath, path.join(ROOT, 'bin/fastlane-gui')];
const cli = (...args) => new Promise((resolve) => execFile(PROGRAM[0], [PROGRAM[1], ...args], { env: ENV }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr, ...(args.includes('--json') ? { answer: JSON.parse(stdout) } : {}) })));
const HAS_TERMINAL = process.platform === 'linux' && spawnSync('script', ['--version']).status === 0;
/** The command with a person at the keyboard, who writes each answer when its question shows up. */
const atTerminal = (args, answers) =>
  new Promise((resolve) => {
    const child = spawn('script', ['-qec', [...PROGRAM, ...args].map((part) => `'${part}'`).join(' '), '/dev/null'], { env: { ...ENV, TERM: 'dumb' } });
    let out = '';
    let seen = 0;
    child.stdout.on('data', async (data) => {
      out += data;
      const asked = out.split('[y/N]').length - 1;
      if (asked <= seen || !answers.length) return;
      seen = asked;
      const next = answers.shift();
      child.stdin.write(`${typeof next === 'function' ? await next() : next}\n`);
    });
    child.on('close', (code) => resolve({ code, out }));
  });

before(async () => {
  write(path.join(trail, 'app.json'), { expo: { name: 'Trail', version: '2.3.0', runtimeVersion: '2.2.0', android: { package: 'com.example.trail' }, ios: { bundleIdentifier: 'com.example.trail' } } });
  write(path.join(trail, 'package.json'), { name: 'trail', dependencies: { expo: '58' } });
  write(path.join(trail, 'eas.json'), { build: { production: { env: { API: 'https://api.example.com' } }, staging: { env: { API: 'https://staging.example.com' } } } });
  write(path.join(trail, '.gitignore'), 'node_modules\n');
  write(path.join(trail, 'slow.sh'), '#!/bin/bash\nwhile [ ! -e go ]; do sleep 0.1; done; rm go\n', 0o755);
  execFileSync('git', ['init', '-q', '-b', 'main', trail]);
  git(trail, 'add', '-A');
  git(trail, 'commit', '-q', '-m', 'feat: trails saved for offline');
  git(trail, 'branch', 'feat/watch');
  write(path.join(orchard, 'pubspec.yaml'), 'name: orchard\nversion: 1.8.1+41\ndependencies:\n  flutter:\n    sdk: flutter\n');
  write(path.join(orchard, 'android/app/build.gradle'), 'android { defaultConfig { applicationId "com.example.orchard" } }');
  write(path.join(box, 'key.properties'), 'storeFile=x\nstorePassword=the-password\nkeyAlias=upload\n');
  write(path.join(box, 'play.json'), { type: 'service_account', client_email: 'robot@example.com' });
  write(path.join(base, 'accounts.json'), { accounts: [{ type: 'google', id: 'play', name: 'Play', key: path.join(box, 'play.json') }] });
  write(path.join(base, 'config.json'), { token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] });
  // Something of it already ran from here: only then is git asked how the folder is.
  write(path.join(base, 'state.json'), { trail: { folder: trail, android: 57, ran: true } });
  const setup = { google: 'play', signing: path.join(box, 'key.properties') };
  write(path.join(base, 'apps/trail.json'), {
    id: 'trail', name: 'Trail', folder: trail, packages: { android: 'com.example.trail' }, setup: { kind: 'expo', ...setup },
    versions: { version: { file: 'app.json', json: 'expo.version' }, runtime: { file: 'app.json', json: 'expo.runtimeVersion' }, android: { last: true } },
    actions: [
      { id: 'google-play', recipe: 'google-play' }, { id: 'android-build', recipe: 'android-build' }, { id: 'google-play-production', recipe: 'google-play-production' }, { id: 'google-play-rollout', recipe: 'google-play-rollout' },
      { id: 'ota', group: 'ota', label: 'OTA to production', platform: 'both', audience: 'everyone', where: 'auto', command: ['true'] },
      { id: 'slow', group: 'build', label: 'Slow', command: ['./slow.sh'] },
      { id: 'invite', group: 'other', label: 'Invite', where: 'mac-light', command: ['echo', '{email}', '{role}'], inputs: [{ id: 'email', type: 'text', label: 'Email', max: 20, required: true }, { id: 'role', type: 'choice', label: 'Role', options: [{ value: 'tester', label: 'Tester' }, { value: 'admin', label: 'Admin' }] }] },
    ],
  });
  write(path.join(base, 'apps/orchard.json'), {
    id: 'orchard', name: 'Orchard', folder: orchard, packages: { android: 'com.example.orchard' }, setup: { kind: 'flutter', ...setup }, versions: { version: { file: 'pubspec.yaml', pattern: '^version:\\s*([\\d.]+)' } },
    actions: [{ id: 'google-play', recipe: 'google-play' }, { id: 'google-play-status', recipe: 'google-play-status' }, { id: 'lane', group: 'release', label: 'Lane', platform: 'android', audience: 'testers', command: ['true'] }],
  });
  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
  panel.store.setToken('mac', sha256(TOKEN));
  server = http.createServer(panel.handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  socket = http.createServer(panel.handle).on('connection', (connection) => (connection.fromSocket = true));
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
  // Only what is in here is on this machine, whatever it really has. An AI that takes as long as somebody lets it.
  PLACES.length = 0;
  const env = programsIn(programs, ['fastlane', 'node', 'npm']);
  write(path.join(programs, 'bin/claude'), `#!/bin/sh\ncase "$*" in *--help*) echo "--tools --strict-mcp-config"; exit;; esac\ncat > /dev/null\nwhile [ ! -e ${box}/write ]; do sleep 0.1; done\nrm ${box}/write\necho "Trails without signal"\n`, 0o755);
  agent = new Agent({ config: { url: `http://127.0.0.1:${port}`, token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] }, base, env: { ...env, HOME: box, PATH: `${path.join(programs, 'bin')}:/usr/bin:/bin` }, confirm: async () => true, log: () => {} });
  agent.live = async () => undefined;
  await agent.start();
  await until(() => agent.connected, 'the agent');
  const enter = async () => (await call('POST', '/api/enter', { code: (await call('POST', '/mac/code', {}, TOKEN)).body.code })).body.token;
  [computer, phone] = [await enter(), await enter()];
  await until(async () => (await appNow('orchard'))?.tools.length, 'the programs');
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

test('what stops an action is what its platform needs, and a lane of the project is only warned', () => {
  const lacks = (missing, action, more = {}) => {
    const { keys, tools, maybe } = lacksOf({ keys: [], tools: Object.entries(missing).map(([id, platform]) => ({ id, label: id, platform, missing: true, installs: true, problem: 'is missing' })), ...more }, { keys: [], group: 'build', platform: null, command: 'true', ...action });
    return [keys, tools, maybe].map((list) => list.map(({ id }) => id).join());
  };
  const recipe = (id) => ({ recipe: id, ...RECIPES[id], command: `fastlane ${RECIPES[id].lane.join(' ')}`, keys: [] });
  const all = { cocoapods: 'ios', java: 'android', node: null, bundler: null };
  assert.deepEqual(lacks(all, recipe('android-build')), ['', 'java,node', ''], 'CocoaPods has nothing to do with Android');
  assert.deepEqual(lacks(all, recipe('ios-simulator')), ['', 'cocoapods,node', '']);
  assert.deepEqual(lacks({ flutter: null }, recipe('google-play')), ['', 'flutter', '']);
  assert.deepEqual(lacks({ flutter: null }, recipe('google-play-status')), ['', '', ''], 'asking a store does not touch the project');
  assert.deepEqual(lacks({ fastlane: null }, recipe('google-play-status')), ['', 'fastlane', '']);
  assert.deepEqual(lacks(all, { platform: 'android', command: 'bundle exec fastlane beta' }), ['', '', 'java,node,bundler']);
  assert.deepEqual(lacks(all, { group: 'release', platform: 'both' }), ['', '', 'cocoapods,java,node']);
  assert.deepEqual(lacks(all, { group: 'ota', platform: 'both' }), ['', '', 'node'], 'an update over the air compiles nothing');
  assert.deepEqual(lacks({ fastlane: null }, { command: 'npm run lint' }), ['', '', '']);
  assert.deepEqual(lacks({ brew: null, flutter: null }, { id: 'install-flutter' }, { system: true }), ['', 'brew', ''], 'what installs programs needs the one that installs them');
  assert.deepEqual(lacks({ brew: null }, { id: 'tidy-up' }, { system: true }), ['', '', '']);
  assert.deepEqual(lacks({ cocoapods: undefined }, recipe('android-build')), ['', '', 'cocoapods'], 'a Mac that was not updated yet does not say of which platform it is');
  assert.deepEqual(lacksOf({ keys: [{ id: 'google', ok: false }, { id: 'apple', ok: false }], tools: [] }, { ...recipe('google-play'), keys: ['google'] }).keys.map(({ id }) => id), ['google']);

  const flutter = { id: 'flutter', label: 'Flutter', problem: 'is missing', installs: true };
  const java = { id: 'java', label: 'Java', problem: 'the project asks for Java 17', installs: true };
  assert.deepEqual([reasonOf([flutter]), reasonOf([java]), reasonOf([flutter, java])], ['Your Mac is missing Flutter', 'Java: the project asks for Java 17', 'Your Mac is missing Flutter, Java']);
  assert.deepEqual([installOf([flutter, java]), installOf([flutter, { ...java, installs: false }])], ['fastlane-gui doctor --fix --only flutter,java', null]);
});

test('without a program that it needs, nothing starts: not from the page, nor from the command, which says how to install it', async () => {
  const flutter = (await appNow('orchard')).tools.find((tool) => tool.id === 'flutter');
  assert.deepEqual([flutter.missing, flutter.platform], [true, null]);
  const { status, body } = await ask('orchard', 'google-play');
  assert.equal(status, 409);
  assert.match(body.error, /Your Mac is missing Flutter/);
  assert.deepEqual(body.missing.map((one) => one.id), ['flutter']);
  const refused = await cli('run', 'orchard', 'google-play');
  assert.equal(refused.code, 1);
  assert.match(refused.out, /missing Flutter\./);
  assert.deepEqual((await cli('run', 'orchard', 'google-play', '--json')).answer.missing, ['flutter']);
  assert.match((await cli('actions', 'orchard')).out, /google-play {2}[\s\S]*! Your [Mm][^\n]*missing Flutter[\s\S]*lane {2}[\s\S]*missing Flutter, and this may need it/);
  assert.deepEqual((await cli('actions', 'orchard', '--json')).answer.map((one) => [one.id, one.missing.tools, one.missing.maybe]), [['google-play', ['flutter'], []], ['google-play-status', [], []], ['lane', [], ['flutter']]]);

  // A lane may not need it at all.
  const lane = await cli('run', 'orchard', 'lane', '--json');
  assert.deepEqual([lane.code, lane.answer.status, lane.answer.asked.missing], [0, 'ok', ['flutter']], lane.out);
  assert.match((await cli('run', 'orchard', 'lane')).out, /! Your [Mm][^\n]*missing Flutter, and this may need it/);
});

test('one that somebody installs by hand counts at once, and one that goes missing in the queue stops it there', async () => {
  const flutter = path.join(programs, 'bin/flutter');
  write(flutter, '#!/bin/sh\necho 9.9.9\n', 0o755);
  // Something else is going, so it waits its turn.
  const slow = (await ask('trail', 'slow')).body.run;
  const { status, body } = await ask('orchard', 'google-play');
  assert.equal(status, 200, body.error);
  assert.equal(body.run.status, 'queued');
  fs.rmSync(flutter);
  assert.equal(agent.toolbox.changed, true);
  await agent.look();
  assert.equal(agent.toolbox.changed, false);
  write(path.join(trail, 'go'), '');
  assert.equal((await finished(slow.id)).status, 'ok');
  const run = await finished(body.run.id);
  assert.deepEqual([run.status, run.error, run.startedAt], ['failed', 'Your Mac is missing Flutter', null], 'it never got to the Mac');
});

test('and the Mac looks at it too, whatever the panel says', async () => {
  const id = '20261224000000-abcd';
  panel.store.addRun({ id, app: 'orchard', action: 'google-play', label: 'x', group: 'release', platform: 'android', audience: 'testers', place: 'mac', inputs: { track: 'internal', notes: '' }, status: 'running', requestedBy: 'web', requestedAt: Date.now(), bumps: [] });
  await agent.launch({ id, app: 'orchard', action: 'google-play', inputs: { track: 'internal', notes: '' } });
  assert.deepEqual([panel.store.run(id).status, panel.store.run(id).error], ['failed', 'Your Mac is missing Flutter']);
});

test('the profile is chosen the first time, and «none» is one of the answers', async () => {
  const profile = inputOf(await actionNow('trail', 'google-play'), 'profile');
  assert.deepEqual([profile.default, profile.open, profile.options.map((one) => one.value)], [null, true, ['production', 'staging', '']]);
  assert.match(profile.options.at(-1).help, /without any of those variables/);
  const { status, body } = await ask('trail', 'google-play');
  assert.deepEqual([status, body.input, body.error], [400, 'profile', 'Profile: choose one of production, staging, none']);

  const command = await cli('run', 'trail', 'google-play');
  assert.equal(command.code, 2);
  assert.match(command.out, /Profile: choose one of production, staging, none\n {2}--profile production\n {2}--profile staging\n {2}--profile none {2}It is built without any of those variables\./);
  const { answer } = await cli('run', 'trail', 'google-play', '--json');
  assert.deepEqual([answer.code, answer.input, answer.options.map((one) => one.value)], [2, 'profile', ['production', 'staging', 'none']]);
  assert.match((await cli('actions', 'trail')).out, /--profile production\|staging\|none \(say one: nobody has chosen it yet\)/);

  // Of a job from before, «without a profile» was only what nobody had changed.
  panel.store.addRun({ id: '20260101000000-aaaa', app: 'trail', action: 'android-build', label: 'x', group: 'build', platform: 'android', audience: null, place: 'mac', inputs: { profile: '', format: 'aab' }, status: 'ok', requestedBy: 'web', requestedAt: 1, bumps: [] });
  const build = await actionNow('trail', 'android-build');
  assert.deepEqual([inputOf(build, 'profile').default, inputOf(build, 'format').default, inputOf(build, 'format').usual], [null, 'aab', 'apk']);
  const none = await cli('run', 'trail', 'android-build', '--profile', 'none', '--json');
  assert.deepEqual([none.code, none.answer.inputs.profile], [0, ''], none.out);
  assert.equal(inputOf(await actionNow('trail', 'android-build'), 'profile').default, '', 'this time somebody did choose it');
});

test('the variant that goes out is chosen the first time, and what nobody gets can be of the first one', async () => {
  const options = { flavors: ['staging', 'production'], schemes: ['Shop Dev', 'Shop'] };
  const starts = (recipe, id, setup = {}, last = {}) => {
    const input = inputsFor({ setup }, { recipe, inputs: [] }, options, last).find((one) => one.id === id);
    return [input.default, input.open];
  };
  assert.deepEqual([starts('google-play', 'flavor'), starts('testflight', 'scheme')], [[null, true], [null, true]]);
  assert.deepEqual([starts('android-build', 'flavor'), starts('ios-build', 'scheme')], [['staging', true], ['Shop Dev', true]], 'and it says that nobody chose it');
  assert.deepEqual([starts('google-play', 'flavor', { flavor: 'production' }), starts('google-play', 'flavor', {}, { flavor: 'production' }), starts('google-play', 'flavor', { flavor: 'gone' })], [['production', false], ['production', false], [null, true]]);

  // The whole way, with a project that has two of them.
  const kiosk = path.join(box, 'dev/kiosk');
  write(path.join(kiosk, 'settings.gradle'), 'include ":app"');
  write(path.join(kiosk, 'app/build.gradle'), 'plugins { id "com.android.application" }\nandroid {\n defaultConfig { applicationId "com.example.kiosk"\n versionName "1.0.0" }\n flavorDimensions "where"\n productFlavors {\n  staging { dimension "where"\n applicationIdSuffix ".staging" }\n  production { dimension "where" }\n }\n}');
  write(path.join(programs, 'bin/java'), '#!/bin/sh\necho \'openjdk version "17.0.1"\' >&2\n', 0o755);
  agent.apps.save({ id: 'kiosk', name: 'Kiosk', folder: kiosk, packages: { android: 'com.example.kiosk', ios: null }, setup: { kind: 'android', google: 'play', signing: path.join(box, 'key.properties') }, versions: {}, links: [], keys: [], actions: [{ id: 'google-play', recipe: 'google-play' }] });
  await agent.look();
  const flavor = await until(async () => inputOf((await appNow('kiosk'))?.actions[0] ?? { inputs: [] }, 'flavor'), 'its flavors');
  assert.deepEqual([flavor.default, flavor.open], [null, true]);
  const { code, answer } = await cli('run', 'kiosk', 'google-play', '--json');
  assert.deepEqual([code, answer.input, answer.options?.map((one) => one.value)], [2, 'flavor', ['staging', 'production']], JSON.stringify(answer));
  assert.match((await cli('run', 'kiosk', 'google-play')).out, /Flavor: choose one of staging, production\n {2}--flavor staging\n {2}--flavor production/);
});

test('the last answers are the ones of the panel: the phone, the computer and the command start from them', async () => {
  const first = await ask('trail', 'google-play', { profile: 'production', track: 'alpha', branch: 'refs/heads/feat/watch' }, phone);
  assert.equal(first.status, 200, first.body.error);
  assert.equal(first.body.run.asked.git.branch, 'feat/watch');
  await finished(first.body.run.id);
  const action = await actionNow('trail', 'google-play', computer);
  assert.deepEqual(['profile', 'track', 'branch'].map((id) => inputOf(action, id).default), ['production', 'alpha', ''], 'but the code always starts at the folder');
  const { answer } = await cli('run', 'trail', 'google-play', '--json');
  assert.deepEqual([answer.inputs.profile, answer.inputs.track, answer.inputs.branch], ['production', 'alpha', '']);
  assert.match((await cli('actions', 'trail')).out, /--track internal\|alpha \(the last time, alpha\)/);
  await ask('trail', 'google-play', { track: 'internal' }, computer).then(({ body }) => finished(body.run.id));
  assert.equal(inputOf(await actionNow('trail', 'google-play', phone), 'track').default, 'internal');
});

test('nobody publishes with half a text: while it is written, every device knows, and the command is told', async () => {
  const collecting = call('POST', '/api/apps/trail/notes/write', { platform: 'android' });
  const going = await until(async () => (await appNow('trail', phone)).writing[0], 'the other device to know');
  assert.deepEqual(going, { platform: 'android', version: '2.3.0', branch: null, how: 'ai' });
  const silent = await ask('trail', 'google-play', {}, TOKEN);
  assert.deepEqual([silent.status, silent.body.writing], [409, true]);
  const told = await cli('run', 'trail', 'google-play');
  assert.equal(told.code, 1);
  assert.match(told.out, /being written now\. Wait and read it with: fastlane-gui notes trail\. To publish without it, add --notes ""/);
  assert.equal((await cli('run', 'trail', 'google-play', '--json')).answer.writing, true);
  assert.match((await cli('notes', 'trail', '--platform', 'android')).out, /It is being written again now/);
  assert.equal((await cli('notes', 'trail', '--platform', 'android', '--json')).answer.notes.android.writing, true);
  // Of another store, or of another version, it says nothing.
  assert.equal((await ask('trail', 'android-build', {})).status, 200);
  await cli('follow', 'last', '--for', '30');
  // Saying that it goes without it is one of the two ways.
  const without = await cli('run', 'trail', 'google-play', '--notes', '', '--json');
  assert.deepEqual([without.code, without.answer.inputs.notes], [0, ''], without.out);
  assert.match((await cli('run', 'trail', 'google-play', '--notes', '')).out, /2\.3\.0 \(58\) goes out, from main as it is now, to internal testing on Google Play\.\nWhat's new: None: it goes out without a text/);

  write(path.join(box, 'write'), '');
  assert.equal((await collecting).body.note.text, 'Trails without signal');
  const now = await appNow('trail', phone);
  assert.deepEqual([now.writing, now.notes.android.text, now.notes.android.since.branch], [[], 'Trails without signal', 'main']);
  assert.equal((await cli('run', 'trail', 'google-play', '--json')).answer.inputs.notes, 'Trails without signal');
  // One that fails lets go too.
  agent.env.PATH = '/usr/bin:/bin';
  assert.equal((await call('POST', '/api/apps/trail/notes/write', { platform: 'android' })).status, 422);
  assert.deepEqual((await appNow('trail')).writing, []);
});

test('another branch of the same version says that its text was written from this one', async () => {
  const { out } = await cli('run', 'trail', 'google-play', '--branch', 'feat/watch');
  assert.match(out, /It was written from main, and what goes out is feat\/watch\. Both are 2\.3\.0/);
  assert.match(out, /2\.3\.0 \(\d+\) goes out, from the branch feat\/watch, to internal testing/);
  const note = { text: 'x', since: { branch: 'main' } };
  assert.equal(writtenElsewhere(note, { here: 'main', version: '2.3.0' }), null);
  assert.match(written(writtenElsewhere({ text: 'x', since: null }, { here: 'next', version: '2.3.0', shared: true })), /^next is also 2\.3\.0/);
  assert.equal(writtenElsewhere({ text: 'x' }, { here: 'next', version: '2.4.0' }), null, 'one of a version of its own');
});

test('a mistake is said of the input that has it, wherever it is asked from', async () => {
  const wrong = async (inputs) => {
    const { status, body } = await ask('trail', 'invite', inputs);
    return [status, body.input, body.error];
  };
  assert.deepEqual(await wrong({}), [400, 'email', 'Email: is missing']);
  assert.deepEqual(await wrong({ email: '   ' }), [400, 'email', 'Email: is missing']);
  assert.deepEqual(await wrong({ email: 'x'.repeat(21) }), [400, 'email', 'Email: is longer than 20 characters']);
  assert.deepEqual(await wrong({ email: 'a\u0007b' }), [400, 'email', 'Email: has control characters']);
  assert.deepEqual(await wrong({ email: 'a@b.c', role: 'king' }), [400, 'role', 'Role: choose one of tester, admin']);
  assert.deepEqual((await wrong({ email: 'a@b.c', constructor: 'x' })).slice(0, 2), [400, 'constructor']);
  assert.deepEqual((await cli('run', 'trail', 'invite', '--json')).answer, { error: 'Email: is missing', code: 2, input: 'email' });
  assert.equal((await ask('trail', 'google-play', { branch: 'nope' })).body.input, 'branch');
});

test('what waits for a yes keeps what was known when it was asked, and says when it is no longer so', async () => {
  const start = git(trail, 'rev-parse', '--short', 'HEAD');
  write(path.join(trail, 'half done.txt'), 'x');
  write(path.join(trail, 'app.json'), fs.readFileSync(path.join(trail, 'app.json'), 'utf8').replace('"name": "Trail"', '"name": "Trails"'));
  // Right after the last change: what counts is how it is now, and not what the Mac said a minute ago.
  const { run } = (await ask('trail', 'ota', {}, TOKEN)).body;
  assert.equal(run.status, 'waiting');
  assert.deepEqual([run.asked.versions.version, run.asked.versions.runtime, run.asked.git.branch, run.asked.git.commit, run.asked.git.subject, run.asked.git.changes, run.asked.git.files], ['2.3.0', '2.2.0', 'main', git(trail, 'rev-parse', 'HEAD'), 'feat: trails saved for offline', 2, ['app.json', 'half done.txt']]);

  const lines = ({ facts }) => facts.flatMap((one) => one.lines.map(written));
  const now = async () => approvalOf((await call('GET', `/api/runs/${run.id}`)).body.run, await appNow('trail'));
  assert.deepEqual(lines(await now()), ['An update over the air (OTA) changes what the app shows, without going through the stores.', '2.3.0', 'It only gets to the apps that were built with its same native part, which is runtime 2.2.0.', `main · ${start}`, 'feat: trails saved for offline', '2 uncommitted changes go out too', 'app.json, half done.txt']);
  assert.deepEqual((await now()).moved, []);

  // Somebody goes on working in that folder.
  write(path.join(trail, 'half done.txt'), 'x and more');
  await agent.sync();
  assert.deepEqual((await now()).moved.map(written), ['What is not committed was touched after that.']);
  const last = commit('fix: blank map');
  const early = await call('POST', `/api/runs/${run.id}/approve`, {});
  assert.deepEqual([early.status, early.body.changed], [409, true], 'the yes was to something else');
  assert.match(early.body.error, /It is no longer the code that you had in front/);
  assert.deepEqual((await now()).moved.map(written), [`The code was ${start} feat: trails saved for offline.`, 'What is not committed was touched after that.']);
  assert.ok(lines(await now()).includes(`main · ${last}`), 'what goes out is how it is now');
  const moved = (await call('GET', `/api/runs/${run.id}/moved`)).body;
  assert.deepEqual([moved.came.map((one) => one.subject), moved.gone, moved.total], [['fix: blank map'], [], { came: 1, gone: 0 }]);
  git(trail, 'checkout', '-q', 'feat/watch');
  await agent.sync();
  assert.equal((await now()).moved.map(written)[0], 'Your folder was on main.');
  git(trail, 'checkout', '-q', 'main');
  await agent.sync();

  // Whoever can't say yes can still tell the person what it is about.
  const { code, answer } = await cli('approve', run.id, '--json');
  assert.deepEqual([code, answer.run, answer.facts.map((one) => one.id)], [3, run.id, ['what', 'version', 'code', 'loose']]);
  assert.match(answer.moved[0], /^The code was /);
  assert.equal((await call('POST', `/api/runs/${run.id}/approve`, {})).status, 200, 'now they have seen it');
  const done = await finished(run.id);
  assert.deepEqual([done.status, done.git.commit.startsWith(last), done.asked.git.commit.startsWith(start)], ['ok', true, true]);
});

test('from the page, the button of what reaches everyone is also to what was in front', async () => {
  await agent.sync();
  commit('fix: one more');
  const early = await ask('trail', 'ota');
  assert.deepEqual([early.status, early.body.changed], [409, true]);
  const again = await ask('trail', 'ota');
  assert.equal(again.body.run.status, 'queued');
  await finished(again.body.run.id);
  // With the Mac offline there is nobody to ask: it is what it said last.
  const { online } = panel.agent;
  panel.agent.online = false;
  assert.equal((await ask('trail', 'ota', {}, TOKEN)).body.run.status, 'waiting');
  panel.agent.online = online;
});

test('a yes is to the code that was in front of whoever gives it, whatever the panel knows by then', async () => {
  await agent.sync();
  const run = panel.store.active().find((one) => one.status === 'waiting');
  const approve = (seen) => call('POST', `/api/runs/${run.id}/approve`, { seen }, phone);
  const inFront = async () => approvalOf(run, await appNow('trail', phone)).seen;
  const asleep = await inFront();
  commit('fix: with the phone asleep');
  await agent.sync();
  const early = await approve(asleep);
  assert.deepEqual([early.status, early.body.changed], [409, true], 'its page still showed the one of before');
  const { status, body } = await call('POST', '/api/runs', { app: 'trail', action: 'ota', seen: asleep });
  assert.deepEqual([status, body.changed], [409, true], 'and so does a question that was left open');
  // The same files again: with one that changes all the time, nobody could ever say yes.
  const awake = await inFront();
  write(path.join(trail, 'half done.txt'), 'x and much more');
  assert.equal((await approve(awake)).status, 200);
  await finished(run.id);
  assert.equal((await ask('trail', 'ota', {}, TOKEN)).body.run.status, 'waiting', 'for the next one');
});

test('what takes no code does not depend on the folder, and nobody says yes to what lost its key', async () => {
  const { run } = (await ask('trail', 'google-play-production', { rollout: '25', notes: 'Trails without signal' }, TOKEN)).body;
  assert.deepEqual([run.status, run.asked.git], ['waiting', null]);
  const { facts, moved, seen } = approvalOf(run, await appNow('trail'));
  const said = Object.fromEntries(facts.map((one) => [one.id, String(one.lines.map(written))]));
  // Which version it is goes before what is new in it, which can be long.
  assert.deepEqual([Object.keys(said), moved, seen], [['what', 'store-0', 'notes'], [], { code: '', runs: 'fastlane android google_play_production', version: '' }]);
  assert.equal(said.what, 'The newest version in internal testing goes out on Google Play for 25% of the people who have the app, once Google reviews it: usually in hours, sometimes in days.');
  assert.match(said['store-0'], /^(Asking the store which one it is now|It isn't known)/, 'the version of the folder is not the one that goes out');
  assert.equal(said.notes, 'Trails without signal');
  commit('fix: something else');
  const key = path.join(box, 'play.json');
  fs.renameSync(key, `${key}.away`);
  const early = await call('POST', `/api/runs/${run.id}/approve`, { seen });
  assert.equal(early.status, 409);
  assert.match(early.body.error, /“Google Play” is missing/);
  fs.renameSync(`${key}.away`, key);
  // What is in front is a version of the store, and here nobody can ask for it: a yes to one that isn't there doesn't count.
  const other = await call('POST', `/api/runs/${run.id}/approve`, { seen: { ...seen, version: '2.3.0 (57)' } });
  assert.deepEqual([other.status, other.body.changed, /isn't known which version/.test(other.body.error)], [409, true, true]);
  assert.equal((await call('POST', `/api/runs/${run.id}/approve`, { seen })).status, 200, 'the commit that came after it is nothing to it');
  await finished(run.id);

  // The next one doesn't start from there: how many people get it is decided each time.
  assert.equal(inputOf(await actionNow('trail', 'google-play-production'), 'rollout').default, '10');
  const stop = (await ask('trail', 'google-play-rollout', { to: 'halt' }, TOKEN)).body.run;
  assert.equal(inputOf(await actionNow('trail', 'google-play-rollout'), 'to').default, '50');
  await call('POST', `/api/runs/${stop.id}/cancel`, {});
});

test('what goes first on the Mac is said: until then the folder can change', () => {
  const active = [{ id: 'a', app: 'trail', label: 'Slow', place: 'mac', status: 'running' }, { id: 'b', app: 'trail', label: 'Later', place: 'mac', status: 'waiting' }];
  const said = (one) => {
    const ahead = aheadOf(one, active, () => 'Trail');
    return ahead && written(ahead);
  };
  assert.equal(said({ place: 'mac', takes: true }), '“Slow” in Trail goes first. This starts when it ends, with your folder as it is then.');
  assert.equal(said({ place: 'mac', takes: false }), '“Slow” in Trail goes first. This starts when it ends.');
  assert.deepEqual([said({ place: 'mac-light', takes: true }), said({ id: 'a', place: 'mac', takes: true })], [null, null]);
});

test('and so is what goes first in a store, whatever it does there', () => {
  // A build for the testers, that is going, and one that nobody has allowed yet.
  const [play, connect, other] = ['android com.example.trail', 'ios com.example.trail', 'android com.example.orchard'];
  const active = [{ id: 'a', app: 'trail', label: 'Closed testing', place: 'mac', status: 'running', asked: { stores: [play] } }, { id: 'b', app: 'trail', label: 'Later', place: 'mac-light', status: 'waiting', asked: { stores: [connect] } }];
  const first = (stores, id = null) => firstOf({ id, place: 'mac-light', stores }, active)?.id ?? null;
  assert.deepEqual([first([play]), first([play, connect]), first([connect]), first([other]), first([]), first(undefined), first([play], 'a')], ['a', 'a', null, null, null, null, null]);
  // One that is still in the queue goes first only if it was there before.
  const [mine, queued] = [{ id: 'm', app: 'trail', place: 'mac-light', status: 'waiting', asked: { stores: [play] } }, { ...active[0], status: 'queued' }];
  const before = (list, id = 'm') => firstOf({ id, place: 'mac-light', stores: [play] }, list)?.id ?? null;
  assert.deepEqual([before([queued, mine]), before([mine, queued]), before([queued], null)], ['a', null, 'a']);
  assert.equal(written(aheadOf({ place: 'mac-light', stores: [play], takes: false }, active, () => 'Trail')), '“Closed testing” in Trail goes first. This starts when it ends.');
  // The same app can be twice in the panel, from two folders. Without the ready-made one, a lane that publishes can be for both stores.
  const talks = (action, app = { id: 'trail', packages: { android: 'com.example.trail', ios: 'com.example.trail' } }) => talksTo(app, action);
  for (const recipe of ['google-play', 'google-play-listing', 'google-play-status', 'google-play-rollout']) assert.deepEqual(talks({ recipe }), [play], recipe);
  for (const recipe of ['testflight', 'app-store-release', 'app-store-listing']) assert.deepEqual(talks({ recipe }), [connect], recipe);
  for (const action of [{ recipe: 'android-build' }, { recipe: 'ios-build' }, { recipe: 'apple-device' }, { group: 'checks' }]) assert.deepEqual(talks(action), [], JSON.stringify(action));
  assert.deepEqual([talks({ group: 'release' }), talks({ group: 'release', platform: 'ios' }), talks({ group: 'release', platform: 'both' }, { id: 'x', packages: {} })], [[play, connect], [connect], ['android x', 'ios x']]);
});

test('at the terminal a person reads the same before saying yes, and reads it again if it changes meanwhile', { skip: !HAS_TERMINAL && 'there is no terminal here' }, async () => {
  const waiting = panel.store.active().find((one) => one.status === 'waiting');
  const said = await atTerminal(['approve', waiting.id], [() => (commit('feat: the last one'), 'y'), 'y']);
  assert.equal(said.code, 0, said.out);
  assert.match(said.out, /Trail: OTA to production[\s\S]*Version +2\.3\.0[\s\S]*Code +main · [0-9a-f]{7}[\s\S]*Not committed +2 uncommitted changes go out too[\s\S]*This reaches everyone\. Publish it\?/);
  assert.match(said.out, /It is no longer the code that you had in front[\s\S]*It is no longer as it was when it was asked[\s\S]*\+ [0-9a-f]{7} {2}feat: the last one[\s\S]*Publish it\?/);
});

test('a yes is to what was asked for, and not to another thing that took its name', async () => {
  const cancel = async () => Promise.all(panel.store.active().map((one) => call('POST', `/api/runs/${one.id}/cancel`, {})));
  const swap = async (command) => {
    const app = agent.apps.get('trail');
    agent.apps.save({ ...app, actions: app.actions.map((one) => (one.id === 'ota' ? { ...one, command } : one)) });
    await agent.sync();
  };
  await cancel();
  const inFront = async (run) => approvalOf(run, await appNow('trail')).seen;
  const { run } = (await ask('trail', 'ota', {}, TOKEN)).body;
  const seen = await inFront(run);
  await swap(['echo', 'something else']);
  const early = await call('POST', `/api/runs/${run.id}/approve`, { seen });
  assert.deepEqual([early.status, early.body.error], [409, 'What it runs was changed after it was asked. Ask for it again']);
  assert.equal((await call('POST', `/api/runs/${run.id}/approve`, { seen: await inFront(run) })).status, 409, 'nor with the new one in front, which nobody asked for');
  const page = await call('POST', '/api/runs', { app: 'trail', action: 'ota', seen });
  assert.deepEqual([page.status, page.body], [409, { error: 'What it runs was changed. Look at what goes out now before you say yes', changed: true }], 'and the button of a question that was left open is not for it either');
  await cancel();

  // In the queue, with a yes, it doesn't go out either.
  agent.claim = async () => {};
  await swap(['true']);
  const queued = (await call('POST', '/api/runs', { app: 'trail', action: 'ota', seen: await inFront(run) })).body.run;
  assert.equal(queued.status, 'queued');
  await swap(['echo', 'something else']);
  delete agent.claim;
  await agent.claim();
  const done = await finished(queued.id);
  assert.deepEqual([done.status, done.error, done.command], ['failed', 'What it runs was changed after it was asked. Ask for it again', null]);
  await swap(['true']);
});

test('what was asked for testers waits for a yes when it turns out to reach everyone', async () => {
  const reaches = (audience) => {
    const app = agent.apps.get('trail');
    agent.apps.save({ ...app, actions: app.actions.map((one) => (one.id === 'ota' ? { ...one, audience } : one)) });
  };
  const now = async (id) => (await call('GET', `/api/runs/${id}`)).body.run;
  const given = [];
  agent.launch = (run) => (given.push(run.id), Agent.prototype.launch.call(agent, run));
  // It is said before its turn comes: the panel knows it, or only the Mac does.
  for (const known of [true, false]) {
    reaches('testers');
    await agent.sync();
    agent.claim = async () => {};
    const { run } = (await ask('trail', 'ota', {}, TOKEN)).body;
    assert.equal(run.status, 'queued', 'for testers it needs nobody');
    reaches('everyone');
    if (known) await agent.sync();
    delete agent.claim;
    await agent.claim();
    const back = await now(run.id);
    assert.equal(given.includes(run.id), !known, 'when the panel knows it, it does not even get to the Mac');
    assert.deepEqual([back.status, back.audience, back.startedAt, back.note], ['waiting', 'everyone', null, 'Since it was asked, somebody said that it reaches everyone: now it needs a yes.']);
    const said = await cli('approve', run.id, '--json');
    assert.deepEqual([said.code, said.answer.note], [3, back.note]);
    assert.equal((await call('POST', `/api/runs/${run.id}/approve`, { seen: approvalOf(back, await appNow('trail')).seen })).status, 200);
    assert.deepEqual([(await finished(run.id)).status, (await now(run.id)).note], ['ok', null]);
  }
  delete agent.launch;
});

test('an app that a person lets out alone publishes what a terminal asks for, and only what it asked for', async () => {
  for (const one of panel.store.active()) await call('POST', `/api/runs/${one.id}/cancel`, {});
  const set = (autoApprove, token) => call('PATCH', '/api/apps/trail', { autoApprove }, token);
  const inFile = () => JSON.parse(fs.readFileSync(path.join(base, 'apps/trail.json'), 'utf8')).autoApprove;
  const approvalNow = async () => (await cli('actions', 'trail', '--json')).answer.find(({ id }) => id === 'ota').approval;

  // Only a person says so, in the page or at the keyboard. An AI has the command, and can't do it by accident.
  const alone = await set(true, TOKEN);
  assert.deepEqual([alone.status, (await appNow('trail')).autoApprove, inFile()], [422, false, undefined]);
  assert.match(alone.body.error, /Only a person can say that/);
  const refused = await cli('auto-approve', 'trail', 'on', '--json');
  assert.deepEqual([refused.code, refused.answer.error], [2, 'A person has to turn this on, in a terminal: fastlane-gui auto-approve trail on']);
  const all = (await cli('auto-approve', '--json')).answer;
  assert.deepEqual([all.some(({ app }) => app === 'trail'), all.some(({ autoApprove }) => autoApprove)], [true, false], 'they all start asking');
  assert.equal(await approvalNow(), 'person');

  // What was waiting for them goes on waiting: turning it on sends nothing.
  const { run: old } = (await ask('trail', 'ota', {}, TOKEN)).body;
  if (HAS_TERMINAL) {
    assert.match((await atTerminal(['auto-approve', 'trail', 'on'], ['n'])).out, /goes out to everyone without waiting for you[\s\S]*It goes on asking you/);
    assert.equal(inFile(), undefined);
    assert.match((await atTerminal(['auto-approve', 'trail', 'on'], ['y'])).out, /trail {2}goes out to everyone without asking you/);
  } else assert.equal((await set(true)).status, 200);
  assert.deepEqual([(await appNow('trail')).autoApprove, inFile(), await approvalNow()], [true, true, 'auto']);
  await wait(300);
  assert.equal(panel.store.run(old.id).status, 'waiting');
  await call('POST', `/api/runs/${old.id}/cancel`, {});

  // It goes out with the code of that moment, and says that nobody looked at it.
  commit('feat: routes');
  const { run } = (await ask('trail', 'ota', {}, TOKEN)).body;
  assert.deepEqual([run.asked.auto, run.asked.agreed.git.commit], [true, git(trail, 'rev-parse', 'HEAD')]);
  assert.equal((await finished(run.id)).status, 'ok');
  const direct = await cli('run', 'trail', 'ota', '--json');
  assert.deepEqual([direct.code, direct.answer.status], [0, 'ok']);
  assert.match((await cli('run', 'trail', 'ota')).out, /! It goes out without waiting for a yes/);
  // From the page there is a person, who is still asked about what they had in front.
  const { seen } = approvalOf(run, await appNow('trail'));
  commit('feat: more routes');
  assert.deepEqual((({ status, body }) => [status, body.changed])(await call('POST', '/api/runs', { app: 'trail', action: 'ota', seen })), [409, true]);

  // Somebody goes on working while it waits its turn: half of that doesn't go out, and nobody has to come and say no.
  agent.claim = async () => {};
  const { run: late } = (await ask('trail', 'ota', {}, TOKEN)).body;
  assert.equal(late.status, 'queued');
  commit('wip: half done');
  delete agent.claim;
  await agent.claim();
  const failed = await finished(late.id);
  assert.deepEqual([failed.status, failed.error, failed.command], ['failed', MOVED, null]);
  const { what, todo, known, passes } = failureOf(failed, await appNow('trail'));
  assert.deepEqual([what, todo, known, passes], [MOVED, 'Look at how it is now, and ask for it again.', true, true]);

  // They change their mind, also about the one that was already on its way.
  agent.claim = async () => {};
  const { run: third } = (await ask('trail', 'ota', {}, TOKEN)).body;
  assert.deepEqual((await cli('auto-approve', 'trail', 'off', '--json')).answer, [{ app: 'trail', autoApprove: false }], 'and for that it takes nobody');
  delete agent.claim;
  await agent.claim();
  const back = panel.store.run(third.id);
  assert.deepEqual([back.status, back.asked.auto, back.asked.agreed, inFile()], ['waiting', undefined, undefined, undefined]);
  assert.match(back.note, /this app waits for a yes again/);
  await call('POST', `/api/runs/${third.id}/cancel`, {});
  const { run: next } = (await ask('trail', 'ota', {}, TOKEN)).body;
  assert.equal(next.status, 'waiting');
  await call('POST', `/api/runs/${next.id}/cancel`, {});
});

test('turning it off is for real, whatever else is going on with that app at that moment', async () => {
  const set = (autoApprove) => call('PATCH', '/api/apps/trail', { autoApprove }).then(({ status }) => assert.equal(status, 200));
  const inFile = () => JSON.parse(fs.readFileSync(path.join(base, 'apps/trail.json'), 'utf8'));
  const { confirm, claim } = agent;
  const hold = () => (agent.claim = async () => {});
  const go = () => ((agent.claim = claim), agent.claim());
  const cancel = (id) => call('POST', `/api/runs/${id}/cancel`, {});
  try {
    // An AI adds a command, and this Mac asks a person about it. Meanwhile another one turns it off in the page.
    await set(true);
    let answer = null;
    agent.confirm = () => new Promise((resolve) => (answer = resolve));
    const edit = call('PATCH', '/api/apps/trail', { commands: [{ label: 'Lint', command: 'npm run lint', group: 'checks' }] }, TOKEN);
    await until(() => answer, 'the question on the screen');
    await set(false);
    // And says of another action that it reaches everyone, and adds one with that same name.
    assert.equal((await call('PATCH', '/api/apps/trail', { actions: [{ id: 'slow', audience: 'everyone' }] })).status, 200);
    const mine = agent.apps.get('trail');
    agent.apps.save({ ...mine, actions: [...mine.actions, { id: 'lint', group: 'checks', label: 'Mine', command: ['true'] }] });
    answer(true);
    assert.equal((await edit).status, 200);
    assert.equal(inFile().autoApprove, undefined, 'what was halfway does not turn it on again');
    assert.equal(inFile().actions.find(({ id }) => id === 'slow').audience, 'everyone', 'nor takes away what waits for a yes');
    assert.deepEqual(inFile().actions.filter(({ group }) => group === 'checks').map(({ id, label }) => [id, label]), [['lint', 'Mine'], ['lint-2', 'Lint']]);
    agent.confirm = confirm;
    assert.equal((await call('PATCH', '/api/apps/trail', { actions: [{ id: 'slow', audience: null }], remove: ['lint', 'lint-2'] })).status, 200);
    // Without any question either: reading the project takes a while.
    let back = 0;
    for (let i = 0; i < 12; i++) {
      await set(true);
      const slow = call('PATCH', '/api/apps/trail', { name: 'Trail', reread: true });
      await wait(i);
      await set(false);
      await slow;
      if (inFile().autoApprove) back++;
    }
    assert.equal(back, 0);

    // It is off here, and the panel hasn't heard yet.
    await set(true);
    hold();
    const { run } = (await ask('trail', 'ota', {}, TOKEN)).body;
    assert.deepEqual([run.status, run.asked.auto], ['queued', true]);
    agent.apps.save({ ...agent.apps.get('trail'), autoApprove: false });
    await go();
    assert.deepEqual([panel.store.run(run.id).status, panel.store.run(run.id).command], ['waiting', null]);
    assert.match(panel.store.run(run.id).note, /this app waits for a yes again/);
    await cancel(run.id);

    // While this Mac gets ready to start it.
    await set(true);
    hold();
    const { run: late } = (await ask('trail', 'ota', {}, TOKEN)).body;
    const { project } = agent.reader;
    agent.reader.project = async (...about) => {
      agent.reader.project = project;
      agent.apps.save({ ...agent.apps.get('trail'), autoApprove: false });
      return project.apply(agent.reader, about);
    };
    await go();
    assert.deepEqual([panel.store.run(late.id).status, panel.store.run(late.id).command], ['waiting', null]);
    await cancel(late.id);
  } finally {
    Object.assign(agent, { confirm });
    delete agent.claim;
    await set(false);
  }
});

test('what goes out by itself is exactly what was asked for, or nothing', async () => {
  const set = (app, autoApprove) => call('PATCH', `/api/apps/${app}`, { autoApprove }).then(({ status }) => assert.equal(status, 200));
  const { claim } = agent;
  /** Asks for it, does something before the Mac gets to it, and says how it ended. */
  const between = async (app, action, change) => {
    agent.claim = async () => {};
    const { run } = (await ask(app, action, {}, TOKEN)).body;
    assert.deepEqual([run.status, run.asked.auto], ['queued', true]);
    change();
    agent.claim = claim;
    await agent.claim();
    const { status, error } = await finished(run.id);
    return [status, error];
  };
  const loose = path.join(trail, 'screen.txt');
  try {
    // A file that is in no commit, and that somebody goes on writing.
    await set('trail', true);
    write(loose, 'the one that was asked for');
    assert.deepEqual(await between('trail', 'ota', () => {}), ['ok', null]);
    assert.deepEqual(await between('trail', 'ota', () => write(loose, 'half done, with DEBUG on')), ['failed', MOVED]);
    // Whoever says yes to it in person saw which files there were: there, one that changes all the time isn't in the way.
    await set('trail', false);
    const { run } = (await ask('trail', 'ota', {}, TOKEN)).body;
    agent.claim = async () => {};
    assert.equal((await call('POST', `/api/runs/${run.id}/approve`)).status, 200);
    write(loose, 'again');
    agent.claim = claim;
    await agent.claim();
    assert.equal((await finished(run.id)).status, 'ok');

    // Without git, its version is all that is known.
    assert.equal((await call('PATCH', '/api/apps/orchard', { autoApprove: true, commands: [{ label: 'Everybody', command: 'true', group: 'ota', audience: 'everyone' }] })).status, 200);
    const spec = path.join(orchard, 'pubspec.yaml');
    const before = fs.readFileSync(spec, 'utf8');
    assert.deepEqual(await between('orchard', 'everybody', () => {}), ['ok', null]);
    assert.deepEqual(await between('orchard', 'everybody', () => write(spec, before.replace('1.8.1', '2.0.0'))), ['failed', MOVED]);
    write(spec, before);

    // Nobody could ask the store which version goes, and nobody is going to look at it: it waits for a person.
    await set('trail', true);
    panel.store.setSetting('stores:trail', 'null');
    const { run: blind } = (await ask('trail', 'google-play-production', { rollout: '100' }, TOKEN)).body;
    assert.deepEqual([blind.status, blind.asked.auto], ['waiting', undefined]);
    assert.match(blind.note, /isn't known which version goes out/);
    await call('POST', `/api/runs/${blind.id}/cancel`, {});
    // What stops a release never waits.
    agent.claim = async () => {};
    const { run: brake } = (await ask('trail', 'google-play-rollout', { to: 'halt' }, TOKEN)).body;
    assert.deepEqual([brake.status, brake.asked.auto], ['queued', true]);
    await call('POST', `/api/runs/${brake.id}/cancel`, {});
  } finally {
    delete agent.claim;
    fs.rmSync(loose, { force: true });
    await set('trail', false);
    await set('orchard', false);
    await call('PATCH', '/api/apps/orchard', { remove: ['everybody'] });
  }
});

test('of a branch, its commit and its version are known too, and a branch that is gone says so', async () => {
  for (const one of panel.store.active()) await call('POST', `/api/runs/${one.id}/cancel`, {});
  const { run } = (await ask('trail', 'ota', { branch: 'feat/watch' }, TOKEN)).body;
  assert.deepEqual([run.asked.git.branch, run.asked.git.changes, run.asked.versions.version], ['feat/watch', 0, '2.3.0']);
  const { facts, moved } = approvalOf(run, await appNow('trail'));
  assert.deepEqual([facts.map((one) => one.id), moved], [['what', 'version', 'code'], []], 'what is not committed stays in the folder');
  await call('POST', `/api/runs/${run.id}/cancel`, {});
});

test('what the Mac says a moment later of a branch does not take away a yes', async () => {
  let tell;
  const later = new Promise((resolve) => (tell = resolve));
  agent.claim = async () => {};
  agent.branch = async (...about) => (await later, Agent.prototype.branch.apply(agent, about));
  const asking = ask('trail', 'ota', { branch: 'feat/watch' }, TOKEN);
  const run = await until(() => panel.store.active().find((one) => one.action === 'ota' && one.status === 'waiting'), 'the job to wait');
  assert.equal((await call('POST', `/api/runs/${run.id}/approve`, { seen: approvalOf(run, await appNow('trail')).seen })).status, 200);
  tell();
  await asking;
  const { asked } = (await call('GET', `/api/runs/${run.id}`)).body.run;
  assert.deepEqual([asked.agreed?.git.commit, asked.versions.version], [git(trail, 'rev-parse', 'feat/watch'), '2.3.0']);
  for (const name of ['claim', 'branch']) delete agent[name];
  await agent.claim();
  assert.equal((await finished(run.id)).status, 'ok');
});

test('each kind of action says what is about to happen, in both languages', () => {
  const definition = checkDefinition({
    id: 'x', name: 'X', folder: '~/x', setup: { kind: 'expo' },
    actions: [
      ...Object.keys(RECIPES).map((recipe) => ({ id: recipe, recipe })),
      { id: 'both', group: 'release', label: 'Both stores', platform: 'both', audience: 'testers', bumps: ['android', 'ios'], command: ['x'] }, { id: 'lane', group: 'release', label: 'internal', platform: 'android', audience: 'testers', command: ['fastlane', 'android', 'internal'] },
      { id: 'ota', group: 'ota', label: 'OTA', platform: 'ios', audience: 'everyone', command: ['x'] }, { id: 'tidy', group: 'other', label: 'Tidy up', command: ['x'] },
    ],
  }, Object.keys(PRESETS));
  const app = { versions: { version: '2.3.0', android: 57, ios: 61 }, git: { branch: 'main', commit: 'abc1234def' }, options: { branches: [{ value: 'refs/heads/next', label: 'next', commit: 'fff' }] } };
  const say = (id, values = {}, more = app) => {
    const action = definition.actions.find((one) => one.id === id);
    const all = Object.fromEntries(inputsFor(definition, action).map((input) => [input.id, input.default ?? '']));
    return written(sentenceOf(more, action, { ...all, ...values }));
  };
  assert.equal(say('google-play'), '2.3.0 (58) goes out, from main as it is now, to internal testing on Google Play.');
  assert.equal(say('google-play', { track: 'alpha', branch: 'refs/heads/next' }), '2.3.0 (58) goes out, from the branch next, to closed testing on Google Play.');
  assert.equal(say('testflight'), '2.3.0 (62) goes out, from main as it is now, to TestFlight.');
  assert.equal(say('android-build'), 'An APK for any phone comes out, from main as it is now.');
  assert.equal(say('android-build', { format: 'aab', phones: 'arm64' }), 'An AAB for Google Play, only for recent phones, comes out, from main as it is now.');
  assert.equal(say('android-build', { format: 'both' }), 'An APK for any phone and an AAB for Google Play come out, from main as it is now.');
  assert.equal(say('both'), '2.3.0 (Android 58, iOS 62) goes out, from main as it is now, to your testers in both stores.');
  assert.equal(say('lane'), '“internal” runs, from main as it is now, and reaches your testers.', 'of a lane that nobody described, what is known');
  assert.equal(say('ota'), 'An OTA update goes out, from main as it is now, to everyone on iOS.');
  assert.equal(say('tidy', {}, { ...app, git: null }), '“Tidy up” runs, from your folder as it is now.');
  assert.equal(say('google-play-status'), RECIPES['google-play-status'].description, 'one that does not take the code says what it is for');
  assert.equal(say('google-play-production', { from: 'alpha', rollout: '100' }), 'The newest version in closed testing goes out on Google Play for everyone, once Google reviews it: usually in hours, sometimes in days.');
  assert.equal(say('google-play-rollout', { to: 'halt' }), 'The version that is going out little by little on Google Play stops: nobody else gets it.');
  // Each answer of the ones that only talk to a store has a sentence, in both languages.
  for (const [id, { inputs, says }] of Object.entries(RECIPES)) {
    if (!says) continue;
    for (const input of inputs.filter((one) => one.type === 'choice')) {
      for (const { value } of input.options) {
        const all = Object.fromEntries(inputs.map((one) => [one.id, one.default ?? '']));
        const text = says({ ...all, [input.id]: value });
        assert.doesNotMatch(text ?? 'undefined', /undefined/, `${id} --${input.id} ${value}`);
      }
    }
  }
  const facts = (id, values, more = {}) => factsBefore(app, { ...definition.actions.find((one) => one.id === id), command: 'x', ...more }, values).map((one) => `${one.id}: ${one.lines.map(written).join(' / ')}`);
  assert.deepEqual(facts('google-play', { track: 'internal' }), ['who: Up to 100 people that you invite. They usually get it in minutes, without waiting for Google to review it.', 'code: abc1234']);
  assert.deepEqual(facts('google-play', { track: 'internal' }, { estimateMs: 1000 }), ['code: abc1234'], 'once it went well, it is no longer news');
  assert.deepEqual(facts('lane', {}), ['what: x', 'code: abc1234']);

  setLanguage('es');
  try {
    assert.equal(say('google-play'), 'Sale la 2.3.0 (58), desde main como está ahora, a la prueba interna de Google Play.');
    assert.equal(say('google-play', { branch: 'refs/heads/next', track: 'alpha' }), 'Sale la 2.3.0 (58), desde la rama next, a la prueba cerrada de Google Play.');
    assert.equal(say('android-build'), 'Sale un APK para cualquier teléfono, desde main como está ahora.');
    assert.equal(say('android-build', { format: 'aab', phones: 'arm64' }), 'Sale un AAB para Google Play, solo para teléfonos recientes, desde main como está ahora.');
    assert.equal(say('android-build', { format: 'both' }), 'Salen un APK para cualquier teléfono y un AAB para Google Play, desde main como está ahora.');
    assert.equal(say('both'), 'Sale la 2.3.0 (Android 58, iOS 62), desde main como está ahora, a tus testers de las dos tiendas.');
    assert.equal(say('google-play-production'), 'La versión más nueva de la prueba interna sale en Google Play para el 10% de la gente que tiene la app, cuando Google la revise: suele tardar horas, y a veces días.');
    assert.equal(say('google-play-rollout', { to: '100' }), 'La versión que sale poco a poco en Google Play ahora es para todos.');
    assert.equal(say('ota'), 'Sale una actualización OTA, desde main como está ahora, a todos los de iOS.');
    assert.equal(say('lane', {}, { ...app, git: { branch: 'Publish', commit: 'abc' } }), 'Corre «internal», desde Publish como está ahora, y les llega a tus testers.', 'the name of a branch is not translated, whatever it is');
    const from = (then, now) => written(movedOf({ git: { branch: 'main', commit: 'abc1234', changes: then } }, { git: { branch: 'main', commit: 'abc1234def', changes: now } })[0]);
    assert.deepEqual([from(1, 0), from(0, 2), from(2, 1)], ['Tenía 1 cambio sin commit.', 'Todo tenía commit.', 'Tenía 2 cambios sin commit.']);
  } finally {
    setLanguage('en');
  }
});

test('each part of what was in front is compared on its own', () => {
  const now = { code: 'a', runs: 'b', more: 'c' };
  assert.equal(lookAgain(now, { ...now }), null);
  assert.match(lookAgain({ ...now, runs: 'x' }, now), /^What it runs was changed/);
  assert.ok(lookAgain({ ...now, more: 'x' }, now) && lookAgain({ code: 'a', runs: 'b' }, now), 'one that nobody wrote what to say about stops it too, and so does one that was not there');
});

test('two commits that begin the same are not the same code, and neither are as many files with other names', () => {
  const [one, other] = ['87308df63a9a9cc51eabcf1c24ac9e457ebd70d6', '87308df929db3a37d3821aa7ebcdd61fb3f5d209'].map((commit) => ({ branch: 'origin/release', commit, changes: 0 }));
  assert.notEqual(stampOf(one), stampOf(other));
  assert.deepEqual(movedOf({ git: one }, { git: other }).map(written), ['The code was 87308df.']);
  const [some, others] = ['aa', 'bb'].map((which) => ({ ...one, changes: 13, files: ['a.txt'], which }));
  assert.notEqual(stampOf(some), stampOf(others));
  assert.deepEqual(movedOf({ git: some }, { git: others }).map(written), ['The uncommitted files were other ones.']);
});

test('what is not known of then is not compared', () => {
  assert.deepEqual(movedOf(null, { git: { branch: 'main', commit: 'a' } }), []);
  assert.deepEqual(movedOf({ git: { branch: 'main', commit: 'abc123456' } }, { git: { branch: 'main', commit: 'abc1234', changes: 3, mark: 'x' } }), [], 'before the first job nobody asks git');
  const { facts } = approvalOf({ action: 'ota', group: 'ota', bumps: [], inputs: { message: 'Hello' }, asked: null }, { versions: { version: '1.0.0' }, git: { branch: 'main', commit: 'abc1234' }, actions: [{ id: 'ota', inputs: [{ id: 'message', type: 'text', label: 'Message' }], recipe: null }] });
  assert.equal(written(facts.find((one) => one.id === 'message').lines[0]), 'Hello', 'what somebody wrote goes out too');
  assert.match(written(facts.find((one) => one.id === 'loose').lines[0]), /It isn't known whether there is something/);
});
