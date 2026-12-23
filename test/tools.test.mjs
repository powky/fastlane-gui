// The programs of a machine: which ones a project needs, where they are, and installing the ones that are missing.

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { installSteps, javaFor, javaRange, needsOf, Toolbox } from '../agent/tools.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const MAC = process.platform === 'darwin';
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-tools-')));
after(() => fs.rmSync(box, { recursive: true, force: true }));

const write = (file, text, mode) => {
  const target = path.join(box, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text, { mode });
  return target;
};
const program = (file, says) => write(file, `#!/bin/sh\necho "${says}"\n`, 0o755);
const java = (name, version) => {
  write(`${name}/release`, `JAVA_VERSION="${version}"\n`);
  program(`${name}/bin/javac`, 'javac');
  return path.join(box, name);
};

test('each Gradle takes a range of Java', () => {
  assert.deepEqual(javaRange({ gradle: '8.0' }), { min: 17, max: 19 });
  assert.deepEqual(javaRange({ gradle: '8.5' }), { min: 17, max: 21 });
  assert.deepEqual(javaRange({ gradle: '9.1.0' }), { min: 17, max: 25 });
  assert.deepEqual(javaRange({ gradle: '7.6.1' }), { min: 11, max: 19 });
  assert.deepEqual(javaRange({ gradle: '6.9' }), { min: 8, max: 15 });
  assert.equal(javaRange(null).min, 17);
});

test('a project builds with the Java it asks for, with yours when it works, or with the closest', () => {
  const javas = [11, 17, 21, 26].map((major) => ({ major, home: `/java/${major}` }));
  const pick = (project, env = {}) => javaFor(project, javas, env)?.major;
  assert.equal(pick({ android: { gradle: '8.0' } }), 17);
  assert.equal(pick({ android: { gradle: '8.0' } }, { JAVA_HOME: '/java/21' }), 17, 'the one of the terminal is too new for it');
  assert.equal(pick({ android: { gradle: '9.1.0' } }, { JAVA_HOME: '/java/21' }), 21);
  assert.equal(pick({ android: { gradle: '9.1.0', java: 21 } }), 21);
  assert.equal(pick({ android: { gradle: '9.1.0' }, pins: { java: '11.0.2' } }), 11);
  assert.equal(pick({ android: { gradle: '6.9' } }), 11);
});

test('what each kind of project needs', () => {
  const names = (project) => Object.keys(needsOf({ android: null, ios: null, js: null, ...project })).sort();
  assert.deepEqual(names({ kind: 'expo', platforms: ['android'], js: { manager: 'pnpm' } }), ['android-sdk', 'fastlane', 'java', 'node', 'pnpm']);
  assert.deepEqual(names({ kind: 'flutter', platforms: ['android'] }), ['android-sdk', 'android-tools', 'fastlane', 'flutter', 'java']);
  assert.deepEqual(names({ kind: 'android', platforms: ['android'], bundled: true }), ['android-sdk', 'bundler', 'java']);
  if (MAC) assert.deepEqual(names({ kind: 'xcode', platforms: ['ios'], ios: { pods: true, generator: 'xcodegen' } }), ['cocoapods', 'fastlane', 'xcode', 'xcodegen']);
  assert.deepEqual(needsOf({ kind: 'expo', platforms: ['android'], js: { manager: 'npm' }, pins: { node: '22' }, android: { gradle: '8.5' } }).java, { min: 17, max: 21 });
});

test('it finds the programs, remembers them, and every run starts with them', async () => {
  program('bin/fastlane', 'fastlane 2.238.0');
  program('bin/node', 'v24.9.0');
  program('bin/ccache', 'ccache version 4.14');
  const home = java('jdk-17', '17.0.14');
  write('sdk/platforms/android-36/x', '');
  write('sdk/platforms/android-9/x', '');
  write('sdk/licenses/android-sdk-license', 'x');
  const env = { PATH: path.join(box, 'bin'), JAVA_HOME: home, ANDROID_HOME: path.join(box, 'sdk') };
  const file = path.join(box, 'tools.json');
  const tools = new Toolbox(file, env);
  await tools.look();
  assert.deepEqual(tools.check('fastlane'), { ok: true, version: '2.238.0', path: path.join(box, 'bin/fastlane') });
  assert.equal(tools.check('java', { min: 17, max: 17 }).path, home);
  assert.match(tools.check('java', { min: 5, max: 6 }).problem, /between 5 and 6/);
  assert.deepEqual([tools.check('android-sdk').version, tools.check('android-sdk').ok], ['36', true]);
  assert.equal(tools.check('android-tools').ok, false);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  const again = new Toolbox(file, { PATH: '/usr/bin:/bin' });
  const found = again.environment({ platforms: ['android'], android: { gradle: '8.5' } });
  assert.deepEqual([found.JAVA_HOME, found.ANDROID_HOME, found.ANDROID_SDK_ROOT], [home, env.ANDROID_HOME, env.ANDROID_HOME]);
  assert.equal(found.PATH.split(':')[0], path.join(home, 'bin'), 'the Java of the project goes first');
  assert.ok(found.PATH.split(':').includes(path.join(box, 'bin')), 'and what the PATH of the terminal did not have, at the end');
});

