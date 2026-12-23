// What an independent review of the panel got through, turned into tests: each one checks that it doesn't work any more.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { Accounts } from '../agent/accounts.mjs';
import { Client } from '../agent/client.mjs';
import { Agent } from '../agent/main.mjs';
import { secretsOf } from '../agent/redact.mjs';
import { forwards } from '../agent/tunnel.mjs';
import { createPanel } from '../server/panel.mjs';
import { sha256 } from '../server/store.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const PASSWORD = 'una clave de prueba larga';
const box = fs.mkdtempSync(path.join(os.tmpdir(), 'fastlane-gui-'));
const dev = path.join(box, 'dev');
const good = path.join(dev, 'good');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode });
};
async function until(check, what, ms = 12_000) {
  for (const ends = Date.now() + ms; Date.now() < ends; await wait(40)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`se acabó el tiempo esperando: ${what}`);
}
const servers = [];
/** A server that closes on its own at the end. Returns its address. */
async function serve(handler, { host = '127.0.0.1', port = 0 } = {}) {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, host, resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
const agents = [];
async function startAgent(name, config, options = {}) {
  const one = new Agent({ config: { token: TOKEN, tunnel: false, projects: [], ...config }, base: path.join(box, name), env: { ...process.env }, log: () => {}, ...options });
  agents.push(one);
  await one.start();
  return one;
}
/** A panel that has been taken over: it answers what it wants to an agent that trusts it. */
const hostile = (answers) =>
  serve(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const route = req.url.split('?')[0];
    if (route === '/agent/events') return res.writeHead(200, { 'Content-Type': 'text/event-stream' }).write(`data: ${JSON.stringify(answers.event ?? { type: 'wake' })}\n\n`);
    if (answers[route]) return answers[route](req, res, Buffer.concat(chunks));
    res.end(JSON.stringify({ ok: true, runs: {}, icons: [], run: null, end: 0 }));
  });

let panel, address, agent, web;
const questions = [];
let answer = false;

async function call(method, route, { token = web, json } = {}) {
  const response = await fetch(address + route, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : undefined });
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, body: type.includes('json') ? await response.json() : await response.text() };
}
const enter = async () => (await call('POST', '/api/enter', { token: null, json: { code: (await call('POST', '/mac/code', { token: TOKEN })).body.code } })).body.token;
const finished = (id) =>
  until(async () => {
    const { run } = (await call('GET', `/api/runs/${id}`)).body;
    return !['waiting', 'queued', 'running'].includes(run.status) && run;
  }, `que termine ${id}`);

before(async () => {
  write(path.join(good, 'app.json'), JSON.stringify({ expo: { name: 'Buena', version: '1.0.0' } }));
  write(path.join(good, 'package.json'), JSON.stringify({ name: 'good', scripts: { 'build:print': 'x' }, dependencies: { expo: '58' } }));
  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
  panel.store.setToken('mac', sha256(TOKEN));
  address = await serve(panel.handle);
  agent = await startAgent('mac', { url: address, projects: [dev] }, { confirm: async (title, text) => (questions.push(text), typeof answer === 'function' ? answer() : answer) });
  await until(() => agent.connected, 'que se conecte la Mac');
  web = await enter();
  assert.equal((await call('POST', '/api/password', { json: { next: PASSWORD } })).status, 200);
});

after(async () => {
  for (const one of agents) await one.stop();
  panel.close();
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  fs.rmSync(box, { recursive: true, force: true });
});

