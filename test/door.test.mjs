// The door: nothing of the panel is answered without the token that a session leaves, whichever the way in. Each of them is
// tried as a person uses it, and as somebody who wants to get around it.

import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { Attempts, momentOf, newRecovery, newSecret, numbersAt, recoveryPrint } from '../server/auth.mjs';
import { createDoor } from '../server/door.mjs';
import { createPanel } from '../server/panel.mjs';
import { Challenges } from '../server/passkeys.mjs';
import { sha256, Store } from '../server/store.mjs';
import { PASSWORD } from './enter.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const box = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-door-'));
let panel, server, port;
let clock = 0;
let count = 0;

const open = async (name = `panel-${count++}`) => {
  panel = createPanel({ data: path.join(box, name), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared'), now: () => Date.now() + clock });
  panel.store.setToken('mac', sha256(TOKEN));
};
/** Asks as a page would: by its name, with the token that it has. Each one by its own connection: a slow machine closes the others. */
const call = (method, route, { token = null, json, host = `fastlane.localhost:${port}`, headers = {} } = {}) =>
  new Promise((resolve, reject) => {
    const body = json === undefined ? '' : JSON.stringify(json);
    http.request({ agent: false, host: '127.0.0.1', port, method, path: route, headers: { Host: host, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json === undefined ? {} : { 'Content-Type': 'application/json' }), 'Content-Length': Buffer.byteLength(body), ...headers } }, (response) => {
      let text = '';
      response.on('data', (data) => (text += data)).on('end', () => resolve({ status: response.statusCode, body: /json/.test(response.headers['content-type'] ?? '') ? JSON.parse(text) : text }));
    }).on('error', reject).end(body);
  });
const mac = (method, route, json) => call(method, route, { token: TOKEN, json });
/** What a tunnel brings from the street, by the name that was opened. */
const street = { host: 'panel.example.com', headers: { 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https' } };
const openStreet = () => mac('POST', '/mac/remote', { kind: 'proxy', address: 'https://panel.example.com', person: true });
/** The first day: the link of the Mac, and the password. */
async function start(more = {}) {
  const { code } = (await mac('POST', '/mac/code', {})).body;
  return (await call('POST', '/api/start', { json: { code, password: PASSWORD }, ...more })).body;
}
const login = (json, more = {}) => call('POST', '/api/login', { json: { password: PASSWORD, ...json }, ...more });
const isIn = async (token, more = {}) => (await call('GET', '/api/state', { token, ...more })).status === 200;

before(async () => {
  server = http.createServer((req, res) => panel.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
});
beforeEach(async () => {
  panel?.close();
  clock = 0;
  await open();
});
after(() => {
  panel.close();
  server.closeAllConnections();
  server.close();
  fs.rmSync(box, { recursive: true, force: true });
});

// ── nothing without a token ──────────────────────────────────────────────────

/** A route as somebody would ask for it, with something in each of its pieces. */
const real = (route) => route.slice(1, -1).replaceAll('([0-9]{14}-[0-9a-f]{4})', '20261225100000-abcd').replaceAll('([a-z0-9-]{1,40})', 'demo').replaceAll('([^/]{1,200})', 'app.apk').replaceAll('(\\d+)', '1')
  .replaceAll('([0-9a-f]{24})', 'a'.repeat(24)).replaceAll('([0-9a-f]{16})', 'a'.repeat(16)).replaceAll('([\\w-]{1,1400})', 'abc').replaceAll('(google|apple)', 'google').replaceAll('(android|ios)', 'android').replace(/\(\[[^)]*\)/g, 'abc');

test('no route answers without a token, except the ones that give one', async () => {
  const free = panel.routes.filter(({ who }) => who === 'anyone').map(({ method, route }) => `${method} ${route}`).sort();
  assert.deepEqual(free, ['GET ^/api/session$', 'POST ^/api/enter$', 'POST ^/api/login$', 'POST ^/api/login/passkey$', 'POST ^/api/passkey$', 'POST ^/api/recover$', 'POST ^/api/start$']);
  assert.ok(panel.routes.every(({ route }) => new RegExp(route).test(real(route))), 'each one is asked by an address of its own');
  const closed = panel.routes.filter(({ who }) => who !== 'anyone');
  assert.ok(closed.length > 60, String(closed.length));

  const { token: over } = await start();
  await call('POST', '/api/logout', { token: over });
  const { token: old } = (await login()).body;
  clock += 31 * 24 * 3600e3;
  const tokens = { 'without one': null, 'one that is made up': randomBytes(32).toString('base64url'), 'one that was closed': over, 'one that nobody used for a month': old, 'the password itself': 'a-long-password-for-tests', 'the print of one': sha256(old) };
  for (const { method, route } of closed) {
    for (const [what, token] of Object.entries(tokens)) {
      const { status, body } = await call(method, real(route), { token, json: method === 'GET' ? undefined : {} });
      assert.equal(status, 401, `${method} ${route}, ${what}: ${JSON.stringify(body)}`);
      assert.deepEqual(body, { error: 'Sign in first' });
    }
  }
  // By any other way of saying it, there is nothing either.
  for (const route of ['/api/state/', '/API/state', '/api//state', '/./api/state', '/api/state?token=x', '/api/state#x', '/icons/x.png', `/download/${'a'.repeat(24)}/app.apk`, '/panel.db', '/server/panel/panel.db']) assert.notEqual((await call('GET', route)).status, 200, route);
  for (const headers of [{ Cookie: 'session=x' }, { Authorization: 'Basic Zm9vOmJhcg==' }, { Authorization: 'Bearer ' }, { 'X-Forwarded-For': '127.0.0.1' }]) assert.equal((await call('GET', '/api/state', { headers })).status, 401, JSON.stringify(headers));
  // The page itself is the same for everybody, and says nothing of what there is inside.
  const page = await call('GET', '/');
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.body, /demo|session|token/);
});

test('a session is one thing and the Mac is another: neither does what the other does', async () => {
  const { token } = await start();
  const ofMac = panel.routes.filter((one) => one.who === 'mac');
  assert.ok(ofMac.length > 15, String(ofMac.length));
  for (const { method, route } of ofMac) assert.equal((await call(method, real(route), { token, json: method === 'GET' ? undefined : {} })).status, 403, `${method} ${route}`);
  assert.equal((await call('POST', '/mac/password', { token, json: { next: 'another long password' } })).status, 403);
  // Its token opens nothing that comes from the street, by any name.
  await openStreet();
  assert.equal((await call('GET', '/api/state', { ...street, token: TOKEN })).status, 401);
  assert.equal((await mac('POST', '/api/link', {})).status, 403, 'and the Mac makes no sessions either');
});

// ── the first day ────────────────────────────────────────────────────────────

test('until there is a password nobody is in, and only the Mac can make the link that creates it', async () => {
  assert.deepEqual((await call('GET', '/api/session')).body, { ok: false, hasPassword: false, passkey: false, recovery: false });
  for (const [route, json] of [['/api/login', { password: PASSWORD }], ['/api/recover', { code: 'x', password: PASSWORD }], ['/api/login/passkey', { id: 'x' }]]) assert.equal((await call('POST', route, { json })).status, 409, route);
  assert.equal((await call('POST', '/api/enter', { json: { code: 'x' } })).status, 401);
  assert.equal((await call('POST', '/mac/code', { json: {} })).status, 401);
  for (const code of [undefined, null, '', 'x', ['x'], randomBytes(16).toString('base64url')]) assert.equal((await call('POST', '/api/start', { json: { code, password: PASSWORD } })).status, 401, String(code));

  const { code } = (await mac('POST', '/mac/code', {})).body;
  // One that isn't good doesn't spend the link.
  for (const password of [undefined, '', 'short', 'a'.repeat(201), 'aaaaaaaaaaaaaa', 'Password 2026', { length: 20 }]) assert.equal((await call('POST', '/api/start', { json: { code, password } })).status, 400, String(password));
  await openStreet();
  assert.equal((await call('POST', '/api/start', { ...street, json: { code, password: PASSWORD } })).status, 403, 'nor from the street, with the link in the hand');
  const { status, body } = await call('POST', '/api/start', { json: { code, password: PASSWORD } });
  assert.equal(status, 200);
  assert.ok(await isIn(body.token));
  assert.match(body.recovery, /^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{5}$/);
  assert.equal((await call('POST', '/api/start', { json: { code, password: 'another long password' } })).status, 409, 'it is created once');
  assert.equal((await mac('POST', '/mac/code', {})).body.code, null, 'and there is no link that gets in without it');
});

test('two at once with the same link: only one creates it', async () => {
  const { code } = (await mac('POST', '/mac/code', {})).body;
  const all = await Promise.all(['one of the passwords', 'the other password', 'and one more of them'].map((password) => call('POST', '/api/start', { json: { code, password } }).then((answer) => [password, answer])));
  const won = all.filter(([, { status }]) => status === 200);
  assert.deepEqual([won.length, all.filter(([, { status }]) => status === 409).length], [1, 2]);
  assert.equal((await login({ password: won[0][0] })).status, 200);
});

test('that link lasts for 15 minutes, which is what it takes to choose a good one', async () => {
  const { code } = (await mac('POST', '/mac/code', {})).body;
  clock += 14 * 60e3;
  assert.equal((await call('POST', '/api/start', { json: { code, password: 'short' } })).status, 400);
  clock += 2 * 60e3;
  assert.equal((await call('POST', '/api/start', { json: { code, password: PASSWORD } })).status, 401);
});

test('a panel of before without a password lets out the ones that were in', async () => {
  const token = randomBytes(32).toString('base64url');
  panel.store.addSession(token, 'Firefox on Mac');
  assert.equal(await isIn(token), false, 'not even while it is running');
  const name = `panel-${count - 1}`;
  panel.close();
  await open(name);
  assert.deepEqual(panel.store.sessions(), []);
  const { token: mine } = await start();
  assert.deepEqual([await isIn(mine), await isIn(token)], [true, false]);
});

// ── the password again ───────────────────────────────────────────────────────

test('what makes another way in asks who it is again, and for a few minutes it does not', async () => {
  const { token } = await start();
  const asks = async (method, route, json = {}) => {
    const { status, body } = await call(method, route, { token, json });
    return status === 403 && body.prove === true;
  };
  const all = [['POST', '/api/password', { next: 'another long password' }], ['POST', '/api/passkeys/new'], ['POST', '/api/second-step'], ['DELETE', '/api/second-step'], ['POST', '/api/recovery'], ['PUT', '/api/idle', { idle: '1h' }], ['POST', '/api/link'], ['DELETE', '/api/passkeys/x']];
  assert.equal((await call('GET', '/api/prove', { token })).status, 200, 'whoever just wrote it has shown it');
  clock += 6 * 60e3;
  for (const [method, route, json] of all) assert.equal(await asks(method, route, json), true, route);
  assert.equal((await login()).status, 200, 'and nothing changed');
  assert.equal((await call('POST', '/api/prove', { token, json: { password: 'not this one' } })).status, 403);
  assert.equal((await call('POST', '/api/prove', { token, json: { password: PASSWORD } })).status, 200);
  for (const [method, route, json] of all.slice(1)) assert.equal(await asks(method, route, json), false, route);
  // It is of that session, and of no other.
  const { token: other } = (await login()).body;
  clock += 6 * 60e3;
  assert.equal((await call('POST', '/api/prove', { token: other, json: { password: PASSWORD } })).status, 200);
  assert.equal(await asks('POST', '/api/link'), true);
  // Nor is it guessed from there.
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await call('POST', '/api/prove', { token, json: { password: `wrong ${i}` } })).status);
  assert.deepEqual(codes, [403, 403, 403, 403, 403, 429]);
});

test('changing the password puts the others out, and a session that was closed meanwhile changes nothing', async () => {
  const { token } = await start();
  const { token: phone } = (await login()).body;
  const next = 'another long password';
  const changed = await call('POST', '/api/password', { token, json: { next } });
  assert.equal(changed.status, 200);
  // The device that does it stays in with another token: a copy of the one that it had opens nothing either.
  const mine = changed.body.token;
  assert.deepEqual([await isIn(mine), await isIn(token), await isIn(phone), (await login()).status, (await login({ password: next })).status], [true, false, false, 401, 200]);
  assert.equal((await call('GET', '/api/prove', { token: mine })).status, 200, 'and it is not asked again who it is');
  // Somebody at the Mac starts over while it is being made.
  const late = assert.rejects(call('POST', '/api/password', { token: mine, json: { next: 'the one of somebody else' } }), { code: 'ECONNRESET' });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await mac('POST', '/mac/reset-password', { person: true });
  await late;
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal((await call('GET', '/api/session')).body.hasPassword, false, 'nor does it change it once nobody hears the answer');
});

test('closing a session cuts what it had half asked for, and its number is of nobody else', async () => {
  const { token } = await start();
  const { token: lost } = (await login()).body;
  const list = async () => (await call('GET', '/api/sessions', { token })).body.sessions;
  const { id } = (await list()).find((one) => !one.current);
  // It starts to ask for something, and keeps the end for later.
  const socket = net.connect(port, '127.0.0.1');
  let said = '';
  const over = new Promise((resolve) => socket.on('data', (data) => (said += data)).on('error', () => {}).on('close', resolve));
  const body = JSON.stringify({ next: 'the one of whoever found it' });
  socket.write(`POST /api/password HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ${lost}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body.slice(0, 10)}`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal((await call('DELETE', `/api/sessions/${id}`, { token })).status, 200);
  socket.write(body.slice(10));
  await over;
  assert.equal(said, '');
  assert.equal((await login()).status, 200, 'the password is the same');
  assert.ok(!(await list()).some((one) => one.id === id), 'and the new one has another number');
  // The one that closes itself gets its answer.
  assert.deepEqual(await call('POST', '/api/logout', { token }), { status: 200, body: { ok: true } });
});

test('what a closed session was waiting for from the Mac is not told to it', async () => {
  const { token } = await start();
  const { token: lost } = (await login()).body;
  // A Mac that thinks about it until it is told to answer.
  const asked = [];
  const agent = http.get({ agent: false, host: '127.0.0.1', port, path: '/agent/events', headers: { Host: 'localhost', Authorization: `Bearer ${TOKEN}` } }, (response) =>
    response.on('data', (data) => String(data).split('\n\n').filter((one) => one.startsWith('data: ')).map((one) => JSON.parse(one.slice(6))).filter(({ type }) => type === 'ask').forEach((one) => asked.push(one.id))).on('error', () => {})).on('error', () => {});
  const until = async (work) => { for (let i = 0; i < 100 && !work(); i++) await new Promise((resolve) => setTimeout(resolve, 20)); assert.ok(work()); };
  await until(() => panel.agent.online);
  const ends = (who) => call('GET', '/api/projects', { token: who }).then(({ status, body }) => [status, body.projects], (error) => error.code);
  const [theirs, mine] = [ends(lost), ends(token)];
  await until(() => asked.length === 2);
  const { id } = (await call('GET', '/api/sessions', { token })).body.sessions.find((one) => !one.current);
  assert.equal((await call('DELETE', `/api/sessions/${id}`, { token })).status, 200);
  for (const one of asked) assert.equal((await mac('POST', `/agent/replies/${one}`, { ok: true, result: { projects: ['~/dev/mine'] } })).status, 200);
  assert.deepEqual([await theirs, await mine], ['ECONNRESET', [200, ['~/dev/mine']]]);
  agent.destroy();
});

test('a device that nobody uses is out after what its owner chose, with its page open too', async () => {
  const { token } = await start();
  assert.equal((await call('GET', '/api/access', { token })).body.idle, '30d');
  clock += 29 * 24 * 3600e3;
  assert.ok(await isIn(token), 'used, it goes on');
  clock += 29 * 24 * 3600e3;
  assert.ok(await isIn(token));
  await call('POST', '/api/prove', { token, json: { password: PASSWORD } });
  for (const idle of ['2h', '', null, 'constructor']) assert.equal((await call('PUT', '/api/idle', { token, json: { idle } })).status, 400, String(idle));
  assert.equal((await call('PUT', '/api/idle', { token, json: { idle: '1h' } })).body.idle, '1h');
  // Somebody left it open and went away.
  const over = new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: '/api/events', headers: { Host: 'localhost', Authorization: `Bearer ${token}` } }, (response) => response.resume().on('close', resolve)).on('error', reject));
  await new Promise((resolve) => setTimeout(resolve, 100));
  clock += 61 * 60e3;
  assert.equal(await isIn(token), false);
  await over;
});

