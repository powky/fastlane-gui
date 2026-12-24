// The way to a store of somebody who never did it: choosing the files of the keys without writing where they are, the key
// that signs an app, and whether an account gets in before anything is published.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { checkSigning } from '../agent/check.mjs';
import { Agent } from '../agent/main.mjs';
import { createPanel } from '../server/panel.mjs';
import { sha256 } from '../server/store.mjs';
import { ACCOUNT_STEPS, explain, FIRST_STEPS, OLD_KEYS, signingWay, TESTFLIGHT_TESTERS } from '../shared/steps.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-first-')));
const base = path.join(box, 'mac');
const tempo = path.join(box, 'dev/tempo');
let panel, server, socket, port, agent, web;

const write = (file, text, mode) => {
  const target = path.join(box, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof text === 'string' ? text : JSON.stringify(text), { mode });
  return target;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 12_000) {
  for (const ends = Date.now() + ms; Date.now() < ends; await wait(40)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`time ran out waiting for: ${what}`);
}

/** What the stores answer: [expression of the address, what it says]. Nothing of this test gets out to a real one. */
let stores = [];
const asked = [];
const real = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  if (String(url).startsWith('http://127.0.0.1')) return real(url, options);
  const what = `${options.method ?? 'GET'} ${url}`;
  asked.push(what);
  const said = stores.find(([address]) => address.test(what))?.[1];
  if (said instanceof Error) throw said;
  if (options.method === 'DELETE') return new Response(null, { status: 204 });
  return said?.status ? Response.json(said.body, { status: said.status }) : Response.json(said ?? {});
};

async function call(method, route, { token = web, json, headers = {} } = {}) {
  const response = await real(`http://127.0.0.1:${port}${route}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: json && JSON.stringify(json) });
  return { status: response.status, body: await response.json() };
}
/** The same by another name, which fetch doesn't let you say. */
const callAs = (host, route, json, headers = {}) =>
  new Promise((resolve, reject) => {
    const body = JSON.stringify(json);
    const request = http.request({ host: '127.0.0.1', port, path: route, method: 'POST', headers: { Host: host, Authorization: `Bearer ${web}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers } }, (answer) => {
      let text = '';
      answer.on('data', (data) => (text += data)).on('end', () => resolve({ status: answer.statusCode, body: JSON.parse(text) }));
    });
    request.on('error', reject).end(body);
  });
const cli = (...args) =>
  new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, 'bin/fastlane-gui'), ...args], { env: { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1' } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr, ...(args.includes('--json') ? { answer: JSON.parse(stdout) } : {}) })));

before(async () => {
  write('dev/tempo/app.json', { expo: { name: 'Tempo', version: '0.9.0', android: { package: 'com.example.tempo' }, ios: { bundleIdentifier: 'com.example.tempo' } } });
  write('dev/tempo/package.json', { name: 'tempo', dependencies: { expo: '58' } });
  // A stand-in for keytool: it leaves its file, and says which one it was.
  write('java/bin/keytool', '#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = -keystore ] && echo key > "$2"; shift; done\n', 0o755);
  write('mac/config.json', { token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] });
  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared'), hosts: ['releases.example.com'] });
  panel.store.setToken('mac', sha256(TOKEN));
  [server, socket] = [http.createServer(panel.handle), http.createServer(panel.handle).on('connection', (connection) => (connection.fromSocket = true))];
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
  agent = new Agent({ config: { url: `http://127.0.0.1:${port}`, token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] }, base, env: { ...process.env }, confirm: async () => false, log: () => {} });
  await agent.start();
  await until(() => agent.connected && agent.toolbox.known, 'the Mac, and what it has');
  web = (await call('POST', '/api/enter', { token: null, json: { code: (await call('POST', '/mac/code', { token: TOKEN, json: {} })).body.code } })).body.token;
});
after(async () => {
  await agent.stop();
  panel.close();
  for (const one of [server, socket]) {
    one.closeAllConnections();
    one.close();
  }
  globalThis.fetch = real;
  fs.rmSync(box, { recursive: true, force: true });
});

// ── choosing a file ──────────────────────────────────────────────────────────

