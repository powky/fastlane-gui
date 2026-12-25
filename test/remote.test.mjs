// Getting in from anywhere: what a tunnel brings is never the Mac, the ways to open it and to close it, and the command that
// does it. The panel is real, and Tailscale, Cloudflare and what keeps them running are stand-ins that do what they say.

import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { scryptSync } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { There } from '../cli/there.mjs';
import { Attempts, hashPassword, STREET } from '../server/auth.mjs';
import { gatewayOf, neighborhoodOf, originOf } from '../server/origin.mjs';
import { createPanel } from '../server/panel.mjs';
import { remoteFrom } from '../server/remote.mjs';
import { sha256 } from '../server/store.mjs';
import { qrText } from '../shared/qr.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const PASSWORD = 'correct horse battery';
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-remote-')));
const base = path.join(box, 'mac');
const home = path.join(box, 'home');
const tools = path.join(box, 'tools');
const PROGRAM = [process.execPath, path.join(ROOT, 'bin/fastlane-gui')];
const ENV = { ...process.env, FASTLANE_GUI_HOME: base, HOME: home, PATH: `${tools}:${process.env.PATH}`, NO_COLOR: '1' };
let panel, server, socket, proxy, port, tunnel;
let clock = 0;
/** How the panel says that people get to it by its network, or by a name that was given to the installer. */
let known = { lan: false, addresses: [], container: false };

const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode });
};

// ── where each one comes from ────────────────────────────────────────────────

test('what a tunnel brings is not the Mac, and what the network writes on its own is not believed', () => {
  const from = (remoteAddress, headers = {}, gateway = null, fromSocket = false) => originOf({ socket: { remoteAddress, fromSocket }, headers }, { gateway });
  assert.deepEqual(from('127.0.0.1'), { near: true, passed: false, outside: false, tailnet: false, address: '127.0.0.1' });
  assert.deepEqual(from('::1'), { near: true, passed: false, outside: false, tailnet: false, address: '0:0:0:0::/64' });
  assert.equal(from(undefined, {}, null, true).near, true, 'its file');
  for (const name of ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'cf-connecting-ip', 'tailscale-funnel-request']) {
    const { near, passed, outside } = from('127.0.0.1', { [name]: '203.0.113.7' });
    assert.deepEqual([near, passed, outside], [false, true, true], name);
    assert.equal(from(undefined, { [name]: '203.0.113.7' }, null, true).near, false, `${name}, by the tunnel of the Mac`);
  }
  // The first ones are what the other side says. The last one is what the tunnel saw.
  assert.equal(from('127.0.0.1', { 'x-forwarded-for': '127.0.0.1, 10.0.0.1, 203.0.113.7' }).address, '203.0.113.7');
  assert.deepEqual(from('127.0.0.1', { 'x-forwarded-for': 'whatever', 'cf-connecting-ip': '1.2.3.4' }), { near: false, passed: true, outside: true, tailnet: false, address: 'somebody' });
  // A proxy of the house also brings the ones that are at home, who still aren't the Mac. By Tailscale they can be anywhere.
  for (const address of ['192.168.1.50', '10.1.2.3', '172.31.0.9', '127.0.0.1', '::ffff:192.168.1.50', '::1', 'fe80::1%en0', 'FD12:3456:789a::1']) {
    const { near, passed, outside } = from('127.0.0.1', { 'x-forwarded-for': `203.0.113.7, ${address}` });
    assert.deepEqual([near, passed, outside], [false, true, false], address);
  }
  for (const address of ['100.101.102.103', 'fd7a:115c:a1e0::9', 'FD7A:115C:A1E0:ab12::9', '172.32.0.1', '11.0.0.1', '2001:db8::1', '192.168.1.50:80', '']) assert.equal(from('127.0.0.1', { 'x-forwarded-for': `192.168.1.50, ${address}` }).outside, true, address);
  // Straight by the network of Tailscale, they can be anywhere too.
  for (const address of ['100.101.102.103', '::ffff:100.101.102.103', 'fd7a:115c:a1e0::9']) {
    assert.deepEqual([from(address).passed, from(address).outside, from(address).tailnet, from(address).near], [false, true, true, false], address);
    assert.deepEqual(from('127.0.0.1', { 'x-forwarded-for': address }).tailnet, true, address);
  }
  // Some bring them as if they were the machine itself, and only the address that they asked for says it.
  for (const host of ['100.101.102.103:4970', '[fd7a:115c:a1e0::9]:4970']) assert.deepEqual(from('127.0.0.1', { host }), { near: false, passed: false, outside: true, tailnet: true, address: '127.0.0.1' }, host);
  for (const host of ['127.0.0.1:4970', 'fastlane.localhost:4970', '[::1]:4970', '192.168.1.20', '']) assert.equal(from('127.0.0.1', { host }).near, true, host);
  // By the name of the way in everybody is outside, wherever its proxy is: on another computer, or in a container.
  const byName = (remoteAddress, headers = {}) => originOf({ socket: { remoteAddress }, headers }, { byName: true });
  assert.deepEqual(byName('172.18.0.5', { 'x-forwarded-for': '203.0.113.7' }), { near: false, passed: true, outside: true, tailnet: false, address: '203.0.113.7' });
  assert.deepEqual(byName('127.0.0.1'), { near: false, passed: true, outside: true, tailnet: false, address: 'somebody' });
  // Somebody on the network can write all of that by hand.
  assert.deepEqual(from('192.168.1.9', { 'x-forwarded-for': '203.0.113.7' }), { near: false, passed: false, outside: false, tailnet: false, address: '192.168.1.9' });
  // In a container, the tunnels of its server come in by its gateway, and only by there.
  assert.deepEqual(from('::ffff:172.18.0.1', { 'x-forwarded-for': '203.0.113.7' }, '172.18.0.1'), { near: false, passed: true, outside: true, tailnet: false, address: '203.0.113.7' });
  assert.equal(from('172.18.0.1', {}, '172.18.0.1').near, false);
  assert.equal(from('172.18.0.9', { 'x-forwarded-for': '203.0.113.7' }, '172.18.0.1').outside, false);
  // The door that is only for a tunnel says it by itself, whatever is written on what comes by there.
  const street = (headers) => originOf({ socket: { fromStreet: true }, headers });
  assert.deepEqual(street({}), { near: false, passed: true, outside: true, tailnet: false, address: 'somebody' });
  assert.deepEqual(street({ 'x-forwarded-for': '192.168.1.50' }), { near: false, passed: true, outside: true, tailnet: false, address: '192.168.1.50' });
  assert.equal(gatewayOf('Iface\tDestination\tGateway\tFlags\neth0\t0012A8C0\t00000000\t0001\neth0\t00000000\t010012AC\t0003\n'), '172.18.0.1');
  assert.equal(gatewayOf(''), null);
});

test('whoever has a whole network of addresses has the tries of one', () => {
  assert.equal(neighborhoodOf('2001:db8:1:2:aaaa::1'), neighborhoodOf('2001:db8:1:2::ffff'));
  assert.notEqual(neighborhoodOf('2001:db8:1:2::1'), neighborhoodOf('2001:db8:1:3::1'));
  assert.equal(neighborhoodOf('2001:0DB8:0001:0002:0:0:0:1'), '2001:db8:1:2::/64');
  assert.equal(neighborhoodOf('fe80::1%en0'), 'fe80:0:0:0::/64');
  assert.equal(neighborhoodOf('::ffff:203.0.113.7'), '203.0.113.7');

  let now = 0;
  const attempts = new Attempts(() => now);
  for (let i = 0; i < 49; i++) attempts.fail(STREET);
  assert.equal(attempts.wait(STREET), 0);
  attempts.fail(STREET);
  assert.equal(attempts.wait(STREET), 60, 'all of them together have a limit too');
  now += 3 * 3600e3;
  assert.equal(attempts.wait(STREET), 0, 'and it goes away on its own');
  // Too many addresses push out the oldest one, and not everybody.
  for (let i = 0; i < 5; i++) attempts.fail('10.0.0.1');
  for (let i = 0; i < 4999; i++) attempts.fail(`somebody ${i}`);
  assert.equal(attempts.wait('10.0.0.1'), 60);
  attempts.fail('one more');
  assert.equal(attempts.wait('10.0.0.1'), 0);
  assert.equal(attempts.failed.size, 5000);
});

test('the panel only takes an address of the Internet, with HTTPS and nothing else in it', () => {
  assert.deepEqual(remoteFrom({ kind: 'tailscale', address: 'https://mac.tail1234.ts.net' }), { kind: 'tailscale', address: 'https://mac.tail1234.ts.net', name: 'mac.tail1234.ts.net', public: false });
  assert.deepEqual(remoteFrom({ kind: 'tailscale', address: 'https://mac.tail1234.ts.net:8443/', public: true }), { kind: 'tailscale', address: 'https://mac.tail1234.ts.net:8443', name: 'mac.tail1234.ts.net', public: true });
  assert.equal(remoteFrom({ kind: 'proxy', address: 'https://panel.example.com', public: false }).public, true, 'who gets by a proxy, only its owner knows');
  for (const address of ['http://panel.example.com', 'https://panel.example.com/x', 'https://a:b@panel.example.com', 'https://panel.example.com?x', 'https://localhost', 'https://fastlane.localhost', 'https://nas.local', 'https://192.168.1.20', 'https://1.2.3.4', 'panel.example.com', '', null, 7]) {
    assert.throws(() => remoteFrom({ kind: 'cloudflare', address }), /has to be like/, String(address));
  }
  assert.throws(() => remoteFrom({ kind: 'ngrok', address: 'https://panel.example.com' }), /Say how/);
});

