// Getting to the panel from a phone: the code for its camera, the address where it is in each kind of installation, and
// the command that opens it, with a person at the keyboard and without one.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { Client } from '../agent/client.mjs';
import { createPanel } from '../server/panel.mjs';
import { addressesOf, reachOf } from '../server/reach.mjs';
import { sha256 } from '../server/store.mjs';
import { qr, qrText } from '../shared/qr.mjs';

test('a QR code is the standard one', () => {
  const drawn = (text) => qr(text).map((row) => row.map((dark) => (dark ? '#' : '.')).join(''));
  // The same that other programs make of it, square by square.
  assert.equal(drawn('a').length, 21);
  assert.deepEqual(drawn('a').slice(0, 7).map((row) => [row.slice(0, 7), row.slice(-7)]), ['#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######'].map((row) => [row, row]));
  assert.equal(drawn('http://192.168.1.20:4970').length, 25);
  assert.equal(drawn('x'.repeat(331)).length, 69);
  assert.throws(() => qr('x'.repeat(332)), /too long/);
  assert.equal(qrText('a').split('\n').length, 13);
});

const at = (address, internal = false) => [{ family: 'IPv4', address, internal }, { family: 'IPv6', address: 'fe80::1', internal }];
const HOME = { lo0: at('127.0.0.1', true), en0: at('192.168.1.20') };

test('the address for a phone is the one of the home network, and never one that a program made up', () => {
  assert.deepEqual(addressesOf(4970, { lo0: at('127.0.0.1', true), docker0: at('172.17.0.1'), utun3: at('100.64.0.2'), en0: at('192.168.1.20'), eth9: at('203.0.113.7') }), ['http://192.168.1.20:4970', 'http://203.0.113.7:4970']);
  assert.deepEqual(addressesOf(4970, { lo0: at('127.0.0.1', true) }), []);
});

test('whether a phone gets there, and where, in each kind of installation', () => {
  const reach = (about, interfaces = HOME) => reachOf({ port: 4970, host: '127.0.0.1', ...about }, interfaces);
  const open = { host: '0.0.0.0' };
  assert.deepEqual(reach({}), { lan: false, addresses: [], container: false }, 'closed, which is how it starts');
  assert.deepEqual(reach(open), { lan: true, addresses: ['http://192.168.1.20:4970'], container: false });
  assert.deepEqual(reach(open, { lo0: at('127.0.0.1', true) }), { lan: true, addresses: [], container: false }, 'open, and on no network now');
  assert.deepEqual(reach({ host: '192.168.1.20' }).addresses, ['http://192.168.1.20:4970'], 'only on one of its addresses');

  // A name of yours has a reverse proxy in front: people get in by its door, also with the panel closed.
  assert.deepEqual(reach({ hosts: ['releases.example.com'] }), { lan: false, addresses: ['https://releases.example.com'], container: false });
  assert.deepEqual(reach({ ...open, hosts: ['releases.example.com', 'homelab.local'] }).addresses, ['https://releases.example.com', 'http://homelab.local:4970', 'http://192.168.1.20:4970']);
  assert.deepEqual(reach({ hosts: ['homelab.local', '192.168.1.5', 'fastlane.localhost'] }), { lan: false, addresses: [], container: false, names: ['homelab.local'] }, 'a name of the network may have a proxy in front, and nobody can tell from here');
  assert.equal(reach({ ...open, hosts: ['homelab.local'] }).names, undefined, 'open, its address is known');

  // In a container, what it sees is its own address. Where Docker lets people in is what it was told.
  const inside = { ...open, container: true };
  const docker = { lo: at('127.0.0.1', true), eth0: at('172.18.0.2') };
  assert.deepEqual(reach({ ...inside, published: '127.0.0.1', publishedPort: '4970' }, docker), { lan: false, addresses: [], container: true }, 'only the tunnel of the Mac');
  assert.deepEqual(reach({ ...inside, published: '0.0.0.0', publishedPort: '8080' }, docker), { lan: true, addresses: [], container: true }, 'open, and nobody can tell where from in there');
  assert.deepEqual(reach({ ...inside, published: '192.168.1.5', publishedPort: '8080' }, docker).addresses, ['http://192.168.1.5:8080']);
  assert.deepEqual(reach({ ...inside, published: '0.0.0.0', publishedPort: '8080', hosts: ['192.168.1.5'] }, docker).addresses, ['http://192.168.1.5:8080'], 'or what a person said, with the port of outside');
  assert.deepEqual(reach(inside, docker), { lan: true, addresses: [], container: true }, 'started by hand, without saying anything');
});