// ── getting back in ──────────────────────────────────────────────────────────

test('the recovery code creates another password, once, and puts everybody out', async () => {
  const { token, recovery } = await start();
  const next = 'the password of after';
  assert.equal((await call('POST', '/api/recover', { json: { code: recovery, password: 'short' } })).status, 400, 'one that is not good does not spend it');
  assert.equal((await call('POST', '/api/recover', { json: { code: newRecovery(), password: next } })).status, 401);
  // Written by hand: without its dashes, in small letters, and with the letters that look like numbers.
  const byHand = recovery.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l');
  const { status, body } = await call('POST', '/api/recover', { json: { code: byHand, password: next } });
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual([await isIn(body.token), await isIn(token), (await login()).status, (await login({ password: next })).status], [true, false, 401, 200]);
  assert.notEqual(body.recovery, recovery);
  assert.equal((await call('POST', '/api/recover', { json: { code: recovery, password: PASSWORD } })).status, 401, 'it works once');
  assert.equal(JSON.stringify(panel.store.db.prepare('SELECT * FROM settings').all()).includes(body.recovery), false, 'and only its print is kept');
  // Two at once with the same one.
  const two = await Promise.all([1, 2].map((i) => call('POST', '/api/recover', { json: { code: body.recovery, password: `the password number ${i}` } })));
  assert.deepEqual(two.map((one) => one.status).sort(), [200, 401]);
  // From the street too, which is where somebody without their password is.
  await openStreet();
  const last = two.find((one) => one.status === 200).body.recovery;
  const outside = await call('POST', '/api/recover', { ...street, json: { code: last, password: PASSWORD } });
  assert.equal(outside.status, 200);
  assert.equal((await call('GET', '/api/sessions', { ...street, token: outside.body.token })).body.sessions[0].place, 'outside');
});

