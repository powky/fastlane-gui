import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { Store } from '../server/store.mjs';

const folders = [];
const folder = () => folders[folders.push(fs.mkdtempSync(path.join(os.tmpdir(), 'fastlane-gui-'))) - 1];
after(() => folders.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));
const run = (id, extra = {}) => ({
  id, app: 'demo', action: 'beta', label: 'Beta', group: 'release', platform: 'android', audience: 'testers', place: 'mac', inputs: { env: 'staging' }, status: 'queued', requestedBy: 'web',
  requestedAt: 1000, bumps: ['android'], ...extra,
});

test('the database keeps a job and gives it back whole', () => {
  const store = new Store(path.join(folder(), 'panel.db'));
  const saved = store.addRun(run('20261223000000-aaaa'));
  assert.equal(saved.status, 'queued');
  assert.deepEqual(saved.inputs, { env: 'staging' });
  assert.deepEqual(saved.artifacts, []);
  const updated = store.updateRun(saved.id, { status: 'running', startedAt: 2000, before: { version: '1.0', android: 1 }, phases: [{ label: 'Compilando', state: 'active' }], unknown: 'x' });
  assert.equal(updated.startedAt, 2000);
  assert.deepEqual(updated.before, { version: '1.0', android: 1 });
  assert.equal(store.active().length, 1);
  store.updateRun(saved.id, { status: 'ok', endedAt: 5000 });
  assert.equal(store.active().length, 0);
  assert.equal(store.estimate('demo', 'beta'), 3000);
  assert.equal(store.history({ app: 'demo', groups: ['release'] }).length, 1);
  assert.equal(store.history({ groups: ['ota'] }).length, 0);
  assert.equal(store.lastByAction('demo').beta.status, 'ok');
  store.close();
});

test('repeated output is kept once, and the one that leaves gaps is not kept', () => {
  const store = new Store(path.join(folder(), 'panel.db'));
  const { id } = store.addRun(run('20261223000000-bbbb'));
  assert.equal(store.appendLog(id, 0, Buffer.from('hola ')).end, 5);
  assert.deepEqual(store.appendLog(id, 0, Buffer.from('hola ')), { end: 5, added: null });
  assert.deepEqual(store.appendLog(id, 9, Buffer.from('tarde')), { end: 5, added: null });
  const mixed = store.appendLog(id, 3, Buffer.from('a mundo'));
  assert.equal(mixed.added.toString(), 'mundo');
  assert.equal(store.log(id).data.toString(), 'hola mundo');
  store.packLog(id);
  assert.equal(store.log(id).data.toString(), 'hola mundo');
  assert.equal(store.log(id, 5).data.toString(), 'mundo');
  store.close();
});

test('only the latest jobs with files keep them', () => {
  const store = new Store(path.join(folder(), 'panel.db'));
  for (const n of [1, 2, 3]) {
    const id = `2026122300000${n}-cccc`;
    store.addRun(run(id, { status: 'ok' }));
    store.addArtifact(id, { name: 'app.aab', kind: 'aab', size: 10, sha256: 'x' }, 'ready');
  }
  assert.deepEqual(store.staleArtifacts('demo', 2).map((a) => a.run), ['20261223000001-cccc']);
  store.close();
});

test('an app that the Mac no longer has leaves the panel, and its history stays', () => {
  const store = new Store(path.join(folder(), 'panel.db'));
  store.saveApp({ id: 'uno', name: 'Uno' }, {});
  store.saveApp({ id: 'dos', name: 'Dos' }, {});
  store.addRun(run('20261223000000-dddd', { app: 'uno', status: 'ok' }));
  assert.deepEqual(store.keepOnlyApps(['dos']), ['uno']);
  assert.deepEqual(store.apps().map((a) => a.id), ['dos']);
  assert.equal(store.history({ app: 'uno' }).length, 1);
  store.saveApp({ id: 'uno', name: 'Uno' }, {});
  assert.deepEqual(store.apps().map((a) => a.id), ['uno', 'dos']);
  store.close();
});

test('of a session only its print is kept, with when it was used, and the backup of the database opens on its own', async () => {
  const dir = folder();
  let now = 1_000_000;
  const store = new Store(path.join(dir, 'panel.db'), { now: () => now });
  const id = store.addSession('secreto', 'iPhone', { how: 'password' });
  assert.deepEqual(store.session('secreto'), { id, seenAt: 1_000_000 });
  assert.equal(store.session('otro'), null);
  assert.equal(JSON.stringify(store.db.prepare('SELECT * FROM sessions').all()).includes('secreto'), false);
  store.setSetting('x', '1');
  await store.copyTo(path.join(dir, 'copy.db'));
  // It isn't written at each thing that is asked, only now and then.
  now += 5000;
  store.useSession(store.session('secreto'));
  assert.equal(store.session('secreto').seenAt, 1_000_000);
  now += 60_000;
  store.useSession(store.session('secreto'));
  assert.equal(store.session('secreto').seenAt, 1_065_000);
  store.close();
  const copy = new Store(path.join(dir, 'copy.db'));
  assert.equal(copy.setting('x'), '1');
  copy.close();
});