// ── the panel ────────────────────────────────────────────────────────────────

/** Asks like somebody from outside would: by the tunnel, with the name that they want to say. */
const ask = (method, route, { headers = {}, json, at = tunnel } = {}) =>
  new Promise((resolve, reject) => {
    const body = json === undefined ? '' : JSON.stringify(json);
    http.request({ host: '127.0.0.1', port: at, method, path: route, headers: { Host: 'mac.tail1234.ts.net', ...(json === undefined ? {} : { 'Content-Type': 'application/json' }), 'Content-Length': Buffer.byteLength(body), ...headers } }, (response) => {
      let text = '';
      response.on('data', (data) => (text += data)).on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: /json/.test(response.headers['content-type'] ?? '') ? JSON.parse(text) : text }));
    }).on('error', reject).end(body);
  });
const asMac = { Authorization: `Bearer ${TOKEN}` };
/** The Mac, or a browser on it. */
const here = (method, route, { headers = {}, json } = {}) => ask(method, route, { at: port, json, headers: { Host: 'fastlane.localhost', ...headers } });
const openAs = (about) => here('POST', '/mac/remote', { headers: asMac, json: { kind: 'tailscale', address: 'https://mac.tail1234.ts.net', person: true, ...about } });
const signIn = (password, address = '203.0.113.7', more = {}) => ask('POST', '/api/login', { json: { password }, headers: { 'X-Test-From': address, ...more } });

before(async () => {
  fs.mkdirSync(base, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared'), hosts: ['releases.example.com', 'releases.lan', '192.168.1.20'], reach: () => known, now: () => Date.now() + clock });
  panel.store.setToken('mac', sha256(TOKEN));
  [server, socket] = [http.createServer(panel.handle), http.createServer(panel.handle).on('connection', (connection) => (connection.fromSocket = true))];
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
  // It does as Tailscale: the name goes through as the other side says it, and on top of it goes who they are.
  proxy = http.createServer((req, res) => {
    const { 'x-test-from': address = '203.0.113.7', 'x-test-proto': proto = 'https', ...headers } = req.headers;
    const said = headers['x-forwarded-for'];
    const onwards = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: { ...headers, 'x-forwarded-for': said ? `${said}, ${address}` : address, 'x-forwarded-proto': proto } }, (response) => {
      res.writeHead(response.statusCode, response.headers);
      // What one side cuts is cut on the other one too.
      response.pipe(res);
      response.on('close', () => response.complete || res.destroy());
    }).on('error', () => res.destroy());
    res.on('close', () => res.writableEnded || onwards.destroy());
    req.pipe(onwards);
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  tunnel = proxy.address().port;
  write(path.join(base, 'config.json'), { token: TOKEN, tunnel: false, language: 'en', port });
  standIns();
});
after(() => {
  panel.close();
  for (const one of [proxy, server, socket]) {
    one.closeAllConnections();
    one.close();
  }
  fs.rmSync(box, { recursive: true, force: true });
});
/** A print of the password that costs nothing to look at: here there are many wrong ones. Signing in makes it a good one. */
function lighten() {
  const salt = Buffer.alloc(16, 1);
  panel.store.setSetting('password', ['scrypt', 1, 1, 1, salt.toString('base64url'), scryptSync(PASSWORD, salt, 32, { N: 2, r: 1, p: 1 }).toString('base64url')].join('.'));
}
beforeEach(() => {
  // The tries of a test don't make the next one wait.
  clock += 3 * 3600e3;
  lighten();
});

test('until somebody opens it, it answers to nobody by that name, and only a person at the Mac opens it', async () => {
  assert.equal((await ask('GET', '/')).status, 421);
  assert.equal((await openAs({ person: undefined })).status, 403, 'a script does not do it by accident');
  assert.equal((await here('POST', '/mac/remote', { json: { kind: 'tailscale', address: 'https://mac.tail1234.ts.net', person: true } })).status, 401);
  assert.equal((await ask('GET', '/')).status, 421);
  const { status, body } = await openAs({});
  assert.deepEqual([status, body.reach.remote.kind, body.reach.remote.address, body.reach.remote.public, body.reach.remote.closed, body.reach.remote.seenAt], [200, 'tailscale', 'https://mac.tail1234.ts.net', false, false, null]);
  const page = await ask('GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.headers['x-robots-tag'], /noindex/);
  assert.ok((await here('GET', '/api/state', { headers: asMac })).body.reach.remote.seenAt, 'and the panel knows that it works');
});

test('nobody from outside is the Mac, not even with its token or its name', async () => {
  await openAs({});
  assert.equal((await here('GET', '/api/state', { headers: asMac })).status, 200);
  for (const [Host, status] of [['mac.tail1234.ts.net', 401], ['releases.lan', 401], ['localhost', 421], ['fastlane.localhost', 421], ['127.0.0.1', 421], ['[::1]', 421]]) {
    assert.equal((await ask('GET', '/api/state', { headers: { ...asMac, Host } })).status, status, Host);
    assert.equal((await ask('POST', '/mac/code', { headers: { ...asMac, Host } })).status, status, Host);
    assert.equal((await ask('POST', '/agent/claim', { headers: { ...asMac, Host } })).status, status, Host);
  }
  // The link that creates the first password isn't for the street, not even with it.
  const print = panel.store.setting('password');
  panel.store.dropSetting('password');
  const { code } = (await here('POST', '/mac/code', { headers: asMac })).body;
  assert.equal((await ask('POST', '/api/start', { json: { code, password: PASSWORD } })).status, 403);
  panel.store.setSetting('password', print);
  // Nor is there anybody in front of its screen, whatever name they say.
  const { body } = await signIn(PASSWORD);
  for (const [Host, status] of [['mac.tail1234.ts.net', 403], ['releases.lan', 403], ['localhost', 421]]) assert.equal((await ask('POST', '/api/projects/choose', { headers: { Authorization: `Bearer ${body.token}`, Host } })).status, status, Host);
});

test('the password is not guessed from outside, whatever they write on it', async () => {
  await openAs({});
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await signIn(`wrong ${i}`, '203.0.113.7', { 'X-Forwarded-For': `10.0.0.${i}`, 'CF-Connecting-IP': `10.1.0.${i}` })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429, 429], 'saying another address each time gives no more tries');
  assert.equal((await signIn(PASSWORD, '203.0.113.8')).status, 200, 'and the others go on getting in');
  assert.equal((await here('POST', '/api/login', { json: { password: PASSWORD } })).status, 200, 'and so does whoever is at the Mac');

  // With a thousand addresses, all of them together have a limit.
  lighten();
  let last;
  for (let i = 0; i < 60; i++) last = await signIn('wrong', `198.51.100.${i}`);
  assert.equal(last.status, 429);
  assert.match(last.body.error, /from outside: wait .*you can get in now/);
  assert.equal((await signIn(PASSWORD, '192.0.2.1')).status, 429);
  assert.equal((await here('POST', '/api/login', { json: { password: PASSWORD } })).status, 200, 'at home nobody pays for it');
  clock += 3 * 3600e3;
  assert.equal((await signIn(PASSWORD, '192.0.2.1')).status, 200);
});

test('a password never goes in the clear by the street', async () => {
  await openAs({});
  const plain = { 'X-Test-Proto': 'http' };
  const page = await ask('GET', '//evil.example.com/x?y=1', { headers: plain });
  assert.deepEqual([page.status, page.headers.location], [308, 'https://mac.tail1234.ts.net//evil.example.com/x?y=1'], 'and it takes nobody somewhere else');
  const { status, body } = await signIn(PASSWORD, '203.0.113.7', plain);
  assert.deepEqual([status, body.token], [403, undefined]);
  // A browser would keep it for everything else of that machine, whose name it is. The one of a domain is only of the panel.
  const strict = async (Host) => (await ask('GET', '/', { headers: { Host } })).headers['strict-transport-security'];
  assert.equal(await strict('mac.tail1234.ts.net'), undefined);
  await openAs({ kind: 'proxy', address: 'https://panel.example.com' });
  assert.equal(await strict('panel.example.com'), undefined);
  await openAs({ kind: 'cloudflare', address: 'https://panel.example.com' });
  assert.match(await strict('panel.example.com'), /max-age=\d{7}/);
  assert.equal((await here('GET', '/')).headers['strict-transport-security'], undefined, 'at home it goes without it');
  await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } });
});

test('from the street it only answers by a name that its owner gave', async () => {
  const status = (Host, headers = {}) => ask('GET', '/api/session', { headers: { Host, ...headers } }).then((answer) => answer.status);
  // A tunnel that was left from before lets through any name: with nothing open, none of them is good.
  await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } });
  for (const Host of ['mac.tail1234.ts.net', 'localhost', 'fastlane.localhost', '127.0.0.1', '192.168.1.9', '[::1]']) assert.equal(await status(Host), 421, Host);
  assert.equal(await status('releases.example.com'), 200, 'one that was given to the installer, with a proxy of theirs');
  // That proxy can change the name for ours, and say which one it was in another place.
  assert.equal(await status('127.0.0.1:4970', { 'X-Forwarded-Host': 'releases.example.com' }), 200);
  assert.equal(await status('127.0.0.1:4970', { 'X-Forwarded-Host': 'evil.example.com' }), 421);
  assert.equal(await status('evil.example.com', { 'X-Forwarded-Host': 'releases.example.com' }), 421, 'a page that points its name here gains nothing');
  // At home, a proxy that says nothing of the name goes on as always.
  assert.equal(await status('127.0.0.1:4970', { 'X-Test-From': '192.168.1.50' }), 200);
});

