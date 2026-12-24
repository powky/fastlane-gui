// Everything the page does, from the command: for people without it, for scripts and for agents.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { Agent } from '../agent/main.mjs';
import { createPanel } from '../server/panel.mjs';
import { sha256 } from '../server/store.mjs';
import { choiceOf } from '../shared/tasks.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-command-')));
const base = path.join(box, 'mac');
const [shop, kite] = ['shop', 'kite'].map((name) => path.join(box, 'dev', name));
const asked = [];
let allow = false;
let panel, server, socket, port, agent;

const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode });
  return file;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 20_000) {
  for (const ends = Date.now() + ms; Date.now() < ends; await wait(40)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`time ran out waiting for: ${what}`);
}
const ENV = { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1' };
const PROGRAM = [process.execPath, path.join(ROOT, 'bin/fastlane-gui')];
/** What it writes and how it ends. With `--json`, also the answer. */
const cli = (...args) =>
  new Promise((resolve) => {
    execFile(PROGRAM[0], [PROGRAM[1], ...args], { env: ENV }, (error, stdout, stderr) => {
      resolve({ code: error?.code ?? 0, out: stdout + stderr, ...(args.includes('--json') ? { answer: JSON.parse(stdout) } : {}) });
    });
  });
const call = async (method, route, json = {}, token = TOKEN) => (await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(json) })).json();
/** The same with a person at the keyboard, who writes `text`. */
const HAS_TERMINAL = process.platform === 'linux' && spawnSync('script', ['--version']).status === 0;
const atTerminal = (args, text) =>
  new Promise((resolve) => {
    const child = spawn('script', ['-qec', [...PROGRAM, ...args].map((part) => `'${part}'`).join(' '), '/dev/null'], { env: { ...ENV, TERM: 'dumb' } });
    let out = '';
    child.stdout.on('data', (data) => (out += data));
    const answers = [...text];
    const typing = setInterval(() => (answers.length ? child.stdin.write(`${answers.shift()}\n`) : clearInterval(typing)), 700);
    child.on('close', (code) => (clearInterval(typing), resolve({ code, out })));
  });