test('neither the code nor the password is guessed', async () => {
  await start();
  await openStreet();
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await call('POST', '/api/recover', { ...street, json: { code: newRecovery(), password: PASSWORD } })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
  assert.equal((await login({}, street)).status, 429, 'the wrong ones of one count for the other');
  assert.equal((await login()).status, 200, 'and whoever is at home gets in');
});

test('from the Mac it is changed without the one of before, or started over by a person', async () => {
  const { token, recovery } = await start();
  const changed = await mac('POST', '/mac/password', { next: 'the one from the terminal' });
  assert.equal(changed.status, 200);
  assert.match(changed.body.recovery, /^(\w{5}-){4}\w{5}$/);
  assert.notEqual(changed.body.recovery, recovery);
  assert.equal(await isIn(token), false);
  assert.equal((await login({ password: 'the one from the terminal' })).status, 200);
  assert.equal((await mac('POST', '/mac/reset-password', {})).status, 403, 'no program does it by accident');
  assert.equal((await mac('POST', '/mac/reset-password', { person: true })).status, 200);
  assert.deepEqual((await call('GET', '/api/session')).body, { ok: false, hasPassword: false, passkey: false, recovery: false });
  assert.equal((await call('POST', '/api/recover', { json: { code: recovery, password: PASSWORD } })).status, 409);
  // The first one from the terminal comes with its code.
  assert.match((await mac('POST', '/mac/password', { next: PASSWORD })).body.recovery, /^(\w{5}-){4}\w{5}$/);
});

