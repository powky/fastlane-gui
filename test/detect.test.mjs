// What the agent finds out of a project only by reading its files.

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { easProfiles, projectIn, scan } from '../agent/detect.mjs';
import { branchesFromFiles, branchesOf, fetchBranches, fileAt, hasServer, headOf, repositoryOf } from '../agent/git.mjs';
import { raiseVersion, readVersion } from '../agent/versions.mjs';

const box = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-detect-'));
after(() => fs.rmSync(box, { recursive: true, force: true }));

/** A project made of { path: text }. Returns its folder. */
function make(name, files) {
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(box, name, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof text === 'string' ? text : JSON.stringify(text, null, 2));
  }
  return path.join(box, name);
}
const scheme = (app) => `<Scheme><BuildAction><BuildableReference BuildableName = "${app}"/></BuildAction><TestAction><BuildableReference BuildableName = "Tests.xctest"/></TestAction></Scheme>`;
const target = (name, type = 'application') => `\t\tAAA /* ${name} */ = {\n\t\t\tisa = PBXNativeTarget;\n\t\t\tname = ${name};\n\t\t\tproductType = "com.apple.product-type.${type}";\n\t\t};\n`;
const configurations = (...names) => `/* Begin XCBuildConfiguration section */\n${names.map((name) => `\t\tB = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tname = ${name};\n\t\t};\n`).join('')}/* End XCBuildConfiguration section */\n`;

test('Expo: profiles of eas.json with what they inherit, and the package manager of the monorepo', async () => {
  make('mono', { 'pnpm-lock.yaml': '', 'package.json': { packageManager: 'pnpm@10.0.0' }, '.git/HEAD': 'ref: refs/heads/main' });
  const folder = make('mono/apps/mobile', {
    'app.json': { expo: { name: 'Trail', version: '2.3.0', icon: './icon.png', runtimeVersion: '2.3.0', android: { package: 'com.example.trail', versionCode: 12 }, ios: { bundleIdentifier: 'com.example.trail.ios', buildNumber: '9' } } },
    'package.json': { name: 'trail', dependencies: { expo: '58' }, scripts: { 'build:android': 'x' } },
    'eas.json': { build: { base: { env: { API: 'https://api.example.com' } }, staging: { extends: 'base', env: { APP_ENV: 'staging' } }, bare: {}, loop: { extends: 'loop', env: { A: '1' } } } },
    'icon.png': 'png', '.nvmrc': 'v22.4.0\n',
  });
  const project = await projectIn(folder);
  assert.deepEqual([project.kind, project.name, project.icon, project.platforms], ['expo', 'Trail', 'icon.png', ['android', 'ios']]);
  assert.deepEqual(project.packages, { android: 'com.example.trail', ios: 'com.example.trail.ios' });
  assert.deepEqual(project.js, { manager: 'pnpm', root: path.join(box, 'mono'), lock: 'pnpm-lock.yaml', modern: false });
  assert.deepEqual(project.pins, { node: '22.4.0' });
  assert.deepEqual(project.options.profiles, ['base', 'staging', 'loop']);
  assert.deepEqual((await easProfiles(folder)).staging, { API: 'https://api.example.com', APP_ENV: 'staging' });
  assert.deepEqual(project.tasks[0].command, ['pnpm', 'run', 'build:android']);
  assert.equal(readVersion(folder, project.versions.ios), 9);
});

