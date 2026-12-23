// Projects made to do harm by only being in a folder that the agent looks at, and what else a second review got through.

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { shownName } from '../agent/confirm.mjs';
import { jsOf, scan } from '../agent/detect.mjs';
import { factsOf, iconHash, iconImage } from '../agent/facts.mjs';
import { branchesFromFiles, withoutLogin } from '../agent/git.mjs';
import { Reader } from '../agent/reader.mjs';
import { secretsOf } from '../agent/redact.mjs';
import { putBack } from '../agent/rescue.mjs';
import { systemApp } from '../agent/system.mjs';
import { ask } from '../agent/step.mjs';
import { raiseVersion, readVersion } from '../agent/versions.mjs';
import { checkDefinition, trimDefinition } from '../shared/definition.mjs';
import { phasesOf, PhaseTracker, PRESETS } from '../shared/phases.mjs';

const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-hostile-')));
const write = (file, text) => {
  const target = path.join(box, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof text === 'string' || Buffer.isBuffer(text) ? text : JSON.stringify(text));
  return target;
};
const reader = new Reader({ patience: 1500 });
after(() => {
  reader.close();
  fs.rmSync(box, { recursive: true, force: true });
});
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('a folder made so that reading it never ends does not stop the search', async () => {
  const flavors = Array.from({ length: 12 }, (_, d) => Array.from({ length: 12 }, (_, f) => `f${d}x${f} { dimension "d${d}" }`).join('\n')).join('\n');
  write('dev/millions/pubspec.yaml', 'name: millions\n  flutter:\n');
  write('dev/millions/android/app/build.gradle', `android { defaultConfig { applicationId "a.b" }\n flavorDimensions ${Array.from({ length: 12 }, (_, d) => `"d${d}"`).join(', ')}\n productFlavors {\n${flavors}\n} }`);
  write('dev/spaces/settings.gradle', `include${' '.repeat(8000)}x`);
  write('dev/lines/pubspec.yaml', '\n'.repeat(200_000));
  write('dev/comment/settings.gradle', "include ':app'");
  write('dev/comment/app/build.gradle', '/* '.repeat(400_000));
  write('dev/dots/settings.gradle', "include ':app'");
  write('dev/dots/app/build.gradle', '.android'.repeat(16_000));
  write('dev/version/pubspec.yaml', 'name: version\n  flutter:\n');
  write('dev/version/.fvmrc', '{"flutter":{"toString":1}}');
  write('dev/good/pubspec.yaml', 'name: good\n  flutter:\n');
  const started = Date.now();
  const names = (await scan([path.join(box, 'dev')], new Map(), (folder) => reader.project(folder))).map((project) => project.name);
  assert.ok(names.includes('good') && names.includes('version') && names.includes('millions'), names.join(', '));
  assert.ok(Date.now() - started < 9000);
  await reader.project(path.join(box, 'dev/lines')).catch(() => {});
  const again = Date.now();
  await reader.project(path.join(box, 'dev/lines')).catch(() => {});
  assert.ok(Date.now() - again < 200, 'and what fails twice is not tried again every minute');
});

test('one that fails does not leave its bill to the next, nor to its equals', async () => {
  // It fails at once, and something of it stays busy for minutes.
  write('debts/project.yml', `targets:\n  ${'a'.repeat(200_000)}:\n    x: y\n`);
  write('debts/settings.gradle', "include ':app'");
  write('debts/app/build.gradle', `applicationId${' '.repeat(3_000_000)}x`);
  const [odd, good] = await Promise.all([reader.project(path.join(box, 'debts')).catch((error) => error), reader.project(path.join(box, 'dev/good'))]);
  assert.ok(odd instanceof Error);
  assert.equal(good.kind, 'flutter');
  write('slow/pubspec.yaml', '\n'.repeat(400_000));
  const started = Date.now();
  await Promise.all(Array.from({ length: 6 }, () => reader.project(path.join(box, 'slow')).catch(() => null)));
  assert.ok(Date.now() - started < 4000, 'six that ask for the same wait only once');
});