// ── the second step ──────────────────────────────────────────────────────────

test('the numbers are the ones of every app', () => {
  // The example of the standard, RFC 6238, with its secret.
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  for (const [second, numbers] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']]) assert.equal(numbersAt(secret, Math.floor(second / 30)), numbers);
  assert.match(newSecret(), /^[A-Z2-7]{32}$/);
  const now = 1_700_000_000_000;
  const step = Math.floor(now / 30e3);
  for (const near of [-1, 0, 1]) assert.equal(momentOf(secret, numbersAt(secret, step + near), { now }), step + near, String(near));
  for (const far of [-2, 2]) assert.equal(momentOf(secret, numbersAt(secret, step + far), { now }), null, String(far));
  assert.equal(momentOf(secret, ` ${numbersAt(secret, step).replace(/^.../, '$& ')}`, { now }), step, 'with the space that the app shows');
  assert.equal(momentOf(secret, numbersAt(secret, step), { now, last: step }), null, 'they work once');
  for (const odd of ['', '12345', '1234567', 'abcdef', null, undefined, {}, '１２３４５６']) assert.equal(momentOf(secret, odd, { now }), null, String(odd));
});

test('with the second step the password goes half way, and the numbers work once', async () => {
  const { token, recovery } = await start();
  const { secret, url } = (await call('POST', '/api/second-step', { token })).body;
  assert.equal(url, `otpauth://totp/fastlane-gui:fastlane.localhost?secret=${secret}&issuer=fastlane-gui`);
  const now = (ahead = 0) => numbersAt(secret, Math.floor((Date.now() + clock) / 30e3) + ahead);
  assert.equal((await login()).status, 200, 'until it says its first numbers, it is not on');
  assert.equal((await call('PUT', '/api/second-step', { token, json: { numbers: '000000' } })).status, 400);
  const first = now();
  assert.ok((await call('PUT', '/api/second-step', { token, json: { numbers: first } })).body.second.at);
  assert.equal(JSON.stringify((await call('GET', '/api/access', { token })).body).includes(secret), false);

  const half = await login();
  assert.deepEqual([half.status, half.body.needs, half.body.token], [401, 'numbers', undefined]);
  assert.equal((await login({ password: 'not this one', numbers: now(1) })).body.needs, undefined, 'with a wrong password the numbers are not looked at');
  assert.equal((await login({ numbers: first })).status, 401, 'the ones that turned it on were used');
  clock += 60e3;
  const used = now();
  const twice = await Promise.all([login({ numbers: used }), login({ numbers: used })]);
  assert.deepEqual(twice.map((one) => one.status).sort(), [200, 401]);

  // Going half way isn't a mistake, and doesn't take back the ones that were.
  clock += 3 * 3600e3;
  for (let i = 0; i < 4; i++) assert.equal((await login({ numbers: '000000' })).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await login()).body.needs, 'numbers');
  assert.equal((await login({ numbers: '000000' })).status, 401);
  assert.equal((await login({ numbers: now() })).status, 429, 'nor with the password in the hand are they guessed');

  // Whoever lost the app gets in with the other code, and it is turned off.
  clock += 3 * 3600e3;
  assert.equal((await call('POST', '/api/recover', { json: { code: recovery, password: PASSWORD } })).status, 200);
  assert.equal((await login()).status, 200);
});