test('a yes to the private one is not a yes to everybody', async () => {
  const funnel = { 'Tailscale-Funnel-Request': '?1' };
  await openAs({});
  assert.deepEqual([(await ask('GET', '/')).status, (await ask('GET', '/', { headers: funnel })).status], [200, 421], 'a door for everybody that was left from before');
  await openAs({ public: true });
  assert.equal((await ask('GET', '/', { headers: funnel })).status, 200);
  await here('DELETE', '/api/remote', { headers: asMac });
  for (const Host of ['mac.tail1234.ts.net', 'releases.example.com']) assert.equal((await ask('GET', '/', { headers: { ...funnel, Host } })).status, 421, `${Host}, closed`);
  // Nor by its private one, where a device that was lost says whatever name it wants.
  assert.equal((await ask('GET', '/', { headers: { Host: 'releases.example.com', 'X-Test-From': '100.101.102.103' } })).status, 421);
  assert.equal((await ask('GET', '/', { headers: { Host: 'releases.example.com' } })).status, 200);
  await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } });
});

test('a proxy on another computer brings the street too, and one that fails does not pay for the others', async () => {
  await openAs({ kind: 'proxy', address: 'https://panel.example.com' });
  // Its address is of the house, like the one of a container.
  const other = http.createServer((req, res) => panel.handle(Object.assign(req, { socket: new Proxy(req.socket, { get: (target, key) => (key === 'remoteAddress' ? '172.18.0.5' : Reflect.get(target, key)) }) }), res));
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
  const at = other.address().port;
  const by = (password, address) => ask('POST', '/api/login', { at, json: { password }, headers: { Host: 'panel.example.com', 'X-Forwarded-For': address, 'X-Forwarded-Proto': 'https' } });
  try {
    for (let i = 1; i < 7; i++) assert.equal((await by('wrong', `203.0.113.${i}`)).status, 401);
    const { status, body } = await by(PASSWORD, '203.0.113.99');
    assert.equal(status, 200, 'six strangers, and the owner gets in');
    const mine = { headers: { Host: 'panel.example.com', Authorization: `Bearer ${body.token}` }, at };
    assert.equal((await ask('GET', '/api/sessions', mine)).body.sessions.find((one) => one.current).place, 'outside');
    await here('DELETE', '/api/remote', { headers: asMac });
    assert.equal((await ask('GET', '/api/state', mine)).status, 421);
    await openAs({ kind: 'proxy', address: 'https://panel.example.com' });
    assert.equal((await ask('GET', '/api/state', mine)).status, 401, 'and opening it again brings nobody back');
  } finally {
    other.closeAllConnections();
    other.close();
    await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } });
  }
});

/** What the panel answers to a tunnel, as it says it. */
const fromTunnel = (route) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: route, agent: new http.Agent({ keepAlive: true }), headers: { Host: 'mac.tail1234.ts.net', 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https' } }, (response) => resolve(response.resume().headers)).on('error', reject));

test('strangers that start and never end do not take the place of whoever is at home', async () => {
  await openAs({ public: true });
  const { token } = (await signIn(PASSWORD)).body;
  const half = [];
  const start = (route, more = '') => new Promise((resolve) => {
    const socket = net.connect(tunnel, '127.0.0.1', () => socket.write(`POST ${route} HTTP/1.1\r\nHost: mac.tail1234.ts.net\r\nContent-Type: application/json\r\nContent-Length: 100\r\n${more}\r\n{`));
    let said = '';
    socket.on('data', (data) => (said += data) && resolve(said)).on('error', () => {}).on('close', () => resolve(said));
    setTimeout(resolve, 700, null);
    half.push(socket);
  });
  try {
    const answers = await Promise.all(Array.from({ length: 80 }, () => start('/api/login')));
    assert.equal(answers.filter((said) => said === null).length, 60, 'the ones that are waited for');
    assert.ok(answers.filter(Boolean).every((said) => said.startsWith('HTTP/1.1 429')));
    // Whoever is in already, from there too, doesn't notice.
    assert.equal((await ask('GET', '/api/state', { headers: { Authorization: `Bearer ${token}` } })).status, 200);
    assert.equal((await here('GET', '/api/session')).status, 200);
    // What a tunnel brings doesn't keep its place once it was answered, like a file that nobody reads.
    for (const route of ['/', '/js/dom.js', '/api/session', '/api/state', '/nothing']) assert.equal((await fromTunnel(route)).connection, 'close', route);
    assert.notEqual((await here('GET', '/')).headers.connection, 'close', 'at home it is kept, which is faster');
    // And what gets its answer at once isn't waited for either.
    const before = await new Promise((resolve) => server.getConnections((error, count) => resolve(count)));
    await Promise.all(Array.from({ length: 40 }, () => start('/api/logout')));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const after = await new Promise((resolve) => server.getConnections((error, count) => resolve(count)));
    assert.ok(after <= before + 2, `${before} → ${after}`);
  } finally {
    half.forEach((socket) => socket.destroy());
    await new Promise((resolve) => setTimeout(resolve, 100));
    await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } });
  }
});

test('what was on its way when it is closed is cut too', async () => {
  await openAs({ public: true });
  const { token } = (await signIn(PASSWORD)).body;
  const mine = { headers: { Authorization: `Bearer ${token}` } };
  // A file of a build that somebody is bringing.
  const run = '20261225100000-abcd';
  const size = 64 * 1024 * 1024;
  panel.store.addRun({ id: run, app: 'x', action: 'x', label: 'x', group: 'build', platform: 'android', audience: null, place: 'mac', inputs: {}, status: 'ok', requestedBy: 'web', requestedAt: Date.now(), bumps: [] });
  panel.store.addArtifact(run, { name: 'app.apk', kind: 'apk', size, sha256: 'x' }, 'ready');
  write(path.join(box, 'server/artifacts', run, 'app.apk'), '');
  fs.truncateSync(path.join(box, 'server/artifacts', run, 'app.apk'), size);
  const { url } = (await ask('POST', `/api/runs/${run}/files/app.apk`, mine)).body;
  // Looking at this one takes a while, as it does with the ones that people have.
  panel.store.setSetting('password', await hashPassword(PASSWORD));
  let closedLate = null;
  const bringing = new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: tunnel, path: url, headers: { Host: 'mac.tail1234.ts.net' } }, (response) => {
      assert.equal(response.statusCode, 200);
      let got = 0;
      response.once('data', () => {
        response.pause();
        setTimeout(() => response.resume(), 600);
      });
      response.on('data', (data) => (got += data.length)).on('error', () => {}).on('close', () => resolve(got));
      // And somebody else is signing in.
      setTimeout(async () => {
        const late = signIn(PASSWORD, '203.0.113.9');
        await new Promise((next) => setTimeout(next, 15));
        await here('DELETE', '/api/remote', { headers: asMac });
        late.then(({ status, body }) => (closedLate = [status, body.token])).catch(reject);
      }, 100);
    }).on('error', reject);
  });
  const got = await bringing;
  assert.ok(got < size, `${got} of ${size}`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepEqual(closedLate, [421, undefined], 'nor is a session left for when it opens again');
  await openAs({ public: true });
  assert.equal((await ask('GET', '/api/state', mine)).status, 401);
  await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } });
});

test('it is closed at once from the page, and whoever got in by it is out', async () => {
  await openAs({ public: true });
  const { token: outside } = (await signIn(PASSWORD)).body;
  const { token: inside } = (await here('POST', '/api/login', { json: { password: PASSWORD } })).body;
  const mine = (token) => ({ headers: { Authorization: `Bearer ${token}` } });
  const { sessions } = (await here('GET', '/api/sessions', mine(inside))).body;
  assert.deepEqual(sessions.filter((one) => one.current).map((one) => one.place), [null]);
  assert.ok(sessions.some((one) => one.place === 'outside'), 'and it says which ones came in from outside');
  // Somebody is looking at it from outside.
  const stream = new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: tunnel, path: '/api/events', headers: { Host: 'mac.tail1234.ts.net', Authorization: `Bearer ${outside}` } }, (response) => {
      assert.equal(response.statusCode, 200);
      response.resume().on('close', resolve);
      here('DELETE', '/api/remote', mine(inside)).then(({ status }) => assert.equal(status, 200)).catch(reject);
    });
  });
  await stream;
  assert.equal((await ask('GET', '/')).status, 421);
  // Tailscale lets through the name that they want to say: closed, none of them works.
  for (const Host of ['localhost', '127.0.0.1', 'fastlane.localhost']) assert.equal((await ask('GET', '/', { headers: { Host } })).status, 421, Host);
  for (const Host of ['releases.lan', '192.168.1.20']) assert.equal((await ask('GET', '/', { headers: { Host } })).status, 421, `${Host}: nor one of yours that is easy to guess`);
  assert.equal((await ask('GET', '/', { headers: { Host: 'releases.example.com' } })).status, 200, 'another name of yours, by a proxy of yours, goes on');
  assert.equal((await ask('GET', '/', { headers: { Host: 'releases.lan', 'X-Test-From': '192.168.1.50' } })).status, 200, 'and so does the one of your network');
  assert.equal((await here('GET', '/api/state', mine(outside))).status, 401);
  const { reach } = (await here('GET', '/api/state', mine(inside))).body;
  assert.equal(reach.remote.closed, true);
  // The page can't open it again. The command can.
  assert.equal((await here('POST', '/mac/remote', { ...mine(inside), json: { kind: 'tailscale', address: 'https://mac.tail1234.ts.net', person: true } })).status, 403);
  await openAs({});
  assert.equal((await ask('GET', '/')).status, 200);
  assert.equal((await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } })).body.reach.remote, undefined);
  assert.equal((await ask('GET', '/')).status, 421);
});

