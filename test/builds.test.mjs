// Building something: another branch without touching the folder, the dependencies a project needs, what each lane gets
// to know, and what the add-ons change. The whole thing: a real panel, a real agent, and stand-ins for npm and fastlane.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { Agent } from '../agent/main.mjs';
import { addonsEnv, addonsOf } from '../agent/addons.mjs';
import { checkDefinition as check, trimDefinition } from '../shared/definition.mjs';
import { approvalOf } from '../shared/going.mjs';
import { written } from '../shared/i18n.mjs';
import { PRESETS } from '../shared/phases.mjs';
import { createPanel } from '../server/panel.mjs';
import { sha256 } from '../server/store.mjs';
import { programsIn } from './programs.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const checkDefinition = (raw) => check(raw, Object.keys(PRESETS));
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-builds-')));
const base = path.join(box, 'mac');
const top = path.join(box, 'dev/shop');
const app = path.join(top, 'mobile');
const tools = path.join(box, 'tools');
let panel, server, socket, port, agent, web;
/** What the agent asked on the Mac's screen, and what it answers. */
const asked = [];
let allow = false;

const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode });
};
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
// The submodules of these tests are folders, which git doesn't take without saying so.
const GIT = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'protocol.file.allow', GIT_CONFIG_VALUE_0: 'always' };
const gitIn = (folder, ...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env: { ...process.env, ...GIT }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const git = (...args) => gitIn(top, ...args);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 20_000) {
  for (const ends = Date.now() + ms; Date.now() < ends; await wait(40)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`time ran out waiting for: ${what}`);
}
async function call(method, route, json) {
  const response = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { Authorization: `Bearer ${web}`, ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json && JSON.stringify(json) });
  return { status: response.status, body: (response.headers.get('content-type') ?? '').includes('json') ? await response.json() : await response.text() };
}
const appNow = async (id = 'shop') => (await call('GET', '/api/state')).body.apps.find((one) => one.id === id);
async function run(action, inputs = {}, id = 'shop') {
  const { status, body } = await call('POST', '/api/runs', { app: id, action, inputs });
  assert.equal(status, 200, body.error);
  const done = await until(async () => {
    const now = (await call('GET', `/api/runs/${body.run.id}`)).body.run;
    return !['queued', 'running'].includes(now.status) && now;
  }, `${action} to end`);
  return { ...done, log: (await call('GET', `/api/runs/${body.run.id}/log`)).body };
}
/** Where it is written down what was installed in a folder. */
const markOf = (marks, folder) => path.join(marks, sha256(folder).slice(0, 24));
const saveApp = (id, definition) => write(path.join(base, `apps/${id}.json`), { id, name: id, ...definition });

