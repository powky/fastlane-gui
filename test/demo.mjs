// The panel with made-up apps: `npm run demo`, and http://localhost:4971. The password is «demo demo demo».
// Nothing gets built or published: a stand-in for fastlane prints what the real one prints, faster. Its password is
// no secret, so it only answers to this computer, and a command written by hand gets asked on the screen as always.
//
//   PORT=4971     where it listens
//   PAUSE=2       seconds between lines, to see a run go by

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { Agent } from '../agent/main.mjs';
import { hashPassword } from '../server/auth.mjs';
import { createPanel } from '../server/panel.mjs';
import { sha256 } from '../server/store.mjs';
import { phasesOf, PRESETS } from '../shared/phases.mjs';
import { checkDefinition } from '../shared/definition.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const PORT = Number(process.env.PORT || 4971);
const TOKEN = 'demo-token-for-the-mac-0123456789';
// Under the home folder, as a real project would be.
const box = fs.mkdtempSync(path.join(os.homedir(), '.fastlane-gui-demo-'));
const base = path.join(box, 'mac');
const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(path.join(box, file)), { recursive: true });
  fs.writeFileSync(path.join(box, file), text, { mode });
};

// ── the projects ─────────────────────────────────────────────────────────────

function project(id, files, { branch = 'main', subject, changes = 0 }) {
  for (const [file, text] of Object.entries(files)) write(`dev/${id}/${file}`, text);
  if (fs.existsSync(path.join(ROOT, `test/demo-icons/${id}.png`))) fs.copyFileSync(path.join(ROOT, `test/demo-icons/${id}.png`), path.join(box, `dev/${id}/icon.png`));
  const git = (...args) => execFileSync('git', ['-C', path.join(box, 'dev', id), '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', ...args]);
  git('init', '-q', '-b', branch);
  git('add', '-A');
  git('commit', '-q', '-m', subject);
  for (let i = 0; i < changes; i++) write(`dev/${id}/change-${i}.txt`, '');
}

const expo = (name, version, id) => ({
  'app.json': JSON.stringify({ expo: { name, version, icon: './icon.png', runtimeVersion: version, android: { package: id }, ios: { bundleIdentifier: id } } }, null, 2),
  'package.json': JSON.stringify({ name: name.toLowerCase(), scripts: { lint: 'expo lint', typecheck: 'tsc --noEmit', 'ota:publish': 'eoas publish' }, dependencies: { expo: '58' } }, null, 2),
});
project('rumbo', expo('Rumbo', '2.3.0', 'com.example.rumbo'), { subject: 'feat: rutas guardadas sin conexión', changes: 2 });
project('cafetal', { 'pubspec.yaml': 'name: cafetal\nversion: 1.8.1+41\ndependencies:\n  flutter:\n    sdk: flutter\n', 'android/app/build.gradle.kts': 'android { defaultConfig { applicationId = "com.example.cafetal" } }', 'android/key.properties': 'storeFile=upload.jks\nstorePassword=demo\nkeyAlias=upload\n' }, { subject: 'fix: el total del pedido con descuento' });
project('compas', {
  ...expo('Compás', '0.9.0', 'com.example.compas'),
  'fastlane/Fastfile': 'platform :android do\n  desc "Compila y sube a la prueba interna"\n  lane :internal do\n  end\nend\nplatform :ios do\n  desc "Archiva y sube a TestFlight"\n  lane :beta do\n  end\n  desc "Sube las capturas del App Store"\n  lane :screenshots do\n  end\nend\n',
}, { branch: 'develop', subject: 'chore: primera versión' });

// ── what the Mac has ─────────────────────────────────────────────────────────

write('llaves/play.json', JSON.stringify({ type: 'service_account', client_email: 'publicador@mi-proyecto.iam.gserviceaccount.com' }));
write('llaves/AuthKey_DEMO123456.p8', '-----BEGIN PRIVATE KEY-----\n');
write('llaves/key.properties', 'storeFile=upload.p12\nstorePassword=demo-demo-demo\nkeyAlias=upload\n');
write('mac/accounts.json', JSON.stringify({ accounts: [{ type: 'google', id: 'principal', name: 'Mi Play Console', key: path.join(box, 'llaves/play.json') }, { type: 'apple', id: 'principal', name: 'Mi cuenta de Apple', team: 'AB12CD34EF', keyId: 'DEMO123456', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key: path.join(box, 'llaves/AuthKey_DEMO123456.p8') }] }));
write('mac/state.json', JSON.stringify({ rumbo: { android: 57, ios: 61, ran: true }, cafetal: { android: 41, ran: true } }));

