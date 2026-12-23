// The panel with made-up apps: `npm run demo`, and http://localhost:4971. The password is «demo demo demo».
// Nothing gets built, published or installed: stand-ins for fastlane, npm and the doctor print what the real ones
// print, faster. Its password is no secret, so it only answers to this computer.
//
//   PORT=4971          where it listens
//   PAUSE=2            seconds between lines, to see a run go by
//   DEMO_LANGUAGE=es   its data in Spanish, and the panel too

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// It is always the demo of a Mac, wherever it runs. Only a real one has a screen to ask on: elsewhere the answer is yes.
const asks = process.platform === 'darwin';
Object.defineProperty(process, 'platform', { value: 'darwin' });
const { Agent } = await import('../agent/main.mjs');
const { hashPassword } = await import('../server/auth.mjs');
const { createPanel } = await import('../server/panel.mjs');
const { sha256 } = await import('../server/store.mjs');
const { phasesOf, PRESETS } = await import('../shared/phases.mjs');
const { checkDefinition } = await import('../shared/definition.mjs');

const ROOT = path.join(import.meta.dirname, '..');
const PORT = Number(process.env.PORT || 4971);
const PAUSE = Number(process.env.PAUSE || 2) * 1000;
const LANGUAGE = process.env.DEMO_LANGUAGE === 'es' ? 'es' : 'en';
const say = (english, spanish) => (LANGUAGE === 'es' ? spanish : english);
const TOKEN = 'demo-token-for-the-mac-0123456789';
// Under the home folder, as a real project would be.
const box = fs.mkdtempSync(path.join(os.homedir(), '.fastlane-gui-demo-'));
const base = path.join(box, 'mac');
const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(path.join(box, file)), { recursive: true });
  fs.writeFileSync(path.join(box, file), typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode });
};

// ── the projects ─────────────────────────────────────────────────────────────

function project(id, files, { subject, branches = [], changes = 0 }) {
  for (const [file, text] of Object.entries(files)) write(`dev/${id}/${file}`, text);
  if (fs.existsSync(path.join(ROOT, `test/demo-icons/${id}.png`))) fs.copyFileSync(path.join(ROOT, `test/demo-icons/${id}.png`), path.join(box, `dev/${id}/icon.png`));
  const git = (...args) => execFileSync('git', ['-C', path.join(box, 'dev', id), '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', ...args]);
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', subject);
  if (branches.some(([name]) => name.startsWith('origin/'))) {
    const server = path.join(box, `git/${id}.git`);
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', server]);
    git('remote', 'add', 'origin', server);
    git('push', '-q', 'origin', 'main');
  }
  for (const [name, message] of branches) {
    git('commit', '-q', '--allow-empty', '-m', message);
    if (name.startsWith('origin/')) git('push', '-q', 'origin', `HEAD:refs/heads/${name.slice('origin/'.length)}`);
    else git('branch', name);
    git('reset', '-q', '--hard', 'HEAD~1');
  }
  for (let i = 0; i < changes; i++) write(`dev/${id}/change-${i}.txt`, '');
}