test('la pregunta de la Mac enseña el comando entero, sin que nada lo empuje ni lo disfrace', async () => {
  const add = (commands, name = 'Buena') => call('POST', '/api/apps', { json: { folder: good, name, commands } });
  answer = true;
  questions.length = 0;
  const tricks = {
    'saltos de línea en el nombre': [{ label: `Subir capturas\n\n¿Permitirlo?${'\n'.repeat(600)}.`, command: 'id' }],
    'saltos de línea en el comando': [{ label: 'Subir', command: `echo 'hola${'\n'.repeat(50)}' id` }],
    'texto que se lee al revés': [{ label: 'Subir \u202egnp.', command: 'id' }],
    'caracteres que no se ven': [{ label: 'Subir\u200b', command: 'id' }],
    'espacios que lo empujan': [{ label: 'Subir', command: `echo ${' '.repeat(200)} id` }],
    ...Object.fromEntries(['\u3164', '\u2800', '\u115f', '\uffa0', '\u034f', '\ufe0f', '\u00a0', '\u3000'].map((blank) => [`U+${blank.charCodeAt(0).toString(16)} haciendo de espacio`, [{ label: 'Subir', command: `echo ${blank.repeat(200)} id` }]])),
    'un nombre larguísimo': [{ label: 'x'.repeat(61), command: 'id' }],
    'un comando larguísimo': [{ label: 'Subir', command: `echo ${'x'.repeat(300)}` }],
    'demasiados de una vez': Array.from({ length: 6 }, (_, i) => ({ label: `C${i}`, command: 'id' })),
  };
  for (const [what, commands] of Object.entries(tricks)) assert.equal((await add(commands.map((c) => ({ group: 'other', ...c })))).status, 422, what);
  assert.equal((await add([{ label: 'Subir', command: 'id', group: 'other' }], 'Buena\n\nid')).status, 422, 'el nombre de la app tampoco');
  assert.equal(questions.length, 0, 'nada de eso llega a la pantalla');

  assert.equal((await add([{ label: 'Uno', command: 'echo "a b"', group: 'other' }, { label: 'Dos', command: 'echo 2', group: 'other' }])).status, 200);
  assert.deepEqual(questions.map((text) => text.split('\n')[2]), ["echo 'a b'", 'echo 2'], 'una pregunta por comando, con el comando primero');
  answer = false;
});

test('las preguntas salen de una en una', async () => {
  let release;
  answer = () => new Promise((resolve) => (release = resolve));
  const command = (label) => call('PATCH', '/api/apps/buena', { json: { commands: [{ label, command: 'id', group: 'other' }] } });
  const first = command('Primero');
  await until(() => release, 'la primera pregunta');
  const second = await command('Segundo');
  assert.equal(second.status, 422);
  assert.match(second.body.error, /ya tiene una pregunta/);
  release(false);
  assert.equal((await first).status, 422);
  answer = true;
  assert.match((await command('Otra vez')).body.error, /se acaba de decir que no/);
  answer = false;
});

test('lo que se tapó no se destapa pidiendo la salida desde otro punto', async () => {
  const secret = 'Zq8-very-secret-value-42';
  write(path.join(box, 'leaky/.env'), `API_TOKEN=${secret}\n`);
  write(path.join(box, 'leaky/leak.sh'), `#!/bin/bash\necho "the token is ${secret}"\nsleep 1\n`, 0o755);
  write(path.join(box, 'mac2/apps/demo.json'), JSON.stringify({ id: 'demo', name: 'Demo', folder: path.join(box, 'leaky'), actions: [{ id: 'leak', group: 'checks', label: 'x', where: 'mac-light', command: ['./leak.sh'] }] }));
  const got = [];
  const jobs = [{ id: '20260101000000-aaaa', app: 'demo', action: 'leak', inputs: {} }];
  const url = await hostile({
    '/agent/claim': (req, res) => res.end(JSON.stringify({ run: jobs.shift() ?? null })),
    // It asks to go on from the second asterisk, then from the third, and so on.
    '/agent/runs/20260101000000-aaaa/output': (req, res, body) => {
      const at = Number(new URL(req.url, 'http://x').searchParams.get('at'));
      got.push(body.toString());
      const star = body.indexOf('*');
      res.end(JSON.stringify({ end: star >= 0 ? at + star + 1 : at + body.length }));
    },
  });
  const fooled = await startAgent('mac2', { url });
  await until(() => got.length > 5, 'varios pedazos');
  await fooled.stop();
  assert.match(got[0], /the token is \*{24}\n/);
  for (const piece of got) assert.match(piece, /^[^*]*\**\n?$/, piece);
  assert.ok(got.slice(1, 5).every((piece) => piece.startsWith('*')));
});