const setup = { google: 'principal', apple: 'principal', signing: path.join(box, 'llaves/key.properties') };
const last = { last: true };
const definitions = [
  {
    id: 'rumbo', name: 'Rumbo', folder: path.join(box, 'dev/rumbo'), icon: 'icon.png', packages: { android: 'com.example.rumbo', ios: 'com.example.rumbo' }, setup: { kind: 'expo', ...setup },
    links: [{ label: 'Play Console', url: 'https://play.google.com/console' }, { label: 'App Store Connect', url: 'https://appstoreconnect.apple.com' }],
    versions: { version: { file: 'app.json', json: 'expo.version' }, runtime: { file: 'app.json', json: 'expo.runtimeVersion' }, android: last, ios: last },
    actions: [
      { id: 'google-play', recipe: 'google-play' }, { id: 'testflight', recipe: 'testflight' }, { id: 'android-apk', recipe: 'android-apk' }, { id: 'android-bundle', recipe: 'android-bundle' }, { id: 'google-play-status', recipe: 'google-play-status' },
      { id: 'ota', group: 'ota', label: 'OTA a producción', description: 'Les llega a todos la próxima vez que abran la app.', platform: 'both', audience: 'everyone', where: 'auto', command: ['true'] },
      { id: 'lint', group: 'checks', label: 'Lint', where: 'auto', command: ['true'] },
      { id: 'typecheck', group: 'checks', label: 'Tipos', where: 'auto', command: ['true'] },
    ],
  },
  {
    id: 'cafetal', name: 'Cafetal', folder: path.join(box, 'dev/cafetal'), icon: 'icon.png', packages: { android: 'com.example.cafetal', ios: 'com.example.cafetal' }, setup: { kind: 'flutter', google: 'principal', signing: path.join(box, 'dev/cafetal/android/key.properties') },
    versions: { version: { file: 'pubspec.yaml', pattern: '^version:\\s*([\\d.]+)' }, android: last, ios: last },
    actions: [{ id: 'google-play', recipe: 'google-play' }, { id: 'testflight', recipe: 'testflight' }, { id: 'google-play-status', recipe: 'google-play-status' }],
  },
];
for (const definition of definitions) write(`mac/apps/${definition.id}.json`, JSON.stringify(definition));

// ── a stand-in for fastlane ──────────────────────────────────────────────────

const LINES = {
  google_play: ["Driving the lane 'android google_play' 🚀", '--- Step: google_play_track_version_codes ---', "Found '57' version codes in track 'internal'", '$ npx expo prebuild --platform android --clean', '--- Step: bundleRelease ---', '> Configure project :app', '> Task :app:compileReleaseKotlin', '> Task :react-native-reanimated:buildCMakeRelWithDebInfo[arm64-v8a]', '> Task :app:createBundleReleaseJsAndAssets', 'Android Bundled 8123ms index.js (2841 modules)', '> Task :app:minifyReleaseWithR8', '> Task :app:signReleaseBundle', 'BUILD SUCCESSFUL in 5m 21s', '--- Step: upload_to_play_store ---', 'Preparing aab at path for upload...', "Updating track 'internal'...", 'Successfully finished the upload to Google Play'],
  testflight_beta: ["Driving the lane 'ios testflight_beta' 🚀", '--- Step: app_store_connect_api_key ---', '$ npx expo prebuild --platform ios --clean', 'Installing CocoaPods', '--- Step: build_app ---', '▸ Compiling Rumbo', 'Successfully exported and signed the ipa file', '--- Step: upload_to_testflight ---', 'Successfully uploaded the new binary to App Store Connect'],
};
write(
  'tools/fastlane',
  `#!/usr/bin/env node
const fs = require('node:fs');
const lines = ${JSON.stringify(LINES)};
const [, lane, settings] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(settings.slice(9), 'utf8'));
const time = () => new Date().toTimeString().slice(0, 8);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
(async () => {
  for (const line of lines[lane] ?? ['Listo']) {
    const color = /^---|^\\$/.test(line) ? 36 : /Success|SUCCESS|🚀/.test(line) ? 32 : /^>/.test(line) ? 35 : 39;
    console.log('[' + time() + ']: \\u001b[' + color + 'm' + line + '\\u001b[0m');
    await wait(${Number(process.env.PAUSE || 2) * 1000});
  }
  const android = lane === 'google_play';
  const code = (android ? s.lastAndroid : s.lastIos) + 1;
  fs.writeFileSync(s.output + '/' + s.app + '-' + code + (android ? '.aab' : '.ipa'), Buffer.alloc(android ? 38412907 : 41250113, 1));
  fs.writeFileSync(s.result, JSON.stringify(android ? { android: code } : { ios: code }));
})();
`,
  0o755,
);