test('React Native: flavors in two dimensions, build types and shared schemes', async () => {
  const folder = make('bare', {
    'package.json': { name: 'bare', dependencies: { 'react-native': '0.86' } }, 'app.json': { displayName: 'Bare' }, 'yarn.lock': '',
    'android/settings.gradle': "include ':app'\n",
    'android/gradle/wrapper/gradle-wrapper.properties': 'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.1.0-bin.zip\n',
    'android/app/build.gradle': `apply plugin: "com.android.application"
android {
  defaultConfig { applicationId "com.example.bare"; versionName "3.1.4" }
  buildTypes { debug { signingConfig signingConfigs.debug } release { minifyEnabled true } beta { initWith release } }
  flavorDimensions "server", "store"
  productFlavors {
    // old { dimension "server" }
    staging { dimension "server"; applicationIdSuffix ".staging" }
    production { dimension "server" }
    play { dimension "store" }
    huawei { dimension "store"; applicationIdSuffix ".hw" }
  }
}`,
    'ios/Podfile': '', 'ios/Bare.xcworkspace/contents.xcworkspacedata': '',
    'ios/Bare.xcodeproj/project.pbxproj': `${target('Bare')}${configurations('Debug', 'Release', 'Staging')}PRODUCT_BUNDLE_IDENTIFIER = com.example.bare.tests;\nPRODUCT_BUNDLE_IDENTIFIER = com.example.bare;\nMARKETING_VERSION = 3.1.4;\n`,
    'ios/Bare.xcodeproj/xcshareddata/xcschemes/Bare.xcscheme': scheme('Bare.app'), 'ios/Bare.xcodeproj/xcshareddata/xcschemes/Bare Staging.xcscheme': scheme('Bare.app'), 'ios/Bare.xcodeproj/xcshareddata/xcschemes/Lib.xcscheme': scheme('libLib.a'),
  });
  const project = await projectIn(folder);
  assert.deepEqual([project.kind, project.name, project.js.manager], ['react-native', 'Bare', 'yarn']);
  assert.deepEqual(project.android.flavors, [
    { name: 'stagingPlay', id: 'com.example.bare.staging' }, { name: 'stagingHuawei', id: 'com.example.bare.staging.hw' },
    { name: 'productionPlay', id: 'com.example.bare' }, { name: 'productionHuawei', id: 'com.example.bare.hw' },
  ]);
  assert.deepEqual(project.options.buildTypes, ['release', 'beta']);
  assert.deepEqual(project.options.schemes, ['Bare', 'Bare Staging']);
  assert.deepEqual(project.options.configurations, ['Release', 'Staging']);
  assert.deepEqual([project.android.gradle, project.ios.pods, project.packages.ios], ['9.1.0', true, 'com.example.bare']);
  assert.equal(readVersion(folder, project.versions.version), '3.1.4');
});

test('Flutter: flavors in Kotlin, and its signing file', async () => {
  const folder = make('flutter', {
    'pubspec.yaml': 'name: orchard\nversion: 1.8.1+41\ndependencies:\n  flutter:\n    sdk: flutter\n', 'android/key.properties': 'storeFile=x\n', '.fvmrc': { flutter: '3.41.5' },
    'android/app/build.gradle.kts': 'plugins { id("com.android.application") }\nandroid {\n  defaultConfig { applicationId = "com.example.orchard" }\n  flavorDimensions += "env"\n  productFlavors {\n    create("dev") { dimension = "env"; applicationIdSuffix = ".dev" }\n    create("prod") { dimension = "env" }\n  }\n}',
  });
  const project = await projectIn(folder);
  assert.deepEqual([project.kind, project.name, project.platforms, project.js], ['flutter', 'orchard', ['android'], null]);
  assert.deepEqual(project.options.flavors, ['dev', 'prod']);
  assert.deepEqual(project.pins, { flutter: '3.41.5' });
  assert.equal(project.setup.signing, path.join(folder, 'android/key.properties'));
  assert.deepEqual(['version', 'android'].map((name) => readVersion(folder, project.versions[name])), ['1.8.1', 41]);
});

test('Kotlin: the module that is an app, whatever it is called', async () => {
  const folder = make('kotlin', {
    'settings.gradle.kts': 'include(":core:data", ":phone")\ninclude(":benchmark")\n', 'core/data/build.gradle.kts': 'plugins { alias(libs.plugins.android.library) }',
    'phone/build.gradle.kts': 'plugins { alias(libs.plugins.android.application) }\nkotlin { jvmToolchain(21) }\nandroid { defaultConfig { applicationId = "com.example.notes"\n versionName = "5.0" } }',
    'phone/src/main/res/values/strings.xml': '<resources><string name="app_name">Notes</string></resources>', 'phone/src/main/res/mipmap-xxhdpi/ic_launcher.webp': 'x',
  });
  const project = await projectIn(folder);
  assert.deepEqual([project.kind, project.name, project.android.root, project.android.module, project.android.java], ['android', 'Notes', '.', 'phone', 21]);
  assert.equal(project.icon, 'phone/src/main/res/mipmap-xxhdpi/ic_launcher.webp');
  assert.equal(await projectIn(make('library', { 'settings.gradle': "include ':lib'", 'lib/build.gradle': "apply plugin: 'com.android.library'" })), null, 'a library is not an app');
});