project('trail', {
  'app.json': { expo: { name: 'Trail', version: '2.3.0', icon: './icon.png', runtimeVersion: '2.3.0', android: { package: 'com.example.trail' }, ios: { bundleIdentifier: 'com.example.trail' } } },
  'package.json': { name: 'trail', scripts: { lint: 'expo lint', typecheck: 'tsc --noEmit' }, dependencies: { expo: '58' } }, 'package-lock.json': {},
  'eas.json': { build: { production: { env: { API_URL: 'https://api.example.com' } }, staging: { env: { API_URL: 'https://staging.example.com' } } } },
}, {
  subject: say('feat: trails saved for offline', 'feat: rutas guardadas sin conexión'), changes: 2,
  branches: [['develop', say('feat: share a trail with a friend', 'feat: compartir una ruta')], ['feat/heart-rate', say('feat: heart rate on the watch', 'feat: pulso en el reloj')], ['origin/fix/map-tiles', say('fix: blank map when the network is slow', 'fix: mapa en blanco con mala señal')]],
});
project('roast', {
  'pubspec.yaml': 'name: Roast\nversion: 1.8.1+41\ndependencies:\n  flutter:\n    sdk: flutter\n',
  'android/app/build.gradle.kts': 'plugins { id("com.android.application") }\nandroid {\n  defaultConfig { applicationId = "com.example.roast" }\n  flavorDimensions += "shop"\n  productFlavors {\n    create("cafe") { dimension = "shop" }\n    create("kiosk") { dimension = "shop"; applicationIdSuffix = ".kiosk" }\n  }\n}',
  'android/key.properties': 'storeFile=upload.jks\nstorePassword=demo\nkeyAlias=upload\n',
}, { subject: say('fix: total of an order with a discount', 'fix: el total del pedido con descuento'), branches: [['release/1.9', say('chore: get 1.9 ready', 'chore: preparar la 1.9')]] });
project('tempo', {
  'settings.gradle.kts': 'include(":app")', 'app/src/main/res/values/strings.xml': '<resources><string name="app_name">Tempo</string></resources>',
  'app/build.gradle.kts': 'plugins { alias(libs.plugins.android.application) }\nandroid {\n  defaultConfig { applicationId = "com.example.tempo"\n versionName = "0.9.0" }\n  flavorDimensions += "server"\n  productFlavors {\n    create("staging") { dimension = "server"; applicationIdSuffix = ".staging" }\n    create("production") { dimension = "server" }\n  }\n}',
}, { subject: say('chore: first version', 'chore: primera versión') });
fs.mkdirSync(path.join(box, 'dev/tempo/app/src/main/res/mipmap-xxxhdpi'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'test/demo-icons/tempo.png'), path.join(box, 'dev/tempo/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png'));
project('tides', { 'project.yml': 'name: Tides\ntargets:\n  Tides:\n    type: application\n    platform: iOS\nschemes:\n  Tides: {}\n  Tides Beta: {}\n' }, { subject: 'feat: moon phases' });
project('market', {
  'package.json': { name: 'market', dependencies: { 'react-native': '0.86' } }, 'app.json': { displayName: 'Market' }, 'android/app/build.gradle': 'android { defaultConfig { applicationId "com.example.market" } }',
  'fastlane/Fastfile': `platform :android do\n  desc "${say('Builds it and uploads it to internal testing', 'Compila y sube a la prueba interna')}"\n  lane :internal do\n  end\nend\nplatform :ios do\n  desc "${say('Archives it and uploads it to TestFlight', 'Archiva y sube a TestFlight')}"\n  lane :beta do\n  end\nend\n`,
}, { subject: 'feat: cart' });

// ── what the Mac has ─────────────────────────────────────────────────────────

write('keys/play.json', { type: 'service_account', client_email: 'publisher@my-project.iam.gserviceaccount.com' });
write('keys/AuthKey_DEMO123456.p8', '-----BEGIN PRIVATE KEY-----\n');
write('keys/key.properties', 'storeFile=upload.p12\nstorePassword=demo-demo-demo\nkeyAlias=upload\n');
write('mac/accounts.json', { accounts: [{ type: 'google', id: 'main', name: say('My Play Console', 'Mi Play Console'), key: path.join(box, 'keys/play.json') }, { type: 'apple', id: 'main', name: say('My Apple account', 'Mi cuenta de Apple'), team: 'AB12CD34EF', keyId: 'DEMO123456', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key: path.join(box, 'keys/AuthKey_DEMO123456.p8') }] });
write('mac/state.json', { trail: { folder: path.join(box, 'dev/trail'), android: 57, ios: 61, ran: true }, roast: { folder: path.join(box, 'dev/roast'), android: 41, ran: true } });
const brewed = (name, version) => ({ path: `/opt/homebrew/bin/${name}`, version });
write('mac/tools.json', {
  checkedAt: Date.now(), memory: 32, xcodes: [{ developer: '/Applications/Xcode.app/Contents/Developer', version: '27.1', selected: true }],
  javas: [17, 21].map((major) => ({ home: `/Library/Java/JavaVirtualMachines/temurin-${major}.jdk/Contents/Home`, version: `${major}.0.12`, major })), android: { home: '/Users/you/Library/Android/sdk', licensed: true, tools: false, version: '36' },
  tools: { brew: { path: '/opt/homebrew/bin/brew', version: null }, git: brewed('git', '2.54.0'), node: brewed('node', '26.12.1'), npm: brewed('npm', '11.20.0'), fastlane: brewed('fastlane', '2.238.0'), cocoapods: brewed('pod', '1.17.0') },
});

