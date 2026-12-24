// The way to a store of somebody who never did it: choosing the files of the keys without writing where they are.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { Agent } from '../agent/main.mjs';
import { createPanel } from '../server/panel.mjs';
import { sha256 } from '../server/store.mjs';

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