test('Swift: its targets without shared schemes, and a project that XcodeGen or Tuist make', async () => {
  const plain = await projectIn(make('swift', { 'Weather.xcodeproj/project.pbxproj': `${target('Weather')}${target('WeatherTests', 'bundle.unit-test')}SDKROOT = iphoneos;\nCURRENT_PROJECT_VERSION = 14;\n` }));
  assert.deepEqual([plain.kind, plain.name, plain.options.schemes], ['xcode', 'Weather', ['Weather']]);
  assert.equal(readVersion(path.join(box, 'swift'), plain.versions.ios), 14);
  const generated = await projectIn(make('xcodegen', { 'project.yml': 'name: Tides\ntargets:\n  Tides:\n    type: application\n    platform: iOS\n  TidesKit:\n    type: framework\nschemes:\n  Tides Beta:\n    build: {}\n' }));
  assert.deepEqual([generated.ios.generator, generated.name, generated.options.schemes], ['xcodegen', 'Tides', ['Tides Beta']]);
  assert.equal((await projectIn(make('tuist', { 'Project.swift': 'import ProjectDescription' }))).ios.generator, 'tuist');
  assert.equal(await projectIn(make('mac', { 'Mac.xcodeproj/project.pbxproj': `${target('Mac')}SDKROOT = macosx;\n` })), null, 'a Mac app has nothing here');
});

test('Kotlin Multiplatform, Capacitor, and both native apps in one repository', async () => {
  const kmp = await projectIn(make('kmp', {
    'settings.gradle.kts': 'include(":composeApp")\ninclude(":shared")', 'composeApp/build.gradle.kts': 'plugins { alias(libs.plugins.androidApplication) }\nandroid { defaultConfig { applicationId = "com.example.kmp" } }',
    'iosApp/iosApp.xcodeproj/project.pbxproj': `${target('iosApp')}SDKROOT = iphoneos;\n`,
  }));
  assert.deepEqual([kmp.kind, kmp.platforms, kmp.android.module, kmp.ios.root], ['multiplatform', ['android', 'ios'], 'composeApp', 'iosApp']);
  const web = await projectIn(make('capacitor', {
    'package.json': { name: 'web', dependencies: { '@capacitor/core': '8' } }, 'capacitor.config.ts': "const config = { appId: 'com.example.web', appName: 'Web' };", 'android/app/build.gradle': 'android { defaultConfig { applicationId "com.example.web" } }',
  }));
  assert.deepEqual([web.kind, web.name, web.packages.android, web.packages.ios], ['capacitor', 'Web', 'com.example.web', 'com.example.web']);
  const both = await projectIn(make('both', { 'android/settings.gradle': "include ':app'", 'android/app/build.gradle': "apply plugin: 'com.android.application'\nandroid { defaultConfig { applicationId 'com.example.both' } }", 'ios/Both.xcodeproj/project.pbxproj': `${target('Both')}SDKROOT = iphoneos;\n` }));
  assert.deepEqual([both.kind, both.platforms], ['native', ['android', 'ios']]);
  assert.equal(await projectIn(make('nothing', { 'readme.md': '' })), null);
});

test('the search goes over the projects, and leaves out copies of git and what is inside of one', async () => {
  const roots = path.join(box, 'roots');
  make('roots/one', { 'pubspec.yaml': 'name: one\ndependencies:\n  flutter:\n    sdk: flutter\n', 'node_modules/x/pubspec.yaml': 'name: x\n  flutter:\n' });
  make('roots/group/two', { 'package.json': { name: 'two', dependencies: { expo: '1' } } });
  make('roots/copy', { '.git': 'gitdir: /elsewhere', 'package.json': { name: 'copy', dependencies: { expo: '1' } } });
  const found = await scan([roots], new Map([[path.join(roots, 'one'), 'mine']]));
  assert.deepEqual(found.map((project) => [project.name, project.added]), [['one', 'mine'], ['two', null]]);
});