test('the file of a key is chosen on the Mac, and only where it is comes back', async () => {
  const choose = (json) => call('POST', '/api/files/choose', { json });
  const windows = [];
  let picked = null;
  agent.pickFile = async (about) => (windows.push(about), picked);

  assert.deepEqual((await choose({ what: 'apple' })).body, { file: null }, 'closing the window is not a mistake');
  assert.match((await choose({ what: 'apple' })).body.error, /just said no/, 'but nobody opens one after another');
  agent.refusedAt = 0;

  picked = write('keys/AuthKey_ABC123DEFG.p8', '-----BEGIN PRIVATE KEY-----\nvery-secret\n');
  const apple = await choose({ what: 'apple' });
  assert.deepEqual(apple.body, { file: picked, keyId: 'ABC123DEFG' }, 'its name says which key it is');
  assert.doesNotMatch(JSON.stringify(apple), /very-secret/);
  picked = write('keys/another name.p8', 'x');
  assert.deepEqual((await choose({ what: 'apple' })).body, { file: picked, keyId: null });
  picked = write('keys/play.json', { type: 'service_account', private_key: 'very-secret' });
  assert.deepEqual((await choose({ what: 'google' })).body, { file: picked, keyId: null });
  assert.deepEqual(windows.at(-1).ends, 'json');
  assert.match(windows.at(-1).says, /JSON key/);

  // The window only lets files like that be chosen, and what comes out of it is looked at anyway.
  for (const [what, file, why] of [['google', 'keys/another name.p8', /has to be a \.json file/], ['signing', 'keys/play.json', /has to be a \.properties file/]]) {
    picked = path.join(box, file);
    assert.match((await choose({ what })).body.error, why);
  }
  fs.mkdirSync(path.join(box, 'keys/folder.json'));
  picked = path.join(box, 'keys/folder.json');
  assert.match((await choose({ what: 'google' })).body.error, /isn't a file/);
  const before = windows.length;
  for (const what of ['nope', 'constructor', undefined, { toString: 'google' }]) assert.match((await choose({ what })).body.error, /isn't one of the files of a key/);
  assert.equal(windows.length, before, 'and nothing else opens a window');
});

test('one window at a time, and only for who has the Mac in front', async () => {
  let release;
  agent.pickFile = () => new Promise((resolve) => (release = resolve));
  agent.pick = async () => assert.fail('a second window');
  const first = call('POST', '/api/files/choose', { json: { what: 'google' } });
  await until(() => release, 'the first window');
  for (const route of ['/api/files/choose', '/api/projects/choose']) assert.match((await call('POST', route, { json: { what: 'apple' } })).body.error, /already has a question/, route);
  release(path.join(box, 'keys/play.json'));
  assert.equal((await first).status, 200);

  agent.pickFile = async () => assert.fail('somebody from outside opened a window');
  const far = [['releases.example.com', {}], ['192.168.1.20:4970', {}], ['127.0.0.1', { 'X-Forwarded-For': '192.168.1.30' }]];
  for (const [host, headers] of far) for (const route of ['/api/files/choose', '/api/projects/choose']) {
    const { status, body } = await callAs(host, route, { what: 'google' }, headers);
    assert.deepEqual([status, body.error], [403, 'Open the panel on your Mac to choose it there'], host);
  }
  assert.equal((await call('POST', '/api/files/choose', { token: null, json: { what: 'google' } })).status, 401);
  agent.pickFile = async () => path.join(box, 'keys/play.json');
  assert.equal((await callAs('fastlane.localhost:4970', '/api/files/choose', { what: 'google' })).status, 200, 'the name that the Mac opens it with');
});

test('the window of a key.properties opens in its project', async () => {
  const windows = [];
  agent.pickFile = async (about) => (windows.push(about.from), write('dev/tempo/android/key.properties', 'x=1'));
  await call('POST', '/api/projects/inspect', { json: { folder: tempo } });
  await call('POST', '/api/files/choose', { json: { what: 'signing' } });
  assert.deepEqual(windows, [tempo], 'also before the app is added');
  fs.rmSync(path.join(tempo, 'android'), { recursive: true });
});

// ── the key that signs it ────────────────────────────────────────────────────

test('what is asked for the signing depends on whether the app is on Google Play', () => {
  assert.equal(signingWay({ path: null, onPlay: null }), 'ask');
  assert.equal(signingWay({ path: null, onPlay: false }), 'new');
  assert.equal(signingWay({ path: null, onPlay: true }), 'same');
  for (const onPlay of [null, true, false]) assert.equal(signingWay({ path: '~/key.properties', onPlay }), 'chosen', 'one that is there is not asked');
});

test('not there yet: a new key, made with the Java of the Mac, and always the same one after that', async () => {
  const make = (json) => call('POST', '/api/signing', { json });
  const { javas } = agent.toolbox.known;
  // Homebrew leaves Java where macOS doesn't look for it: the panel knows where it is.
  agent.env = { ...agent.env, PATH: path.join(box, 'nowhere') };
  agent.toolbox.known.javas = [];
  assert.match((await make({ name: 'Tempo', android: 'com.example.tempo' })).body.error, /Java is missing on your Mac/);
  agent.toolbox.known.javas = [{ home: path.join(box, 'java'), version: '17.0.14', major: 17 }];
  assert.match((await make({ name: 'Tempo', android: null })).body.error, /Write the Android package first/);
  const { body } = await make({ name: 'Tempo', android: 'com.example.tempo' });
  assert.deepEqual(body, { path: path.join(base, 'keys/com.example.tempo/key.properties'), created: true });
  assert.deepEqual((await make({ name: 'Tempo', android: 'com.example.tempo' })).body, { ...body, created: false }, 'never another one in its place');
  assert.deepEqual(checkSigning(body.path), { ok: true });
  assert.equal(fs.statSync(body.path).mode & 0o777, 0o600);
  Object.assign(agent.toolbox.known, { javas });
  agent.env = { ...process.env };
});

test('there already: the one of always, and what its key.properties lacks is said without what it holds', async () => {
  const check = async (text) => (await call('POST', '/api/accounts/check', { json: { type: 'signing', file: write('keys/key.properties', text), folder: tempo } })).body;
  write('keys/upload.jks', 'key');
  assert.deepEqual(await check('storeFile=upload.jks\nstorePassword=very-secret\nkeyAlias=upload\nkeyPassword=x\n'), { ok: true }, 'next to it');
  assert.deepEqual(await check('storeFile=upload.jks\nstorePassword=\n# keyAlias=upload\n'), { ok: false, why: 'fields', missing: ['storePassword', 'keyAlias'] });
  assert.deepEqual(await check('storeFile=nowhere.jks\nstorePassword=very-secret\nkeyAlias=upload\n'), { ok: false, why: 'store' });
  write('dev/tempo/android/app/release.jks', 'key');
  assert.deepEqual(await check('storeFile=release.jks\nstorePassword=very-secret\nkeyAlias=upload\n'), { ok: true }, 'or where the project would look for it');
  fs.rmSync(path.join(tempo, 'android'), { recursive: true });
  assert.deepEqual((await call('POST', '/api/accounts/check', { json: { type: 'signing', file: '/nowhere/key.properties' } })).body, { ok: false, why: 'gone' });
  assert.match(explain('signing', { ok: false, why: 'fields', missing: ['storePassword', 'keyAlias'] }).title, /has no storePassword, keyAlias/);
});

test('an app with nothing connected ends with something that builds, and one that waits for its key says so', async () => {
  const { path: signing } = (await call('POST', '/api/signing', { json: { name: 'Tempo', android: 'com.example.tempo' } })).body;
  const { id } = (await call('POST', '/api/apps', { json: { folder: tempo, recipes: ['android-build', 'ios-simulator'], setup: { signing } } })).body;
  const app = async () => (await call('GET', '/api/state')).body.apps.find((one) => one.id === id);
  assert.deepEqual((await app()).keys.map((key) => [key.need, key.ok]), [['signing', true]]);
  assert.equal((await call('PATCH', `/api/apps/${id}`, { json: { setup: { signing: null } } })).status, 200);
  assert.deepEqual((await app()).keys.map((key) => [key.need, key.ok, key.missing]), [['signing', false, ['not chosen']]]);
  // What is solved with a press is saved on its own, with nothing else of what is on the screen.
  assert.equal((await call('PATCH', `/api/apps/${id}`, { json: { setup: { signing } } })).status, 200);
  assert.deepEqual([(await app()).setup.signing, (await app()).actions.map((one) => one.recipe)], [signing, ['android-build', 'ios-simulator']]);
});

// ── whether an account gets in ───────────────────────────────────────────────

const GOOGLE = { type: 'google', id: 'play', app: 'com.example.tempo' };
const APPLE = { type: 'apple', id: 'apple', app: 'com.example.tempo' };
const check = async (json) => (await call('POST', '/api/accounts/check', { json })).body;
const TOKEN_OK = [/oauth2/, { access_token: 'pass' }];
const DRAFT = [/POST .*\/edits$/, { id: 'draft' }];
const no = (status, message) => ({ status, body: { error: { code: status, message } } });

test('an account of Google Play is asked for that app, and what is missing comes with its name', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = write('keys/play.json', { type: 'service_account', client_email: 'robot@example.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  assert.deepEqual((await call('POST', '/api/accounts', { json: { type: 'google', name: 'Play', key } })).body, { type: 'google', id: 'play' });
  asked.length = 0;

  const tracks = (...releases) => [[/\/tracks$/, { tracks: [{ track: 'production' }, { track: 'internal', releases }] }], TOKEN_OK, DRAFT];
  stores = tracks({ status: 'completed', versionCodes: ['1'] });
  assert.deepEqual(await check(GOOGLE), { ok: true });
  assert.deepEqual(asked.map((one) => one.split(' ')[0]), ['POST', 'POST', 'GET', 'DELETE'], 'a pass, a draft, a look, and the draft is thrown away');
  assert.ok(asked.every((one) => /com\.example\.tempo|oauth2/.test(one)));
  stores = tracks({ status: 'draft', versionCodes: ['1'] });
  assert.deepEqual(await check(GOOGLE), { ok: false, why: 'draft' }, 'uploaded, and never sent out');
  stores = tracks();
  assert.deepEqual(await check(GOOGLE), { ok: false, why: 'draft' });

  const says = async (answer) => {
    stores = [TOKEN_OK, [/\/edits$/, answer]];
    return check(GOOGLE);
  };
  assert.deepEqual(await says(no(404, 'Package not found: com.example.tempo.')), { ok: false, why: 'first', said: 'Package not found: com.example.tempo.' });
  assert.equal((await says(no(403, 'The caller does not have permission'))).why, 'invite');
  assert.equal((await says(no(401, 'The current user has insufficient permissions to perform the requested operation.'))).why, 'invite');
  assert.equal((await says(no(401, 'Request had invalid authentication credentials.'))).why, 'key');
  const off = await says(no(403, 'Google Play Android Developer API has not been used in project 123456789012 before or it is disabled. Enable it by visiting https://elsewhere.example.com then retry.'));
  assert.deepEqual([off.why, off.project], ['api', '123456789012']);
  assert.equal(explain('google', off, 'com.example.tempo').link.url, 'https://console.cloud.google.com/apis/library/androidpublisher.googleapis.com?project=123456789012', 'the address is ours, whatever the answer says');
  assert.deepEqual(await says(no(500, 'Backend error')), { ok: false, why: 'other', said: 'Backend error' });
  stores = [[/oauth2/, { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } }]];
  assert.equal((await check(GOOGLE)).why, 'key', 'a key that was deleted');
  stores = [[/oauth2/, Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })]];
  assert.deepEqual(await check(GOOGLE), { ok: false, why: 'offline' });
});

