// Without the page: no service, no port. The command starts what it needs, and what it needs leaves by itself.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { sha256 } from '../server/store.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
// Short: a socket file can't have a long name.
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fgh-')));
const base = path.join(home, '.fastlane-gui');
const pond = path.join(home, 'dev/pond');
const PORT = 4970 + 20_000 + (process.pid % 10_000);
const ENV = { ...process.env, HOME: home, FASTLANE_GUI_HOME: base, SHELL: '/bin/bash', NO_COLOR: '1' };
delete ENV.FASTLANE_GUI_DATA;

const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode: 0o600 });
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cli = (...args) =>
  new Promise((resolve) => {
    execFile(process.execPath, [path.join(ROOT, 'bin/fastlane-gui'), ...args, '--json'], { env: ENV }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stderr, answer: JSON.parse(stdout) }));
  });
const pid = () => (fs.existsSync(path.join(base, 'background.pid')) ? Number(fs.readFileSync(path.join(base, 'background.pid'), 'utf8')) : null);
const lives = (one) => {
  try {
    process.kill(one, 0);
    return true;
  } catch {
    return false;
  }
};

before(() => {
  write(path.join(base, 'config.json'), { token: TOKEN, headless: true, language: 'en', port: PORT, projects: ['~/dev'] });
  write(path.join(pond, 'package.json'), { name: 'pond', scripts: { 'check:slow': 'node slow.mjs' } });
  write(path.join(pond, 'pubspec.yaml'), 'name: pond\nversion: 1.0.0+1\ndependencies:\n  flutter:\n    sdk: flutter\n');
  write(path.join(pond, 'android/app/build.gradle'), 'android { defaultConfig { applicationId "com.example.pond" } }');
  write(path.join(pond, 'slow.mjs'), "console.log('begins'); setTimeout(() => console.log('ends well'), 5000);\n");
  execFileSync(process.execPath, [path.join(ROOT, 'server/main.mjs'), 'token', 'mac', sha256(TOKEN)], { env: { ...ENV, FASTLANE_GUI_DATA: path.join(base, 'panel') } });
});
after(async () => {
  await cli('agent', 'stop');
  fs.rmSync(home, { recursive: true, force: true });
});

test('the first command starts it, and it opens no port', async () => {
  assert.equal(pid(), null);
  const { code, answer, stderr } = await cli('status');
  assert.deepEqual([code, answer.agent.online, stderr], [0, true, '']);
  assert.ok(lives(pid()));
  assert.equal(fs.statSync(path.join(base, 'panel.sock')).mode & 0o777, 0o600);
  const open = await new Promise((resolve) => net.connect(PORT, '127.0.0.1', () => resolve(true)).on('error', () => resolve(false)));
  assert.equal(open, false);
  assert.match((await cli('open')).answer.error, /installed without the page/);
});

test('two commands at once start only one, also when the last one was killed', async () => {
  for (const kill of [false, true]) {
    if (kill) process.kill(pid(), 'SIGKILL');
    else assert.deepEqual((await cli('agent', 'stop')).answer, { running: false });
    while (kill && lives(pid())) await wait(20);
    const all = await Promise.all([cli('status'), cli('projects'), cli('status')]);
    assert.deepEqual(all.map((one) => one.code), [0, 0, 0], JSON.stringify(all.map((one) => one.answer.error)));
    await wait(300);
    const running = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').filter((line) => line.includes('cli/background.mjs')).map((line) => Number(line.trim().split(/\s+/)[0]));
    assert.ok(running.includes(pid()));
    // Of another folder there can be more: the ones of this test answer at its file.
    assert.equal(running.filter((one) => one === pid()).length, 1);
  }
  // A number that now is of another program is nobody.
  await cli('agent', 'stop');
  write(path.join(base, 'background.pid'), String(process.pid));
  assert.equal((await cli('agent', 'status')).answer.running, false);
  assert.equal((await cli('status')).code, 0);
  assert.notEqual(pid(), process.pid);
});

test('a build goes on when it stops, and the next one picks it up', async () => {
  const added = await cli('add', pond, '--actions', 'script:check:slow');
  assert.equal(added.code, 0, JSON.stringify(added.answer));
  const { answer } = await cli('run', 'pond', 'check-slow', '--for', '2');
  assert.equal(answer.status, 'running', JSON.stringify(answer));
  await cli('agent', 'stop');
  assert.equal(pid(), null);
  const ended = await cli('follow', answer.id, '--for', '60');
  assert.deepEqual([ended.code, ended.answer.status], [0, 'ok'], JSON.stringify(ended.answer));
  assert.ok((await cli('logs', answer.id)).answer.lines.includes('ends well'));
});

test('with nothing to do, it leaves by itself', async () => {
  await cli('agent', 'stop');
  ENV.FASTLANE_GUI_IDLE = '1';
  await cli('status');
  const one = pid();
  assert.ok(lives(one));
  for (const ends = Date.now() + 10_000; lives(one) && Date.now() < ends; ) await wait(100);
  assert.equal(lives(one), false);
  assert.deepEqual([pid(), fs.existsSync(path.join(base, 'panel.sock'))], [null, false]);
  delete ENV.FASTLANE_GUI_IDLE;
  assert.equal((await cli('history')).answer.length, 1, 'and what it did is still there');
});