// ── the command ──────────────────────────────────────────────────────────────

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-phone-')));
const base = path.join(box, 'mac');
const PROGRAM = [process.execPath, path.join(ROOT, 'bin/fastlane-gui')];
const ENV = { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1' };
/** How the panel is, which is what the stand-in for install.sh changes. */
const state = () => JSON.parse(fs.readFileSync(path.join(box, 'state.json'), 'utf8'));
const be = (changes) => fs.writeFileSync(path.join(box, 'state.json'), JSON.stringify({ lan: false, hosts: '', container: false, ...changes }));
const installed = () => (fs.existsSync(path.join(box, 'installed.txt')) ? fs.readFileSync(path.join(box, 'installed.txt'), 'utf8').trim().split('\n') : []);
let panel, server, socket, port;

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
    child.on('close', (code) => resolve({ code, out, left }));
  });

before(async () => {
  fs.mkdirSync(path.join(box, 'source'), { recursive: true });
  // It writes down what it was asked, and does it. The real one is never run from here.
  fs.writeFileSync(path.join(box, 'source/install.sh'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(path.join(box, 'installed.txt'))}, args.join(' ') + (process.env.FASTLANE_GUI_BRIEF ? ' briefly' : '') + '\\n');
const file = ${JSON.stringify(path.join(box, 'state.json'))};
const now = JSON.parse(fs.readFileSync(file, 'utf8'));
if (now.broken) { console.error('it broke'); process.exit(3); }
if (args.includes('--lan')) now.lan = true;
if (args.includes('--local')) now.lan = false;
if (args.includes('--host')) now.hosts = args[args.indexOf('--host') + 1].replace('none', '');
fs.writeFileSync(file, JSON.stringify(now));
console.log('→ the panel, again');
`, { mode: 0o755 });
  be({});
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(base, 'config.json'), JSON.stringify({ token: TOKEN, tunnel: false, language: 'en', source: path.join(box, 'source') }));
  const reach = () => {
    const { lan, hosts, container } = state();
    return reachOf({ host: lan ? '0.0.0.0' : '127.0.0.1', port, hosts: hosts.split(',').filter(Boolean), container, published: container ? (lan ? '0.0.0.0' : '127.0.0.1') : null }, HOME);
  };
  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared'), reach });
  panel.store.setToken('mac', sha256(TOKEN));
  [server, socket] = [http.createServer(panel.handle), http.createServer(panel.handle).on('connection', (connection) => (connection.fromSocket = true))];
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
});
after(() => {
  panel.close();
  for (const one of [server, socket]) {
    one.closeAllConnections();
    one.close();
  }
  fs.rmSync(box, { recursive: true, force: true });
});

const PASSWORD = 'correct horse battery';
const login = async (password) => (await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) })).status;

test('without a person it only says how it is, and what is left for one', async () => {
  const { code, answer } = await cli('phone', '--json');
  assert.equal(code, 0);
  assert.deepEqual(answer, { open: false, password: false, addresses: [], container: false, ready: false, next: 'A person has to do this, in a terminal: fastlane-gui phone' });
  const said = await cli('phone');
  assert.equal(said.code, 2);
  assert.match(said.out, /For now it only answers to your (?:Mac|machine)[\s\S]*doesn't have a password yet[\s\S]*A person has to do this/);
  assert.deepEqual(installed(), [], 'nobody opens it for them');
  assert.equal((await cli('phone', 'on')).code, 2);
  assert.equal((await cli('phone', '--password', 'x')).code, 2, 'the password never goes in a command');
});

test('with one, it opens it after asking, asks for the password, and shows where it is', { skip: !HAS_TERMINAL }, async () => {
  const no = await atTerminal(['phone'], [[/Open it to your network\?/, 'n']]);
  assert.match(no.out, /nobody gets further without the password[\s\S]*It stays closed/);
  assert.deepEqual(installed(), []);

  // The page that somebody has open on the Mac stays open: it is where they are reading what to do.
  const call = async (route, json, token) => (await fetch(`http://127.0.0.1:${port}${route}`, { method: json ? 'POST' : 'GET', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: json && JSON.stringify(json) })).json();
  const { token } = await call('/api/enter', { code: (await call('/mac/code', {}, TOKEN)).code });

  const yes = await atTerminal(['phone'], [[/Open it to your network\?/, 'y'], [/New password/, 'short'], [/Again:/, 'short'], [/New password/, PASSWORD], [/Again:/, 'another'], [/New password/, PASSWORD], [/Again:/, PASSWORD]]);
  assert.equal(yes.code, 0, yes.out);
  assert.deepEqual(yes.left, []);
  assert.deepEqual(installed(), ['--lan briefly']);
  assert.match(yes.out, /Use at least 10 characters[\s\S]*They aren't the same[\s\S]*Password saved/);
  assert.ok(yes.out.includes(qrText(`http://192.168.1.20:${port}`).split('\n')[3]), 'the code is there');
  assert.match(yes.out, new RegExp(`http://192\\.168\\.1\\.20:${port}[\\s\\S]*with the screen off[\\s\\S]*fastlane-gui phone off`));
  assert.doesNotMatch(yes.out, /correct horse/, 'and the password does not show');
  assert.equal(await login(PASSWORD), 200);
  assert.equal((await call('/api/session', null, token)).ok, true);

  const again = await atTerminal(['phone'], []);
  assert.match(again.out, /✓ It answers to other devices[\s\S]*✓ It has a password[\s\S]*Point the camera/);
  assert.equal(installed().length, 1, 'what is done is not done again');
});

test('it is closed with a word, and the password stays', async () => {
  if (!HAS_TERMINAL) {
    be({ lan: true });
    await panel.store.setSetting('password', 'x');
  }
  assert.deepEqual((({ open, password, ready }) => [open, password, ready])((await cli('phone', '--json')).answer), [true, true, true]);
  const { answer } = await cli('phone', 'off', '--json');
  assert.deepEqual([answer.open, answer.password, answer.ready], [false, true, false]);
  assert.equal(installed().at(-1), '--local briefly');
  const before = installed().length;
  assert.match((await cli('phone', 'off')).out, /Closed: only your (?:Mac|machine) gets in/);
  assert.equal(installed().length, before, 'closed already, there is nothing to do');
});

test('in a container somebody says its address, and a name of yours gets in by its own door', async () => {
  be({ lan: true, container: true });
  const lost = (await cli('phone', '--json')).answer;
  assert.deepEqual([lost.open, lost.addresses, lost.ready], [true, [], false]);
  assert.match(lost.next, /--host <address of the server>/);
  const told = await cli('phone', '--host', 'http://192.168.1.5:4970/', '--json');
  assert.deepEqual([told.answer.addresses, told.answer.ready, told.answer.next], [[`http://192.168.1.5:${port}`], true, null], told.out);
  assert.equal(installed().at(-1), '--host 192.168.1.5 briefly', 'only the name, wherever it was copied from');
  assert.match((await cli('phone')).out, /✓ http:\/\/192\.168\.1\.5/);

  be({ hosts: 'homelab.local' });
  assert.match((await cli('phone')).out, /only answers to your[\s\S]*If a proxy of yours already lets people in by homelab\.local/);
  be({ hosts: 'releases.example.com' });
  assert.deepEqual((await cli('phone', '--json')).answer.addresses, ['https://releases.example.com']);
  assert.match((await cli('phone', 'off')).out, /Closed to the network\. It is still at https:\/\/releases\.example\.com, by the proxy/);
  for (const bad of ['', 'no spaces here', '--lan', 'a;b']) assert.equal((await cli('phone', `--host=${bad}`)).code, 2, bad);
});

test('the program of the server is told by Docker where it lets people in', async () => {
  const file = path.join(box, 'container.sock');
  // It only listens here: what is told is where Docker would have it.
  const env = { ...process.env, HOST: '127.0.0.1', PORT: '0', FASTLANE_GUI_DATA: path.join(box, 'container'), FASTLANE_GUI_SOCKET: file, FASTLANE_GUI_CONTAINER: '1', FASTLANE_GUI_ADDRESS: '0.0.0.0', FASTLANE_GUI_PORT: '8080', FASTLANE_GUI_HOSTS: '192.168.1.5, releases.example.com' };
  execFileSync(process.execPath, [path.join(ROOT, 'server/main.mjs'), 'token', 'mac', sha256(TOKEN)], { env });
  const child = spawn(process.execPath, [path.join(ROOT, 'server/main.mjs')], { env, stdio: 'ignore' });
  try {
    for (let i = 0; i < 100 && !fs.existsSync(file); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    const { reach } = await new Client({ socket: file, token: TOKEN }).get('/api/state');
    assert.deepEqual(reach, { lan: true, addresses: ['http://192.168.1.5:8080', 'https://releases.example.com'], container: true });
  } finally {
    child.kill();
  }
  // And each of those names goes from the installer to the container.
  const compose = fs.readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8');
  for (const name of ['FASTLANE_GUI_ADDRESS', 'FASTLANE_GUI_PORT', 'FASTLANE_GUI_HOSTS']) {
    assert.match(compose, new RegExp(`^ +${name}: `, 'm'));
    assert.ok(fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8').includes(`${name}=$`), name);
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8'), /^ENV .*FASTLANE_GUI_CONTAINER=1/m);
});

test('when the installer fails, its reason is the last word', async () => {
  be({ lan: true, broken: true });
  const { code, out } = await cli('phone', 'off');
  assert.equal(code, 3);
  assert.match(out, /it broke[\s\S]*install\.sh failed/);
});