test('what a key has inside never comes out, not even when it is broken', async () => {
  const file = path.join(box, 'keys/play.json');
  const good = fs.readFileSync(file, 'utf8');
  stores = [TOKEN_OK, DRAFT];
  for (const broken of ['very-secret { not json', JSON.stringify({ type: 'service_account', client_email: 'x', private_key: 'very-secret' })]) {
    fs.writeFileSync(file, broken);
    assert.deepEqual(await check(GOOGLE), { ok: false, why: 'key' });
  }
  fs.rmSync(file);
  assert.deepEqual(await check(GOOGLE), { ok: false, why: 'gone' });
  fs.writeFileSync(file, good);
  assert.match((await call('POST', '/api/accounts/check', { json: { ...GOOGLE, id: 'other' } })).body.error, /That account is gone/);
  for (const app of [null, '../../x', 'com.example/app?x=1']) assert.match((await call('POST', '/api/accounts/check', { json: { ...GOOGLE, app } })).body.error, /Say of which app/, String(app));
});

test('while something of the app is being published nobody opens another draft', async () => {
  asked.length = 0;
  agent.runs.set('20260101000000-aaaa', { info: { app: 'tempo' } });
  assert.deepEqual(await check(GOOGLE), { ok: false, why: 'busy' });
  agent.runs.delete('20260101000000-aaaa');
  assert.deepEqual(asked, []);
});

