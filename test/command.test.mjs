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
const shop = path.join(box, 'dev/shop');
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
  allow = false;
  assert.equal(agent.apps.get('shop').actions.find((one) => one.id === 'to-everyone').audience, 'everyone', 'an update of the JavaScript reaches everyone unless somebody says otherwise');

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

test('and taken out, without touching its folder', async () => {
  assert.deepEqual((await cli('remove', 'shop', '--json')).answer, { removed: 'shop' });
  assert.equal(agent.apps.get('shop'), null);
  assert.ok(fs.existsSync(path.join(shop, 'app.json')));
  assert.ok((await cli('history', '--json')).answer.length > 0, 'its history stays');
});