before(async () => {
  write(path.join(shop, 'app.json'), { expo: { name: 'Shop', version: '1.0.0', android: { package: 'com.example.shop' }, ios: { bundleIdentifier: 'com.example.shop' } } });
  write(path.join(shop, 'package.json'), { name: 'shop', scripts: { lint: 'eslint .', 'ota:production': 'echo ota' }, dependencies: { expo: '58' } });
  write(path.join(shop, 'fastlane/Fastfile'), 'platform :android do\n  desc "Builds and uploads"\n  lane :beta do\n  end\nend\n');
  write(path.join(shop, 'slow.sh'), '#!/bin/bash\necho "started with ${1:-nothing}"\nsleep 3\necho ended\n', 0o755);
  execFileSync('git', ['init', '-q', '-b', 'main', shop]);
  write(path.join(box, 'key.properties'), 'storeFile=x\nstorePassword=the-password\nkeyAlias=upload\n');
  write(path.join(box, 'odd/notes.txt'), 'nothing here');
  write(path.join(base, 'config.json'), { token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')], source: ROOT });
  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
  panel.store.setToken('mac', sha256(TOKEN));
  server = http.createServer(panel.handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  socket = http.createServer(panel.handle).on('connection', (connection) => (connection.fromSocket = true));
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
  agent = new Agent({ config: { url: `http://127.0.0.1:${port}`, token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] }, base, env: { ...process.env }, confirm: async (title, text) => (asked.push(text), allow), log: () => {} });
  await agent.start();
  await until(() => agent.connected, 'the agent');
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

test('a project says what it could do before adding it', async () => {
  const { answer } = await cli('inspect', shop, '--json');
  assert.deepEqual([answer.name, answer.kind, answer.packages.android, answer.added], ['Shop', 'expo', 'com.example.shop', null]);
  assert.deepEqual(answer.recipes.find((one) => one.id === 'android-build').needs, ['signing']);
  assert.deepEqual(answer.tasks.map((task) => task.id), ['lane:android:beta', 'script:lint', 'script:ota:production']);
  const { out } = await cli('inspect', shop);
  assert.match(out, /Shop {2}Expo[\s\S]*Ready-made actions[\s\S]*android-build[\s\S]*What the project already has[\s\S]*lane:android:beta {2}Builds and uploads/);
  assert.deepEqual(choiceOf(answer.tasks[2]), { task: 'script:ota:production', label: 'Ota production', group: 'ota', platform: null, audience: 'everyone' });
});

test('and a terminal has nothing to obey in what it says', async () => {
  const plane = path.join(box, 'dev/plane');
  write(path.join(plane, 'Plane.xcodeproj/project.pbxproj'), 'SDKROOT = iphoneos;');
  for (const name of ['One\u001b]0;owned\u0007', 'Two']) write(path.join(plane, `Plane.xcodeproj/xcshareddata/xcschemes/${name}.xcscheme`), '<BuildAction>BuildableName = "x.app"</BuildAction>');
  const { out } = await cli('inspect', plane);
  assert.match(out, /schemes {2}One\]0;owned, Two/);
  assert.doesNotMatch(out, /[\u001b\u0007]/);
  fs.rmSync(plane, { recursive: true });
});

test('an app is added with ready-made actions, its lanes and scripts, and commands of its own', async () => {
  assert.match((await cli('add', shop, '--actions', 'nope')).out, /“nope” doesn't go with this project. It can have: .*android-build.*script:lint/);
  const added = await cli('add', shop, '--actions', 'android-build,beta,script:lint', '--signing', path.join(box, 'key.properties'), '--json');
  assert.equal(added.code, 0, added.out);
  assert.deepEqual(added.answer.actions.map((action) => [action.id, action.group, action.audience ?? null]), [['android-build', 'build', null], ['android-beta', 'release', 'testers'], ['lint', 'checks', null]]);
  assert.deepEqual([(await cli('add', shop, '--json')).answer.app, (await cli('add', shop)).code], ['shop', 1]);

  // Its text is seen on the machine before taking it, wherever it comes from.
  assert.match((await cli('edit', 'shop', '--command', './slow.sh {who}', '--label', 'Slow')).out, /does nothing there/);
  assert.match((await cli('edit', 'shop', '--command', './slow.sh', '--label', 'Slow', '--group', 'build')).out, /wasn't allowed/);
  agent.refusedAt = 0;
  allow = true;
  assert.equal((await cli('edit', 'shop', '--command', './slow.sh', '--label', 'Slow', '--group', 'build')).code, 0);
  assert.equal((await cli('edit', 'shop', '--command', './slow.sh everyone', '--label', 'To everyone', '--group', 'ota')).code, 0);
  assert.match(asked.at(-1), /^Let the panel run this command[^\n]*\n\n\.\/slow\.sh everyone\n/);
  assert.equal((await cli('edit', 'shop', '--command', './slow.sh all', '--label', 'Tell them all', '--audience', 'everyone')).code, 0);
  allow = false;
  assert.equal(agent.apps.get('shop').actions.find((one) => one.id === 'to-everyone').audience, 'everyone', 'an update of the JavaScript reaches everyone unless somebody says otherwise');
  assert.deepEqual(agent.apps.get('shop').actions.filter((one) => one.id === 'tell-them-all').map((one) => [one.group, one.audience]), [['other', 'everyone']], 'what somebody says of it counts in any section');

  const odd = await cli('add', path.join(box, 'odd'), '--json');
  assert.deepEqual([odd.code, odd.answer.code], [1, 1], 'a folder out of the ones it looks in asks on the machine, and nobody said yes');
});

test('and changed: its name, its actions, and what it is published with', async () => {
  assert.equal((await cli('edit', 'shop')).code, 2);
  const edited = await cli('edit', 'shop', '--name', 'My shop', '--ios', 'com.example.other', '--hide', 'lint', '--add', 'ios-simulator', '--flavor', 'pro', '--json');
  assert.deepEqual([edited.answer.name, edited.answer.packages.ios, edited.answer.setup.flavor], ['My shop', 'com.example.other', 'pro']);
  assert.ok(edited.answer.actions.some((one) => one.id === 'ios-simulator'));
  assert.equal(edited.answer.actions.find((one) => one.id === 'lint').hidden, true);
  assert.doesNotMatch((await cli('actions', 'shop')).out, /^lint/m);
  assert.equal((await cli('edit', 'shop', '--show', 'lint', '--remove', 'ios-simulator', '--flavor', '')).code, 0);
  const saved = agent.apps.get('shop');
  assert.deepEqual([saved.setup.flavor, saved.actions.some((one) => one.id === 'ios-simulator')], [null, false]);
  assert.equal((await cli('edit', 'shop', 'slow', '--label', 'Slow one', '--description', 'It takes a while')).code, 0);
  const slow = agent.apps.get('shop').actions.find((one) => one.id === 'slow');
  assert.deepEqual([slow.label, slow.description], ['Slow one', 'It takes a while']);
  assert.match((await cli('edit', 'shop', 'slow', '--group', 'nope')).out, /has to be one of: release/);
  assert.match((await cli('edit', 'shop', '--remove', 'nope')).out, /doesn't have “nope”/);
});

/** The environment of the agent before there was an AI in it. */
let plainPath;

test('what is new in a version is looked at, listed, and written by hand', async () => {
  const trail = path.join(box, 'dev/trail');
  const git = (...args) => execFileSync('git', ['-C', trail, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args]);
  const commit = (version, subject) => {
    write(path.join(trail, 'app.json'), { expo: { name: 'Trail', version, android: { package: 'com.example.trail' }, ios: { bundleIdentifier: 'com.example.trail' } } });
    write(path.join(trail, 'last.txt'), subject);
    git('add', '-A');
    git('commit', '-q', '-m', subject);
  };
  write(path.join(trail, 'package.json'), { name: 'trail', dependencies: { expo: '58' } });
  execFileSync('git', ['init', '-q', '-b', 'main', trail]);
  commit('1.0.0', 'chore: version 1.0.0');
  commit('1.0.0', 'feat: share a trail');
  commit('1.1.0', 'chore: version 1.1.0');
  commit('1.1.0', 'fix: blank map');
  git('checkout', '-q', '-b', 'next');
  commit('1.2.0', 'feat: dark mode');
  git('checkout', '-q', 'main');
  // Nobody asks the real stores from here.
  agent.live = async () => undefined;
  const added = await cli('add', trail, '--json');
  assert.deepEqual(added.answer.actions.map((one) => one.id), ['ios-simulator'], 'without saying which, what already works');
  assert.equal((await cli('edit', 'trail', '--add', 'android-build', '--signing', path.join(box, 'key.properties'))).code, 0);

  const looked = await cli('notes', 'trail', '--changes', '--platform', 'android', '--json');
  const { base: from, why, count, total } = looked.answer.changes.android;
  assert.deepEqual([from.version, why, count, total], ['1.0.0', 'version', 2, 3], looked.out);
  assert.match((await cli('notes', 'trail', '--changes', '--platform', 'ios')).out, /Trail 1\.1\.0 {2}App Store\nSince 1\.0\.0, the version before · 2 changes\n {2}[0-9a-f]{7} {2}fix: blank map\n/);
  const list = await cli('notes', 'trail', '--list', '--json');
  assert.deepEqual(Object.entries(list.answer.notes).map(([store, note]) => [store, note.text, note.writer, note.max]), [['android', '• Share a trail\n• Blank map', 'list', 500], ['ios', '• Share a trail\n• Blank map', 'list', 4000]]);

  assert.match((await cli('notes', 'trail', '--set', 'Mine')).out, /Say of which store: --platform android\|ios/);
  assert.match((await cli('notes', 'trail', '--set', 'x'.repeat(501), '--platform', 'android')).out, /Google Play takes up to 500 characters, and that one has 501/);
  assert.equal((await cli('notes', 'trail', '--set', 'Mine', '--platform', 'android', '--json')).answer.notes.android.text, 'Mine');
  assert.match((await cli('notes', 'trail', '--platform', 'android')).out, /Trail 1\.1\.0 {2}Google Play {2}4\/500[\s\S]*\nMine\n/);

});

test('or by the AI of this machine, which can be another one or none', async () => {
  write(path.join(box, 'tools/claude'), '#!/bin/sh\ncase "$*" in *--help*) echo "--tools --strict-mcp-config"; exit;; esac\ncat > /dev/null\necho "Written by a machine"\n', 0o755);
  plainPath = agent.env.PATH;
  agent.env.PATH = `${path.join(box, 'tools')}:/usr/bin:/bin`;
  await agent.sync();
  assert.deepEqual((await cli('ai', '--json')).answer, { chosen: 'claude', label: 'Claude Code', there: [{ id: 'claude', label: 'Claude Code' }] });
  const written = await cli('notes', 'trail', '--collect', '--platform', 'android', '--since', '1.1.0', '--json');
  assert.deepEqual([written.answer.notes.android.text, written.answer.notes.android.since.why, written.answer.notes.android.since.count], ['Written by a machine', 'chosen', 1]);
  assert.equal((await cli('notes', 'trail', '--undo', '--platform', 'android', '--json')).answer.notes.android.text, 'Mine');
  assert.match((await cli('notes', 'trail', '--changes', '--since', '9.9')).out, /I can't find 9\.9 in this project\. It has: 1\.1\.0, 1\.0\.0/);
  assert.match((await cli('ai', 'codex')).out, /“codex” is not on this machine\. There is: claude, none/);
  assert.match((await cli('ai', 'none')).out, /○ claude[\s\S]*✓ none/);
  assert.equal((await cli('ai', '--command', 'my-ai --fast')).code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(base, 'config.json'), 'utf8')).aiCommand, ['my-ai', '--fast']);

});

test('each version keeps its own, and a branch goes out with the one of its version', async () => {
  agent.apps.save({ ...agent.apps.get('trail'), actions: [...agent.apps.get('trail').actions, { id: 'publish', group: 'release', label: 'Publish', platform: 'android', audience: 'testers', command: ['echo', 'notes:{notes}'], inputs: [{ id: 'notes', type: 'notes', label: "What's new" }] }] });
  await agent.sync();
  const next = await cli('notes', 'trail', '--set', 'Of the next one', '--platform', 'android', '--branch', 'next', '--json');
  assert.equal(next.answer.version, '1.2.0', next.out);
  const out = await cli('run', 'trail', 'publish', '--branch', 'next', '--detach', '--json');
  assert.deepEqual([out.code, out.answer.inputs.notes], [0, 'Of the next one'], out.out);
  assert.equal((await cli('follow', out.answer.id, '--for', '60', '--json')).answer.status, 'ok');
  assert.equal((await cli('run', 'trail', 'publish', '--detach', '--json')).answer.inputs.notes, 'Mine');
  assert.match((await cli('notes', 'trail', '--branch', 'nope')).out, /isn't a branch of this project/);
  await cli('follow', 'last', '--for', '60');
  agent.env.PATH = plainPath;
  assert.equal((await cli('remove', 'trail')).code, 0);
});

test('whoever cannot wait for as long as a build takes follows it by pieces', async () => {
  const first = await cli('run', 'shop', 'slow', '--for', '1', '--json');
  assert.deepEqual([first.code, first.answer.status], [4, 'running'], first.out);
  const busy = await cli('run', 'shop', 'slow', '--json');
  assert.deepEqual([busy.code, busy.answer.run], [1, first.answer.id], 'the one that is going is said too');
  assert.match((await cli('follow', first.answer.id, '--for', '1')).out, /It goes on\. To keep following it/);
  const last = await cli('follow', 'last', '--for', '60', '--json');
  assert.deepEqual([last.code, last.answer.status], [0, 'ok']);
  assert.deepEqual((await cli('logs', 'last', '1', '--json')).answer.lines, ['ended']);
  assert.equal((await cli('run', 'shop', 'slow', '--for', 'ten')).code, 2);
  const again = await cli('again', 'last', '--json');
  assert.deepEqual([again.code, again.answer.action, again.answer.id === last.answer.id], [0, 'slow', false]);
});

test('what reaches everyone waits for a person, who can say yes at the terminal', async () => {
  const run = await cli('run', 'shop', 'to-everyone', '--json');
  assert.deepEqual([run.code, run.answer.status], [3, 'waiting']);
  const refused = await cli('approve', run.answer.id, '--json');
  assert.deepEqual([refused.code, refused.answer.code], [3, 3]);
  assert.match(refused.answer.error, /A person has to allow this/);
  assert.match((await cli('edit', 'shop', 'to-everyone', '--audience', 'nobody')).out, /A person has to say that it no longer does/);
  assert.equal((await cli('follow', run.answer.id)).code, 3);
  if (!HAS_TERMINAL) return void (await cli('cancel', run.answer.id));

  const no = await atTerminal(['approve'], ['n']);
  assert.match(no.out, /This reaches everyone\. Publish it\?[\s\S]*It goes on waiting/);
  const yes = await atTerminal(['approve'], ['y']);
  assert.equal(yes.code, 0, yes.out);
  assert.match((await cli('logs', run.answer.id)).out, /started with everyone[\s\S]*ended/);
  const direct = await atTerminal(['run', 'shop', 'to-everyone'], ['n']);
  assert.match(direct.out, /It wasn't published/);
  assert.equal(panel.store.active().length, 0, 'a no there leaves nothing waiting');
});

test('whoever adds a lane sees who it reaches, and the one that may reach everyone waits', async () => {
  // The ones that `fastlane init` writes, without what they do.
  write(path.join(kite, 'package.json'), { name: 'kite' });
  write(path.join(kite, 'fastlane/Fastfile'), 'platform :android do\n  desc "Submit a new beta build"\n  lane :beta do\n  end\n\n  desc "Deploy a new version to Google Play"\n  lane :deploy do\n  end\nend\n');
  const { out } = await cli('add', kite);
  assert.match(out, /android-beta {2}reaches testers\n {2}android-deploy {2}reaches everyone: it waits for a person's yes\nIf it isn't so, say who gets it: fastlane-gui edit kite android-beta --audience/);
  const run = await cli('run', 'kite', 'android-deploy', '--json');
  assert.deepEqual([run.code, run.answer.status], [3, 'waiting']);
  await cli('cancel', run.answer.id);
});

test('what reaches everyone still does when it is added again, until a person says otherwise', async () => {
  const reach = () => Object.fromEntries(agent.apps.get('kite').actions.map((one) => [one.id, one.audience]));
  // Its name says testers, and somebody who knows it says the truth.
  assert.equal((await cli('edit', 'kite', 'android-beta', '--audience', 'everyone')).code, 0);
  const refused = await cli('edit', 'kite', 'android-beta', '--audience', 'testers');
  assert.equal(refused.code, 2);
  assert.match(refused.out, /A person has to say that it no longer does/);
  await call('PATCH', '/api/apps/kite', { actions: [{ id: 'android-beta', audience: null }] });
  assert.equal(reach()['android-beta'], 'everyone', 'and the Mac does not take it from a program either');

  // Next to itself, after it left, and with a Gemfile and a text of what's new, it is the same lane.
  assert.deepEqual((await cli('edit', 'kite', '--add', 'beta', '--json')).answer.kept, ['android-beta-2']);
  assert.equal(reach()['android-beta-2'], 'everyone');
  assert.equal((await cli('edit', 'kite', '--remove', 'android-beta,android-beta-2')).code, 0);
  write(path.join(kite, 'Gemfile'), 'gem "fastlane"\n');
  write(path.join(kite, 'fastlane/Fastfile'), 'platform :android do\n  lane :beta do |options|\n    puts options[:notes]\n  end\n\n  lane :deploy do\n  end\nend\n');
  assert.equal((await cli('inspect', kite, '--json')).answer.tasks.find((one) => one.name === 'beta').audience, 'everyone', 'the page shows it before adding it');
  const back = await cli('edit', 'kite', '--add', 'beta');
  assert.match(back.out, /“android-beta” still reaches everyone, as it did before\. If it no longer does, say it in a terminal: fastlane-gui edit kite android-beta --audience testers/);

  // Whoever takes the app out and brings it back another day only has to add it.
  assert.equal((await cli('remove', 'kite')).code, 0);
  const again = await cli('add', kite, '--json');
  assert.deepEqual([again.code, again.answer.kept, reach()], [0, ['android-beta'], { 'android-beta': 'everyone', 'android-deploy': 'everyone' }], again.out);
  const run = await cli('run', 'kite', 'android-beta', '--json');
  assert.equal(run.answer.status, 'waiting');
  await cli('cancel', run.answer.id);

  // The page is of a person, and what they say of it is what counts from then on.
  const { token } = await call('POST', '/api/enter', { code: (await call('POST', '/mac/code')).code }, null);
  await call('PATCH', '/api/apps/kite', { actions: [{ id: 'android-beta', audience: 'testers' }, { id: 'android-deploy', audience: 'testers' }] }, token);
  assert.equal(reach()['android-beta'], 'testers');
  await call('POST', '/api/logout', {}, token);
  await cli('remove', 'kite');
  assert.equal((await cli('add', kite, '--json')).answer.kept, undefined);
  assert.deepEqual(reach(), { 'android-beta': 'testers', 'android-deploy': 'everyone' }, 'and then it is what its name says');
  if (HAS_TERMINAL) await atTerminal(['edit', 'kite', 'android-deploy', '--audience', 'testers'], []);
  assert.equal(reach()['android-deploy'], HAS_TERMINAL ? 'testers' : 'everyone', 'and so is who is at the keyboard');
});

test('who gets into the page is seen and closed from here, and the password is for people', async () => {
  const enter = async () => (await fetch(`http://127.0.0.1:${port}/api/enter`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'iPhone Safari' }, body: JSON.stringify({ code: (await (await fetch(`http://127.0.0.1:${port}/mac/code`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } })).json()).code }) })).json();
  const { token } = await enter();
  const { answer } = await cli('devices', '--json');
  assert.equal(answer.length, 1);
  assert.deepEqual((await cli('devices', 'close', String(answer[0].id), '--json')).answer.closed, [answer[0].id]);
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/session`, { headers: { Authorization: `Bearer ${token}` } })).json()).ok, false);
  assert.match((await cli('password')).out, /A person has to write the password/);
  if (!HAS_TERMINAL) return;
  const { out } = await atTerminal(['password'], ['correct horse battery', 'correct horse battery']);
  assert.match(out, /Password saved/);
  assert.doesNotMatch(out.replace(/^.*?New password/s, ''), /correct horse/, 'it does not show');
  const login = await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'correct horse battery' }) });
  assert.equal(login.status, 200);
});

test('every command answers in JSON, mistakes too', async () => {
  for (const args of [['status'], ['projects'], ['actions', 'shop'], ['addons', 'shop'], ['branches', 'shop'], ['history'], ['accounts'], ['language'], ['clean'], ['allow'], ['agent', 'status'], ['devices'], ['projects', 'add', box]]) {
    const { answer } = await cli(...args, '--json');
    assert.ok(answer && !answer.error, `${args.join(' ')}: ${JSON.stringify(answer)}`);
  }
  for (const args of [['run', 'nope', 'x'], ['nope'], ['cancel'], ['edit', 'shop', 'nope'], ['remove', 'nope'], ['accounts', 'add', 'nope'], ['run', 'shop', 'slow', '--nope', 'x'], ['addons', 'shop', 'on', 'nope']]) {
    const { code, answer } = await cli(...args, '--json');
    assert.deepEqual([code, answer.code], [2, 2], `${args.join(' ')}: ${JSON.stringify(answer)}`);
    assert.ok(answer.error);
  }
});

test('the service of this machine goes with its usual folder: with another one, like here, nobody touches it', async () => {
  const [home, said, bin] = ['home', 'services.txt', 'services'].map((name) => path.join(box, name));
  // Stand-ins for what starts and stops services, which write down what they are asked.
  for (const name of ['launchctl', 'systemctl']) write(path.join(bin, name), `#!/bin/sh\necho "$*" >> '${said}'\n`, 0o755);
  for (const file of ['Library/LaunchAgents/fastlane-gui.agent.plist', '.config/systemd/user/fastlane-gui-agent.service']) write(path.join(home, file), 'x');
  write(path.join(home, '.fastlane-gui/config.json'), { token: TOKEN, tunnel: false, language: 'en', projects: [], source: ROOT });
  const restart = (folder) => new Promise((resolve) => execFile(PROGRAM[0], [PROGRAM[1], 'agent', 'restart'], { env: { ...ENV, HOME: home, FASTLANE_GUI_HOME: folder, PATH: `${bin}:${process.env.PATH}` } }, resolve));
  await restart(base);
  assert.equal(fs.existsSync(said), false);
  await restart('');
  assert.match(fs.readFileSync(said, 'utf8'), /restart|kickstart/);
});

test('and taken out, without touching its folder', async () => {
  assert.deepEqual((await cli('remove', 'shop', '--json')).answer, { removed: 'shop' });
  assert.equal(agent.apps.get('shop'), null);
  assert.ok(fs.existsSync(path.join(shop, 'app.json')));
  assert.ok((await cli('history', '--json')).answer.length > 0, 'its history stays');
});