test('and one of App Store Connect the same: the app that is not there yet, the key, the role and the agreement', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = write('keys/AuthKey_ABC123DEFG.p8', privateKey.export({ type: 'pkcs8', format: 'pem' }));
  assert.equal((await call('POST', '/api/accounts', { json: { type: 'apple', name: 'Apple', team: 'AB12CD34EF', keyId: 'ABC123DEFG', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key } })).status, 200);
  const says = async (answer) => {
    stores = [[/appstoreconnect\.apple\.com/, answer]];
    return check(APPLE);
  };
  const apple = (status, detail) => ({ status, body: { errors: [{ status: String(status), detail }] } });
  assert.deepEqual(await says({ data: [{ id: '1', attributes: { bundleId: 'com.example.tempo', name: 'Tempo', primaryLocale: 'en-US' } }] }), { ok: true, name: 'Tempo' });
  assert.deepEqual(await says({ data: [{ id: '2', attributes: { bundleId: 'com.example.tempo.beta', name: 'Beta' } }] }), { ok: false, why: 'first' }, 'one that only starts like it is another app');
  assert.equal((await says(apple(401, 'Provide a properly configured and signed bearer token'))).why, 'key');
  assert.equal((await says(apple(403, 'The API key in use does not allow this request'))).why, 'role');
  assert.equal((await says(apple(403, 'A required agreement is missing or has expired.'))).why, 'agreement');
  assert.deepEqual(await says(Object.assign(new Error('late'), { name: 'TimeoutError' })), { ok: false, why: 'offline' });
  fs.writeFileSync(key, '-----BEGIN PRIVATE KEY-----\nvery-secret\n-----END PRIVATE KEY-----\n');
  assert.deepEqual(await check(APPLE), { ok: false, why: 'key' });
});

