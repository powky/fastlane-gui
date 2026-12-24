import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseCommand } from '../agent/confirm.mjs';
import { mask, parseEnv, secretsOf } from '../agent/redact.mjs';
import { buildCommand, checkDefinition, checkInputs, DefinitionError, InputError, trimDefinition } from '../shared/definition.mjs';
import { recipesFor } from '../shared/recipes.mjs';
import { noteOf, PhaseTracker, PRESETS, troubleIn } from '../shared/phases.mjs';
import { bytes, duration, versionOf, when } from '../shared/format.mjs';
import { setLanguage, t } from '../shared/i18n.mjs';

const app = (action = {}, extra = {}) => ({
  id: 'demo', name: 'Demo', folder: '~/dev/demo',
  keys: [{ id: 'play', label: 'Google Play', files: ['~/.keys/play.json'] }],
  actions: [{ id: 'beta', group: 'release', label: 'Beta', command: ['fastlane', 'android', 'beta', '--env', '{env}', 'notes:{notes}'],
    inputs: [{ id: 'env', type: 'choice', label: 'Server', options: [{ value: 'staging', label: 'Staging' }, { value: 'production', label: 'Production' }] }, { id: 'notes', type: 'text', label: "What's new", max: 20 }],
    keys: ['play'], ...action }],
  ...extra,
});

test('a good definition comes out complete, with its defaults', () => {
  const [action] = checkDefinition(app()).actions;
  assert.equal(action.where, 'mac');
  assert.equal(action.audience, null);
  assert.equal(action.inputs[0].default, 'staging');
  assert.equal(action.hidden, false);
});