test('the door for a tunnel in a container leads to the panel by its name, and to nothing else', async () => {
  // It does as the Tailscale that is given a file: the name of who comes goes apart, and the usual one is always the same.
  const door = path.join(box, 'street.sock');
  const street = http.createServer(panel.handle).on('connection', (connection) => (connection.fromStreet = true));
  await new Promise((resolve) => street.listen(door, resolve));
  const through = (method, route, { headers = {}, json, name = 'mac.tail1234.ts.net' } = {}) =>
    new Promise((resolve, reject) => {
      const body = json === undefined ? '' : JSON.stringify(json);
      http.request({ socketPath: door, method, path: route, headers: { Host: 'localhost', ...(name ? { 'X-Forwarded-Host': name } : {}), 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '100.101.102.103', ...(json === undefined ? {} : { 'Content-Type': 'application/json' }), 'Content-Length': Buffer.byteLength(body), ...headers } }, (response) => {
        let text = '';
        response.on('data', (data) => (text += data)).on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: /json/.test(response.headers['content-type'] ?? '') ? JSON.parse(text) : text }));
      }).on('error', reject).end(body);
    });
  try {
    assert.equal((await through('GET', '/')).status, 421, 'closed, as the rest');
    await openAs({});
    assert.equal((await through('GET', '/')).status, 200);
    // By there nobody says another name: neither the one of the Mac, nor another one of yours.
    for (const name of ['localhost', 'fastlane.localhost', '127.0.0.1', '192.168.1.20', 'releases.lan', 'releases.example.com', 'evil.example.com', null]) assert.equal((await through('GET', '/', { name })).status, 421, String(name));
    assert.equal((await through('GET', '/api/state', { headers: asMac })).status, 401, 'nor is anybody the Mac');
    for (const proto of ['http', '']) {
      const plain = await through('GET', '/x', { headers: { 'X-Forwarded-Proto': proto } });
      assert.deepEqual([plain.status, plain.headers.location], [308, 'https://mac.tail1234.ts.net/x'], proto);
    }
    const { token } = (await through('POST', '/api/login', { json: { password: PASSWORD } })).body;
    const { sessions } = (await through('GET', '/api/sessions', { headers: { Authorization: `Bearer ${token}` } })).body;
    assert.equal(sessions.find((one) => one.current).place, 'outside');
    await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } });
    assert.equal((await through('GET', '/')).status, 421);
  } finally {
    street.closeAllConnections();
    street.close();
  }
});

test('the panel leaves that door by itself, only for its owner, in a folder that has nothing else', async () => {
  const data = path.join(box, 'real');
  const door = path.join(data, 'outside/panel.sock');
  const about = { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', FASTLANE_GUI_DATA: data, FASTLANE_GUI_SOCKET: path.join(data, 'panel.sock') } };
  const starts = () => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'server/main.mjs')], about);
    let said = '';
    child.stdout.on('data', (text) => (said += text).includes(`fastlane-gui at ${door}`) && resolve(child));
    child.stderr.on('data', (text) => (said += text));
    child.on('close', () => resolve(said));
  });
  const status = (socketPath, headers) => new Promise((resolve, reject) => http.get({ socketPath, path: '/api/session', headers }, (response) => resolve(response.resume().statusCode)).on('error', reject));
  const first = await starts();
  assert.ok(first.pid, String(first));
  assert.deepEqual([fs.statSync(door).isSocket(), fs.statSync(door).mode & 0o777, fs.statSync(path.dirname(door)).mode & 0o777], [true, 0o600, 0o700]);
  assert.deepEqual(fs.readdirSync(path.dirname(door)), ['panel.sock']);
  // What it lets through is the street: with the same words, the other door is the one of the Mac.
  assert.deepEqual([await status(door, { Host: 'localhost' }), await status(path.join(data, 'panel.sock'), { Host: 'localhost' })], [421, 200]);
  // One that was cut short leaves its file behind, and it isn't in the way.
  first.kill('SIGKILL');
  await new Promise((resolve) => first.on('exit', resolve));
  assert.ok(fs.existsSync(door));
  const second = await starts();
  assert.ok(second.pid, String(second));
  assert.equal(await status(door, { Host: 'localhost' }), 421);
  second.kill();
  await new Promise((resolve) => second.on('exit', resolve));
});

test('by a proxy of the house, whoever is at home is at home', async () => {
  await openAs({});
  const atHome = { Host: 'releases.lan', 'X-Test-From': '192.168.1.50' };
  const placeOf = async ({ body }) => (await here('GET', '/api/sessions', { headers: { Authorization: `Bearer ${body.token}` } })).body.sessions.find((one) => one.current).place;
  const inside = await signIn(PASSWORD, '192.168.1.50', atHome);
  assert.equal(await placeOf(inside), null);
  const { code } = (await here('POST', '/api/link', { json: {}, headers: { Authorization: `Bearer ${inside.body.token}` } })).body;
  assert.equal((await ask('POST', '/api/enter', { json: { code }, headers: atHome })).status, 200, 'the code that was given to them works');
  // They aren't the Mac, and pay for nobody on the street.
  assert.equal((await ask('GET', '/api/state', { headers: { ...asMac, ...atHome } })).status, 401);
  lighten();
  for (let i = 0; i < 60; i++) await signIn('wrong', `198.51.100.${i}`);
  assert.equal((await signIn(PASSWORD, '192.0.2.1')).status, 429);
  assert.equal((await signIn(PASSWORD, '192.168.1.50', atHome)).status, 200);
  // In some containers anybody of the network can say that they are a proxy, and another address each time.
  clock += 3 * 3600e3;
  lighten();
  let last;
  for (let i = 0; i < 60; i++) last = await signIn('wrong', `10.0.${i}.1`, { ...atHome, 'X-Test-From': `10.0.${i}.1` });
  assert.equal(last.status, 429);
  assert.doesNotMatch(last.body.error, /from outside/);
  assert.equal((await here('POST', '/api/login', { json: { password: PASSWORD } })).status, 200);
  clock += 3 * 3600e3;

  // By the way in from outside it is another thing: closing it takes out everybody who came by it, from the sofa too.
  const byTheWay = await signIn(PASSWORD, '192.168.1.50');
  assert.equal(await placeOf(byTheWay), 'outside');
  await here('DELETE', '/api/remote', { headers: { Authorization: `Bearer ${inside.body.token}` } });
  const still = async ({ body }) => (await here('GET', '/api/state', { headers: { Authorization: `Bearer ${body.token}` } })).status;
  assert.deepEqual([await still(inside), await still(byTheWay)], [200, 401]);
  await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } });
});

test('it is still open when the panel starts again', async () => {
  await openAs({ kind: 'cloudflare', address: 'https://panel.example.com' });
  const other = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
  const again = http.createServer(other.handle);
  await new Promise((resolve) => again.listen(0, '127.0.0.1', resolve));
  const status = (Host) => ask('GET', '/', { at: again.address().port, headers: { Host, 'X-Forwarded-For': '203.0.113.7' } }).then((answer) => answer.status);
  assert.deepEqual([await status('panel.example.com'), await status('mac.tail1234.ts.net')], [200, 421]);
  again.closeAllConnections();
  again.close();
  other.close();
  await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } });
});