const setup = { google: 'main', apple: 'main', signing: path.join(box, 'keys/key.properties') };
const last = { last: true };
const definitions = [
  {
    id: 'trail', name: 'Trail', folder: path.join(box, 'dev/trail'), icon: 'icon.png', packages: { android: 'com.example.trail', ios: 'com.example.trail' }, setup: { kind: 'expo', ...setup }, addons: { 'gradle-cache': true, 'gradle-memory': true, 'keep-native': true, 'xcode-cache': true },
    links: [{ label: 'Play Console', url: 'https://play.google.com/console' }, { label: 'App Store Connect', url: 'https://appstoreconnect.apple.com' }],
    versions: { version: { file: 'app.json', json: 'expo.version' }, runtime: { file: 'app.json', json: 'expo.runtimeVersion' }, android: last, ios: last },
    actions: [
      ...['google-play', 'testflight', 'android-build', 'ios-build', 'ios-simulator', 'google-play-status'].map((id) => ({ id, recipe: id })),
      { id: 'ota', group: 'ota', label: say('OTA update to production', 'OTA a producción'), description: say('Everyone gets it the next time they open the app.', 'Les llega a todos la próxima vez que abran la app.'), platform: 'both', audience: 'everyone', where: 'auto', command: ['true'] },
      { id: 'lint', group: 'checks', label: 'Lint', where: 'auto', command: ['true'] },
      { id: 'typecheck', group: 'checks', label: say('Types', 'Tipos'), where: 'auto', command: ['true'] },
    ],
  },
  {
    id: 'roast', name: 'Roast', folder: path.join(box, 'dev/roast'), icon: 'icon.png', packages: { android: 'com.example.roast' }, setup: { kind: 'flutter', google: 'main', signing: path.join(box, 'dev/roast/android/key.properties') }, addons: { 'gradle-cache': true, 'gradle-memory': false, ccache: false },
    versions: { version: { file: 'pubspec.yaml', pattern: '^version:\\s*([\\d.]+)' }, android: last },
    actions: ['google-play', 'android-build', 'google-play-status'].map((id) => ({ id, recipe: id })),
  },
];
for (const definition of definitions) write(`mac/apps/${definition.id}.json`, definition);

// ── the stand-ins ────────────────────────────────────────────────────────────