test('installing: what goes to Homebrew, and the licenses only when a person accepted them', () => {
  const known = { tools: { brew: { path: '/brew/bin/brew' } }, android: null };
  assert.deepEqual(installSteps('ccache', { known }), [{ argv: ['/brew/bin/brew', 'install', 'ccache'] }]);
  assert.deepEqual(installSteps('java', { known, needs: { min: 17, max: 25 } })[0].argv.at(-1), 'openjdk@17');
  assert.deepEqual(installSteps('java', { known, needs: { wanted: '21.0.2' } })[0].argv.at(-1), 'openjdk@21');
  assert.equal(installSteps('xcode', { known }), null);
  assert.equal(installSteps('ccache', { known: { tools: {} } }), null, 'without Homebrew there is no way');
  if (!MAC) return assert.equal(installSteps('android-sdk', { known, accept: true }), null, 'on Linux Homebrew does not have it');
  const licenses = (accept) => installSteps('android-sdk', { known, accept }).find((step) => step.licenses).input;
  assert.equal(licenses(false), null);
  assert.match(licenses(true), /^y\n/);
});

test('the doctor says what is missing, installs it, and knows where it is from then on', async () => {
  const home = path.join(box, 'home');
  write('home/dev/app/pubspec.yaml', 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n');
  write('home/dev/app/android/app/build.gradle', 'android { defaultConfig { applicationId "com.example.app" } }');
  write('home/.gui/config.json', JSON.stringify({ token: 'x'.repeat(40), tunnel: false, projects: [path.join(home, 'dev')], language: 'en' }));
  // A stand-in for Homebrew that installs programs that only say their version.
  write('brew/brew', `#!/bin/sh\necho "brew $@" >> "${box}/brew.log"\nfor one in "$@"; do\n  case "$one" in tuist|carthage) printf '#!/bin/sh\\necho 9.9.9\\n' > "${box}/brew/$one"; chmod +x "${box}/brew/$one";; esac\ndone\n`, 0o755);
  const cli = (...args) =>
    new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, 'bin/fastlane-gui'), 'doctor', ...args], { env: { HOME: home, FASTLANE_GUI_HOME: path.join(home, '.gui'), PATH: `${path.join(box, 'brew')}:/usr/bin:/bin`, NO_COLOR: '1' } }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout, err: stderr })));

  const before = JSON.parse((await cli('--json')).out);
  assert.equal(before.ok, false);
  assert.deepEqual(before.tools.find((tool) => tool.id === 'flutter').apps, ['app'], 'an empty panel goes by the projects of the machine');
  // This machine may have some of them for real.
  for (const tool of before.tools) assert.equal(tool.missing, !tool.ok && tool.id !== 'android-tools', `${tool.id}: what is only handy is not missing`);

  const missing = await cli('--only', 'tuist');
  assert.equal(missing.code, 1);
  assert.match(missing.out, /✗ Tuist {2}is missing/);
  assert.equal((await cli('--fix', '--only', 'tuist')).code, 2, 'without a person it does not install unless told to');
  assert.equal(fs.existsSync(path.join(box, 'brew.log')), false);

  const fixed = await cli('--fix', '--yes', '--only', 'tuist');
  assert.equal(fixed.code, 0, fixed.out + fixed.err);
  assert.match(fs.readFileSync(path.join(box, 'brew.log'), 'utf8'), /^brew install tuist\n$/);
  assert.match(fixed.out, /✓ Tuist 9\.9\.9/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.gui/tools.json'), 'utf8')).tools.tuist.version, '9.9.9');

  const licenses = await cli('--fix', '--yes', '--only', 'android-sdk');
  assert.equal(licenses.code, 1);
  assert.match(licenses.out, MAC ? /A person has to accept the licenses/ : /It has to be installed by hand\. https:\/\/developer\.android\.com/, 'nobody accepts them for you');
  assert.equal((await cli('--only', 'nope')).code, 2);
  assert.equal((await cli('--nope')).code, 2);
});