test('a guess that comes together with one that goes half way counts too', () => {
  const attempts = new Attempts(() => 0);
  for (let i = 0; i < 5; i++) {
    attempts.fail('somebody');
    attempts.fail('somebody');
    attempts.giveBack('somebody');
  }
  assert.equal(attempts.wait('somebody'), 60);
  attempts.giveBack('nobody');
  assert.equal(attempts.wait('nobody'), 0);
});

// ── a code for a phone ───────────────────────────────────────────────────────

test('a device that is in lets another one in, with a code that works once and for a moment', async () => {
  const { token } = await start();
  const make = async () => (await call('POST', '/api/link', { token, json: {} })).body;
  const enter = (code, more = {}) => call('POST', '/api/enter', { json: { code }, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone) Version/19.0 Safari/605.1.15' }, ...more });
  const { code, lasts } = await make();
  assert.deepEqual([code.length, lasts], [22, 120_000]);
  const { status, body } = await enter(code);
  assert.equal(status, 200);
  assert.ok(await isIn(body.token));
  assert.equal((await enter(code)).status, 401, 'it works once');
  const { sessions } = (await call('GET', '/api/sessions', { token })).body;
  assert.deepEqual(sessions.map((one) => [one.device, one.how]).sort(), [['Browser', 'password'], ['Safari on iPhone', 'device']]);
  // It said nothing that only its owner knows: it lets nobody else in, and changes nothing.
  assert.equal((await call('POST', '/api/link', { token: body.token, json: {} })).body.prove, true);

  const { code: over } = await make();
  clock += 121_000;
  assert.equal((await enter(over)).status, 401, 'its time is over');
  await call('POST', '/api/prove', { token, json: { password: PASSWORD } });
  const [{ code: first }, { code: second }] = [await make(), await make()];
  assert.equal((await enter(first)).status, 401, 'another one takes its place');
  await call('DELETE', '/api/link', { token });
  assert.equal((await enter(second)).status, 401, 'and so does taking it away');
  const { code: last } = await make();
  await call('POST', '/api/logout', { token });
  assert.equal((await enter(last)).status, 401, 'or closing the page that made it');
  // The link of the first day is another thing.
  await mac('POST', '/mac/reset-password', { person: true });
  assert.equal((await enter((await mac('POST', '/mac/code', {})).body.code)).status, 401);
});

test('from the street too, and it is closed with the way that it came by', async () => {
  const { token } = await start();
  await openStreet();
  const { code } = (await call('POST', '/api/link', { token, json: {} })).body;
  const { body } = await call('POST', '/api/enter', { ...street, json: { code } });
  assert.ok(await isIn(body.token, street));
  await call('DELETE', '/api/remote', { token });
  await openStreet();
  assert.equal(await isIn(body.token, street), false);
});

// ── passkeys ─────────────────────────────────────────────────────────────────

const text = (data) => Buffer.from(data).toString('base64url');
const print = (data) => createHash('sha256').update(data).digest();
/** A device that keeps a key and signs with it, as the ones of people do. */
class Device {
  constructor(kind = 'ec') {
    const made = kind === 'ec' ? generateKeyPairSync('ec', { namedCurve: 'P-256' }) : kind === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync(kind);
    Object.assign(this, { kind, ...made, id: randomBytes(20), counter: 0 });
  }

  data(place, { flags = 5, more = [] } = {}) {
    const head = Buffer.alloc(5);
    head[0] = flags;
    head.writeUInt32BE(this.counter, 1);
    return Buffer.concat([print(place), head, ...more]);
  }

  client(type, challenge, origin, more = {}) {
    return Buffer.from(JSON.stringify({ type, challenge, origin, ...more }));
  }

  make({ challenge, place }, { origin, flags = 0x45, id = this.id, key = this.publicKey, type = 'webauthn.create' } = {}) {
    const size = Buffer.alloc(2);
    size.writeUInt16BE(id.length);
    return { id: text(this.id), clientData: text(this.client(type, challenge, origin)), data: text(this.data(place, { flags, more: [Buffer.alloc(16), size, id, Buffer.from('the key, in its own words')] })), key: text(key.export({ format: 'der', type: 'spki' })) };
  }

  sign({ challenge, place }, { origin, flags, type = 'webauthn.get', key = this.privateKey, more } = {}) {
    const [client, data] = [this.client(type, challenge, origin, more), this.data(place, { flags })];
    return { id: text(this.id), clientData: text(client), data: text(data), signature: text(sign(this.kind === 'ed25519' ? null : 'sha256', Buffer.concat([data, print(client)]), key)) };
  }
}
const HERE = () => `http://fastlane.localhost:${port}`;
const STREET = 'https://panel.example.com';
const add = async (token, device, { origin = HERE(), ...more } = {}, by = {}) => call('POST', '/api/passkeys', { token, json: device.make((await call('POST', '/api/passkeys/new', { token, json: {}, ...by })).body, { origin, ...more }), ...by });
const challenge = async (by = {}) => (await call('POST', '/api/passkey', { json: {}, ...by })).body;

test('a passkey gets in without the password, whichever its kind of key', async () => {
  const { token } = await start();
  for (const kind of ['ec', 'ed25519', 'rsa']) {
    const device = new Device(kind);
    const { status, body } = await add(token, device);
    assert.equal(status, 200, JSON.stringify(body));
    assert.deepEqual(body.passkeys.at(-1), { id: text(device.id), name: 'Browser', place: 'fastlane.localhost', addedAt: body.passkeys.at(-1).addedAt, usedAt: null, here: true });
    const signed = device.sign(await challenge(), { origin: HERE() });
    const got = await call('POST', '/api/login/passkey', { json: signed });
    assert.equal(got.status, 200, `${kind}: ${JSON.stringify(got.body)}`);
    assert.ok(await isIn(got.body.token));
    assert.equal((await call('POST', '/api/login/passkey', { json: signed })).status, 401, 'what was signed works once');
    assert.equal((await add(token, device)).status, 409, 'it is there already');
  }
  assert.equal((await call('GET', '/api/session')).body.passkey, true);
  assert.equal((await call('GET', '/api/session', { host: `localhost:${port}` })).body.passkey, false, 'by another name it is not offered');
  const { passkeys } = (await call('GET', '/api/access', { token })).body;
  assert.ok(passkeys.every((one) => one.usedAt && !('key' in one)));
  // Taken out, it opens nothing more.
  const gone = new Device();
  await add(token, gone);
  assert.equal((await call('DELETE', `/api/passkeys/${text(gone.id)}`, { token })).status, 200);
  assert.equal((await call('DELETE', `/api/passkeys/${text(gone.id)}`, { token })).status, 404);
  assert.equal((await call('POST', '/api/login/passkey', { json: gone.sign(await challenge(), { origin: HERE() }) })).status, 401);
  // It says who it is where the password would.
  clock += 6 * 60e3;
  const [device] = [new Device()];
  assert.equal((await call('GET', '/api/prove', { token })).status, 403);
  await call('POST', '/api/prove', { token, json: { password: PASSWORD } });
  await add(token, device);
  clock += 6 * 60e3;
  assert.equal((await call('POST', '/api/prove', { token, json: { passkey: device.sign(await challenge(), { origin: HERE() }) } })).status, 200);
  assert.equal((await call('POST', '/api/password', { token, json: { next: 'without the one of before' } })).status, 200, 'and so somebody who forgot it changes it');
});

test('what a passkey signed for something else, or somebody else signed, opens nothing', async () => {
  const { token } = await start();
  const device = new Device();
  assert.equal((await add(token, device)).status, 200);
  const other = new Device();
  const fails = async (what, make) => {
    const signed = await make(await challenge());
    const { status, body } = await call('POST', '/api/login/passkey', { json: signed });
    assert.deepEqual([status, body.token], [401, undefined], what);
  };
  const origin = HERE();
  await fails('with another key', (asked) => device.sign(asked, { origin, key: other.privateKey }));
  await fails('one that nobody added', (asked) => other.sign(asked, { origin }));
  await fails('in the page of somebody else', (asked) => device.sign(asked, { origin: 'https://fastlane.localhost.evil.example.com' }));
  await fails('in another port of this computer', (asked) => device.sign(asked, { origin: 'http://fastlane.localhost:3000' }));
  await fails('in another name of it', (asked) => device.sign(asked, { origin: `http://localhost:${port}` }));
  await fails('without an address', (asked) => device.sign(asked, { origin: undefined }));
  await fails('for another name', (asked) => device.sign({ ...asked, place: 'panel.example.com' }, { origin }));
  await fails('without anybody in front', (asked) => device.sign(asked, { origin, flags: 4 }));
  await fails('without knowing who', (asked) => device.sign(asked, { origin, flags: 1 }));
  await fails('what it signs to be made', (asked) => device.sign(asked, { origin, type: 'webauthn.create' }));
  await fails('inside of another page', (asked) => device.sign(asked, { origin, more: { crossOrigin: true } }));
  await fails('over something that the panel did not ask', (asked) => device.sign({ ...asked, challenge: randomBytes(40).toString('base64url') }, { origin }));
  await fails('over what is asked to make one', async () => device.sign((await call('POST', '/api/passkeys/new', { token, json: {} })).body, { origin }));
  await fails('changed on its way', (asked) => ({ ...device.sign(asked, { origin }), data: text(device.data(asked.place, { flags: 0x1d })) }));
  await fails('too late', async (asked) => {
    const signed = device.sign(asked, { origin });
    clock += 5 * 60e3 + 1000;
    return signed;
  });
  for (const odd of [{}, { id: text(device.id) }, { id: text(device.id), clientData: 'x', data: 'x', signature: 'x' }, { id: ['x'] }, { id: text(device.id), clientData: text('null'), data: 7, signature: {} }]) assert.equal((await call('POST', '/api/login/passkey', { json: odd })).status, 401, JSON.stringify(odd));
  // One that counts and goes back is a copy.
  const counts = new Device();
  counts.counter = 7;
  await call('POST', '/api/prove', { token, json: { password: PASSWORD } });
  assert.equal((await add(token, counts)).status, 200);
  await fails('a copy that did not count that far', (asked) => counts.sign(asked, { origin }));
  counts.counter = 8;
  assert.equal((await call('POST', '/api/login/passkey', { json: counts.sign(await challenge(), { origin }) })).status, 200);
});

test('nobody adds a passkey without being in, and having shown who they are', async () => {
  const { token } = await start();
  const device = new Device();
  const asked = (await call('POST', '/api/passkeys/new', { token, json: {} })).body;
  const origin = HERE();
  const wrong = {
    'with what is asked to sign in': device.make(await challenge(), { origin }),
    'in the page of somebody else': device.make(asked, { origin: 'https://evil.example.com' }),
    'without knowing who': device.make(asked, { origin, flags: 0x41 }),
    'with the name of another one': device.make(asked, { origin, id: randomBytes(20) }),
    'without saying its name': device.make(asked, { origin, flags: 5 }),
    'what is signed to get in': device.make(asked, { origin, type: 'webauthn.get' }),
    'with a weak key': device.make(asked, { origin, key: generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey }),
    'with a key of another kind': device.make(asked, { origin, key: generateKeyPairSync('ec', { namedCurve: 'secp256k1' }).publicKey }),
  };
  for (const [what, json] of Object.entries(wrong)) assert.equal((await call('POST', '/api/passkeys', { token, json })).status, 401, what);
  // What was asked for one session isn't good for another one.
  const { token: other } = (await login()).body;
  const good = device.make(asked, { origin });
  assert.equal((await call('POST', '/api/passkeys', { token: other, json: good })).status, 401);
  assert.equal((await call('POST', '/api/passkeys', { json: good })).status, 401, 'nor without one');
  assert.equal((await call('POST', '/api/passkeys', { token, json: good })).status, 200);
  assert.equal((await call('POST', '/api/passkey', { json: {}, host: `127.0.0.1:${port}` })).status, 409, 'and it takes a name');
});

test('with another password, what was made with the one of before opens nothing', async () => {
  const ways = {
    'in the page': ({ token }) => call('POST', '/api/password', { token, json: { next: NEXT } }),
    'from the Mac': () => mac('POST', '/mac/password', { next: NEXT }),
    'with the recovery code': ({ code }) => call('POST', '/api/recover', { json: { code, password: NEXT } }),
    'starting over': async () => {
      const done = await mac('POST', '/mac/reset-password', { person: true });
      await call('POST', '/api/start', { json: { code: (await mac('POST', '/mac/code', {})).body.code, password: NEXT } });
      return done;
    },
  };
  const NEXT = 'another long password';
  for (const [what, change] of Object.entries(ways)) {
    await open();
    const { token } = await start();
    // Somebody who knew it left themselves a passkey, and has one more half sent. They saw the recovery code too.
    const { token: theirs } = (await login()).body;
    const [ready, late] = [new Device(), new Device()];
    const getsIn = async (device) => (await call('POST', '/api/login/passkey', { json: device.sign(await challenge(), { origin: HERE() }) })).status === 200;
    assert.equal((await add(theirs, ready)).status, 200);
    assert.equal(await getsIn(ready), true);
    const code = (await call('POST', '/api/recovery', { token: theirs })).body.recovery;
    const asked = (await call('POST', '/api/passkeys/new', { token: theirs, json: {} })).body;
    const body = JSON.stringify(late.make(asked, { origin: HERE() }));
    const half = net.connect(port, '127.0.0.1').on('error', () => {});
    const over = new Promise((resolve) => half.on('close', resolve));
    half.write(`POST /api/passkeys HTTP/1.1\r\nHost: fastlane.localhost:${port}\r\nAuthorization: Bearer ${theirs}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body.slice(0, -1)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal((await change({ token, code })).status, 200, what);
    half.end(body.slice(-1));
    await over;
    assert.deepEqual([await getsIn(ready), await getsIn(late), await isIn(theirs)], [false, false, false], what);
    if (what !== 'with the recovery code') assert.equal((await call('POST', '/api/recover', { json: { code, password: PASSWORD } })).status, 401, what);
    assert.equal((await login({ password: NEXT })).status, 200, what);
  }
  // Whoever says that they are all theirs doesn't have to make them again.
  const { token } = (await login({ password: NEXT })).body;
  const mine = new Device();
  await add(token, mine);
  const { token: then } = (await call('POST', '/api/password', { token, json: { next: PASSWORD, keepPasskeys: 'yes' } })).body;
  assert.equal((await call('GET', '/api/access', { token: then })).body.passkeys.length, 0, 'only a plain yes leaves them');
  await add(then, mine);
  assert.equal((await call('POST', '/api/password', { token: then, json: { next: NEXT, keepPasskeys: true } })).status, 200);
  assert.equal((await call('POST', '/api/login/passkey', { json: mine.sign(await challenge(), { origin: HERE() }) })).status, 200);
});

test('what arrived whole just after its session was closed adds nothing either', async () => {
  await start();
  const { routes } = createDoor({ store: panel.store, browsers: { send() {}, keepOnly() {} }, reach: () => ({}), remote: () => null, nameOf: () => 'fastlane.localhost', comesFrom() {}, onClosed() {}, about: () => ({}), now: Date.now });
  const [session] = panel.store.sessions();
  const send = (route, json, who) => {
    const [, , , work] = routes.find(([method, one]) => method === 'POST' && one === route);
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(json))]), { headers: { host: `fastlane.localhost:${port}`, 'content-type': 'application/json' } });
    return work({ req, from: {}, who });
  };
  const who = { kind: 'web', session: session.id };
  await send('/api/prove', { password: PASSWORD }, who);
  const asked = await send('/api/passkeys/new', {}, who);
  const made = new Device().make(asked, { origin: HERE() });
  panel.store.dropSession(session.id);
  await assert.rejects(send('/api/passkeys', made, who), { status: 401 });
  assert.equal(panel.store.passkeys().length, 0);
  // Nor does it look at a password that isn't there any more.
  panel.store.dropSetting('password');
  await assert.rejects(send('/api/password', { current: PASSWORD, next: 'another long password' }, who), { status: 401 });
});

test('from the street a passkey is of that name, with HTTPS', async () => {
  const { token } = await start();
  await openStreet();
  const { token: outside } = (await login({}, street)).body;
  const [mine, phone] = [new Device(), new Device()];
  assert.equal((await add(token, mine)).status, 200);
  assert.equal((await add(outside, phone, { origin: 'http://panel.example.com' }, street)).status, 401);
  assert.equal((await add(outside, phone, { origin: `${STREET}:8443` }, street)).status, 401, 'nor by another port');
  assert.equal((await add(outside, phone, { origin: STREET }, street)).status, 200);
  const asked = await challenge(street);
  assert.equal(asked.place, 'panel.example.com');
  const got = await call('POST', '/api/login/passkey', { ...street, json: phone.sign(asked, { origin: STREET }) });
  assert.equal(got.status, 200, JSON.stringify(got.body));
  // The one of the Mac isn't of that name, although it signs for it.
  assert.equal((await call('POST', '/api/login/passkey', { ...street, json: mine.sign(await challenge(street), { origin: STREET }) })).status, 401);
  // Starting over takes them all out.
  await mac('POST', '/mac/reset-password', { person: true });
  assert.deepEqual(panel.store.passkeys(), []);
});

test('what is asked to sign is good once, for one thing and for a while', () => {
  let now = 1_000_000;
  const challenges = new Challenges(() => now);
  const one = challenges.create('get');
  assert.equal(challenges.use('create 1', one), false);
  assert.equal(new Challenges(() => now).use('get', one), false, 'of another panel');
  assert.equal(challenges.use('get', `${one.slice(0, -1)}${one.endsWith('A') ? 'B' : 'A'}`), false);
  assert.deepEqual([challenges.use('get', one), challenges.use('get', one)], [true, false]);
  const late = challenges.create('get');
  now += 5 * 60e3 + 1;
  assert.equal(challenges.use('get', late), false);
  challenges.use('get', challenges.create('get'));
  assert.equal(challenges.used.size, 1, 'what is over is forgotten');
  for (const odd of [null, undefined, '', 'x', {}, 'A'.repeat(54)]) assert.equal(challenges.use('get', odd), false, String(odd));
});

test('a code is written in letters that nobody takes for others', () => {
  const codes = Array.from({ length: 200 }, newRecovery);
  assert.equal(new Set(codes).size, 200);
  for (const code of codes) assert.match(code, /^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{5}$/);
  assert.deepEqual(recoveryPrint('ABCDE-01234'), recoveryPrint(' abcde o l234 '));
});

test('a database of before gets its place for all of this', () => {
  const file = path.join(box, 'old.db');
  const store = new Store(file);
  store.db.exec('ALTER TABLE sessions DROP COLUMN how; DROP TABLE passkeys; PRAGMA user_version = 6;');
  store.db.prepare("INSERT INTO sessions (hash, device, created_at, seen_at, place) VALUES ('x', 'Safari on iPhone', 1, 1, NULL)").run();
  store.close();
  const again = new Store(file);
  assert.deepEqual(again.sessions().map((one) => [one.device, one.how]), [['Safari on iPhone', null]]);
  assert.deepEqual(again.passkeys(), []);
  again.close();
});