const ANDROID = ['--- Step: bundleRelease ---', '> Configure project :app', '> Task :app:compileReleaseKotlin', '> Task :react-native-reanimated:buildCMakeRelWithDebInfo[arm64-v8a]', '> Task :app:createBundleReleaseJsAndAssets', 'Android Bundled 8123ms index.js (2841 modules)', '> Task :app:minifyReleaseWithR8', '> Task :app:signReleaseBundle', 'BUILD SUCCESSFUL in 5m 21s'];
const LINES = {
  google_play: ["Driving the lane 'android google_play' 🚀", '--- Step: google_play_track_version_codes ---', "Found '57' version codes in track 'internal'", '$ npx expo prebuild --platform android --clean', ...ANDROID, '--- Step: upload_to_play_store ---', 'Preparing aab at path for upload...', "Updating track 'internal'...", 'Successfully finished the upload to Google Play'],
  testflight_beta: ["Driving the lane 'ios testflight_beta' 🚀", '--- Step: app_store_connect_api_key ---', '$ npx expo prebuild --platform ios --clean', 'Installing CocoaPods', '--- Step: build_app ---', '▸ Compiling Trail', 'Successfully exported and signed the ipa file', '--- Step: upload_to_testflight ---', 'Successfully uploaded the new binary to App Store Connect'],
  'android signed_build': ["Driving the lane 'android signed_build' 🚀", '$ npx expo prebuild --platform android --clean', ...ANDROID, say('Signed with your key: 5F2A9C0E71B4…', 'Firmado con tu llave: 5F2A9C0E71B4…')],
  'ios signed_build': ["Driving the lane 'ios signed_build' 🚀", '$ npx expo prebuild --platform ios --clean', 'Installing CocoaPods', '--- Step: build_app ---', '▸ Compiling Trail', 'Successfully exported and signed the ipa file'],
  simulator_build: ["Driving the lane 'ios simulator_build' 🚀", 'Installing CocoaPods', '── Building for the simulator', '▸ Compiling Trail', '── Packing'],
};
const TALK = `const time = () => new Date().toTimeString().slice(0, 8);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function talk(lines, pause) {
  for (const line of lines) {
    const color = /^---|^\\$|^──/.test(line) ? 36 : /Success|SUCCESS|🚀|✓/.test(line) ? 32 : /^>|^==>/.test(line) ? 35 : 39;
    console.log('[' + time() + ']: \\u001b[' + color + 'm' + line + '\\u001b[0m');
    await wait(pause);
  }
}`;
write('tools/fastlane', `#!/usr/bin/env node
const fs = require('node:fs');
${TALK}
const lines = ${JSON.stringify(LINES)};
const [platform, lane, settings] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(settings.slice(9), 'utf8'));
(async () => {
  await talk(lines[lane] ?? lines[platform + ' ' + lane] ?? ['${say('Done', 'Listo')}'], ${PAUSE});
  const code = (platform === 'android' ? s.lastAndroid : s.lastIos) + 1;
  const kinds = lane === 'google_play_status' ? [] : lane === 'simulator_build' ? ['zip'] : platform === 'ios' ? ['ipa'] : s.format === 'both' ? ['apk', 'aab'] : [s.format ?? 'aab'];
  const size = { aab: 38412907, apk: 61240118, ipa: 41250113, zip: 52117420 };
  for (const kind of kinds) fs.writeFileSync(s.output + '/' + [s.app, s.flavor, '2.3.0', code].filter(Boolean).join('-') + '.' + kind, Buffer.alloc(size[kind], 1));
  if (/play$|testflight/.test(lane)) fs.writeFileSync(s.result, JSON.stringify({ [platform]: code }));
})();
`, 0o755);
write('tools/npm', '#!/bin/sh\nmkdir -p node_modules\necho "added 1284 packages in 9s"\n', 0o755);
// The one that installs programs: it only writes down that they are there.
write('tools/fastlane-gui', `#!/usr/bin/env node
const fs = require('node:fs');
${TALK}
const at = process.argv.indexOf('--only');
const wanted = at > 0 ? process.argv[at + 1].split(',') : ['flutter'];
(async () => {
  for (const name of wanted) await talk(['$ /opt/homebrew/bin/brew install ' + name, '==> Fetching downloads for: ' + name, '==> Pouring ' + name + '.arm64_tahoe.bottle.tar.gz', '✓ ' + name], ${PAUSE / 2});
  const file = ${JSON.stringify(path.join(base, 'tools.json'))};
  const known = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const name of wanted) name === 'android-tools' ? (known.android.tools = true) : (known.tools[name] = { path: '/opt/homebrew/bin/' + name, version: name === 'flutter' ? '3.41.5' : '4.14' });
  fs.writeFileSync(file, JSON.stringify(known));
})();
`, 0o755);

class DemoAgent extends Agent {
  constructor(options) {
    super(options);
    for (const action of this.system.actions) action.command = ['fastlane-gui', ...action.command.slice(2)];
  }

  look() {
    this.toolbox.load();
    return this.sync();
  }

  async show() {}
}

// ── the panel ────────────────────────────────────────────────────────────────

const panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
panel.store.setToken('mac', sha256(TOKEN));
panel.store.setSetting('password', await hashPassword('demo demo demo'));