test('whoever has the page open is told when somebody signs in from outside', async () => {
  await openAs({});
  const { token } = (await here('POST', '/api/login', { json: { password: PASSWORD } })).body;
  const news = [];
  const listening = http.get({ host: '127.0.0.1', port, path: '/api/events', headers: { Host: 'fastlane.localhost', Authorization: `Bearer ${token}` } }, (response) => response.on('data', (data) => news.push(...String(data).split('\n\n').filter((one) => one.startsWith('data: ')).map((one) => JSON.parse(one.slice(6)))))).on('error', () => {});
  const doors = () => news.filter((one) => one.type === 'door' && one.came).map((one) => [one.came.device, one.came.how, one.came.outside]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await here('POST', '/api/login', { json: { password: PASSWORD } });
  await signIn('wrong');
  await signIn(PASSWORD, '203.0.113.7', { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Safari/605.1.15' });
  await new Promise((resolve) => setTimeout(resolve, 200));
  listening.destroy();
  assert.deepEqual(doors(), [['Safari on iPhone', 'password', true]], 'and not of the ones at home, nor of the ones that failed');
  await here('POST', '/mac/remote', { headers: asMac, json: { kind: null } });
});

// ── the machine where the panel lives ────────────────────────────────────────

test('what is asked of the server gets there as it was written, without a shell in between', () => {
  write(path.join(box, 'ssh/ssh'), '#!/bin/sh\nfor last in "$@"; do :; done\necho "$@" > "$(dirname "$0")/said"\nexec sh -c "$last"\n', 0o755);
  const before = process.env.PATH;
  process.env.PATH = `${path.join(box, 'ssh')}:${before}`;
  try {
    const there = new There('me@server', ['-o', 'BatchMode=yes']);
    const odd = ['a b', "it's", '$HOME', '`id`', '; rm -rf /', '"', '*', '', 'ñ'];
    assert.equal(there.run(['printf', '%s|', ...odd]).out, `${odd.join('|')}|`);
    assert.match(fs.readFileSync(path.join(box, 'ssh/said'), 'utf8'), /^-o BatchMode=yes me@server printf /);
    const file = path.join(box, "far/it's here/x.yml");
    there.write(file, 'one\ntwo\n');
    assert.equal(fs.readFileSync(file, 'utf8'), 'one\ntwo\n');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual([there.has(file), there.has(`${file}.new`), there.read(file)], [true, false, 'one\ntwo']);
    assert.equal(there.find(['there-is-no-such-program', '/bin/sh']), '/bin/sh');
    assert.equal(there.find(['there-is-no-such-program']), null);
  } finally {
    process.env.PATH = before;
  }
});

// ── the command ──────────────────────────────────────────────────────────────

const stateFile = path.join(box, 'state.json');
const state = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const be = (changes) => write(stateFile, { backend: 'Running', serve: {}, records: {}, services: true, docker: false, ...changes });
const calls = () => {
  const file = path.join(box, 'calls.txt');
  const all = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n') : [];
  fs.rmSync(file, { force: true });
  return all;
};

/** On a real Mac the service with that name can be somebody's own way in: no test asks the launchd of the machine. */
const noLaunchd = () => write(path.join(tools, 'launchctl'), '#!/bin/sh\nexit 113\n', 0o755);
/** They write down what they are asked, and do as much of it as the command looks at. */
function standIns() {
  noLaunchd();
  const head = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const file = ${JSON.stringify(stateFile)};
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
const keep = () => fs.writeFileSync(file, JSON.stringify(state));
const note = (name) => fs.appendFileSync(${JSON.stringify(path.join(box, 'calls.txt'))}, [name, ...args].join(' ') + '\\n');
`;
  write(path.join(tools, 'tailscale'), `${head}
note('tailscale');
const [verb, ...rest] = args;
const name = 'mac.tail1234.ts.net';
if (verb === 'version') console.log('1.90.6');
if (verb === 'status') console.log(JSON.stringify({ Version: state.version || '1.90.6-tabc', BackendState: state.backend, TUN: !state.userspace, Self: { DNSName: state.backend === 'Running' ? name + '.' : '' } }));
if (verb === 'set') { state.denied = false; keep(); }
if (verb === 'up') { console.log('To authenticate, visit: https://login.tailscale.com/a/x'); state.backend = 'Running'; keep(); }
if (verb === 'serve' || verb === 'funnel') {
  if (rest[0] === 'status') { console.log(JSON.stringify(state.serve)); process.exit(0); }
  if (state.noFunnel && verb === 'funnel') { console.error('error: Funnel not available; "funnel" node attribute not set'); process.exit(1); }
  if (state.denied) { console.error("error: Access denied: serve config denied\\n\\nUse 'sudo tailscale serve'."); process.exit(1); }
  if (state.backend !== 'Running') { console.error('Tailscale is stopped.'); process.exit(1); }
  const door = /--https=(\\d+)/.exec(rest.join(' '))[1];
  const key = name + ':' + door;
  const { TCP = {}, Web = {}, AllowFunnel = {} } = state.serve;
  if (rest.at(-1) !== 'off') delete AllowFunnel[key];
  if (rest.at(-1) === 'off') {
    // Without a path it takes away all that there is by that door.
    const { Handlers = {} } = Web[key] || {};
    if (rest.includes('--set-path=/')) delete Handlers['/']; else for (const one of Object.keys(Handlers)) delete Handlers[one];
    if (!Object.keys(Handlers).length) { delete TCP[door]; delete Web[key]; delete AllowFunnel[key]; }
  }
  else if (state.odd) { TCP[door] = { HTTPS: true }; Web[key] = { Handlers: { '/': { Proxy: rest.at(-1) } } }; AllowFunnel[key] = true; }
  else {
    TCP[door] = { HTTPS: true };
    Web[key] = { Handlers: { ...(Web[key] || {}).Handlers, '/': { Proxy: rest.at(-1) } } };
    if (verb === 'funnel') AllowFunnel[key] = true;
    console.log('Available ' + (verb === 'funnel' ? 'on the internet' : 'within your tailnet') + ': https://' + name);
  }
  state.serve = { TCP, Web, AllowFunnel };
  keep();
}
`, 0o755);
  write(path.join(tools, 'cloudflared'), `${head}
note('cloudflared');
const pass = path.join(process.env.HOME, '.cloudflared/cert.pem');
const at = args.indexOf('--origincert');
if (at > 0 && args.splice(at, 2)[1] !== pass) process.exit(1);
const [, verb, ...rest] = args;
if (at < 0 && ['create', 'route'].includes(verb)) { console.error('with the permission of another account'); process.exit(1); }
if (verb === 'login') {
  console.error('Please open the following URL and log in with your Cloudflare account');
  if (state.refused) process.exit(1);
  fs.mkdirSync(path.dirname(pass), { recursive: true });
  fs.writeFileSync(pass, 'the-pass-itself');
}
if (verb === 'create') {
  if (!fs.existsSync(pass)) { console.error('Cannot determine default origin certificate path'); process.exit(1); }
  fs.writeFileSync(rest[1], JSON.stringify({ TunnelID: '6ff42ae2-765d-4adf-8112-31c55c1551ef', TunnelSecret: 'shh' }));
}
if (verb === 'route') {
  const [, id, name] = rest;
  const zone = state.zone || 'example.com';
  const made = name.endsWith(zone) ? name : name + '.' + zone;
  if (state.records[made] === id) console.log('INF ' + made + ' is already configured to route to your tunnel');
  else if (state.records[made]) { console.error('Failed to add route: code: 1003, reason: An A, AAAA, or CNAME record with that host already exists.'); process.exit(1); }
  else { state.records[made] = id; keep(); console.log('INF Added CNAME ' + made + ' which will route to this tunnel tunnelID=' + id); }
}
`, 0o755);
  write(path.join(tools, 'systemctl'), `${head}
note('systemctl');
if (args.includes('--property=ActiveState')) console.log('ActiveState=' + (state.up || state.stuck ? 'active' : 'inactive'));
if (args[1] === 'restart') { state.up = true; keep(); }
if (args[1] === 'disable') { state.up = false; keep(); }
process.exit(state.services ? 0 : 1);
`, 0o755);
  write(path.join(tools, 'docker'), `${head}
if (!state.docker) process.exit(1);
note('docker');
if (args[0] === 'exec') {
  if (!state.container) process.exit(1);
  const { status } = require('node:child_process').spawnSync(args[2], args.slice(3), { stdio: 'inherit' });
  process.exit(status);
}
if (args[0] === 'run' && args.includes('-d')) { state.container = args[args.indexOf('--name') + 1]; keep(); }
if (args[0] === 'rm' && !state.stuck) { delete state.container; keep(); }
if (args[0] === 'ps' && state.container && args.at(-1) === 'name=^/' + state.container + '$') console.log('0123456789ab');
if (args[0] === 'run' && args.includes('--rm')) {
  const at = args.findIndex((one) => one.startsWith('cloudflare/'));
  const { status } = require('node:child_process').spawnSync('cloudflared', args.slice(at + 1), { stdio: 'inherit', env: { ...process.env, HOME: args[args.indexOf('-e') + 1].slice(5) } });
  process.exit(status);
}
`, 0o755);
  write(path.join(tools, 'sudo'), '#!/bin/sh\nexec "$@"\n', 0o755);
  write(path.join(tools, 'curl'), `${head}note('curl');\nif (state.answers !== false) console.log('{"ok":false,"hasPassword":true}');\n`, 0o755);
}

const cli = (...args) =>
  new Promise((resolve) => {
    execFile(PROGRAM[0], [PROGRAM[1], ...args], { env: ENV }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr, ...(args.includes('--json') ? { answer: JSON.parse(stdout) } : {}) }));
  });
/** The same with a person at the keyboard: each answer goes once its question is on the screen. */
const HAS_TERMINAL = process.platform === 'linux' && spawnSync('script', ['--version']).status === 0;
const atTerminal = (args, answers) =>
  new Promise((resolve) => {
    const child = spawn('script', ['-qec', [...PROGRAM, ...args].map((part) => `'${part}'`).join(' '), '/dev/null'], { env: { ...ENV, TERM: 'dumb' } });
    let out = '';
    let seen = 0;
    const left = [...answers];
    child.stdout.on('data', (data) => {
      out += data;
      while (left.length && left[0][0].test(out.slice(seen))) {
        seen = out.length;
        child.stdin.write(`${left.shift()[1]}\n`);
      }
    });
    child.on('close', (code) => resolve({ code, out: out.replaceAll('\r', ''), left }));
  });
const target = () => `http://127.0.0.1:${port}`;
const config = () => JSON.parse(fs.readFileSync(path.join(base, 'config.json'), 'utf8'));

test('without a person it only says how it is and what there is to choose from', async () => {
  be({});
  const { code, answer } = await cli('remote', '--json');
  assert.deepEqual([code, answer], [0, { open: false, password: true, ready: false, next: 'A person has to do this, in a terminal: fastlane-gui remote' }]);
  const said = await cli('remote');
  assert.equal(said.code, 0);
  assert.match(said.out, /It is closed[\s\S]*fastlane-gui remote tailscale {2}.*safest[\s\S]*remote tailscale --public[\s\S]*remote domain panel\.example\.com/);
  for (const [args, says] of [[['tailscale'], 'tailscale'], [['tailscale', '--public'], 'tailscale --public'], [['domain', 'HTTPS://Panel.Example.com/x'], 'domain panel.example.com'], [['domain', 'panel.example.com', '--proxy'], 'domain panel.example.com --proxy']]) {
    const refused = await cli('remote', ...args, '--json');
    assert.deepEqual([refused.code, refused.answer.error], [2, `A person has to do this, in a terminal: fastlane-gui remote ${says}`]);
  }
  for (const wrong of [['ngrok'], ['tailscale', 'x'], ['tailscale', '--proxy'], ['domain'], ['domain', 'localhost'], ['domain', '1.2.3.4'], ['domain', 'a b.com'], ['domain', '--public', 'panel.example.com'], ['off', 'now']]) assert.equal((await cli('remote', ...wrong, '--json')).code, 2, wrong.join(' '));
  assert.deepEqual(calls(), [], 'nothing was touched');
  assert.equal((await ask('GET', '/')).status, 421);
});

test('with Tailscale: it asks, opens it only for its devices, and shows where it is', { skip: !HAS_TERMINAL }, async () => {
  be({});
  const no = await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, 'n']]);
  assert.match(no.out, /and nobody else[\s\S]*It stays closed/);
  assert.deepEqual(calls(), []);

  const yes = await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, '']]);
  assert.equal(yes.code, 0, yes.out);
  assert.deepEqual(state().serve, { TCP: { 443: { HTTPS: true } }, Web: { 'mac.tail1234.ts.net:443': { Handlers: { '/': { Proxy: target() } } } }, AllowFunnel: {} });
  assert.ok(yes.out.includes(qrText('https://mac.tail1234.ts.net').split('\n')[3]), 'the code is there');
  assert.match(yes.out, /https:\/\/mac\.tail1234\.ts\.net\n[\s\S]*needs the Tailscale app[\s\S]*remote off/);
  assert.equal((await ask('GET', '/')).status, 200);
  const { answer } = await cli('remote', '--json');
  assert.deepEqual([answer.open, answer.way, answer.public, answer.ready, answer.next], [true, 'tailscale', false, true, null]);
  assert.ok(answer.seenAt);
  calls();

  // Closing the one of the network says that this one is another.
  assert.match((await cli('phone', 'off')).out, /From anywhere it is still open, at https:\/\/mac\.tail1234\.ts\.net\. To close that too: fastlane-gui remote off/);
  assert.equal((await cli('phone', '--json')).answer.anywhere, 'https://mac.tail1234.ts.net');
  assert.match((await cli()).out, /From anywhere: https:\/\/mac\.tail1234\.ts\.net/);
  calls();

  // For everybody it is another question, that says no by itself.
  assert.match((await atTerminal(['remote', 'tailscale', '--public'], [[/Open it to the whole Internet\?/, '']])).out, /your password is all[\s\S]*It stays closed/);
  assert.deepEqual(calls(), []);
  const open = await atTerminal(['remote', 'tailscale', '--public'], [[/Open it to the whole Internet\?/, 'y']]);
  assert.equal(open.code, 0, open.out);
  assert.deepEqual([state().serve.AllowFunnel, Object.keys(state().serve.Web)], [{ 'mac.tail1234.ts.net:443': true }, ['mac.tail1234.ts.net:443']], 'by the same door');
  assert.equal((await cli('remote', '--json')).answer.public, true);
  assert.match((await cli('remote')).out, /! Anybody who finds the address/);

  // One that can't be opened to everybody leaves the one that there was as it was.
  assert.equal((await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, 'y']])).code, 0);
  be({ ...state(), noFunnel: true });
  assert.match((await atTerminal(['remote', 'tailscale', '--public'], [[/Open it to the whole Internet\?/, 'y']])).out, /node attribute not set[\s\S]*Tailscale didn't open it/);
  assert.deepEqual([state().serve.Web['mac.tail1234.ts.net:443'].Handlers['/'].Proxy, state().serve.AllowFunnel], [target(), {}]);
  assert.deepEqual((({ open: isOpen, public: isPublic }) => [isOpen, isPublic])((await cli('remote', '--json')).answer), [true, false]);

  // And closing it is for anybody.
  const closed = await cli('remote', 'off', '--json');
  assert.deepEqual([closed.code, closed.answer.open], [0, false]);
  assert.deepEqual([state().serve.Web, state().serve.AllowFunnel, config().remote], [{}, {}, undefined]);
  assert.equal((await ask('GET', '/')).status, 421);
  assert.equal((await cli('remote', 'off')).code, 0, 'twice is not a mistake');
});