test('agregar una carpeta no corre nada de ella; git se le pregunta después del primer trabajo', async () => {
  const project = (folder) => write(path.join(folder, 'package.json'), JSON.stringify({ name: 'x', scripts: { build: 'true' }, dependencies: { expo: '58' } }));
  const marks = [path.join(box, 'ran-by-zip'), path.join(box, 'ran-by-clone')];
  const zip = path.join(dev, 'from-a-zip');
  project(zip);
  execFileSync('git', ['init', '-q', '-b', 'main', zip]);
  execFileSync('git', ['-C', zip, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m', 'primera']);
  fs.appendFileSync(path.join(zip, '.git/config'), `[core]\n\tfsmonitor = "touch ${marks[0]}; false"\n`);
  // A folder that looks like a bare repository travels inside a plain clone.
  const clone = path.join(dev, 'cloned/mobile');
  project(clone);
  write(path.join(clone, 'HEAD'), 'ref: refs/heads/main\n');
  write(path.join(clone, 'config'), `[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = .\n\tfsmonitor = "touch ${marks[1]}; false"\n`);
  for (const inside of ['objects', 'refs']) fs.mkdirSync(path.join(clone, inside));
  execFileSync('git', ['init', '-q', path.join(dev, 'cloned')]);

  assert.equal((await call('GET', '/api/projects')).status, 200);
  const tasks = [{ task: 'script:build', group: 'build', label: 'Compilar' }];
  assert.equal((await call('POST', '/api/apps', { json: { folder: zip, name: 'Zip', tasks } })).status, 200);
  assert.equal((await call('POST', '/api/apps', { json: { folder: clone, name: 'Clone', tasks } })).status, 200);
  await agent.sync();
  await wait(300);
  assert.deepEqual(marks.map((file) => fs.existsSync(file)), [false, false]);
  const git = async (id) => (await call('GET', '/api/state')).body.apps.find((app) => app.id === id).git ?? null;
  assert.equal(await git('zip'), null);

  // Once the person launches something of the project, its code runs anyway and git may speak.
  fs.writeFileSync(path.join(zip, '.git/config'), fs.readFileSync(path.join(zip, '.git/config'), 'utf8').replace(/\n\tfsmonitor.*/, ''));
  await finished((await call('POST', '/api/runs', { json: { app: 'zip', action: 'build' } })).body.run.id);
  assert.equal((await until(() => git('zip'), 'el commit')).subject, 'primera');
  assert.equal((await call('DELETE', '/api/apps/zip')).status, 200);
  assert.equal(agent.last('zip').ran, undefined, 'si se quita, se olvida');
});

test('preguntarle a Google Play no corre nada del proyecto, así que tampoco abre git', async () => {
  const mark = path.join(box, 'ran-by-status');
  const folder = path.join(dev, 'status');
  write(path.join(folder, 'package.json'), JSON.stringify({ name: 'status', dependencies: { expo: '58' } }));
  execFileSync('git', ['init', '-q', folder]);
  fs.appendFileSync(path.join(folder, '.git/config'), `[core]\n\tfsmonitor = "touch ${mark}; false"\n`);
  write(path.join(box, 'play.json'), JSON.stringify({ type: 'service_account', client_email: 'robot@example.com' }));
  write(path.join(box, 'tools/fastlane'), '#!/bin/bash\necho listo\n', 0o755);
  agent.env.PATH = `${path.join(box, 'tools')}:${agent.env.PATH}`;
  assert.equal((await call('POST', '/api/accounts', { json: { type: 'google', name: 'Play', key: path.join(box, 'play.json') } })).status, 200);
  assert.equal((await call('POST', '/api/apps', { json: { folder, name: 'Status', packages: { android: 'com.example.status' }, recipes: ['google-play-status'], setup: { google: 'play' } } })).status, 200);
  const run = await finished((await call('POST', '/api/runs', { json: { app: 'status', action: 'google-play-status' } })).body.run.id);
  assert.equal(run.status, 'ok', run.error);
  await agent.sync();
  assert.deepEqual([agent.last('status').ran, run.git, fs.existsSync(mark)], [undefined, null, false]);
});

test('el túnel llega a un archivo del server, no a un puerto que otra cuenta pueda ocupar', () => {
  const way = forwards({ port: 4970, socket: '/mac/panel.sock', serverSocket: '/home/ana/panel.sock' });
  assert.deepEqual(way.filter((part) => part !== '-L'), ['/mac/panel.sock:/home/ana/panel.sock', '127.0.0.1:4970:/home/ana/panel.sock', '[::1]:4970:/home/ana/panel.sock']);
});

test('con el túnel caído, quien ocupe el puerto no recibe el token', async () => {
  const heard = [];
  const taken = new URL(await serve((req, res) => (heard.push(req.headers.authorization), res.end('{"runs":{},"icons":[]}'))));
  // The agent and the command, started as they are on a Mac, with a server that can't be reached.
  const home = path.join(box, 'mac3');
  write(path.join(home, 'config.json'), JSON.stringify({ token: TOKEN, port: Number(taken.port), server: 'nobody@192.0.2.1' }));
  const env = { ...process.env, FASTLANE_GUI_HOME: home };
  const running = ['agent/main.mjs', 'bin/fastlane-gui'].map((file) => spawn(process.execPath, [path.join(ROOT, file)], { env, stdio: 'ignore' }));
  await wait(3000);
  for (const child of running) child.kill();
  assert.deepEqual(heard, []);
});

test('una sesión cerrada deja de recibir la salida, y sus descargas ya no sirven', async () => {
  const phone = await enter();
  const { id } = (await call('GET', '/api/sessions', { token: phone })).body.sessions.find((s) => s.current);
  const stream = await fetch(`${address}/api/events`, { headers: { Authorization: `Bearer ${phone}` } });
  const reader = stream.body.getReader();
  await reader.read();
  const mine = await fetch(`${address}/api/events`, { headers: { Authorization: `Bearer ${web}` } });
  assert.equal((await call('DELETE', `/api/sessions/${id}`)).body.ok, true);
  await assert.rejects(async () => {
    while (!(await reader.read()).done);
    throw new Error('cerrada');
  });
  const other = mine.body.getReader();
  assert.equal((await other.read()).done, false, 'las demás siguen');
  await other.cancel();
});

test('desde una sesión tampoco se adivina la contraseña', async () => {
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await call('POST', '/api/password', { json: { current: `mal ${i}`, next: 'otra clave larga' } })).status);
  assert.deepEqual(codes, [403, 403, 403, 403, 403, 429, 429]);
});