// ── the panel ────────────────────────────────────────────────────────────────

const panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
panel.store.setToken('mac', sha256(TOKEN));
panel.store.setSetting('password', await hashPassword('demo demo demo'));

const HOUR = 3600e3;
const past = (hours, appId, actionId, status, minutes, { version, android, ios, inputs = {}, error = null, files = [] }) => {
  const app = checkDefinition(definitions.find((d) => d.id === appId), Object.keys(PRESETS));
  const action = app.actions.find((a) => a.id === actionId);
  const startedAt = Date.now() - hours * HOUR;
  const id = `${new Date(startedAt).toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${sha256(`${appId}${actionId}${hours}`).slice(0, 4)}`;
  const phases = phasesOf(app, action).map(([label], i, all) => ({ label, state: status === 'ok' ? 'done' : i < all.length - 5 ? 'done' : i === all.length - 5 ? 'failed' : 'pending' }));
  panel.store.addRun({ id, app: appId, action: actionId, label: action.label, group: action.group, platform: action.platform, audience: action.audience, place: action.where, inputs, status: 'running', requestedBy: 'web', requestedAt: startedAt, bumps: action.bumps });
  const numbers = (less) => ({ version, ...(android ? { android: android - less } : {}), ...(ios ? { ios: ios - less } : {}) });
  panel.store.updateRun(id, { status, startedAt, endedAt: startedAt + minutes * 60e3, exitCode: status === 'ok' ? 0 : 1, command: action.command.join(' '), phases, before: numbers(1), after: numbers(status === 'ok' ? 0 : 1), error, git: { branch: 'main', commit: sha256(id).slice(0, 7), subject: 'feat: mejoras de la semana', committedAt: startedAt, changes: 0 } });
  panel.store.appendLog(id, 0, Buffer.from(`[10:12:04]: ${error ?? 'Listo'}\n`));
  panel.store.packLog(id);
  for (const [name, kind, size] of files) panel.store.addArtifact(id, { name, kind, size, sha256: sha256(name) }, 'pruned');
};
past(26 * 24, 'rumbo', 'google-play', 'ok', 6.9, { version: '2.2.0', android: 55, inputs: { track: 'internal' }, files: [['rumbo-2.2.0-55.aab', 'aab', 38102331]] });
past(9 * 24 + 1, 'cafetal', 'google-play', 'failed', 3.4, { version: '1.8.0', android: 40, inputs: { track: 'internal' }, error: "Execution failed for task ':app:mergeReleaseResources'.\n> No space left on device\n[!] Error building the application" });
past(9 * 24, 'cafetal', 'google-play', 'ok', 5.2, { version: '1.8.0', android: 40, inputs: { track: 'internal' }, files: [['cafetal-1.8.0-40.aab', 'aab', 24118920]] });
past(50, 'rumbo', 'testflight', 'ok', 12.4, { version: '2.3.0', ios: 61, files: [['rumbo-2.3.0-61.ipa', 'ipa', 41250113]] });
past(49, 'rumbo', 'google-play', 'ok', 6.6, { version: '2.3.0', android: 57, inputs: { track: 'internal' }, files: [['rumbo-2.3.0-57.aab', 'aab', 38412907]] });
past(5, 'cafetal', 'google-play', 'ok', 5.1, { version: '1.8.1', android: 41, inputs: { track: 'alpha' }, files: [['cafetal-1.8.1-41.aab', 'aab', 24120044]] });

const server = http.createServer(panel.handle);
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
const agent = new Agent({ config: { url: `http://127.0.0.1:${PORT}`, token: TOKEN, tunnel: false, projects: [path.join(box, 'dev')] }, base, env: { ...process.env, PATH: `${path.join(box, 'tools')}:${process.env.PATH}` } });
agent.show = async () => {};
await agent.start();
while (!agent.connected) await new Promise((resolve) => setTimeout(resolve, 50));
panel.store.orderApps(['rumbo', 'cafetal']);
console.log(`demo en http://localhost:${PORT} · contraseña: demo demo demo`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    fs.rmSync(box, { recursive: true, force: true });
    process.exit(0);
  });
}