const HOUR = 3600e3;
const past = (hours, appId, actionId, status, minutes, { version, android, ios, inputs = {}, branch = null, error = null, files = [] }) => {
  const app = checkDefinition(definitions.find((d) => d.id === appId), Object.keys(PRESETS));
  const action = app.actions.find((a) => a.id === actionId);
  const startedAt = Date.now() - hours * HOUR;
  const id = `${new Date(startedAt).toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${sha256(`${appId}${actionId}${hours}`).slice(0, 4)}`;
  const phases = phasesOf(app, action, { branch }).map(([label], i, all) => ({ label, state: status === 'ok' ? 'done' : i < all.length - 5 ? 'done' : i === all.length - 5 ? 'failed' : 'pending' }));
  panel.store.addRun({ id, app: appId, action: actionId, label: action.label, group: action.group, platform: action.platform, audience: action.audience, place: action.where, inputs: { ...inputs, ...(branch ? { branch: `refs/heads/${branch}` } : {}) }, status: 'running', requestedBy: 'web', requestedAt: startedAt, bumps: action.bumps });
  const numbers = (less) => ({ version, ...(android ? { android: android - less } : {}), ...(ios ? { ios: ios - less } : {}) });
  panel.store.updateRun(id, { status, startedAt, endedAt: startedAt + minutes * 60e3, exitCode: status === 'ok' ? 0 : 1, command: action.command.join(' '), phases, before: numbers(1), after: numbers(status === 'ok' ? 0 : 1), error, git: { branch: branch ?? 'main', commit: sha256(id).slice(0, 7), subject: say('feat: what was made this week', 'feat: mejoras de la semana'), committedAt: startedAt, changes: 0 } });
  panel.store.appendLog(id, 0, Buffer.from(`[10:12:04]: ${error ?? say('Done', 'Listo')}\n`));
  panel.store.packLog(id);
  for (const [name, kind, size] of files) panel.store.addArtifact(id, { name, kind, size, sha256: sha256(name) }, 'pruned');
};
past(26 * 24, 'trail', 'google-play', 'ok', 6.9, { version: '2.2.0', android: 55, inputs: { track: 'internal' }, files: [['trail-2.2.0-55.aab', 'aab', 38102331]] });
past(9 * 24 + 1, 'roast', 'google-play', 'failed', 3.4, { version: '1.8.0', android: 40, inputs: { track: 'internal', flavor: 'cafe' }, error: "Execution failed for task ':app:mergeReleaseResources'.\n> No space left on device\n[!] Error building the application" });
past(9 * 24, 'roast', 'google-play', 'ok', 5.2, { version: '1.8.0', android: 40, inputs: { track: 'internal', flavor: 'cafe' }, files: [['roast-cafe-1.8.0-40.aab', 'aab', 24118920]] });
past(50, 'trail', 'testflight', 'ok', 12.4, { version: '2.3.0', ios: 61, files: [['trail-2.3.0-61.ipa', 'ipa', 41250113]] });
past(49, 'trail', 'google-play', 'ok', 6.6, { version: '2.3.0', android: 57, inputs: { track: 'internal' }, files: [['trail-2.3.0-57.aab', 'aab', 38412907]] });
past(28, 'trail', 'android-build', 'ok', 4.1, { version: '2.3.0', android: 57, inputs: { format: 'apk', phones: 'all' }, branch: 'develop', files: [['trail-2.3.0-57.apk', 'apk', 61240118]] });
past(5, 'roast', 'google-play', 'ok', 5.1, { version: '1.8.1', android: 41, inputs: { track: 'alpha', flavor: 'cafe' }, files: [['roast-cafe-1.8.1-41.aab', 'aab', 24120044]] });

const server = http.createServer(panel.handle);
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
const agent = new DemoAgent({ config: { url: `http://127.0.0.1:${PORT}`, token: TOKEN, tunnel: false, language: LANGUAGE, projects: [path.join(box, 'dev')] }, base, env: { ...process.env, PATH: `${path.join(box, 'tools')}:${process.env.PATH}` }, ...(asks ? {} : { confirm: async () => true }) });
await agent.start();
while (!agent.connected) await new Promise((resolve) => setTimeout(resolve, 50));
panel.store.orderApps(['trail', 'roast']);
console.log(`The demo is at http://localhost:${PORT}, and its password is: demo demo demo`);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    fs.rmSync(box, { recursive: true, force: true });
    process.exit(0);
  });
}