test('a bad definition says what is wrong and where', () => {
  const bad = (action, extra, message) => assert.throws(() => checkDefinition(app(action, extra)), (e) => e instanceof DefinitionError && message.test(e.message), String(message));
  bad({ command: ['{env}'] }, {}, /command\[0\]/);
  bad({ command: ['fastlane', '{other}'] }, {}, /\{other\}/);
  bad({ keys: ['apple'] }, {}, /keys\[0\]/);
  bad({ typo: 1 }, {}, /typo/);
  bad({ artifacts: [{ kind: 'aab', path: '../secret' }] }, {}, /inside the app's folder/);
  bad({ phases: [['Broken', '(']] }, {}, /regular expression/);
  bad({ phases: 'nope' }, {}, /nope/);
  bad({}, { folder: 'dev/demo' }, /folder/);
  bad({}, { id: 'Demo App' }, /id/);
  bad({}, { links: [{ label: 'x', url: 'javascript:alert(1)' }] }, /url/);
  assert.doesNotThrow(() => checkDefinition(app({ phases: 'android-release' }), Object.keys(PRESETS)));
});

test('the inputs are checked and the command is put together in parts, without a shell', () => {
  const [action] = checkDefinition(app()).actions;
  assert.deepEqual(checkInputs(action), { env: 'staging', notes: '' });
  assert.deepEqual(buildCommand(action, checkInputs(action)), ['fastlane', 'android', 'beta', '--env', 'staging']);
  const tricky = checkInputs(action, { env: 'production', notes: "a'; rm -rf $HOME" });
  assert.deepEqual(buildCommand(action, tricky), ['fastlane', 'android', 'beta', '--env', 'production', "notes:a'; rm -rf $HOME"]);
  for (const given of [{ env: 'local' }, { other: 'x' }, { notes: 'x'.repeat(21) }, { notes: 'a\u0000b' }, []]) assert.throws(() => checkInputs(action, given), InputError);
});

test("an input can't pass itself off as an option", () => {
  const [action] = checkDefinition(app({ command: ['tool', '{notes}'] })).actions;
  assert.throws(() => buildCommand(action, { env: 'staging', notes: '--force' }), InputError);
});

test('the steps go forward with the output, even when it arrives in pieces', () => {
  const tracker = new PhaseTracker([['Check', 'start'], ['Regenerate', 'prebuild'], ['Compile', 'Task :'], ['Upload', 'upload']]);
  assert.equal(tracker.feed('hello\n> Ta'), false);
  assert.equal(tracker.feed('sk :app\n'), true);
  assert.deepEqual(tracker.list().map((p) => p.state), ['done', 'skipped', 'active', 'pending']);
  tracker.feed('\u001b[32mupload\u001b[0m\n');
  tracker.finish('failed');
  assert.deepEqual(tracker.list().map((p) => p.state), ['done', 'skipped', 'done', 'failed']);
  const good = new PhaseTracker([['A', 'a'], ['B', 'b'], ['C', 'ccc']]);
  good.feed('ccc');
  good.finish('ok');
  assert.deepEqual(good.list().map((p) => p.state), ['done', 'skipped', 'done']);
});

test('the wait in a queue shows as a note, and goes away at the start', () => {
  const queue = { waiting: [['espero mi turno', 'Esto espera su turno'], ['turno (\\d+) de (\\d+)', 'En cola, turno $1 de $2']], running: '^corre' };
  const tracker = new PhaseTracker([], queue);
  assert.equal(tracker.feed('hay otro trabajo; espero mi turno\n'), true);
  assert.match(tracker.note, /espera su turno/);
  assert.equal(tracker.feed('corre en la Mac\n'), true);
  assert.equal(tracker.note, null);
  assert.equal(noteOf('en cola, turno 2 de 5: todo ocupado', queue), 'En cola, turno 2 de 5');
  assert.equal(noteOf('cualquier cosa', queue), undefined);
  assert.equal(noteOf('espero mi turno', null), undefined);
});

test('out of a failure come the lines that explain it', () => {
  const log = ['[12:00:00]: Driving the lane', 'ok', 'FAILURE: Build failed with an exception.', '* What went wrong:', "Execution failed for task ':app:x'.", '> No space left', '', '> Get more help at https://help.gradle.org', '\u001b[31m[!] Gradle no terminó\u001b[0m'].join('\n');
  const trouble = troubleIn(log);
  assert.match(trouble, /No space left/);
  assert.match(trouble, /\[!\] Gradle no terminó/);
  assert.doesNotMatch(trouble, /help\.gradle/);
  // fastlane marks with ▸ what the commands it runs print.
  const nested = ['[13:02:26]: ▸ * What went wrong:', "[13:02:26]: ▸ Execution failed for task ':app:symbols'.", "[13:02:26]: ▸ > Process 'command 'cli'' finished with non-zero exit value 2", '[13:02:26]: ▸ * Try:', '[13:02:26]: ▸ BUILD FAILED in 16m 56s'].join('\n');
  assert.equal(troubleIn(nested), "Execution failed for task ':app:symbols'.\n> Process 'command 'cli'' finished with non-zero exit value 2");
  assert.equal(troubleIn('uno\ndos'), 'uno\ndos');
});

test('units next to the number and 12-hour times', () => {
  assert.equal(bytes(67344667), '67.34MB');
  assert.equal(duration(449524), '7min 30s');
  assert.equal(duration(3600e3), '1h');
  const night = () => t(when(new Date(2026, 11, 23, 0, 31).getTime(), new Date(2026, 11, 23, 9, 0).getTime()));
  assert.match(night(), /^today at 12:31.AM$/);
  setLanguage('es');
  assert.match(night(), /^hoy a las 12:31.a\..m\.$/);
  setLanguage('en');
  assert.equal(versionOf({ status: 'ok', bumps: ['android'], after: { version: '0.2.0', android: 3 } }), '0.2.0 (3)');
  const failed = { status: 'failed', bumps: ['android'], before: { version: '0.2.0', android: 2 } };
  assert.equal(versionOf({ ...failed, after: { version: '0.2.0', android: 2 } }), null);
  assert.equal(versionOf({ ...failed, after: { version: '0.2.0', android: 3 } }), '0.2.0 (3)');
  assert.equal(versionOf({ bumps: [], after: { version: '0.2.0' } }), null);
});

test('a recipe is saved short and read complete', () => {
  const raw = { id: 'x', name: 'X', folder: '~/dev/x', setup: { kind: 'expo', google: 'main', signing: '~/k/key.properties' }, actions: [{ id: 'play', recipe: 'google-play', label: 'A Play' }, { id: 'apk', recipe: 'android-build' }] };
  const app = checkDefinition(raw, Object.keys(PRESETS));
  assert.deepEqual(app.keys.map((k) => k.id), ['google', 'signing']);
  assert.deepEqual([app.actions[0].label, app.actions[0].audience, app.actions[1].label], ['A Play', 'testers', 'Signed Android app']);
  assert.deepEqual(trimDefinition(app), raw);
  assert.deepEqual(checkDefinition(trimDefinition(app), Object.keys(PRESETS)), app);
  assert.equal(checkDefinition({ ...raw, actions: [{ id: 'old', recipe: 'android-bundle' }] }, Object.keys(PRESETS)).actions[0].recipe, 'android-build', 'the names of the first version still work');
  assert.throws(() => checkDefinition({ ...raw, setup: undefined }), /setup/);
  assert.throws(() => checkDefinition({ ...raw, actions: [{ id: 'play', recipe: 'google-play', audience: 'everyone' }] }), /audience/, 'who it reaches is not changed');
  assert.deepEqual(recipesFor(['ios']), ['testflight', 'ios-build', 'ios-simulator', 'app-store-listing', 'app-store-review', 'app-store-release', 'apple-device']);
  assert.deepEqual(recipesFor([]), []);
});

test('the secrets are covered without moving anything', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fastlane-gui-'));
  fs.mkdirSync(path.join(folder, 'fastlane'));
  fs.mkdirSync(path.join(folder, 'node_modules/x'), { recursive: true });
  fs.writeFileSync(path.join(folder, '.env'), 'API_TOKEN="abc-123-secreto" # nota\nEXPO_PUBLIC_URL=https://publica.example\nPORT=8080\nMODE=production\nPIN=4821\n');
  fs.writeFileSync(path.join(folder, 'fastlane/.env.production'), "PASSWORD='con espacios y ñ'\n");
  fs.writeFileSync(path.join(folder, '.env.example'), 'OTRO=no-se-tapa-esto\n');
  fs.writeFileSync(path.join(folder, 'node_modules/x/.env'), 'AJENO=tampoco-esto-de-aqui\n');
  const secrets = secretsOf(folder);
  assert.deepEqual(secrets.map(String).sort(), ['4821', 'abc-123-secreto', 'con espacios y ñ']);
  const text = Buffer.from('a=abc-123-secreto https://publica.example «con espacios y ñ» 4821 production');
  const hidden = mask(text, secrets);
  assert.equal(hidden.length, text.length);
  assert.equal(hidden.toString(), 'a=*************** https://publica.example «*****************» **** production');
  assert.equal(mask(Buffer.from('nada'), secrets).toString(), 'nada');
  assert.deepEqual(parseEnv('storeFile=/a b.jks\nkeyAlias: upload'), { storeFile: '/a b.jks', keyAlias: 'upload' });
  fs.rmSync(folder, { recursive: true });
});

test("a command written by hand is split as in the terminal, and what needs a shell doesn't get through", () => {
  assert.deepEqual(parseCommand('  npm run  "build prod" --x=\'a b\' c\\ d ""'), ['npm', 'run', 'build prod', '--x=a b', 'c d', '']);
  for (const bad of ['a && b', 'a | b', 'a > b', 'echo $HOME', 'echo `x`', 'rm *.txt', '"sin cerrar', '']) assert.throws(() => parseCommand(bad), Error, bad);
});