before(async () => {
  // A stand-in for each package manager: it notes how it was called and leaves node_modules.
  for (const name of ['npm', 'pnpm']) write(path.join(tools, name), `#!/bin/sh\n[ "$1" = --version ] && echo 11.20.0 && exit\necho "${name} $* in $PWD" >> "${box}/calls.log"\nmkdir -p node_modules\necho "installed with ${name}"\n`, 0o755);
  // And one for fastlane: it leaves next to its file what it was asked for.
  write(path.join(tools, 'fastlane'), `#!/usr/bin/env node
const fs = require('node:fs');
const [platform, lane, settings, ...rest] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(settings.slice(9), 'utf8'));
fs.writeFileSync(${JSON.stringify(path.join(box, 'asked.json'))}, JSON.stringify({ platform, lane, rest, settings: s, env: process.env }));
console.log('BUILD SUCCESSFUL in 1s');
for (const type of s.format === 'both' ? ['apk', 'aab'] : [s.format ?? 'aab']) fs.writeFileSync(s.output + '/shop.' + type, type);
fs.writeFileSync(s.result, JSON.stringify({ android: s.lastAndroid + 1 }));
`, 0o755);

  write(path.join(app, 'app.json'), { expo: { name: 'Shop', version: '1.0.0', android: { package: 'com.example.shop', versionCode: 4 } } });
  write(path.join(app, 'package.json'), { name: 'shop', dependencies: { expo: '58' } });
  write(path.join(app, 'eas.json'), { build: { staging: { env: { APP_ENV: 'staging' } } } });
  write(path.join(app, '.gitignore'), '.env*\nnode_modules\nsecrets/\n*.local.log\n/out\n');
  write(path.join(top, 'package-lock.json'), '{}');
  write(path.join(app, 'build.sh'), `#!/bin/bash
echo "in $PWD on $(cat where.txt) with $(cat .env | cut -d= -f1)"
echo "the token is $(cut -d= -f2 .env), key $(cat secrets/play.txt)"
[ -e noise.local.log ] && echo "noise came too"
[ -e .env.local ] && echo "with .env.local"
[ -e ../.env ] && echo "the top is $(cut -d= -f2 ../.env)"
[ -e lib/lib.txt ] && echo "the library is $(cat lib/lib.txt)"
code=$(grep -o '"versionCode": [0-9]*' app.json | grep -o '[0-9]*')
sed -i.bak "s/\\"versionCode\\": $code/\\"versionCode\\": $((code + 1))/" app.json; rm app.json.bak
mkdir -p out; echo "$code" > out/shop.aab
`, 0o755);
  write(path.join(app, 'where.txt'), 'main\n');
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  git('checkout', '-q', '-b', 'feat/pay');
  write(path.join(app, 'where.txt'), 'the branch\n');
  git('commit', '-qam', 'feat: pay with a card');
  git('checkout', '-q', 'main');
  write(path.join(app, 'app.json'), read(app, 'app.json').replace('"versionCode": 4', '"versionCode": 9'));
  git('commit', '-qam', 'chore: raise the number');
  // What git ignores and a build needs, and what it doesn't.
  write(path.join(app, '.env'), 'API_TOKEN=token-of-the-shop\n');
  write(path.join(app, 'secrets/play.txt'), 'file-in-a-private-folder');
  write(path.join(app, 'noise.local.log'), 'noise');

  saveApp('shop', {
    folder: app, setup: { kind: 'expo', signing: path.join(box, 'key.properties') }, versions: { version: { file: 'app.json', json: 'expo.version' }, runtime: { file: 'out/runtime.json', json: 'runtime' }, android: { file: 'app.json', json: 'expo.android.versionCode' } },
    actions: [{ id: 'own', group: 'build', label: 'Own', platform: 'android', bumps: ['android'], command: ['./build.sh'], artifacts: [{ kind: 'aab', path: 'out/*.aab' }] }, { id: 'light', group: 'checks', label: 'Light', where: 'mac-light', command: ['true'] }, { id: 'signed', recipe: 'android-build' }, { id: 'list', group: 'build', label: 'List', platform: 'android', command: ['ls', '-A', '.', 'out'] }],
  });
  write(path.join(app, 'out/runtime.json'), { runtime: '1.0' });
  write(path.join(box, 'key.properties'), 'storeFile=x\nstorePassword=the-password-of-the-key\nkeyAlias=upload\n');

  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
  panel.store.setToken('mac', sha256(TOKEN));
  server = http.createServer(panel.handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  socket = http.createServer(panel.handle).on('connection', (connection) => (connection.fromSocket = true));
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
  const programs = programsIn(path.join(box, 'programs'));
  agent = new Agent({ config: { url: `http://127.0.0.1:${port}`, token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] }, base, env: { ...programs, ...GIT, PATH: `${tools}:${programs.PATH}` }, confirm: async (title, text) => (asked.push(text), allow), log: () => {} });
  await agent.start();
  await until(() => agent.connected, 'the agent');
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

test('an app says its branches, and only for what builds', async () => {
  const shop = await until(async () => {
    const one = await appNow();
    return one?.actions[0].inputs.length && one;
  }, 'the branches');
  const [branch] = shop.actions[0].inputs;
  assert.deepEqual([branch.id, branch.type, branch.default], ['branch', 'branch', '']);
  assert.deepEqual(branch.options.map((one) => one.label).sort(), ['feat/pay', 'main']);
  assert.deepEqual(shop.actions[1].inputs, [], 'a quick check takes the folder as it is');
  assert.equal((await call('POST', '/api/runs', { app: 'shop', action: 'own', inputs: { branch: '--upload-pack=x' } })).status, 400);
  assert.equal((await call('POST', '/api/apps/shop/branches')).status, 422, 'git is not asked before anything ran');
});

test('a branch is built in its own copy: with its code, your .env, and without touching your folder', async () => {
  write(path.join(app, 'where.txt'), 'half done work\n');
  const done = await run('own', { branch: 'feat/pay' });
  assert.equal(done.status, 'ok', done.log);
  const copy = path.join(base, 'checkouts/shop');
  assert.match(done.log, /── Branch: feat\/pay/);
  assert.match(done.log, new RegExp(`in ${path.join(copy, 'mobile')} on the branch with API_TOKEN`));
  assert.match(done.log, /Copied from your folder.*mobile\/\.env.*mobile\/secrets\/play\.txt/);
  assert.match(done.log, /the token is \*{17}, key file-in-a-private-folder/, 'what .env has is hidden here too');
  assert.doesNotMatch(done.log, /token-of-the-shop|noise came too/);
  assert.equal(done.git.branch, 'feat/pay');
  assert.equal(done.git.subject, 'feat: pay with a card');
  assert.deepEqual(done.phases.map((phase) => [phase.label, phase.state]), [['Getting the branch', 'done'], ['Installing dependencies', 'done'], ['Running the command', 'done']]);
  assert.equal(done.artifacts[0].name, 'shop.aab');
  // The branch was at 4 and yours at 9: it goes out as 10, and yours knows.
  assert.deepEqual([done.before.android, done.after.android], [9, 10]);
  assert.match(done.log, /this branch was behind, so it goes on from 9/);
  assert.match(read(app, 'app.json'), /"versionCode": 10/);
  assert.equal(read(app, 'where.txt'), 'half done work\n');
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(git('status', '--porcelain').split('\n').length, 2, 'the work that was half done, and the number');
});

test('its dependencies are installed once, and again only when the lock file changes', async () => {
  const calls = () => read(box, 'calls.log').trim().split('\n');
  assert.deepEqual(calls(), [`npm ci --prefer-offline --no-audit --no-fund in ${path.join(base, 'checkouts/shop')}`], 'from the folder with the lock file');
  await run('own', { branch: 'refs/heads/feat/pay' });
  assert.equal(calls().length, 1);
  git('stash', '-q');
  git('checkout', '-q', 'feat/pay');
  write(path.join(top, 'package-lock.json'), '{"new":1}');
  git('commit', '-qam', 'chore: a new package');
  git('checkout', '-q', 'main');
  git('stash', 'pop', '-q');
  assert.equal((await run('own', { branch: 'feat/pay' })).status, 'ok');
  assert.equal(calls().length, 2);
});

test('what is yours in the repository stays as it is: worktrees, configuration and what git ignores', async () => {
  // A worktree of yours, on a disk that isn't connected now.
  const usb = path.join(box, 'usb');
  git('worktree', 'add', '-q', '--detach', usb, 'main');
  fs.renameSync(usb, `${usb}-away`);
  // The server, with a library that a branch brings as a submodule, by an address next to the repository's.
  const lib = path.join(box, 'server/lib.git');
  write(path.join(lib, 'lib.txt'), 'one');
  gitIn(lib, 'init', '-q', '-b', 'main');
  gitIn(lib, 'add', '-A');
  gitIn(lib, 'commit', '-qm', 'lib');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', path.join(box, 'server/shop.git')]);
  git('remote', 'add', 'origin', path.join(box, 'server/shop.git'));
  git('push', '-q', 'origin', 'main', 'feat/pay');
  const colleague = path.join(box, 'colleague');
  execFileSync('git', ['clone', '-q', path.join(box, 'server/shop.git'), colleague]);
  gitIn(colleague, 'checkout', '-q', '-b', 'feat/lib');
  gitIn(colleague, 'submodule', '--quiet', 'add', '../lib.git', 'mobile/lib');
  gitIn(colleague, 'commit', '-qam', 'feat: a library');
  gitIn(colleague, 'push', '-q', 'origin', 'feat/lib');
  git('fetch', '-q', 'origin', 'feat/lib:feat/lib');

  // What git ignores: a file that only reads, one that you delete, and another .env at the top.
  fs.writeFileSync(path.join(top, '.git/info/exclude'), '/.env\n');
  write(path.join(top, '.env'), 'TOP_TOKEN=token-of-the-top\n');
  write(path.join(app, '.env.local'), 'SERVER=https://staging.example.com\n');
  fs.chmodSync(path.join(app, 'secrets/play.txt'), 0o400);
  const config = read(top, '.git/config');
  // A copy that was cut while it was being made, and then deleted. And the branch is from a moment ago: nobody has told
  // the panel yet.
  write(path.join(top, '.git/worktrees/shop/locked'), 'initializing');
  fs.rmSync(path.join(base, 'checkouts'), { recursive: true, force: true });
  const first = await run('own', { branch: 'feat/lib' });
  assert.equal(first.status, 'ok', first.log);
  assert.match(first.log, /with \.env\.local[\s\S]*the top is \*{16}[\s\S]*the library is one/, 'and what the .env of the top says is hidden too');
  assert.equal(read(top, '.git/config'), config);
  fs.renameSync(`${usb}-away`, usb);
  assert.equal(gitIn(usb, 'status', '--porcelain'), '', 'the one of the disk is still a worktree');

  fs.rmSync(path.join(app, '.env.local'));
  // A build that was cut by a power failure leaves this behind.
  const copy = path.join(base, 'checkouts/shop');
  for (const lock of ['index.lock', 'HEAD.lock']) write(path.resolve(copy, gitIn(copy, 'rev-parse', '--git-path', lock)), '');
  const second = await run('own', { branch: 'feat/lib' });
  assert.equal(second.status, 'ok', second.log);
  assert.doesNotMatch(second.log, /with \.env\.local/, 'what you deleted is not in the copy any more');
  fs.rmSync(path.join(top, '.env'));
});

test('a branch of the server is allowed once on the Mac, and what counts is what was built', async () => {
  const colleague = path.join(box, 'colleague');
  const push = (message) => {
    gitIn(colleague, 'commit', '-q', '--allow-empty', '-m', message);
    gitIn(colleague, 'push', '-q', 'origin', 'feat/server');
    return gitIn(colleague, 'log', '-1', '--format=%H');
  };
  gitIn(colleague, 'checkout', '-q', '-b', 'feat/server', 'origin/main');
  push('feat: from somebody else');
  const names = async () => (await appNow()).options.branches.map((one) => one.label);
  assert.ok(!(await names()).some((name) => name.startsWith('origin/')));
  assert.match((await call('POST', '/api/runs', { app: 'shop', action: 'own', inputs: { branch: 'origin/feat/server' } })).body.error, /allowed once on the Mac/);
  asked.length = 0;
  assert.match((await call('POST', '/api/apps/shop/branches', {})).body.error, /wasn't allowed/);
  assert.match(asked[0], /^Let the panel bring and build the branches of the server of this app\?\n\nshop\n/);
  agent.refusedAt = 0;
  allow = true;
  const { branches } = (await call('POST', '/api/apps/shop/branches', {})).body;
  assert.ok(branches.some((one) => one.label === 'origin/feat/server'));
  allow = false;
  assert.equal((await call('POST', '/api/apps/shop/branches', {})).status, 200, 'it does not ask again');
  assert.equal(asked.length, 2);
  // Somebody pushes in the meantime: the latest is what gets built, and what the history says.
  const commit = push('fix: in the last minute');
  const done = await run('own', { branch: 'origin/feat/server' });
  assert.equal(done.status, 'ok', done.log);
  assert.deepEqual([done.git.branch, done.git.commit, done.git.subject], ['origin/feat/server', commit, 'fix: in the last minute']);
  assert.equal((await run('own', { branch: 'origin/main' })).status, 'ok', 'also by the name it has there when it is the same as the one here');
});

test('for everyone goes out what somebody said yes to, and what came after it asks for another yes', async () => {
  const colleague = path.join(box, 'colleague');
  const push = (message) => {
    gitIn(colleague, 'commit', '-q', '--allow-empty', '-m', message);
    gitIn(colleague, 'push', '-q', 'origin', 'feat/server');
    return gitIn(colleague, 'rev-parse', 'HEAD');
  };
  const known = agent.apps.get('shop');
  agent.apps.save({ ...known, actions: [...known.actions, { id: 'ota', group: 'ota', label: 'OTA', audience: 'everyone', command: ['git', 'rev-parse', 'HEAD'] }] });
  await call('POST', '/api/apps/shop/branches', {});
  const now = async (id) => (await call('GET', `/api/runs/${id}`)).body.run;
  const rest = (id) => until(async () => !['queued', 'running'].includes((await now(id)).status) && now(id), 'it to end or to wait');
  const inFront = async (run) => approvalOf(run, await appNow());
  const inputs = { branch: 'refs/remotes/origin/feat/server' };

  // From the page the button is already the yes. Somebody pushes right after it, before this Mac knows.
  const { seen } = await inFront({ action: 'ota', group: 'ota', bumps: [], inputs, asked: null });
  const later = push('fix: nobody has seen this one');
  const { body } = await call('POST', '/api/runs', { app: 'shop', action: 'ota', inputs, seen });
  assert.ok(body.run, String(body.error));
  const back = await rest(body.run.id);
  assert.deepEqual([back.status, back.startedAt, back.command, back.note], ['waiting', null, null, 'It changed between the yes and the moment to start, so nothing was done.']);
  assert.deepEqual(fs.readdirSync(path.join(base, 'runs')).filter((one) => one === back.id), [], 'and nothing of it stays on the Mac');
  const { facts, moved, seen: next } = await inFront(back);
  assert.match(written(facts.find((one) => one.id === 'code').lines[0]), new RegExp(`origin/feat/server · ${later.slice(0, 7)}`), 'it says how it is now');
  assert.match(moved.map(written).join(), /^The code was [0-9a-f]{7} /, 'and how it was');
  assert.equal((await call('POST', `/api/runs/${back.id}/approve`, { seen })).body.changed, true, 'the yes of before is not for this one');
  assert.equal((await call('POST', `/api/runs/${back.id}/approve`, { seen: next })).status, 200);
  const done = await rest(back.id);
  assert.deepEqual([done.status, done.git.commit, done.note], ['ok', later, null]);
  assert.match((await call('GET', `/api/runs/${back.id}/log`)).body, new RegExp(`^${later}$`, 'm'));

  // In the folder, one more file without a commit, or another one, isn't what they saw either. The same one, touched again, is.
  write(path.join(app, 'one.txt'), 'x');
  await agent.sync();
  const ask = async () => (await call('POST', '/api/runs', { app: 'shop', action: 'ota' })).body.run;
  const held = async (work) => {
    agent.claim = async () => {};
    const run = await ask();
    await work();
    delete agent.claim;
    await agent.claim();
    return rest(run.id);
  };
  const other = await held(() => fs.renameSync(path.join(app, 'one.txt'), path.join(app, 'other.txt')));
  assert.equal(other.status, 'waiting');
  assert.deepEqual((await inFront(other)).moved.map(written), ['The uncommitted files were other ones.']);
  await call('POST', `/api/runs/${other.id}/cancel`, {});
  assert.equal((await held(() => write(path.join(app, 'other.txt'), 'x and more'))).status, 'ok');
  fs.rmSync(path.join(app, 'other.txt'));
  agent.apps.save(known);
  await agent.sync();
});

test('the yes for one app is not for another that takes its place', async () => {
  const make = (name) => {
    const folder = path.join(box, 'others', name);
    write(path.join(folder, 'package.json'), { name, scripts: { build: 'true' }, dependencies: { expo: '58' } });
    execFileSync('git', ['init', '-q', '-b', 'main', folder]);
    gitIn(folder, 'add', '-A');
    gitIn(folder, 'commit', '-qm', name);
    gitIn(folder, 'remote', 'add', 'origin', path.join(box, 'server/shop.git'));
    saveApp(name, { name: 'Shop two', folder, actions: [{ id: 'build', group: 'build', label: 'Build', command: ['true'] }] });
    return folder;
  };
  const [good, other] = [make('good'), make('other')];
  await until(() => agent.apps.get('good') && agent.apps.get('other'), 'the apps');
  await until(async () => (await appNow('good')) && (await appNow('other')), 'the panel to know them');
  await run('build', {}, 'good');
  asked.length = 0;
  let answer;
  allow = new Promise((resolve) => (answer = resolve));
  const asking = call('POST', '/api/apps/good/branches', {});
  await until(() => asked.length, 'the question');
  // Its file now says another folder, as when it is deleted and another one is added with the same name.
  saveApp('good', { name: 'Shop two', folder: other, actions: [{ id: 'build', group: 'build', label: 'Build', command: ['true'] }] });
  await until(() => agent.apps.get('good').folder === other, 'the other folder');
  answer(true);
  assert.match((await asking).body.error, /That app is gone/);
  allow = false;
  assert.deepEqual(agent.last('good'), {}, 'nor what was launched counts for the other one');
  assert.match((await call('POST', '/api/apps/good/branches', {})).body.error, /Run something of this app first/);
  assert.ok(fs.existsSync(good));
  for (const name of ['good', 'other']) fs.rmSync(path.join(base, `apps/${name}.json`));
});

test('what git keeps in your folder does not go to a branch that does not have it', async () => {
  const colleague = path.join(box, 'colleague');
  gitIn(colleague, 'checkout', '-qf', '-b', 'feat/typed', 'origin/main');
  gitIn(colleague, 'rm', '-q', 'mobile/app.json');
  write(path.join(colleague, 'mobile/app.config.ts'), 'export default {}');
  gitIn(colleague, 'add', '-A');
  gitIn(colleague, 'commit', '-qm', 'feat: a config with types');
  gitIn(colleague, 'push', '-q', 'origin', 'feat/typed');
  git('fetch', '-q', 'origin', 'feat/typed:feat/typed');
  const { log } = await run('list', { branch: 'feat/typed' });
  assert.match(log, /app\.config\.ts/);
  assert.doesNotMatch(log, /app\.json/);
  assert.match(log, /runtime\.json/, 'a number that git ignores does go');
});

test('a branch without the folder of the app, or with its library in another place', async () => {
  const colleague = path.join(box, 'colleague');
  gitIn(colleague, 'checkout', '-q', '-b', 'feat/empty', 'origin/main');
  gitIn(colleague, 'rm', '-qr', 'mobile');
  gitIn(colleague, 'commit', '-qm', 'chore: without the app');
  const other = path.join(box, 'server/other.git');
  write(path.join(other, 'lib.txt'), 'two');
  gitIn(other, 'init', '-q', '-b', 'main');
  gitIn(other, 'add', '-A');
  gitIn(other, 'commit', '-qm', 'another library');
  gitIn(colleague, 'checkout', '-qf', 'feat/lib');
  gitIn(colleague, 'submodule', '--quiet', 'set-url', 'mobile/lib', '../other.git');
  gitIn(path.join(colleague, 'mobile/lib'), 'fetch', '-q', 'origin');
  gitIn(path.join(colleague, 'mobile/lib'), 'checkout', '-q', '--detach', 'FETCH_HEAD');
  gitIn(colleague, 'commit', '-qam', 'chore: another library');
  gitIn(colleague, 'push', '-q', 'origin', 'feat/empty', 'feat/lib');
  git('fetch', '-q', 'origin', 'feat/empty:feat/empty', 'feat/lib:feat/other-lib');
  assert.match((await run('own', { branch: 'feat/empty' })).error, /doesn't have the folder mobile/);
  const done = await run('own', { branch: 'feat/other-lib' });
  assert.match(done.log, /the library is two/, done.log);
});

test('an install that was cut does not pass for good', async () => {
  const calls = () => read(box, 'calls.log').trim().split('\n').length;
  const before = calls();
  const mark = markOf(path.join(base, 'prepared'), path.join(base, 'checkouts/shop'));
  assert.match(read(mark), /^[0-9a-f]{64}$/);
  write(mark, 'cut');
  assert.equal((await run('own', { branch: 'feat/pay' })).status, 'ok');
  assert.equal(calls(), before + 1);
});

test('two installs at once each leave their own mark', async () => {
  write(path.join(box, 'slow/pnpm'), '#!/bin/sh\nmkdir -p node_modules\nsleep $(cat seconds)\nexit $(cat code)\n', 0o755);
  const marks = path.join(box, 'marks');
  const prepare = (name, seconds, code) => {
    const folder = path.join(box, 'both', name);
    write(path.join(folder, 'package.json'), { name, dependencies: { expo: '58' } });
    write(path.join(folder, 'pnpm-lock.yaml'), name);
    write(path.join(folder, 'seconds'), String(seconds));
    write(path.join(folder, 'code'), String(code));
    write(path.join(box, `${name}.json`), { language: 'en', folder, cwd: folder, platform: 'android', copy: true, marks, prepare: [] });
    return new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, 'agent/prepare.mjs'), path.join(box, `${name}.json`), '--', 'true'], { env: { ...process.env, PATH: `${path.join(box, 'slow')}:${process.env.PATH}` } }, () => resolve(folder)));
  };
  const [good, cut] = await Promise.all([prepare('good', 0.4, 0), prepare('cut', 0.8, 1)]);
  assert.equal(read(markOf(marks, cut)), 'cut');
  assert.match(read(markOf(marks, good)), /^[0-9a-f]{64}$/);
});