test('each answer goes to who asked for it, however many ask at once', async () => {
  const folder = path.join(box, 'many');
  write('many/app.json', { expo: { name: 'Many', version: '1.0.0' } });
  write('many/package.json', { name: 'many', dependencies: { expo: '58' } });
  const sources = { version: { file: 'app.json', json: 'expo.version' } };
  const all = await Promise.all(Array.from({ length: 5 }, () => [reader.project(folder), reader.branches(folder), reader.versions(folder, sources)]).flat());
  for (let i = 0; i < all.length; i += 3) assert.deepEqual([all[i].kind, all[i + 1], all[i + 2]], ['expo', [], { version: '1.0.0' }]);
});

test('the number of a version cannot stop the agent either', async () => {
  write('numbers/app.properties', 'x'.repeat(60));
  const own = checkDefinition({ id: 'x', name: 'X', folder: path.join(box, 'numbers'), versions: { version: { file: 'app.properties', pattern: '(x+x+)+y' } }, actions: [{ id: 'a', label: 'A', command: ['true'] }] });
  assert.equal((await factsOf(own, { reader })).versions.version, null);
  write('spaces/settings.gradle', "include ':app'");
  write('spaces/app/build.gradle', 'plugins { id "com.android.application" }\nandroid { defaultConfig { versionName "1.0" } }');
  const { versions } = await reader.project(path.join(box, 'spaces'));
  write('spaces/app/build.gradle', `versionName${' '.repeat(1_000_000)}x\nversionName "1.1"`);
  const started = Date.now();
  assert.equal(readVersion(path.join(box, 'spaces'), versions.version), '1.1');
  assert.ok(Date.now() - started < 1000);
});

test('the files of git can be anything too', { skip: process.platform === 'win32' }, async () => {
  write('repo/.git/HEAD', 'ref: refs/heads/main');
  execFileSync('mkfifo', [path.join(box, 'repo/.git/packed-refs')]);
  assert.deepEqual(branchesFromFiles(path.join(box, 'repo')), []);
  write('linked/.git', 'gitdir: /dev/zero\n');
  assert.deepEqual(branchesFromFiles(path.join(box, 'linked')), []);
});

test('what never answers is left behind, with whatever it started', async () => {
  const started = Date.now();
  assert.equal(await ask(['sh', '-c', 'sleep 5 & sleep 5'], { limit: 300 }), null);
  assert.ok(Date.now() - started < 2000);
});

test('an icon is an image of the project, and never another file of this Mac', async () => {
  const app = (icon) => ({ folder: path.join(box, 'icons'), icon });
  write('private/key', 'a private key');
  write('icons/good.png', PNG);
  write('icons/text.png', 'not an image');
  fs.symlinkSync(path.join(box, 'private/key'), path.join(box, 'icons/link.png'));
  fs.symlinkSync(path.join(box, 'private'), path.join(box, 'icons/folder'));
  for (const icon of ['link.png', 'folder/key']) assert.deepEqual([iconHash(app(icon)), await iconImage(app(icon))], [null, null], icon);
  assert.equal(await iconImage(app('text.png')), null);
  assert.ok((await iconImage(app('good.png'))).length > 60);
});

test('an app that cannot be read says so, and its own keys come back from its file', async () => {
  const definition = checkDefinition({ id: 'x', name: 'X', folder: path.join(box, 'dev/good'), keys: [{ id: 'play', label: 'Play', need: 'google', account: 'mine' }], actions: [{ id: 'a', label: 'A', command: ['true'], keys: ['play'] }] });
  assert.deepEqual(checkDefinition(trimDefinition(definition)), definition);
  const facts = await factsOf(definition, { reader: { project: () => Promise.reject(new Error('boom')), branches: () => Promise.reject(new Error('boom')) } });
  assert.deepEqual([facts.problem, facts.kind, facts.options.branches], [undefined, null, []], 'its own commands do not need it');
  const ready = checkDefinition({ id: 'x', name: 'X', folder: path.join(box, 'dev/good'), setup: { kind: 'flutter' }, actions: [{ id: 'a', recipe: 'android-build' }] }, Object.keys(PRESETS));
  const unread = await factsOf(ready, { reader: { project: () => Promise.reject(new Error('boom')), branches: async () => [] } });
  assert.match(unread.problem, /boom/, 'a lane of ours would build without knowing its flavors');
  assert.equal(shownName('🏋️ Gym'), '🏋 Gym', 'an emoji in the name does not stop the questions');
});