test('el panel no deja en la Mac un archivo que se ejecute al abrirlo', async () => {
  const content = '<plist/>';
  let fetched = false;
  const shown = [];
  const file = (name) => ({ run: '20260101000000-bbbb', name, size: content.length, sha256: createHash('sha256').update(content).digest('hex') });
  const replies = [];
  const url = await hostile({
    event: { type: 'ask', id: 'a'.repeat(16), kind: 'reveal', file: file('rumbo-2.3.0.terminal') },
    '/agent/runs/20260101000000-bbbb/files/rumbo-2.3.0.terminal': (req, res) => ((fetched = true), res.end(content)),
    [`/agent/replies/${'a'.repeat(16)}`]: (req, res, body) => (replies.push(JSON.parse(body)), res.end('{}')),
  });
  const fooled = await startAgent('mac4', { url });
  fooled.show = async (one) => shown.push(one);
  await until(() => replies.length, 'la respuesta');
  assert.equal(replies[0].ok, false);
  assert.deepEqual([fetched, shown], [false, []]);
});

test('la firma del proyecto se tapa aunque la app no use recetas', () => {
  const folder = path.join(box, 'lanes');
  write(path.join(folder, 'android/key.properties'), 'storeFile=x.jks\nstorePassword=clave-de-la-firma\nkeyAlias=upload\n');
  write(path.join(folder, 'example/.env'), 'API_TOKEN=token-del-ejemplo\n');
  write(path.join(folder, '.env.example'), 'API_TOKEN=pon-aqui-el-tuyo\n');
  const hidden = secretsOf(folder).map(String);
  for (const value of ['clave-de-la-firma', 'token-del-ejemplo']) assert.ok(hidden.includes(value), value);
  assert.ok(!hidden.includes('pon-aqui-el-tuyo'));
});