test('what that machine already gives by Tailscale is not touched, and root is asked once', { skip: !HAS_TERMINAL }, async () => {
  const others = { TCP: { 443: { HTTPS: true } }, Web: { 'mac.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } } };
  be({ serve: others, denied: true });
  const { code, out } = await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, 'y'], [/Do it\?/, 'y']]);
  assert.equal(code, 0, out);
  assert.match(out, /only obeys root there[\s\S]*set --operator=/);
  assert.equal(state().serve.Web['mac.tail1234.ts.net:443'].Handlers['/'].Proxy, 'http://127.0.0.1:3000');
  assert.equal(state().serve.Web['mac.tail1234.ts.net:8443'].Handlers['/'].Proxy, target());
  assert.match(out, /https:\/\/mac\.tail1234\.ts\.net:8443\n/);
  assert.equal((await ask('GET', '/', { headers: { Host: 'mac.tail1234.ts.net:8443' } })).status, 200);
  await cli('remote', 'off');
  assert.deepEqual(state().serve.Web, others.Web);

  // One that shares its door with something else would let that out too.
  be({ serve: { TCP: { 443: {} }, Web: { 'mac.tail1234.ts.net:443': { Handlers: { '/': { Proxy: target() }, '/private': { Proxy: 'http://127.0.0.1:3000' } } } } } });
  assert.match((await atTerminal(['remote', 'tailscale', '--public'], [[/Open it to the whole Internet\?/, 'y']])).out, /:8443\n/);
  await cli('remote', 'off');
  assert.deepEqual(Object.keys(state().serve.Web), ['mac.tail1234.ts.net:443']);

  for (const [how, says] of [[{ backend: 'Stopped' }, /is off there/], [{ backend: 'NeedsLogin' }, /no session there/], [{ version: '1.40.0-t1' }, /1\.40\.0 is too old/]]) {
    be(how);
    const failed = await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, 'y']]);
    assert.equal(failed.code, 2, failed.out);
    assert.match(failed.out, says);
  }
  // One without an interface of its own brings its devices as if they were that machine.
  be({ userspace: true });
  assert.match((await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, 'y']])).out, /! Tailscale runs in userspace mode on this machine: your devices already get to all/);
  await cli('remote', 'off');
  // One that ends up open to everybody when they said that it was only for them.
  be({ odd: true });
  const odd = await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, 'y']]);
  assert.equal(odd.code, 1, odd.out);
  assert.match(odd.out, /Tailscale didn't open it/);
  assert.deepEqual([state().serve.Web, state().serve.AllowFunnel], [{}, {}], 'it does not stay like that');
  assert.equal((await ask('GET', '/')).status, 421, 'and what went wrong opened nothing');
});

test('closing it says so only when it is true', { skip: !HAS_TERMINAL }, async () => {
  const key = 'mac.tail1234.ts.net:443';
  const open = () => atTerminal(['remote', 'tailscale', '--public'], [[/Open it to the whole Internet\?/, 'y']]);
  be({});
  assert.equal((await open()).code, 0);
  // Turned off, Tailscale does as it is told by nobody, and keeps what it had for when it comes back.
  be({ ...state(), backend: 'Stopped' });
  const { code, out } = await cli('remote', 'off');
  assert.equal(code, 1, out);
  assert.match(out, /The panel is closed, and nobody gets in by there\. But Tailscale is off[\s\S]*Turn it on, and run this again\. By hand, there: \S*tailscale funnel --https=443 --set-path=\/ off/);
  assert.deepEqual([state().serve.AllowFunnel[key], config().remote.kind], [true, 'tailscale']);
  be({ ...state(), backend: 'Running' });
  for (const Host of ['mac.tail1234.ts.net', 'localhost', '127.0.0.1']) assert.equal((await ask('GET', '/api/session', { headers: { Host } })).status, 421, Host);
  assert.equal((await cli('remote', '--json')).answer.closed, true);
  // What its owner put in the same door since then stays there.
  const { serve } = state();
  serve.Web[key].Handlers['/photos'] = { Proxy: 'http://127.0.0.1:3000' };
  be({ ...state(), serve });
  const again = await cli('remote', 'off');
  assert.deepEqual([again.code, /Closed: nobody gets in from outside/.test(again.out)], [0, true], again.out);
  assert.deepEqual(state().serve.Web[key].Handlers, { '/photos': { Proxy: 'http://127.0.0.1:3000' } });
  assert.equal(config().remote, undefined);

  // One that is in another place by now is found all the same.
  be({});
  assert.equal((await open()).code, 0);
  write(path.join(base, 'config.json'), { ...config(), remote: { ...config().remote, argv: ['/opt/it-was-here/tailscale'] } });
  const elsewhere = await cli('remote', 'off');
  assert.deepEqual([elsewhere.code, state().serve.Web], [0, {}], elsewhere.out);

  // One that was uninstalled has nothing left to take down.
  be({});
  assert.equal((await open()).code, 0);
  fs.renameSync(path.join(tools, 'tailscale'), path.join(box, 'tailscale'));
  const gone = await cli('remote', 'off');
  fs.renameSync(path.join(box, 'tailscale'), path.join(tools, 'tailscale'));
  assert.equal(gone.code, 0, gone.out);

  // Without the page nobody can open it, but it can still be closed.
  be({});
  assert.equal((await open()).code, 0);
  const file = path.join(base, 'config.json');
  write(file, { ...config(), headless: true });
  assert.equal((await cli('remote')).code, 2);
  const blind = await cli('remote', 'off');
  assert.deepEqual([blind.code, state().serve.Web], [0, {}], blind.out);
  write(file, { ...config(), headless: undefined });

  // A name that was given to the installer is another way in.
  known = { lan: false, addresses: ['https://releases.example.com'], container: false };
  const left = await cli('remote', 'off');
  known = { lan: false, addresses: [], container: false };
  assert.match(left.out, /! Closed\. But the panel still answers at https:\/\/releases\.example\.com, by the proxy that you put in front\. To close that too: \.\/install\.sh --host none/);
});