test('the branches come from the files of git, and with git, with their last commit', async () => {
  const folder = make('repo/app', { 'app.json': '{"expo":{"android":{"versionCode":7}}}' });
  const top = path.join(box, 'repo');
  const git = (...args) => execFileSync('git', ['-C', top, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  git('checkout', '-q', '-b', 'feat/login');
  fs.writeFileSync(path.join(folder, 'app.json'), '{"expo":{"android":{"versionCode":9}}}');
  git('commit', '-qam', 'feat: login');
  git('checkout', '-q', 'main');
  // The one of the server that says the same as the one here is not shown twice.
  git('update-ref', 'refs/remotes/origin/main', 'main');
  git('update-ref', 'refs/remotes/origin/other', 'feat/login');
  const names = (list) => list.map((one) => one.label).sort();
  const read = branchesFromFiles(folder);
  assert.deepEqual(names(read), ['feat/login', 'main', 'origin/other']);
  assert.equal(read.find((one) => one.label === 'main').subject, null);
  const asked = await branchesOf(folder, { server: true });
  assert.deepEqual(names(asked), names(read));
  assert.deepEqual(names(await branchesOf(folder)), ['feat/login', 'main'], 'without a yes from this Mac, only its own');
  assert.equal(asked.find((one) => one.label === 'main').also, 'origin/main');
  assert.equal(asked.find((one) => one.label === 'feat/login').subject, 'feat: login');
  assert.deepEqual(names(await branchesOf(path.join(box, 'swift'))), [], 'without a repository there are none');
  assert.equal(repositoryOf(folder).top, top);
  assert.equal(JSON.parse(await fileAt(folder, 'refs/heads/feat/login', 'app.json')).expo.android.versionCode, 9);
  assert.equal((await headOf(folder, 'refs/heads/feat/login')).subject, 'feat: login');
  git('pack-refs', '--all');
  assert.deepEqual(names(branchesFromFiles(folder)), names(read), 'also when git packs them');
  assert.equal(await hasServer(folder), false);
  git('remote', 'add', 'origin', '/nowhere/app.git');
  assert.equal(await hasServer(folder), true);
  await assert.rejects(fetchBranches(folder), { message: "'/nowhere/app.git' does not appear to be a git repository" }, 'and not the advice that git always gives last');
});

test('a number is raised without touching the rest of the file', () => {
  const folder = make('numbers', { 'app.json': '{\n    "expo": { "ios": {"buildNumber": "9"}, "android": {"versionCode":9 } }\n}\n', 'pubspec.yaml': 'name: x\nversion: 1.2.0+9 # nine\n', 'p.pbxproj': 'CURRENT_PROJECT_VERSION = 9;\nx\nCURRENT_PROJECT_VERSION = 9;\n', 'two.json': '{"a":{"n":1},"b":{"n":1}}' });
  const text = (file) => fs.readFileSync(path.join(folder, file), 'utf8');
  assert.equal(raiseVersion(folder, { file: 'app.json', json: 'expo.android.versionCode' }, 12), true);
  assert.equal(raiseVersion(folder, { file: 'app.json', json: 'expo.ios.buildNumber' }, 12), true);
  assert.equal(text('app.json'), '{\n    "expo": { "ios": {"buildNumber": "12"}, "android": {"versionCode":12 } }\n}\n');
  assert.equal(raiseVersion(folder, { file: 'pubspec.yaml', pattern: '^version:\\s*[\\d.]+\\+(\\d+)' }, 12), true);
  assert.equal(text('pubspec.yaml'), 'name: x\nversion: 1.2.0+12 # nine\n');
  assert.equal(raiseVersion(folder, { file: 'p.pbxproj', pattern: 'CURRENT_PROJECT_VERSION = (\\d+);' }, 12), true);
  assert.equal(text('p.pbxproj').match(/= 12;/g).length, 2);
  assert.equal(raiseVersion(folder, { file: 'app.json', json: 'expo.android.versionCode' }, 3), false, 'never down');
  assert.equal(raiseVersion(folder, { file: 'two.json', json: 'a.n' }, 5), false, 'nor when it can be two places');
});
