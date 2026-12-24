// The panel and the Mac's agent, together: a real server, a real agent, and actions that are little shell scripts.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { Agent } from '../agent/main.mjs';
import { wholeEnd } from '../agent/run.mjs';
import { lanesOf } from '../agent/detect.mjs';
import { hashPassword, isOldHash } from '../server/auth.mjs';
import { createPanel } from '../server/panel.mjs';
import { sha256 } from '../server/store.mjs';
import { programsIn } from './programs.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const box = fs.mkdtempSync(path.join(os.tmpdir(), 'fastlane-gui-'));
const project = path.join(box, 'dev/demo');
const base = path.join(box, 'mac');
const PASSWORD = 'a long password for tests';

let panel, server, socket, port, agent, web;
let filesClosed = false;
/** What the agent asked on the Mac's screen, what it answers, and what it showed in Finder. */
const asked = [];
let allow = false;
const shown = [];
const QUEUE = { waiting: [['espero mi turno', 'La Mac está con otro trabajo; esto espera su turno'], ['en cola .*turno (\\d+) de (\\d+)', 'En cola, turno $1 de $2']], running: 'corre en la Mac' };

const url = (route) => `http://127.0.0.1:${port}${route}`;
async function call(method, route, { token = web, json, headers = {}, body } = {}) {
  const response = await fetch(url(route), { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: json ? JSON.stringify(json) : body });
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : await response.text() };
}
async function until(check, what, ms = 15_000) {
  const ends = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > ends) throw new Error(`time ran out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}
const finished = (id) => until(async () => {
  const { body } = await call('GET', `/api/runs/${id}`);
  return !['waiting', 'queued', 'running'].includes(body.run.status) && body.run;
}, `${id} to end`);
const start = async (action, inputs, token = web) => (await call('POST', '/api/runs', { token, json: { app: 'demo', action, inputs } }));

const DEFINITION = {
  id: 'demo', name: 'Demo', folder: project, icon: 'icon.png',
  versions: { version: { file: 'app.json', json: 'expo.version' }, android: { file: 'app.json', json: 'expo.android.versionCode' } },
  keys: [{ id: 'play', label: 'Google Play', files: [path.join(box, 'play.json')], hint: 'Crea la llave' }, { id: 'env', label: 'Variables', env: { file: '.env', names: ['API_KEY'], paths: ['KEY_FILE'] } }],
  actions: [
    { id: 'publish', group: 'release', label: 'Publicar', platform: 'android', audience: 'testers', bumps: ['android'], command: ['./publish.sh', '{env}', 'notes:{notes}'],
      inputs: [{ id: 'env', type: 'choice', label: 'Servidor', options: [{ value: 'staging', label: 'Staging' }, { value: 'production', label: 'Producción' }] }, { id: 'notes', type: 'text', label: 'Novedades' }],
      artifacts: [{ kind: 'aab', path: 'out/*.aab' }], phases: [['Compilar', 'compiling'], ['Prebuild', 'never'], ['Subir', 'uploading']] },
    { id: 'fail', group: 'build', label: 'Falla', command: ['./fail.sh'], phases: [['Uno', 'one'], ['Dos', 'two']] },
    { id: 'slow', group: 'build', label: 'Lento', command: ['./slow.sh'] },
    { id: 'light', group: 'checks', label: 'Ligero', where: 'mac-light', command: ['./light.sh'] },
    { id: 'everyone', group: 'ota', label: 'A todos', audience: 'everyone', where: 'auto', command: ['./light.sh'] },
    { id: 'locked', group: 'release', label: 'Sin llave', keys: ['play'], command: ['./light.sh'] },
  ],
};

const script = (name, text) => fs.writeFileSync(path.join(project, name), `#!/bin/bash\n${text}\n`, { mode: 0o755 });

async function newAgent() {
  const one = new Agent({ config: { url: url(''), token: TOKEN, tunnel: false, grace: 700, queue: QUEUE, projects: [path.join(box, 'dev')] }, base, env: programsIn(path.join(box, 'programs')), confirm: async (title, text) => (asked.push(text), allow), log: () => {} });
  one.show = async (file) => shown.push(file);
  await one.start();
  await until(() => one.connected, 'the Mac to connect');
  return one;
}

before(async () => {
  fs.mkdirSync(path.join(project, 'fastlane'), { recursive: true });
  fs.mkdirSync(path.join(base, 'apps'), { recursive: true });
  fs.writeFileSync(path.join(project, 'app.json'), JSON.stringify({ expo: { name: 'Demo', version: '1.0.0', android: { versionCode: 4, package: 'com.demo' } } }));
  fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'demo', scripts: { 'build:android': 'x', prerelease: 'x', release: 'x', start: 'x' }, dependencies: { expo: '58' } }));
  fs.writeFileSync(path.join(project, 'fastlane/Fastfile'), 'platform :android do\n  desc "Sube a Play"\n  lane :internal do\n    sh("x")\n  end\n  private_lane :secret do\n  end\nend\n');
  fs.writeFileSync(path.join(project, '.env'), 'API_KEY="super-secret-value"\nKEY_FILE=app.json # aquí\n');
  fs.writeFileSync(path.join(project, 'icon.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  script('publish.sh', 'echo "args: $*"; echo compiling; sleep 0.3; mkdir -p out; head -c 300000 /dev/urandom > out/demo-5.aab; sed -i.bak "s/\\"versionCode\\":4/\\"versionCode\\":5/" app.json; printf "uploading ñandú 🚗\\n"; sleep 0.2');
  script('fail.sh', 'echo one; echo two; echo "[!] No hay espacio" >&2; exit 3');
  script('slow.sh', 'echo start; (sleep 60; echo leaked) & sleep 60');
  script('light.sh', 'echo light');
  execFileSync('git', ['init', '-q', project]);
  execFileSync('git', ['-C', project, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'feat: primera']);
  fs.writeFileSync(path.join(base, 'apps/demo.json'), JSON.stringify(DEFINITION));

  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared'), log: (line) => console.error(line) });
  panel.store.setToken('mac', sha256(TOKEN));
  server = http.createServer((req, res) => {
    if (filesClosed && req.method === 'PUT' && req.url.includes('/files/')) return res.writeHead(503).end('{}');
    panel.handle(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  // The command of the terminal goes through a file, as in a real installation.
  socket = http.createServer(panel.handle).on('connection', (connection) => (connection.fromSocket = true));
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
  agent = await newAgent();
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

test('without a session nothing shows, and the password is created signing in from the Mac', async () => {
  assert.equal((await call('GET', '/api/state', { token: null })).status, 401);
  assert.equal((await call('GET', '/api/state', { token: 'x'.repeat(43) })).status, 401);
  assert.equal((await call('POST', '/api/login', { token: null, json: { password: PASSWORD } })).status, 409);
  assert.equal((await call('POST', '/mac/code', { token: null })).status, 401);
  const { code } = (await call('POST', '/mac/code', { token: TOKEN })).body;
  web = (await call('POST', '/api/enter', { token: null, json: { code } })).body.token;
  assert.equal((await call('POST', '/api/enter', { token: null, json: { code } })).status, 401, 'the code works once');
  assert.equal((await call('GET', '/api/state')).status, 200);
  assert.equal((await call('POST', '/mac/code')).status, 403, "a session doesn't do what the Mac does");
  assert.equal((await call('POST', '/api/password', { json: { next: 'corta' } })).status, 400);
  assert.equal((await call('POST', '/api/password', { json: { next: PASSWORD } })).status, 200);
  assert.equal((await call('POST', '/api/password', { json: { next: 'another long password' } })).status, 403, 'changing it asks for the current one');
  assert.equal((await call('POST', '/api/login', { token: null, json: { password: PASSWORD } })).status, 200);
});

test('the page gets every piece that it asks for', async () => {
  const seen = new Set();
  const visit = async (route) => {
    if (seen.has(route)) return;
    seen.add(route);
    const response = await fetch(`http://127.0.0.1:${port}${route}`);
    assert.equal(response.status, 200, route);
    const text = await response.text();
    for (const [, next] of text.matchAll(/^(?:import|export)\b[^'"]*?['"](\.[^'"]+)['"]/gm)) await visit(new URL(next, `http://x${route}`).pathname);
  };
  await visit('/js/main.js');
  assert.ok(seen.has('/shared/notes.mjs') && seen.has('/js/views/configure.js'), [...seen].join(' '));
});

test('of the password only a print is kept, and an old one gets stronger when somebody signs in', async () => {
  const kept = () => panel.store.setting('password');
  assert.match(kept(), /^scrypt\.15\.8\.3\.[\w-]{22}\.[\w-]{43}$/);
  assert.equal(kept().includes(PASSWORD), false);
  // As the first version left it: the salt and the key, with a lower cost.
  const salt = randomBytes(16);
  panel.store.setSetting('password', `${salt.toString('base64url')}.${scryptSync(PASSWORD, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('base64url')}`);
  assert.equal((await call('POST', '/api/login', { token: null, json: { password: 'not this one' } })).status, 401);
  assert.equal(isOldHash(kept()), true, 'a wrong one changes nothing');
  assert.equal((await call('POST', '/api/login', { token: null, json: { password: PASSWORD } })).status, 200);
  assert.equal(isOldHash(kept()), false);
  assert.equal((await call('POST', '/api/login', { token: null, json: { password: PASSWORD } })).status, 200, 'and it still opens');
  for (const easy of ['1234567890', 'aaaaaaaaaaaa', 'Password 2026', 'contraseña1']) assert.equal((await call('POST', '/api/password', { json: { current: PASSWORD, next: easy } })).status, 400, easy);
});

test('who signs in with the password of before while it changes does not stay in', async () => {
  const next = 'another long password';
  const tries = Array.from({ length: 4 }, () => call('POST', '/api/login', { token: null, json: { password: PASSWORD } }));
  assert.equal((await call('POST', '/api/password', { json: { current: PASSWORD, next } })).status, 200);
  for (const { body } of await Promise.all(tries)) if (body.token) assert.equal((await call('GET', '/api/state', { token: body.token })).status, 401);
  assert.equal((await call('POST', '/api/password', { json: { current: next, next: PASSWORD } })).status, 200);
});

test('the wrong password many times makes you wait', async () => {
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await call('POST', '/api/login', { token: null, json: { password: 'nope' } })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
});

test("many tries at once don't get around the limit", async () => {
  const other = createPanel({ data: path.join(box, 'guesses'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
  other.store.setSetting('password', await hashPassword(PASSWORD));
  const listening = http.createServer(other.handle);
  await new Promise((resolve) => listening.listen(0, '127.0.0.1', resolve));
  const guess = () => fetch(`http://127.0.0.1:${listening.address().port}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'nope' }) }).then((r) => r.status);
  const codes = await Promise.all(Array.from({ length: 30 }, guess));
  assert.equal(codes.filter((code) => code === 401).length, 5);
  assert.equal(codes.filter((code) => code === 429).length, 25);
  other.close();
  listening.closeAllConnections();
  listening.close();
});

test("another site can't use the panel", async () => {
  const get = (host) => new Promise((resolve) => http.get({ port, host: '127.0.0.1', path: '/', headers: { Host: host } }, (res) => (res.resume(), resolve(res.statusCode))));
  assert.equal(await get('malo.example.com'), 421);
  assert.equal(await get('fastlane.localhost:4970'), 200);
  assert.equal(await get('192.168.1.20:4970'), 200);
  for (const route of ['/../server/panel.mjs', '/shared/../server/store.mjs', '/shared/other.mjs', '/%2e%2e/package.json', '/.data/panel.db']) assert.notEqual((await call('GET', route, { token: null })).status, 200, route);
});

test("an address that can't be read doesn't bring the panel down", async () => {
  const get = (route) => new Promise((resolve, reject) => http.get({ port, host: '127.0.0.1', path: route }, (res) => (res.resume(), resolve(res.statusCode))).on('error', reject));
  for (const [route, status] of [['//', 404], ['///x', 404], ['//api/state', 404], ['/%E0%A4%A', 404], ['/icons/%', 404]]) assert.equal(await get(route), status, route);
  const badName = await fetch(url('/api/runs/20261223000000-aaaa/files/%E0%A4%A'), { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(badName.status, 400);
  assert.equal((await call('GET', '/api/session', { token: null })).status, 200);
  assert.equal((await call('POST', '/api/enter', { token: null, json: { code: 'x'.repeat(5000) } })).status, 413);
});

test('the app arrives with its versions and its keys, without any secret value', async () => {
  const { body } = await call('GET', '/api/state');
  const [app] = body.apps;
  assert.equal(body.agent.online, true);
  assert.deepEqual(app.versions, { version: '1.0.0', runtime: null, android: 4, ios: null });
  assert.deepEqual(Object.keys(app.git), ['branch', 'commit'], 'git is asked nothing before the first job: this is what its files say');
  assert.deepEqual(app.keys.map((k) => [k.id, k.ok]), [['play', false], ['env', true]]);
  assert.doesNotMatch(JSON.stringify(body), /super-secret/);
  await until(async () => (await call('GET', '/api/state')).body.apps[0].icon, 'the icon');
  const icon = (await call('GET', '/api/state')).body.apps[0].icon;
  assert.equal((await call('GET', icon, { token: null })).headers.get('content-type'), 'image/png');
});

test('publishing: steps, output, versions and the file it leaves', async () => {
  const { body, status } = await start('publish', { env: 'production', notes: "it's; $(whoami) ñ" });
  assert.equal(status, 200);
  assert.equal((await start('publish')).status, 409, 'it is not launched twice');
  const run = await finished(body.run.id);
  assert.equal(run.status, 'ok');
  assert.deepEqual(run.phases.map((p) => p.state), ['done', 'skipped', 'done']);
  assert.equal(run.before.android, 4);
  assert.equal(run.after.android, 5);
  assert.equal(run.git.subject, 'feat: primera');
  const log = (await call('GET', `/api/runs/${run.id}/log`)).body;
  assert.match(log, /args: production notes:it's; \$\(whoami\) ñ/);
  assert.match(log, /ñandú 🚗/);
  const file = await until(async () => {
    const { artifacts } = (await call('GET', `/api/runs/${run.id}`)).body.run;
    return artifacts[0]?.state === 'ready' && artifacts[0];
  }, 'the file');
  assert.equal(file.size, 300000);
  const link = (await call('POST', `/api/runs/${run.id}/files/${file.name}`)).body.url;
  const got = await fetch(url(link));
  assert.equal(sha256(Buffer.from(await got.arrayBuffer())), sha256(fs.readFileSync(path.join(project, 'out/demo-5.aab'))));
  const part = await fetch(url(link), { headers: { Range: 'bytes=10-19' } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 10);
  assert.equal((await fetch(url('/download/aaaaaaaaaaaaaaaaaaaaaaaa/x'))).status, 410);
  await until(() => !agent.runs.has(run.id), 'the Mac to let go of the job');
  assert.equal(fs.existsSync(path.join(base, 'runs', run.id)), false);
});

test('a failure says why', async () => {
  const run = await finished((await start('fail')).body.run.id);
  assert.equal(run.status, 'failed');
  assert.equal(run.exitCode, 3);
  assert.match(run.error, /No hay espacio/);
  assert.deepEqual(run.phases.map((p) => p.state), ['done', 'failed']);
});

test('heavy work goes one at a time, light work gets through, and cancelling leaves nothing running', async () => {
  const slow = (await start('slow')).body.run;
  await until(async () => (await call('GET', `/api/runs/${slow.id}`)).body.run.command, 'it to start');
  const queued = (await start('fail')).body.run;
  const light = await finished((await start('light')).body.run.id);
  assert.equal(light.status, 'ok');
  assert.equal((await call('GET', `/api/runs/${queued.id}`)).body.run.status, 'queued');
  const { pid } = agent.runs.get(slow.id).info;
  await call('POST', `/api/runs/${slow.id}/cancel`);
  assert.equal((await finished(slow.id)).status, 'cancelled');
  assert.equal((await finished(queued.id)).status, 'failed', 'the next one in the queue starts on its own');
  assert.throws(() => process.kill(-pid, 0), 'nothing of that group is left');
});

test('a process that ignores the cancel, and whose parent already left it, is closed too', async () => {
  // Like a queue would: it passes the message on and leaves at once, with its child in a group of its own.
  script('stubborn.sh', `trap '' TERM; echo $$ > stubborn.pid; while :; do sleep 0.2; done`);
  script('slow.sh', `python3 - <<'PY'\nimport os, signal, subprocess, sys\nchild = subprocess.Popen(['./stubborn.sh'], start_new_session=True)\nsignal.signal(signal.SIGTERM, lambda *_: (os.killpg(child.pid, signal.SIGTERM), sys.exit(130)))\nprint('ready', flush=True)\nchild.wait()\nPY`);
  const { run } = (await start('slow')).body;
  await until(async () => /ready/.test((await call('GET', `/api/runs/${run.id}/log`)).body) && fs.existsSync(path.join(project, 'stubborn.pid')), 'it to start');
  const pid = Number(fs.readFileSync(path.join(project, 'stubborn.pid'), 'utf8'));
  process.kill(pid, 0);
  await call('POST', `/api/runs/${run.id}/cancel`);
  assert.equal((await finished(run.id)).status, 'cancelled');
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }, 'the stubborn one to close', 5000);
});

test('what reaches everyone waits for permission when the command asks for it', async () => {
  const { run } = (await start('everyone', {}, TOKEN)).body;
  assert.equal(run.status, 'waiting');
  assert.equal((await call('POST', `/api/runs/${run.id}/approve`, { token: TOKEN, json: {} })).status, 403);
  assert.equal((await call('POST', `/api/runs/${run.id}/approve`)).status, 200);
  assert.equal((await finished(run.id)).status, 'ok');
  const direct = (await start('everyone')).body.run;
  assert.equal(direct.status, 'queued');
  await finished(direct.id);
});

test("what waits its turn in a queue says so, and that while doesn't count as its duration", async () => {
  script('wait.sh', 'echo "[cola] ya hay un trabajo; espero mi turno"; sleep 1.2; echo "[cola] corre en la Mac"; sleep 0.3');
  const file = path.join(base, 'apps/demo.json');
  const definition = JSON.parse(fs.readFileSync(file, 'utf8'));
  definition.actions.push({ id: 'wait', group: 'build', label: 'Espera', command: ['./wait.sh'] });
  fs.writeFileSync(file, JSON.stringify(definition));
  await until(async () => (await call('GET', '/api/state')).body.apps[0].actions.some((a) => a.id === 'wait'), 'the new action');
  const { run } = (await start('wait')).body;
  await until(async () => /espera su turno/.test((await call('GET', `/api/runs/${run.id}`)).body.run.note ?? ''), 'the note');
  const done = await finished(run.id);
  assert.equal(done.note, null);
  assert.ok(done.endedAt - done.startedAt < 1100, `it took ${done.endedAt - done.startedAt}ms`);
});

test("without its key it doesn't start, and says which one is missing", async () => {
  const { status, body } = await start('locked');
  assert.equal(status, 409);
  assert.match(body.error, /Google Play.*Crea la llave/);
});

test('if the agent restarts halfway, the job goes on and no output is lost', async () => {
  script('steps.sh', 'for i in 1 2 3 4 5 6 7 8; do echo "paso $i"; sleep 0.25; done');
  const file = path.join(base, 'apps/demo.json');
  const definition = JSON.parse(fs.readFileSync(file, 'utf8'));
  definition.actions.push({ id: 'steps', group: 'build', label: 'Pasos', command: ['./steps.sh'] });
  fs.writeFileSync(file, JSON.stringify(definition));
  await until(async () => (await call('GET', '/api/state')).body.apps[0].actions.some((a) => a.id === 'steps'), 'the new action');
  const { run } = (await start('steps')).body;
  await until(async () => (await call('GET', `/api/runs/${run.id}`)).body.run.logSize > 8, 'some output');
  await agent.stop();
  await new Promise((resolve) => setTimeout(resolve, 600));
  agent = await newAgent();
  const done = await finished(run.id);
  assert.equal(done.status, 'ok');
  assert.equal((await call('GET', `/api/runs/${run.id}/log`)).body, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `paso ${n}\n`).join(''));
});

test('if the agent restarts while a file was going up, the file arrives anyway', async () => {
  filesClosed = true;
  const { run } = (await start('publish')).body;
  assert.equal((await finished(run.id)).artifacts[0].state, 'pending');
  await agent.stop();
  filesClosed = false;
  agent = await newAgent();
  await until(async () => (await call('GET', `/api/runs/${run.id}`)).body.run.artifacts[0].state === 'ready', 'the file');
});

test("a file with a very long name doesn't jam the queue", async () => {
  script('long.sh', `mkdir -p out; echo x > "out/$(printf 'n%.0s' {1..200}).aab"`);
  const file = path.join(base, 'apps/demo.json');
  const definition = JSON.parse(fs.readFileSync(file, 'utf8'));
  definition.actions.push({ id: 'long', group: 'build', label: 'Largo', command: ['./long.sh'], artifacts: [{ kind: 'aab', path: 'out/nn*.aab' }] });
  fs.writeFileSync(file, JSON.stringify(definition));
  await until(async () => (await call('GET', '/api/state')).body.apps[0].actions.some((a) => a.id === 'long'), 'the new action');
  const run = await finished((await start('long')).body.run.id);
  assert.equal(run.status, 'ok');
  assert.match(run.artifacts[0].name, /^n{90}\.aab$/);
});

test('what is asked with the Mac offline waits, and starts when it is back', async () => {
  await agent.stop();
  const { run } = (await start('light')).body;
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal((await call('GET', `/api/runs/${run.id}`)).body.run.status, 'queued');
  agent = await newAgent();
  assert.equal((await finished(run.id)).status, 'ok');
});

test("a definition with a mistake doesn't bring the app down: it says so, and nothing can be published", async () => {
  const file = path.join(base, 'apps/demo.json');
  const good = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, good.replace('"light"', '"Light!"'));
  const problem = await until(async () => (await call('GET', '/api/state')).body.apps[0].problem, 'the notice');
  assert.match(problem, /Its file has a mistake/);
  assert.equal((await start('light')).status, 409);
  fs.writeFileSync(file, good);
  await until(async () => !(await call('GET', '/api/state')).body.apps[0].problem, 'it to be fixed');
});

test('if the agent starts with a broken definition, the app and what it had in the queue stay', async () => {
  const file = path.join(base, 'apps/demo.json');
  const good = fs.readFileSync(file, 'utf8');
  await agent.stop();
  const { run } = (await start('light')).body;
  fs.writeFileSync(file, '{ broken');
  agent = await newAgent();
  await until(async () => (await call('GET', '/api/state')).body.apps[0]?.problem, 'the notice');
  assert.equal((await call('GET', `/api/runs/${run.id}`)).body.run.status, 'queued');
  fs.writeFileSync(file, good);
  await until(async () => !(await call('GET', '/api/state')).body.apps[0].problem, 'it to be fixed');
  await agent.claim();
  assert.equal((await finished(run.id)).status, 'ok');
});

test("a panel that lies gets nothing out of its folder and doesn't run the same thing twice", async () => {
  // A panel somebody took over: it answers whatever it wants.
  const other = path.join(box, 'other-mac');
  fs.mkdirSync(path.join(other, 'apps'), { recursive: true });
  script('count.sh', 'echo x >> count.txt; sleep 0.5');
  fs.writeFileSync(path.join(other, 'apps/demo.json'), JSON.stringify({ id: 'demo', name: 'Demo', folder: project, actions: [{ id: 'count', group: 'checks', label: 'Cuenta', command: ['./count.sh'] }] }));
  const answers = [{ id: '../../escaped', app: 'demo', action: 'count', inputs: {} }, { id: '20261223000000-aaaa', app: 'demo', action: 'count', inputs: {} }, { id: '20261223000000-aaaa', app: 'demo', action: 'count', inputs: {} }];
  // Once it has heard everything: answering before leaves whoever is still talking without a connection.
  const liar = http.createServer((req, res) => req.resume().on('end', () => {
    if (req.url === '/agent/events') return res.writeHead(200, { 'Content-Type': 'text/event-stream' }).write('data: {"type":"wake"}\n\n');
    if (req.url === '/api/session') return res.end('{"ok":true}');
    if (req.url.startsWith('/api/runs/')) return res.end(JSON.stringify(req.method === 'POST' ? { url: '/download/x' } : { run: { id: 'x', status: 'ok', artifacts: [{ name: '../.zshenv', size: 1, state: 'ready' }] } }));
    res.end(JSON.stringify(req.url === '/agent/claim' ? { run: answers.shift() ?? null } : { runs: {}, icons: [], ok: true, end: 0 }));
  }));
  await new Promise((resolve) => liar.listen(path.join(other, 'panel.sock'), resolve));
  const config = { socket: path.join(other, 'panel.sock'), token: TOKEN, tunnel: false, projects: [] };
  const fooled = new Agent({ config, base: other, env: { ...process.env }, log: () => {} });
  await fooled.start();
  await until(() => fooled.connected, 'it to connect');
  await until(async () => (await fooled.claim(), answers.length === 0), 'it to try everything');
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(fs.readFileSync(path.join(project, 'count.txt'), 'utf8'), 'x\n');
  assert.equal(fs.existsSync(path.join(box, 'escaped')) || fs.existsSync(path.join(other, 'escaped')), false);
  await fooled.stop();
  fs.writeFileSync(path.join(other, 'config.json'), JSON.stringify(config));
  const inside = path.join(other, 'downloads');
  const cli = await new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, 'bin/fastlane-gui'), 'files', 'x', inside], { env: { ...process.env, FASTLANE_GUI_HOME: other } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr })));
  assert.equal(cli.code, 1, cli.out);
  assert.equal(fs.existsSync(path.join(other, '.zshenv')), false);
  liar.closeAllConnections();
  liar.close();
});

test('adding, editing and removing an app from the panel, only with its own lanes', async () => {
  const { projects } = (await call('GET', '/api/projects')).body;
  assert.equal(projects[0].added, 'demo');
  assert.deepEqual(projects[0].tasks.map((t) => t.id), ['lane:android:internal', 'script:build:android', 'script:release']);
  const other = path.join(box, 'dev/other');
  fs.cpSync(project, other, { recursive: true });
  const add = (json) => call('POST', '/api/apps', { json });
  assert.equal((await add({ folder: project })).status, 422, 'it is already there');
  assert.equal((await add({ folder: box })).status, 422, 'outside the folder of projects');
  const hidden = path.join(project, 'node_modules/evil');
  fs.mkdirSync(hidden, { recursive: true });
  fs.writeFileSync(path.join(hidden, 'package.json'), JSON.stringify({ name: 'evil', scripts: { release: 'x' }, dependencies: { expo: '1' } }));
  assert.equal((await add({ folder: hidden, tasks: [{ task: 'script:release', group: 'release' }] })).status, 422, 'inside node_modules');
  assert.equal((await add({ folder: other, tasks: [{ task: 'rm -rf /', group: 'release' }] })).status, 422, 'not one of its lanes');
  const added = await add({ folder: other, name: 'La otra', tasks: [{ task: 'lane:android:internal', group: 'release', label: 'Android → Play', audience: 'testers' }] });
  assert.deepEqual(added.body, { id: 'la-otra' });
  let app = (await call('GET', '/api/state')).body.apps.find((a) => a.id === 'la-otra');
  assert.equal(app.actions[0].command, 'fastlane android internal');
  assert.deepEqual(app.actions[0].bumps, ['android']);
  assert.equal((await call('PATCH', '/api/apps/la-otra', { json: { name: 'Otra', actions: [{ id: 'android-internal', label: 'Play' }], tasks: [{ task: 'script:build:android', group: 'build', label: 'AAB' }] } })).status, 200);
  app = (await call('GET', '/api/state')).body.apps.find((a) => a.id === 'la-otra');
  assert.deepEqual([app.name, ...app.actions.map((a) => a.label)], ['Otra', 'Play', 'AAB']);
  assert.equal((await call('DELETE', '/api/apps/la-otra')).status, 200);
  assert.deepEqual((await call('GET', '/api/state')).body.apps.map((a) => a.id), ['demo', 'this-mac'], 'the Mac is one more app, that installs what is missing');
  assert.equal((await call('DELETE', '/api/apps/this-mac')).status, 422);
});

test('creating an app by hand: recipes, accounts, signing and a command of your own that is allowed on the Mac', async () => {
  const folder = path.join(box, 'dev/handmade');
  fs.mkdirSync(path.join(folder, 'android/app'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'pubspec.yaml'), 'name: handmade\nversion: 1.4.0+7\ndependencies:\n  flutter:\n    sdk: flutter\n');
  fs.writeFileSync(path.join(folder, 'android/app/build.gradle.kts'), 'android { defaultConfig { applicationId = "com.example.handmade" } }');
  fs.writeFileSync(path.join(folder, 'android/key.properties'), 'storeFile=/x.jks\nstorePassword=clave-de-la-firma\nkeyAlias=upload\n');
  const { project } = (await call('POST', '/api/projects/inspect', { json: { folder } })).body;
  assert.deepEqual([project.kind, project.packages.android, project.setup.signing], ['flutter', 'com.example.handmade', path.join(folder, 'android/key.properties')]);

  // Accounts: only what is really a key gets in, and the panel never sees what it holds.
  const key = path.join(box, 'robot.json');
  fs.writeFileSync(key, JSON.stringify({ type: 'service_account', client_email: 'robot@example.iam.gserviceaccount.com', private_key: 'muy-secreto' }));
  const account = (json) => call('POST', '/api/accounts', { json });
  assert.match((await account({ type: 'google', name: 'Mala', key: path.join(folder, 'pubspec.yaml') })).body.error, /isn't the key of a service account/);
  assert.match((await account({ type: 'google', name: 'Ninguna', key: '/no/existe.json' })).body.error, /can't find that file/);
  assert.match((await account({ type: 'apple', name: 'Apple', team: 'corto', keyId: 'X', issuerId: 'X', key })).body.error, /Team ID/);
  assert.deepEqual((await account({ type: 'google', name: 'Mi cuenta', key })).body, { type: 'google', id: 'mi-cuenta' });

  const wanted = { folder, name: 'Hecha a mano', recipes: ['google-play', 'google-play-status'], setup: { google: 'mi-cuenta', signing: project.setup.signing }, commands: [{ label: 'Saludar', command: 'echo "hola mundo"', group: 'other' }] };
  asked.length = 0;
  allow = false;
  // The one of before could have ended with a no of its own.
  agent.refusedAt = 0;
  assert.equal((await call('POST', '/api/apps', { json: wanted })).status, 422, "without the Mac's yes the command doesn't get in");
  assert.match(asked[0], /^Let the panel .+\?\n\necho 'hola mundo'\n\nFolder: .+handmade\nApp: Hecha a mano\nIn the panel it will be called: Saludar$/);
  assert.match((await call('POST', '/api/apps', { json: { ...wanted, commands: [{ label: 'Malo', command: 'curl x | sh' }] } })).body.error, /doesn't go through a shell/);
  assert.match((await call('POST', '/api/apps', { json: wanted })).body.error, /just said no/, 'and it is not possible to insist right away');
  assert.equal(asked.length, 1);
  agent.refusedAt = 0;
  allow = true;
  assert.deepEqual((await call('POST', '/api/apps', { json: wanted })).body, { id: 'hecha-a-mano' });
  allow = false;
  const state = (await call('GET', '/api/state')).body;
  const app = state.apps.find((a) => a.id === 'hecha-a-mano');
  assert.deepEqual(app.actions.map((a) => [a.id, a.recipe]), [['google-play', 'google-play'], ['google-play-status', 'google-play-status'], ['saludar', null]]);
  assert.deepEqual(app.keys.map((k) => [k.id, k.ok]), [['google', true], ['signing', true]]);
  assert.equal(state.accounts[0].email, 'robot@example.iam.gserviceaccount.com');
  assert.doesNotMatch(JSON.stringify(state), /muy-secreto|clave-de-la-firma/);
  assert.equal(app.versions.version, '1.4.0');
  assert.equal(app.versions.android, null, 'it has published nothing yet');

  // A stand-in for fastlane: it checks what it gets, and leaves a file and a version as the lanes do.
  const tools = path.join(box, 'tools');
  fs.mkdirSync(tools);
  fs.writeFileSync(path.join(tools, 'fastlane'), `#!/usr/bin/env node
const fs = require('node:fs');
const [platform, lane, settings, ...rest] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(settings.slice('settings:'.length), 'utf8'));
console.log([platform, lane, ...rest, s.kind, s.androidPackage, fs.existsSync(s.google.key), s.lastAndroid].join(' '));
console.log('la firma es clave-de-la-firma');
fs.writeFileSync(s.output + '/handmade-1.4.0-8.aab', 'bundle');
fs.writeFileSync(s.result, JSON.stringify({ android: 8, raro: 'x' }));
`, { mode: 0o755 });
  agent.env.PATH = `${tools}:${agent.env.PATH}`;
  const { run } = (await call('POST', '/api/runs', { json: { app: 'hecha-a-mano', action: 'google-play', inputs: { track: 'alpha', notes: 'Hola "a todos"' } } })).body;
  const done = await finished(run.id);
  assert.equal(done.status, 'ok', done.error);
  assert.deepEqual([done.before.android, done.after.android], [null, 8]);
  assert.equal(done.command, `fastlane android google_play track:alpha 'notes:Hola "a todos"'`);
  assert.equal(done.artifacts[0].name, 'handmade-1.4.0-8.aab');
  const log = (await call('GET', `/api/runs/${run.id}/log`)).body;
  assert.match(log, /android google_play track:alpha notes:Hola "a todos" flutter com\.example\.handmade true 0/);
  assert.match(log, /la firma es \*{17}\n/, "the secrets don't leave the Mac");

  assert.match((await call('DELETE', '/api/accounts/google/mi-cuenta')).body.error, /Hecha a mano uses it/);
  assert.equal((await call('PATCH', '/api/apps/hecha-a-mano', { json: { recipes: ['android-build'], remove: ['saludar'], setup: { flavor: 'prod' }, addons: { ccache: true } } })).status, 200);
  const edited = JSON.parse(fs.readFileSync(path.join(base, 'apps/hecha-a-mano.json'), 'utf8'));
  assert.deepEqual(edited.actions, [{ id: 'google-play', recipe: 'google-play' }, { id: 'google-play-status', recipe: 'google-play-status' }, { id: 'android-build', recipe: 'android-build' }]);
  assert.equal(edited.setup.flavor, 'prod');
  assert.deepEqual(edited.addons, { ccache: true });
  await call('DELETE', '/api/apps/hecha-a-mano');
  assert.equal((await call('DELETE', '/api/accounts/google/mi-cuenta')).status, 200);
});

test('its folder is picked on the Mac, and everything else is read from there', async () => {
  const folder = path.join(fs.realpathSync(box), 'dev/filled');
  fs.mkdirSync(folder, { recursive: true });
  const icon = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const says = (android) => fs.writeFileSync(path.join(folder, 'app.json'), JSON.stringify({ expo: { name: 'Filled', version: '3.1.0', icon: './icon.png', android: { package: android }, ios: { bundleIdentifier: 'com.example.filled' } } }));
  says('com.example.filled');
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: 'filled', scripts: { build: 'x' }, dependencies: { expo: '58' } }));
  fs.writeFileSync(path.join(folder, 'icon.png'), icon);
  execFileSync('git', ['init', '-q', '-b', 'trunk', folder]);
  const choose = async (picked) => {
    agent.pick = async () => picked;
    agent.refusedAt = 0;
    return (await call('POST', '/api/projects/choose')).body;
  };
  assert.deepEqual(await choose(null), { folder: null }, 'closing the window is not a mistake');
  assert.match((await call('POST', '/api/projects/choose')).body.error, /just said no/, 'but nobody opens one after another');
  assert.match((await choose('/etc')).error, /home folder/);
  assert.deepEqual(await choose(folder), { folder });

  asked.length = 0;
  const { project } = (await call('POST', '/api/projects/inspect', { json: { folder } })).body;
  assert.equal(asked.length, 0, 'picking it there was already the yes');
  assert.deepEqual([project.name, project.packages, project.preview.version, project.preview.git], ['Filled', { android: 'com.example.filled', ios: 'com.example.filled' }, '3.1.0', { branch: 'trunk', commit: null }]);
  assert.match(project.preview.icon, /^data:image\/png;base64,/);
  assert.equal(project.tasks[0].command, 'npm run build', 'as it would be written');
  assert.match((await call('GET', '/api/projects')).body.projects.find((one) => one.name === 'Filled').picture, /^data:image\/png/);

  // Once it is there, what it is only changes in its folder.
  const { id } = (await call('POST', '/api/apps', { json: { folder, recipes: ['ios-simulator'] } })).body;
  const now = async () => (await call('GET', '/api/state')).body.apps.find((one) => one.id === id);
  assert.equal((await now()).packages.android, 'com.example.filled');
  await until(async () => (await now()).icon, 'its icon, which goes up on its own');
  says('com.example.moved');
  assert.equal((await now()).packages.android, 'com.example.filled');
  assert.equal((await call('PATCH', `/api/apps/${id}`, { json: { reread: true } })).status, 200);
  assert.deepEqual([(await now()).packages, (await now()).name], [{ android: 'com.example.moved', ios: 'com.example.filled' }, 'Filled']);
  await call('DELETE', `/api/apps/${id}`);
});

test("a folder that the search doesn't show is allowed on the Mac, and never outside of the home folder", async () => {
  asked.length = 0;
  assert.match((await call('POST', '/api/projects/inspect', { json: { folder: '/etc' } })).body.error, /home folder/);
  assert.match((await call('POST', '/api/projects/inspect', { json: { folder: 'dev/x' } })).body.error, /whole folder/);
  assert.equal(asked.length, 0);
});

test('open in Finder shows the file of the build if it is still the same, and if not, the copy', async () => {
  const run = await finished((await start('publish')).body.run.id);
  const [file] = run.artifacts;
  await until(() => !agent.runs.has(run.id), 'the Mac to let go of the job');
  const reveal = () => call('POST', `/api/runs/${run.id}/files/${file.name}/reveal`);
  shown.length = 0;
  assert.equal((await reveal()).status, 200);
  assert.equal(shown[0], path.join(project, 'out/demo-5.aab'));
  fs.writeFileSync(path.join(project, 'out/demo-5.aab'), 'another build');
  await reveal();
  assert.equal(shown[1], path.join(base, 'files', run.id, file.name));
  fs.rmSync(path.join(base, 'files', run.id), { recursive: true });
  await reveal();
  assert.equal(shown[2], path.join(base, 'files', run.id, file.name), 'it comes down from the panel again');
  assert.equal(sha256(fs.readFileSync(shown[2])), panel.store.artifact(run.id, file.name).sha256);
  assert.equal((await call('POST', `/api/runs/${run.id}/files/otro.aab/reveal`)).status, 404);
});

test('the backup of the database is kept on the Mac too', async () => {
  const name = await panel.backUp();
  await until(() => fs.existsSync(path.join(base, 'backups', name)), 'the backup');
});

test('the command launches, follows and tells how it went', async () => {
  fs.writeFileSync(path.join(base, 'config.json'), JSON.stringify({ token: TOKEN, tunnel: false }));
  const cli = (...args) => new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, 'bin/fastlane-gui'), ...args], { env: { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1' } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr })));
  const actions = await cli('actions', 'demo');
  assert.match(actions.out, /publish {2}Publicar/);
  assert.match(actions.out, /--env staging\|production/);
  const good = await cli('run', 'demo', 'publish', '--env', 'production', '--notes=dos palabras');
  assert.equal(good.code, 0, good.out);
  assert.match(good.out, /✓ Compilar[\s\S]*✓ Subir[\s\S]*✓ Done \d/);
  const [, id] = /(\d{14}-[0-9a-f]{4})/.exec(good.out);
  assert.match((await cli('logs', id)).out, /args: production notes:dos palabras/);
  const bad = await cli('run', 'demo', 'fail');
  assert.equal(bad.code, 1);
  assert.match(bad.out, /No hay espacio/);
  const asks = await cli('run', 'demo', 'everyone');
  assert.equal(asks.code, 3);
  assert.match(asks.out, /waits for a person's yes/);
  const waiting = (await call('GET', '/api/state')).body.active[0];
  assert.equal((await cli('cancel', waiting.id)).code, 0);
  for (const wrong of [['run', 'demo', 'nope'], ['run', 'nope', 'publish'], ['run', 'demo', 'publish', '--env', 'local'], ['run', 'demo', 'publish', '--otro', 'x'], ['nope']]) assert.equal((await cli(...wrong)).code, 2, wrong.join(' '));
});

test('the sessions are seen and closed from the panel', async () => {
  panel.store.addSession('the-one-of-a-phone', 'Safari on iPhone');
  const { sessions } = (await call('GET', '/api/sessions')).body;
  assert.equal(sessions.filter((s) => s.current).length, 1);
  const other = sessions.find((s) => !s.current);
  assert.equal((await call('DELETE', `/api/sessions/${other.id}`)).body.ok, true);
  assert.equal((await call('GET', '/api/sessions', { token: 'somebody-else' })).status, 401);
});

test('characters are not split between sends', () => {
  const text = Buffer.from('ñ🚗');
  assert.equal(wholeEnd(text), text.length);
  for (const [cut, whole] of [[1, 0], [2, 2], [3, 2], [5, 2], [6, 6]]) assert.equal(wholeEnd(text.subarray(0, cut)), whole, `cut at ${cut}`);
  assert.equal(wholeEnd(Buffer.alloc(0)), 0);
});

test('out of the Fastfile come the public lanes, with their platform and their description', () => {
  const text = "default_platform(:ios)\nplatform :ios do\n  desc 'Sube'\n  lane :beta do |options|\n    if x\n    end\n  end\nend\nlane :all do\nend\n";
  assert.deepEqual(lanesOf(text), [{ platform: 'ios', name: 'beta', description: 'Sube', takes: null }, { platform: null, name: 'all', description: null, takes: null }]);
});