test('changing something of it leaves it up', { skip: !HAS_TERMINAL }, async () => {
  const yes = [[/Open it to your Tailscale\?/, 'y']];
  const key = 'mac.tail1234.ts.net:443';
  // The panel was on another port: the door that it had is still the one.
  be({});
  assert.equal((await atTerminal(['remote', 'tailscale'], yes)).code, 0);
  const file = path.join(base, 'config.json');
  write(file, { ...config(), remote: { ...config().remote, to: 1234 } });
  be({ ...state(), serve: { TCP: { 443: { HTTPS: true } }, Web: { [key]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:1234' } } } }, AllowFunnel: {} } });
  const moved = await atTerminal(['remote', 'tailscale'], yes);
  assert.equal(moved.code, 0, moved.out);
  assert.match(moved.out, /https:\/\/mac\.tail1234\.ts\.net\n/);
  assert.deepEqual(state().serve.Web, { [key]: { Handlers: { '/': { Proxy: target() } } } });
  await cli('remote', 'off');

  // What somebody has open in another terminal is taken too.
  be({ serve: { Foreground: { abc: { TCP: { 443: { HTTPS: true } }, Web: { [key]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } } } } } });
  assert.match((await atTerminal(['remote', 'tailscale'], yes)).out, /:8443\n/);
  await cli('remote', 'off');

  // From one domain to another, what keeps the tunnel up is the same.
  be({});
  const all = [[/Open it to the whole Internet\?/, 'y']];
  for (const name of ['one.example.com', 'two.example.com']) assert.equal((await atTerminal(['remote', 'domain', name, '--cloudflare'], all)).code, 0);
  assert.deepEqual([state().up, config().remote.name], [true, 'two.example.com']);
  // One that doesn't stop is said.
  be({ ...state(), stuck: true });
  const stuck = await cli('remote', 'off');
  assert.equal(stuck.code, 1);
  assert.match(stuck.out, /But its tunnel is still running on this machine\. By hand, there: systemctl --user disable --now fastlane-gui-tunnel/);
  be({ ...state(), stuck: false });
  assert.equal((await cli('remote', 'off')).code, 0);
  assert.equal(state().up, false);

  // The one of another server is only its owner's to take down.
  be({});
  write(file, { ...config(), remote: { kind: 'cloudflare', name: 'old.example.com', docker: true, to: port, server: 'me@old' } });
  const other = await atTerminal(['remote', 'tailscale'], yes);
  assert.equal(other.code, 0, other.out);
  assert.match(other.out, /The way in of before is still on me@old[\s\S]*docker rm -f fastlane-gui-tunnel/);
  await cli('remote', 'off');
});

test('a server without Tailscale has one of its own in a container', { skip: !HAS_TERMINAL }, async () => {
  be({ docker: true, backend: 'NeedsLogin' });
  // The one of the machine goes away, and the one of the container is the same stand-in.
  const places = path.join(box, 'inside');
  fs.mkdirSync(places, { recursive: true });
  fs.renameSync(path.join(tools, 'tailscale'), path.join(places, 'tailscale'));
  const docker = fs.readFileSync(path.join(tools, 'docker'), 'utf8');
  fs.writeFileSync(path.join(tools, 'docker'), docker.replace('spawnSync(args[2], args.slice(3)', `spawnSync(${JSON.stringify(path.join(places, 'tailscale'))}, args.slice(3)`), { mode: 0o755 });
  const door = path.join(home, '.local/share/fastlane-gui/outside/panel.sock');
  const street = http.createServer(panel.handle);
  try {
    // A panel of before has no door for it.
    const old = await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, 'y']]);
    assert.deepEqual([old.code, /has no door for this. Update it with \.\/install\.sh/.test(old.out)], [2, true], old.out);
    assert.ok(!calls().some((one) => /docker (pull|run)/.test(one)));
    fs.mkdirSync(path.dirname(door), { recursive: true });
    await new Promise((resolve) => street.listen(door, resolve));
    const { code, out } = await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, 'y'], [/Put it there\?/, 'y']]);
    assert.equal(code, 0, out);
    assert.match(out, /has no Tailscale, but it has Docker[\s\S]*login\.tailscale\.com[\s\S]*It is open\. Point the camera[\s\S]*https:\/\/mac\.tail1234\.ts\.net\n/);
    // Its Tailscale is only of the container, so from its own machine nobody waits for it to answer.
    assert.doesNotMatch(out, /Looking whether it answers|doesn’t answer/);
    const made = calls().find((one) => one.startsWith('docker run -d'));
    assert.ok(made.endsWith(`--name fastlane-gui-tailscale --restart unless-stopped -v fastlane-gui-tailscale:/var/lib/tailscale -v ${path.dirname(door)}:/outside:ro tailscale/tailscale:latest tailscaled --tun=userspace-networking --state=/var/lib/tailscale/tailscaled.state`), made);
    // With the network of the server, your devices would get to all that it only gives to itself.
    assert.doesNotMatch(made, /privileged|cap-add|--net/);
    assert.equal(state().serve.Web['mac.tail1234.ts.net:443'].Handlers['/'].Proxy, 'unix:/outside/panel.sock');
    assert.deepEqual([config().remote.own, config().remote.to], [true, null]);
    // Another port is nothing to it: it doesn't come by any. Opened again, it is the same container.
    assert.doesNotMatch((await cli('remote')).out, /goes to port/);
    assert.equal((await atTerminal(['remote', 'tailscale', '--public'], [[/Open it to the whole Internet\?/, 'y']])).code, 0);
    assert.equal(state().container, 'fastlane-gui-tailscale');
    assert.ok(!calls().some((one) => /docker (rm|run)/.test(one)));
    be({ ...state(), stuck: true });
    assert.match((await cli('remote', 'off')).out, /its tunnel is still running on this machine\. By hand, there: docker rm -f fastlane-gui-tailscale/);
    be({ ...state(), stuck: false });
    await cli('remote', 'off');
    assert.equal(state().container, undefined);
    assert.ok(!calls().some((one) => /volume/.test(one)), 'who signed in stays for the next time');
    // One that got halfway, because its account doesn't let it, isn't left running.
    be({ docker: true, denied: true });
    const half = await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, 'y'], [/Put it there\?/, 'y']]);
    assert.deepEqual([half.code, state().container, config().remote], [1, 'fastlane-gui-tailscale', undefined], half.out);
    assert.equal((await cli('remote', 'off')).code, 0);
    assert.equal(state().container, undefined);
  } finally {
    street.close();
    fs.renameSync(path.join(places, 'tailscale'), path.join(tools, 'tailscale'));
    fs.writeFileSync(path.join(tools, 'docker'), docker, { mode: 0o755 });
  }
});

test('with a domain: it makes the tunnel, tells the panel its name, and leaves it running', { skip: !HAS_TERMINAL }, async () => {
  be({});
  fs.mkdirSync(path.join(home, '.cloudflared'), { recursive: true });
  fs.writeFileSync(path.join(home, '.cloudflared/cert.pem'), 'the one of another thing of theirs');
  const open = [[/Open it to the whole Internet\?/, 'y']];
  const { code, out } = await atTerminal(['remote', 'domain', 'panel.example.com', '--cloudflare'], open);
  assert.equal(code, 0, out);
  const folder = path.join(home, '.config/fastlane-gui/cloudflare/panel.example.com');
  assert.equal(fs.readFileSync(path.join(folder, 'config.yml'), 'utf8'), `# Written by «fastlane-gui remote»: run it again instead of changing this.\ntunnel: 6ff42ae2-765d-4adf-8112-31c55c1551ef\ncredentials-file: ${folder}/tunnel.json\ningress:\n  - hostname: panel.example.com\n    service: ${target()}\n  - service: http_status:404\n`);
  const unit = fs.readFileSync(path.join(home, '.config/systemd/user/fastlane-gui-tunnel.service'), 'utf8');
  assert.match(unit, new RegExp(`^ExecStart=${tools}/cloudflared tunnel --no-autoupdate --config ${folder}/config\\.yml run$`, 'm'));
  assert.doesNotMatch(unit, /__[A-Z]+__/);
  assert.equal(fs.readFileSync(path.join(home, '.cloudflared/cert.pem'), 'utf8'), 'the one of another thing of theirs');
  assert.doesNotMatch(out, /shh|the-pass-itself/, 'its secret is not said');
  assert.match(out, /✓ I made the record in the DNS of Cloudflare, so there is nothing to write there: CNAME panel\.example\.com → 6ff42ae2-765d-4adf-8112-31c55c1551ef\.cfargotunnel\.com/);
  const done = calls();
  assert.ok(done.includes('systemctl --user restart fastlane-gui-tunnel'), done.join('\n'));
  assert.ok(done.some((one) => one.startsWith('curl ') && one.includes('--doh-url')), 'asked outside of this Mac');
  assert.equal((await ask('GET', '/', { headers: { Host: 'panel.example.com' } })).status, 200);
  assert.equal((await cli('remote', '--json')).answer.address, 'https://panel.example.com');

  // Again, with everything there already: nobody has to sign in, and nothing is made twice.
  assert.equal((await atTerminal(['remote', 'domain', 'panel.example.com'], open)).code, 0, 'and saying only the name is the same way');
  assert.ok(!calls().some((one) => /login|create/.test(one)));
  assert.equal(config().remote.kind, 'cloudflare');

  // From one way to another, the first one goes away.
  assert.equal((await atTerminal(['remote', 'tailscale'], [[/Open it to your Tailscale\?/, 'y']])).code, 0);
  assert.ok(calls().includes('systemctl --user disable --now fastlane-gui-tunnel'));
  assert.equal(fs.existsSync(path.join(home, '.config/systemd/user/fastlane-gui-tunnel.service')), false);
  assert.equal((await ask('GET', '/', { headers: { Host: 'panel.example.com' } })).status, 421);
  await cli('remote', 'off');

  const off = await atTerminal(['remote', 'domain', 'panel.example.com', '--cloudflare'], open);
  assert.equal(off.code, 0, off.out);
  assert.match((await cli('remote', 'off')).out, /Closed: nobody gets in from outside[\s\S]*panel\.example\.com is still in the DNS/);
});