test('the panel cannot accept the licenses of the Android SDK', () => {
  for (const action of systemApp(box).actions) {
    assert.deepEqual(action.inputs, [], action.id);
    assert.ok(!action.command.some((part) => part.includes('licenses')), action.id);
  }
});

test('a lock file above the repository has nothing to do with the project', async () => {
  write('home/package-lock.json', '{}');
  write('home/alone/package.json', '{}');
  write('home/repo/.git/HEAD', '');
  write('home/repo/app/package.json', '{}');
  for (const one of ['home/alone', 'home/repo/app']) assert.deepEqual([(await jsOf(path.join(box, one))).root, (await jsOf(path.join(box, one))).lock], [path.join(box, one), null], one);
  write('home/repo/yarn.lock', '');
  assert.equal((await jsOf(path.join(box, 'home/repo/app'))).root, path.join(box, 'home/repo'));
});

test('the login that an address of git has inside is hidden', () => {
  write('login/.git/config', '[remote "origin"]\n\turl = https://somebody:token-of-the-server@example.com/x.git\n');
  // Also from another worktree of that repository.
  write('login/.git/worktrees/two/commondir', '../..');
  write('login-two/.git', `gitdir: ${path.join(box, 'login/.git/worktrees/two')}\n`);
  for (const folder of ['login', 'login-two']) assert.ok(secretsOf(path.join(box, folder)).map(String).includes('token-of-the-server'), folder);
  assert.equal(withoutLogin("could not read Password for 'https://token-of-the-server@example.com'"), "could not read Password for 'https://example.com'");
});

test('raising a number leaves the rest of the file byte by byte, whatever it is written in', () => {
  const file = write('latin/app.properties', Buffer.from('nombre=Caf\xe9\nversionCode=7\n', 'latin1'));
  assert.equal(raiseVersion(path.join(box, 'latin'), { file: 'app.properties', pattern: 'versionCode=(\\d+)' }, 8), true);
  assert.deepEqual(fs.readFileSync(file), Buffer.from('nombre=Caf\xe9\nversionCode=8\n', 'latin1'));
});

test('the steps go on after the agent restarts in the middle', () => {
  const app = checkDefinition({ id: 'x', name: 'X', folder: '~/x', setup: { kind: 'expo' }, actions: [{ id: 'a', recipe: 'android-build' }] }, Object.keys(PRESETS));
  const saved = JSON.parse(JSON.stringify(phasesOf(app, app.actions[0])));
  const tracker = new PhaseTracker(saved);
  tracker.feed('something\n> Task :app:compileReleaseKotlin\n');
  assert.deepEqual(tracker.list().filter((phase) => phase.state === 'active').map((phase) => phase.label), ['Compiling']);
});

test('what a cut build had set apart goes back to its place, without writing over anything', () => {
  const folder = path.join(box, 'cut/android');
  write('cut/android/key.properties', 'the new one');
  write('mac/rescued/abc/place.json', { folder, names: ['key.properties', 'app/upload.jks', '../../outside'] });
  write('mac/rescued/abc/files/key.properties', 'the old one');
  write('mac/rescued/abc/files/app/upload.jks', 'the key');
  write('mac/rescued/abc/files/outside', 'x');
  // The power went while it was being put back.
  write('cut/android/app/upload.jks.part', 'half of the k');
  write('cut/android/app/upload.jks', '');
  assert.deepEqual(putBack(path.join(box, 'mac')), [folder]);
  assert.equal(fs.readFileSync(path.join(folder, 'app/upload.jks'), 'utf8'), 'the key');
  assert.equal(fs.readFileSync(path.join(folder, 'key.properties'), 'utf8'), 'the new one');
  assert.equal(fs.existsSync(path.join(box, 'outside')), false);
});