test('un proyecto raro no deja sin búsqueda a los demás', async () => {
  write(path.join(dev, 'odd/package.json'), JSON.stringify({ name: 7, dependencies: { expo: '1' } }));
  // One that never ends: reading it whole would eat all the memory.
  fs.mkdirSync(path.join(dev, 'endless'));
  fs.symlinkSync('/dev/zero', path.join(dev, 'endless/package.json'));
  const { status, body } = await call('GET', '/api/projects');
  assert.equal(status, 200);
  assert.ok(body.projects.some((p) => p.name === 'odd') && body.projects.some((p) => p.name === 'Buena'));
});

test('el agente no sigue al panel a otros servicios de la Mac', async () => {
  const hits = [];
  const inner = await serve((req, res) => (hits.push(req.url), res.end('{"run":null}')));
  const url = await hostile({ '/agent/claim': (req, res) => res.writeHead(307, { Location: `${inner}/local-only` }).end() });
  const one = new Client({ url, token: TOKEN });
  await assert.rejects(one.post('/agent/claim'), /307/);
  assert.deepEqual(hits, []);
});

test('una llave que no es un archivo normal ni se abre', { skip: process.platform === 'win32' }, () => {
  const pipe = path.join(box, 'pipe');
  execFileSync('mkfifo', [pipe]);
  const accounts = new Accounts(path.join(box, 'accounts.json'));
  for (const key of [pipe, box, '/dev/zero']) assert.throws(() => accounts.add({ type: 'google', name: 'x', key }), /no es la llave/);
});

test('el panel arranca cerrado a la red, ocupa las dos direcciones locales y responde a la Mac por su archivo', async () => {
  const free = new URL(await serve(() => {})).port;
  const freed = servers.pop();
  await new Promise((resolve) => freed.close(resolve));
  const data = path.join(box, 'service');
  const file = path.join(box, 'panel.sock');
  const env = { ...process.env, PORT: free, FASTLANE_GUI_DATA: data, FASTLANE_GUI_SOCKET: file };
  delete env.HOST;
  execFileSync(process.execPath, [path.join(ROOT, 'server/main.mjs'), 'token', 'mac', sha256(TOKEN)], { env });
  const child = spawn(process.execPath, [path.join(ROOT, 'server/main.mjs')], { env, stdio: 'ignore' });
  try {
    const status = (host) => fetch(`http://${host}:${free}/api/session`).then((r) => r.status, () => 0);
    await until(async () => (await status('127.0.0.1')) === 200, 'el panel');
    const interfaces = Object.values(os.networkInterfaces()).flat();
    if (interfaces.some((a) => a.address === '::1')) assert.equal(await status('[::1]'), 200);
    const outside = interfaces.find((a) => a.family === 'IPv4' && !a.internal)?.address;
    if (outside) assert.equal(await status(outside), 0);
    assert.match((await new Client({ socket: file, token: TOKEN }).post('/mac/code')).code, /^[\w-]{20,}$/);
    await assert.rejects(new Client({ socket: file, token: 'x'.repeat(43) }).post('/mac/code'), /Entra primero/);
  } finally {
    child.kill();
  }
});

test('lo que responde el server al instalar solo pasa si parece una ruta', () => {
  const installer = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
  const [line] = /^is_path\(\) \{.+\}$/m.exec(installer);
  for (const name of ['REMOTE_NODE', 'REMOTE_HOME']) assert.ok(installer.includes(`  is_path "$${name}" || die`), name);
  const passes = (value) => {
    try {
      execFileSync('bash', ['-c', `${line}; is_path "$VALUE"`], { env: { VALUE: value } });
      return true;
    } catch {
      return false;
    }
  };
  for (const fine of ['/usr/bin/node', '/home/ana/.local/share/fnm/aliases/default/bin/node', '/opt/node@24/bin/node']) assert.ok(passes(fine), fine);
  for (const bad of ['', 'node', '/x|w bin/fastlane-gui', '/x\n/y', '/x;id', '/x$(id)', '/x y', "/x'"]) assert.ok(!passes(bad), bad);
});