test('it is only asked when somebody wants to know', async () => {
  asked.length = 0;
  await agent.sync();
  await call('GET', '/api/state');
  await call('PATCH', '/api/apps/tempo', { json: { recipes: ['google-play', 'testflight'], setup: { google: 'play', apple: 'apple' } } });
  assert.deepEqual(asked, []);
});

test('the command says the same: whether an app gets in, and the steps to get there', async () => {
  // The command talks to the panel, and it is the agent of this test who asks the stores.
  stores = [TOKEN_OK, [/\/edits$/, no(403, 'The caller does not have permission')], [/appstoreconnect/, { data: [] }]];
  const { code, answer } = await cli('accounts', 'check', 'tempo', '--json');
  assert.equal(code, 1);
  assert.deepEqual(answer.map((one) => [one.type, one.ok, one.why]), [['signing', true, null], ['google', false, 'invite'], ['apple', false, 'key']]);
  assert.equal(answer[1].email, 'robot@example.com');
  assert.match((await cli('accounts', 'check', 'tempo')).out, /✓ It has everything[\s\S]*✗ Google Play doesn't let it into com\.example\.tempo\n {4}1\. Press “Invite new users”[^\n]*\n {4}2\. [^\n]*\n {4}3\. [^\n]*\n[\s\S]*robot@example\.com[\s\S]*users-and-permissions/);
  for (const type of ['google', 'apple', 'signing']) {
    const parts = (await cli('accounts', 'steps', type, '--json')).answer;
    assert.ok(parts.flatMap((part) => part.steps).every((step) => step.title && step.text), type);
    assert.match((await cli('accounts', 'steps', type)).out, /1\. /);
  }
  assert.equal((await cli('accounts', 'steps', 'nope')).code, 2);
});

test('every step goes to a page of the store itself, over https', () => {
  const all = [...ACCOUNT_STEPS.google, ...ACCOUNT_STEPS.apple, ...FIRST_STEPS, ...OLD_KEYS, TESTFLIGHT_TESTERS];
  for (const why of ['key', 'api', 'invite', 'first', 'draft']) all.push(explain('google', { ok: false, why }, 'com.example.app'));
  for (const why of ['key', 'agreement', 'role', 'first']) all.push(explain('apple', { ok: false, why }, 'com.example.app'));
  for (const step of all) {
    // Either it is a sentence, or a few things to do in order: not a paragraph with five names of buttons.
    assert.ok(step.title && (step.text || (step.steps.length > 1 && step.steps.every((one) => one.length < 120))), JSON.stringify(step));
    for (const link of [step.link, step.more].filter(Boolean)) assert.match(link.url, /^https:\/\/(console\.cloud|play|support)\.google\.com\/|^https:\/\/(appstoreconnect|developer)\.apple\.com(\/|$)/);
  }
  assert.equal(explain('google', { ok: false, why: 'other', said: 'Backend error' }, 'x').said, 'Backend error');
});