test('on a Mac it is launchd that keeps the tunnel up, and Homebrew that brings it', { skip: !HAS_TERMINAL }, async () => {
  const [plist, folder] = [path.join(home, 'Library/LaunchAgents/fastlane-gui.tunnel.plist'), path.join(home, '.fastlane-gui/cloudflare/panel.example.com')];
  const away = path.join(box, 'cloudflared');
  const stand = (name, text) => write(path.join(tools, name), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const file = ${JSON.stringify(stateFile)};
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
const keep = () => fs.writeFileSync(file, JSON.stringify(state));
fs.appendFileSync(${JSON.stringify(path.join(box, 'calls.txt'))}, [${JSON.stringify(name)}, ...args].join(' ') + '\\n');
${text}`, 0o755);
  // Only what the command looks at of a Mac.
  stand('uname', "console.log(args[0] === '-s' ? 'Darwin' : 'arm64');");
  stand('brew', `fs.renameSync(${JSON.stringify(away)}, ${JSON.stringify(path.join(tools, 'cloudflared'))});`);
  stand('launchctl', `
if (args[0] === 'bootstrap') {
  // The one of before takes a moment to go away.
  if (state.busy) { state.busy--; keep(); console.error('Bootstrap failed: 5: Input/output error'); process.exit(5); }
  state.loaded = args[2]; keep();
}
if (args[0] === 'bootout') { const was = state.loaded; if (!state.stuck) delete state.loaded; keep(); process.exit(was ? 0 : 3); }
if (args[0] === 'print') process.exit(state.loaded ? 0 : 113);
`);
  fs.renameSync(path.join(tools, 'cloudflared'), away);
  const yes = [/Open it to the whole Internet\?/, 'y'];
  calls();
  try {
    be({ busy: 1 });
    const { code, out } = await atTerminal(['remote', 'domain', 'panel.example.com', '--cloudflare'], [yes, [/Install it with Homebrew\?/, 'y']]);
    assert.equal(code, 0, out);
    assert.match(out, /It is open/);
    const text = fs.readFileSync(plist, 'utf8');
    assert.ok(text.includes(`<string>${tools}/cloudflared</string>`) && text.includes(`<string>${folder}/config.yml</string>`) && text.includes(`<string>${home}/.fastlane-gui/tunnel.log</string>`), text);
    assert.doesNotMatch(text, /__[A-Z]+__/);
    assert.equal(state().loaded, plist);
    assert.ok(calls().every((one) => !/systemctl|docker/.test(one)));
    // To another domain: the same one, with what it has to run now.
    be({ ...state(), zone: 'example.com' });
    assert.equal((await atTerminal(['remote', 'domain', 'other.example.com', '--cloudflare'], [yes])).code, 0);
    assert.deepEqual([state().loaded, fs.readFileSync(plist, 'utf8').includes('other.example.com')], [plist, true]);
    be({ ...state(), stuck: true });
    assert.match((await cli('remote', 'off')).out, /its tunnel is still running on this machine\. By hand, there: launchctl bootout gui\/\d+\/fastlane-gui\.tunnel/);
    be({ ...state(), stuck: false });
    assert.equal((await cli('remote', 'off')).code, 0);
    assert.deepEqual([state().loaded, fs.existsSync(plist)], [undefined, false]);
  } finally {
    for (const name of ['uname', 'brew']) fs.rmSync(path.join(tools, name));
    noLaunchd();
    if (!fs.existsSync(path.join(tools, 'cloudflared'))) fs.renameSync(away, path.join(tools, 'cloudflared'));
  }
});

test('what goes wrong with a domain is said, and touches nothing of somebody else', { skip: !HAS_TERMINAL }, async () => {
  const open = (name) => atTerminal(['remote', 'domain', name, '--cloudflare'], [[/Open it to the whole Internet\?/, 'y']]);
  const folder = (name) => path.join(home, '.config/fastlane-gui/cloudflare', name);
  be({ refused: true });
  assert.match((await open('new.example.com')).out, /didn't give its permission, so it stays closed/);
  be({ records: { 'new.example.com': 'a web of theirs' } });
  const taken = await open('new.example.com');
  assert.deepEqual([taken.code, state().records], [2, { 'new.example.com': 'a web of theirs' }]);
  assert.match(taken.out, /There is something at new\.example\.com already, and I don't touch it/);
  assert.ok(!calls().some((one) => /overwrite/.test(one)));
  // They chose another one of their domains in the page of Cloudflare.
  be({ zone: 'other.net' });
  fs.rmSync(folder('new.example.com'), { recursive: true });
  const other = await open('new.example.com');
  assert.match(other.out, /You chose another domain in Cloudflare, and it made new\.example\.com\.other\.net there/);
  assert.equal(fs.existsSync(folder('new.example.com')), false, 'the next time it asks again');
  be({ services: false });
  assert.match((await open('new.example.com')).out, /neither services of systemd nor Docker/);
  assert.equal((await ask('GET', '/', { headers: { Host: 'new.example.com' } })).status, 421);
  // A server of the kind of a NAS has only Docker.
  be({ services: false, docker: true });
  const boxed = await open('new.example.com');
  assert.equal(boxed.code, 0, boxed.out);
  assert.match(calls().find((one) => one.startsWith('docker run -d')), new RegExp(`--name fastlane-gui-tunnel .*--user \\d+:\\d+ -v ${folder('new.example.com')}:${folder('new.example.com')}:ro cloudflare/cloudflared:latest tunnel --no-autoupdate --config`));
  await cli('remote', 'off');
  assert.equal(state().container, undefined);
});

test('whoever has a proxy only tells the panel its name', { skip: !HAS_TERMINAL }, async () => {
  calls();
  be({ answers: false });
  const child = atTerminal(['remote', 'domain', 'mine.example.com', '--proxy'], [[/Open it to the whole Internet\?/, 'y']]);
  // It goes on looking for a while whether it answers. By then the panel already does.
  for (let i = 0; i < 100 && (await ask('GET', '/', { headers: { Host: 'mine.example.com' } })).status !== 200; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((await ask('GET', '/', { headers: { Host: 'mine.example.com' } })).status, 200);
  be({});
  const { code, out } = await child;
  assert.equal(code, 0, out);
  assert.match(out, new RegExp(`mine\\.example\\.com \\{\\n {4}reverse_proxy 127\\.0\\.0\\.1:${port}\\n\\}`));
  assert.ok(!calls().some((one) => /^(tailscale|cloudflared|systemctl|docker)/.test(one)));
  await cli('remote', 'off');
});

test('without saying how, a person chooses from a list, and creates the password on the way', { skip: !HAS_TERMINAL }, async () => {
  be({});
  assert.match((await atTerminal(['remote'], [[/Which one\?/, '']])).out, /1 {2}Only your devices[\s\S]*3 {2}Any browser, with a domain[\s\S]*It stays closed/);
  panel.store.dropSetting('password');
  const { code, out, left } = await atTerminal(['remote'], [[/Which one\?/, '1'], [/Open it to your Tailscale\?/, 'y'], [/New password/, PASSWORD], [/Again:/, PASSWORD]]);
  assert.deepEqual([code, left], [0, []], out);
  assert.doesNotMatch(out, /correct horse/);
  assert.equal((await signIn(PASSWORD)).status, 200);
  await cli('remote', 'off');
});

test('the installer closes it before nobody can', () => {
  const place = path.join(box, 'installer');
  const command = path.join(place, '.local/bin/fastlane-gui');
  const file = path.join(place, '.fastlane-gui/config.json');
  const said = () => (fs.existsSync(path.join(place, 'said')) ? fs.readFileSync(path.join(place, 'said'), 'utf8').trim() : null);
  const ready = (config) => {
    fs.rmSync(place, { recursive: true, force: true });
    write(command, `#!/bin/sh\necho "$@" >> '${path.join(place, 'said')}'\nexit 1\n`, 0o755);
    write(file, `${JSON.stringify({ port: 4970, language: 'en', ...config }, null, 2)}\n`);
  };
  const remote = { kind: 'proxy', name: 'panel.example.com', to: 4970 };
  const env = { ...process.env, HOME: place };
  const uninstall = () => execFileSync('bash', [path.join(ROOT, 'install.sh'), '--uninstall'], { env, encoding: 'utf8' });
  ready({ remote });
  assert.match(uninstall(), /Removed from this machine/);
  assert.deepEqual([said(), fs.existsSync(command)], ['remote off', false]);
  ready({});
  uninstall();
  assert.equal(said(), null);

  const [block] = /# The way in from outside is of the panel[\s\S]*?\nfi\n/.exec(fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8'));
  const go = (config, HEADLESS, SERVER) => {
    ready(config);
    execFileSync('bash', ['-c', `set -euo pipefail\n${block}`], { env: { ...env, CONFIG: file, HEADLESS, SERVER } });
    return said();
  };
  assert.equal(go({ remote }, '', ''), null, 'updating leaves it open');
  assert.equal(go({ remote, server: 'me@one' }, '', 'me@one'), null);
  assert.equal(go({ remote, server: 'me@one' }, '', 'me@two'), 'remote off');
  assert.equal(go({ remote }, '', 'me@one'), 'remote off');
  assert.equal(go({ remote }, '1', ''), 'remote off');
  assert.equal(go({}, '1', 'me@one'), null);
});