test('a branch that is gone, and a command that is not there, say it clearly', async () => {
  git('branch', 'short', 'main');
  await agent.sync();
  const asked = { app: 'shop', action: 'own', inputs: { branch: 'short' } };
  git('branch', '-D', 'short');
  const { body } = await call('POST', '/api/runs', asked);
  const done = await until(async () => {
    const now = (await call('GET', `/api/runs/${body.run.id}`)).body.run;
    return now.status === 'failed' && now;
  }, 'the failure');
  assert.match(done.error, /isn't a branch of this project/);
  assert.equal((await call('GET', '/api/apps/shop/branch?ref=refs/heads/short')).status, 422);
  const head = (await call('GET', '/api/apps/shop/branch?ref=refs/heads/feat/pay')).body;
  assert.deepEqual([head.subject, head.versions.android], ['chore: a new package', 4]);
});

test('a ready-made build gets the flavor, the format, the profile and where everything is', async () => {
  write(path.join(app, 'android/app/build.gradle'), 'android { defaultConfig { applicationId "com.example.shop" }\n flavorDimensions "env"\n productFlavors { dev { dimension "env"; applicationIdSuffix ".dev" }\n prod { dimension "env" } } }');
  await agent.sync();
  const shop = await until(async () => {
    const one = await appNow();
    return one.actions[2].inputs.some((input) => input.id === 'flavor') && one;
  }, 'the flavors');
  assert.deepEqual(shop.actions[2].inputs.map((input) => input.id), ['flavor', 'profile', 'format', 'phones', 'branch']);
  const done = await run('signed', { flavor: 'dev', format: 'both', phones: 'arm64', profile: 'staging' });
  assert.equal(done.status, 'ok', done.log);
  const asked = JSON.parse(read(box, 'asked.json'));
  assert.deepEqual([asked.platform, asked.lane, asked.rest], ['android', 'signed_build', []]);
  const { settings } = asked;
  assert.deepEqual([settings.folder, settings.kind, settings.flavor, settings.buildType, settings.format, settings.phones, settings.androidPackage], [app, 'expo', 'dev', 'release', 'both', 'arm64', 'com.example.shop.dev']);
  assert.deepEqual([settings.android.module, settings.android.root], ['app', 'android']);
  assert.equal(asked.env.APP_ENV, 'staging', 'the variables of the profile of eas.json');
  assert.deepEqual(done.artifacts.map((file) => file.name).sort(), ['shop.aab', 'shop.apk']);
  assert.match(done.log, /Profile staging: APP_ENV/);
  assert.equal((await run('signed', { branch: 'feat/pay' })).status, 'ok');
  assert.equal(JSON.parse(read(box, 'asked.json')).settings.folder, path.join(base, 'checkouts/shop/mobile'));
});

test('the command of the terminal does it all too', async () => {
  write(path.join(base, 'config.json'), { token: TOKEN, tunnel: false, language: 'en', source: ROOT });
  const cli = (...args) => new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, 'bin/fastlane-gui'), ...args], { env: { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1' } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr })));
  assert.match((await cli('branches', 'shop')).out, /feat\/pay {2}[0-9a-f]{9} {2}/);
  // What it doesn't say is as the last time, which was for recent phones and with a profile.
  const built = await cli('run', 'shop', 'signed', '--branch', 'feat/pay', '--flavor', 'dev', '--format', 'apk', '--phones', 'all', '--profile', 'none');
  assert.equal(built.code, 0, built.out);
  assert.match(built.out, /Signed Android app \(dev, feat\/pay\)/);
  assert.match((await cli('projects')).out, /Shop {2}expo {2}.*already there \(shop\)/);

  write(path.join(box, 'dev/orchard/pubspec.yaml'), 'name: orchard\nversion: 1.8.1+41\ndependencies:\n  flutter:\n    sdk: flutter\n');
  write(path.join(box, 'dev/orchard/android/app/build.gradle'), 'android { defaultConfig { applicationId "com.example.orchard" } }');
  const added = await cli('add', path.join(box, 'dev/orchard'), '--name', 'Orchard', '--actions', 'android-build', '--signing', path.join(box, 'key.properties'));
  assert.equal(added.code, 0, added.out);
  assert.match(added.out, /Orchard is in the panel now/);
  assert.deepEqual(JSON.parse(read(base, 'apps/orchard.json')).actions, [{ id: 'android-build', recipe: 'android-build' }]);
  assert.match((await cli('add', path.join(box, 'dev/orchard'))).out, /already in the panel: orchard/);
  assert.equal((await cli('add', path.join(box, 'dev/orchard'), '--actions', 'testflight')).code, 1);
  for (const empty of [['--branch'], ['--branch', ''], ['--branch=']]) assert.match((await cli('run', 'shop', 'own', ...empty)).out, /“--branch” needs a value/, 'it does not build your folder instead');

  assert.equal((await cli('addons', 'orchard', 'on', 'gradle-cache')).code, 0);
  assert.equal((await cli('addons', 'orchard', 'off', 'ccache')).code, 0);
  assert.deepEqual(JSON.parse(read(base, 'apps/orchard.json')).addons, { 'gradle-cache': true, ccache: false });
  assert.match((await cli('addons', 'orchard')).out, /✓ gradle-cache/);
  assert.equal((await cli('addons', 'orchard', 'on', 'nope')).code, 2);

  write(path.join(box, 'robot.json'), { type: 'service_account', client_email: 'robot@example.iam.gserviceaccount.com' });
  assert.match((await cli('accounts', 'add', 'google', '--name', 'Play', '--key', path.join(box, 'robot.json'))).out, /robot@example/);
  assert.match((await cli('accounts')).out, /✓ play {2}Play {2}Google Play/);
  assert.equal((await cli('accounts', 'remove', 'google', 'play')).code, 0);

  assert.match((await cli('allow')).out, /not asking anything/);
  assert.match((await cli('language')).out, /^en/);
  assert.match((await cli('clean')).out, /Deleted: shop/);
  assert.deepEqual(fs.readdirSync(path.join(base, 'checkouts')), []);
  assert.match((await cli('help')).out, /fastlane-gui doctor/);
  // git had the copy noted, and after deleting it the next build makes it again.
  assert.equal((await run('own', { branch: 'feat/pay' })).status, 'ok');
});

test('the add-ons only change the environment, and a no stays a no', () => {
  const definition = (addons) => checkDefinition({ id: 'x', name: 'X', folder: '~/x', setup: { kind: 'expo' }, addons, actions: [{ id: 'a', recipe: 'android-build' }] });
  const toolbox = { known: { tools: { ccache: { path: '/b/ccache', version: '4.14' } }, memory: 32, xcodes: [{ version: '27.1' }] } };
  const env = (addons, more = {}) => addonsEnv(definition(addons), { env: { PATH: '/x', ...more }, base, top: '/top', toolbox });
  assert.deepEqual(env({}), { PATH: '/x' });
  assert.deepEqual(env({ ccache: false }), { PATH: '/x' });
  const all = env({ ccache: true, 'gradle-cache': true, 'gradle-memory': true, 'phone-processors': true }, { GRADLE_OPTS: '-Dmine=1' });
  assert.deepEqual([all.CMAKE_CXX_COMPILER_LAUNCHER, all.CCACHE_BASEDIR, all.USE_CCACHE], ['/b/ccache', '/top', '1']);
  assert.equal(all.GRADLE_OPTS, '-Dmine=1 -Dorg.gradle.caching=true -Dorg.gradle.parallel=true "-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g"');
  assert.equal(all.ORG_GRADLE_PROJECT_reactNativeArchitectures, 'armeabi-v7a,arm64-v8a');
  assert.equal(read(env({ 'xcode-cache': true }).XCODE_XCCONFIG_FILE), 'COMPILATION_CACHE_ENABLE_CACHING = YES\n');

  const kept = checkDefinition(trimDefinition(definition({ ccache: false, 'gradle-cache': true })));
  assert.deepEqual(kept.addons, { ccache: false, 'gradle-cache': true });
  const shown = addonsOf(kept, { kind: 'expo', platforms: ['android', 'ios'] }, toolbox.known);
  assert.deepEqual(shown.find((one) => one.id === 'ccache'), { id: 'ccache', on: false, dismissed: true, missing: null });
  assert.deepEqual(addonsOf(kept, { kind: 'android', platforms: ['android'] }, { tools: {}, memory: 8 }).map((one) => one.id), ['ccache', 'gradle-cache'], 'with little memory it does not offer to use more');
  assert.throws(() => definition({ nope: true }), /nope/);
  assert.throws(() => definition({ ccache: 'yes' }), /true or false/);
});
