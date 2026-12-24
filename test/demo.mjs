// The panel with made-up apps: `npm run demo`, and http://localhost:4971. The password is «demo demo demo».
// Nothing gets built, published or installed: stand-ins for fastlane, npm, the doctor and an AI print what the real ones
// print, faster. Its password is no secret, so it only answers to this computer.
//
//   PORT=4971          where it listens
//   PAUSE=2            seconds between lines, to see a run go by
//   DEMO_LANGUAGE=es   its data in Spanish, and the panel too
//   DEMO_BIG=1         one more app, with sixty actions and a long history, to see the pages at their longest
//   DEMO_LAN=0         as a panel that only answers to its own computer: without a code for the phone

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// It is always the demo of a Mac, wherever it runs. Only a real one has a screen to ask on: elsewhere the answer is yes.
const asks = process.platform === 'darwin';
Object.defineProperty(process, 'platform', { value: 'darwin' });
// Its projects live in a folder that takes the place of the home one, so they are seen as they would be: ~/dev/trail.
const box = fs.mkdtempSync(path.join(os.homedir(), '.fastlane-gui-demo-'));
process.env.HOME = box;
const { Agent } = await import('../agent/main.mjs');
const { hashPassword } = await import('../server/auth.mjs');
const { createPanel } = await import('../server/panel.mjs');
const { sha256 } = await import('../server/store.mjs');
const { phasesOf, PhaseTracker, PRESETS, troubleIn } = await import('../shared/phases.mjs');
const { checkDefinition } = await import('../shared/definition.mjs');

const ROOT = path.join(import.meta.dirname, '..');
const PORT = Number(process.env.PORT || 4971);
const PAUSE = Number(process.env.PAUSE || 2) * 1000;
const LANGUAGE = process.env.DEMO_LANGUAGE === 'es' ? 'es' : 'en';
const BIG = Boolean(process.env.DEMO_BIG);
const say = (english, spanish) => (LANGUAGE === 'es' ? spanish : english);
const TOKEN = 'demo-token-for-the-mac-0123456789';
const base = path.join(box, 'mac');
const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(path.join(box, file)), { recursive: true });
  fs.writeFileSync(path.join(box, file), typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode });
};

// ── the projects ─────────────────────────────────────────────────────────────

/** `history` is what came before the last commit: [message, days ago, files that were different]. Returns their ids. */
function project(id, files, { subject, branches = [], changes = 0, history = [] }) {
  let date = new Date();
  const git = (...args) => execFileSync('git', ['-C', path.join(box, 'dev', id), '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date.toISOString(), GIT_COMMITTER_DATE: date.toISOString() } });
  fs.mkdirSync(path.join(box, 'dev', id), { recursive: true });
  git('init', '-q', '-b', 'main');
  const ids = history.map(([message, days, older = {}]) => {
    date = new Date(Date.now() - days * 86_400e3);
    for (const [file, text] of Object.entries({ ...older, 'CHANGES.md': `${message}\n` })) write(`dev/${id}/${file}`, text);
    git('add', '-A');
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD').trim();
  });
  date = new Date(Date.now() - 3600e3);
  for (const [file, text] of Object.entries(files)) write(`dev/${id}/${file}`, text);
  if (fs.existsSync(path.join(ROOT, `test/demo-icons/${id}.png`))) fs.copyFileSync(path.join(ROOT, `test/demo-icons/${id}.png`), path.join(box, `dev/${id}/icon.png`));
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
  return ids;
}

const trail = (version) => ({ expo: { name: 'Trail', version, icon: './icon.png', runtimeVersion: version, android: { package: 'com.example.trail' }, ios: { bundleIdentifier: 'com.example.trail' } } });
const [published] = project('trail', {
  'app.json': trail('2.3.0'),
  'package.json': { name: 'trail', scripts: { lint: 'expo lint', typecheck: 'tsc --noEmit' }, dependencies: { expo: '58' } }, 'package-lock.json': {},
  'eas.json': { build: { production: { env: { API_URL: 'https://api.example.com' } }, staging: { env: { API_URL: 'https://staging.example.com' } } } },
}, {
  subject: say('feat: trails saved for offline', 'feat: rutas guardadas sin conexión'), changes: 2,
  history: [
    [say('chore: version 2.2.0', 'chore: versión 2.2.0'), 27, { 'app.json': trail('2.2.0') }],
    [say('feat(share): share a trail with a link', 'feat(compartir): compartir una ruta con un enlace'), 22],
    [say('fix(map): wrong elevation on steep trails', 'fix(mapa): altura mal calculada en rutas empinadas'), 18],
    [say('chore: update dependencies', 'chore: actualizar dependencias'), 13],
    [say('feat(watch): heart rate while you walk', 'feat(reloj): pulso mientras caminas'), 9],
    [say('chore: version 2.3.0', 'chore: versión 2.3.0'), 6, { 'app.json': trail('2.3.0') }],
    [say('fix(map): blank map when the signal is weak', 'fix(mapa): mapa en blanco con mala señal'), 4],
    [say('test: trails without points', 'test: rutas sin puntos'), 3],
  ],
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

if (BIG) {
  project('harbor', {
    'app.json': { expo: { name: 'Harbor', version: '2.4.1', runtimeVersion: '2.4.0', android: { package: 'com.example.harbor' }, ios: { bundleIdentifier: 'com.example.harbor' } } },
    'package.json': { name: 'harbor', dependencies: { expo: '58' } }, 'package-lock.json': {},
  }, { subject: say('fix(tides): the chart no longer jumps when the day changes', 'fix(mareas): la gráfica ya no salta al cambiar el día'), changes: 1, history: [[say('feat: follow a boat', 'feat: seguir un barco'), 12], [say('fix: wrong depth near the dock', 'fix: profundidad mal medida junto al muelle'), 4]] });
}

// ── what the Mac has ─────────────────────────────────────────────────────────

write('keys/play.json', { type: 'service_account', client_email: 'publisher@my-project.iam.gserviceaccount.com' });
write('keys/AuthKey_DEMO123456.p8', '-----BEGIN PRIVATE KEY-----\n');
write('keys/key.properties', 'storeFile=upload.p12\nstorePassword=demo-demo-demo\nkeyAlias=upload\n');
write('mac/accounts.json', { accounts: [{ type: 'google', id: 'main', name: say('My Play Console', 'Mi Play Console'), key: '~/keys/play.json' }, { type: 'apple', id: 'main', name: say('My Apple account', 'Mi cuenta de Apple'), team: 'AB12CD34EF', keyId: 'DEMO123456', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key: '~/keys/AuthKey_DEMO123456.p8' }] });
write('mac/state.json', { trail: { folder: '~/dev/trail', android: 57, ios: 61, ran: true }, roast: { folder: '~/dev/roast', android: 41, ran: true }, ...(BIG ? { harbor: { folder: '~/dev/harbor', android: 34, ios: 29, ran: true } } : {}) });
const brewed = (name, version) => ({ path: `/opt/homebrew/bin/${name}`, version });
write('mac/tools.json', {
  checkedAt: Date.now(), memory: 32, xcodes: [{ developer: '/Applications/Xcode.app/Contents/Developer', version: '27.1', selected: true }],
  javas: [17, 21].map((major) => ({ home: `/Library/Java/JavaVirtualMachines/temurin-${major}.jdk/Contents/Home`, version: `${major}.0.12`, major })), android: { home: '/Users/you/Library/Android/sdk', licensed: true, tools: false, version: '36' },
  tools: { brew: { path: '/opt/homebrew/bin/brew', version: null }, git: brewed('git', '2.54.0'), node: brewed('node', '26.12.1'), npm: brewed('npm', '11.20.0'), fastlane: brewed('fastlane', '2.238.0'), cocoapods: brewed('pod', '1.17.0') },
});

const setup = { google: 'main', apple: 'main', signing: '~/keys/key.properties' };
const last = { last: true };
const definitions = [
  {
    id: 'trail', name: 'Trail', folder: '~/dev/trail', icon: 'icon.png', packages: { android: 'com.example.trail', ios: 'com.example.trail' }, setup: { kind: 'expo', ...setup }, addons: { 'gradle-cache': true, 'gradle-memory': true, 'keep-native': true, 'xcode-cache': true },
    links: [{ label: 'Play Console', url: 'https://play.google.com/console' }, { label: 'App Store Connect', url: 'https://appstoreconnect.apple.com' }],
    versions: { version: { file: 'app.json', json: 'expo.version' }, runtime: { file: 'app.json', json: 'expo.runtimeVersion' }, android: last, ios: last },
    actions: [
      ...['google-play', 'testflight', 'android-build', 'ios-build', 'ios-simulator', 'google-play-status'].map((id) => ({ id, recipe: id })),
      { id: 'ota', group: 'ota', label: say('OTA update to production', 'OTA a producción'), description: say('Everyone gets it the next time they open the app.', 'Les llega a todos la próxima vez que abran la app.'), platform: 'both', audience: 'everyone', where: 'auto', command: ['true'] },
      { id: 'lint', group: 'checks', label: 'Lint', where: 'auto', command: ['true'] },
      { id: 'typecheck', group: 'checks', label: say('Types', 'Tipos'), where: 'auto', command: ['tsc', '--noEmit'] },
    ],
  },
  {
    id: 'roast', name: 'Roast', folder: '~/dev/roast', icon: 'icon.png', packages: { android: 'com.example.roast' }, setup: { kind: 'flutter', google: 'main', signing: '~/dev/roast/android/key.properties' }, addons: { 'gradle-cache': true, 'gradle-memory': false, ccache: false },
    versions: { version: { file: 'pubspec.yaml', pattern: '^version:\\s*([\\d.]+)' }, android: last },
    actions: ['google-play', 'android-build', 'google-play-status'].map((id) => ({ id, recipe: id })),
  },
];
if (BIG) {
  const action = (id, group, label, description, more = {}) => ({ id, group, label, description, where: 'auto', command: ['npm', 'run', id], ...more });
  const release = { where: 'mac', audience: 'testers' };
  const everyone = { audience: 'everyone' };
  const suites = say(
    ['Sign in', 'Boats', 'Tides', 'Charts', 'Weather', 'Alerts', 'Docks', 'Crew', 'Trips', 'Fuel', 'Payments'],
    ['Entrada', 'Barcos', 'Mareas', 'Gráficas', 'Clima', 'Avisos', 'Muelles', 'Tripulación', 'Viajes', 'Combustible', 'Pagos'],
  );
  definitions.push({
    id: 'harbor', name: 'Harbor', folder: '~/dev/harbor', packages: { android: 'com.example.harbor', ios: 'com.example.harbor' }, setup: { kind: 'expo' },
    links: [{ label: 'Play Console', url: 'https://play.google.com/console' }, { label: 'App Store Connect', url: 'https://appstoreconnect.apple.com' }, { label: say('OTA panel', 'Panel de OTA'), url: 'https://example.com/ota' }],
    versions: { version: { file: 'app.json', json: 'expo.version' }, runtime: { file: 'app.json', json: 'expo.runtimeVersion' }, android: last, ios: last },
    actions: [
      action('release-android', 'release', 'Android → Play', say('Builds the AAB on this Mac and uploads it to the internal track of Google Play.', 'Compila el AAB en esta Mac y lo sube a la pista interna de Google Play.'), { ...release, platform: 'android', bumps: ['android'], phases: 'android-release' }),
      action('release-ios', 'release', 'iOS → TestFlight', say('Raises the build number, regenerates ios/, archives it and uploads it to TestFlight.', 'Sube el número de build, regenera ios/, archiva y sube a TestFlight.'), { ...release, platform: 'ios', bumps: ['ios'] }),
      action('release-both', 'release', say('Both stores', 'Las dos tiendas'), say('Android first, which takes minutes, and then iOS.', 'Android primero, que tarda minutos, y después iOS.'), { ...release, platform: 'both', bumps: ['android', 'ios'], phases: 'android-release' }),
      action('build-android', 'build', say('AAB for the store', 'AAB de tienda'), say('Builds and signs harbor.aab without uploading it anywhere.', 'Compila y firma harbor.aab sin subirlo a ningún lado.'), { platform: 'android' }),
      action('prebuild-android', 'build', say('Regenerate android/', 'Regenerar android/'), say('Generates android/ again without losing what was compiled.', 'Vuelve a generar android/ sin perder lo ya compilado.'), { platform: 'android' }),
      action('prebuild-ios', 'build', say('Regenerate ios/', 'Regenerar ios/'), say('Generates ios/ again with its pods. It goes before archiving in Xcode.', 'Vuelve a generar ios/ con sus pods. Va antes de archivar en Xcode.'), { platform: 'ios' }),
      action('ota-both', 'ota', say('OTA to both platforms', 'OTA a las dos plataformas'), say('Publishes an update over the air for the people in production.', 'Publica una actualización por el aire a la gente en producción.'), { ...everyone, platform: 'both' }),
      action('ota-ios', 'ota', say('OTA only to iOS', 'OTA solo a iOS'), say('Publishes the update only for iPhone.', 'Publica la actualización solo para iPhone.'), { ...everyone, platform: 'ios' }),
      action('ota-android', 'ota', say('OTA only to Android', 'OTA solo a Android'), say('Publishes the update only for Android.', 'Publica la actualización solo para Android.'), { ...everyone, platform: 'android' }),
      action('bump-android', 'versions', say('Raise versionCode', 'Subir versionCode'), say('Adds 1 to the versionCode of Android in app.json.', 'Suma 1 al versionCode de Android en app.json.'), { platform: 'android' }),
      action('bump-ios', 'versions', say('Raise the iOS build number', 'Subir número de build de iOS'), say('Adds 1 to the buildNumber of iOS in app.json.', 'Suma 1 al buildNumber de iOS en app.json.'), { platform: 'ios' }),
      ...['typecheck', 'lint', 'doctor', 'audit', 'unused', 'licenses'].map((id) => action(id, 'checks', id, null)),
      ...suites.flatMap((suite, i) => [say('unit tests', 'pruebas unitarias'), say('on Android', 'en Android'), say('on iOS', 'en iOS'), say('without a network', 'sin red')].map((kind, j) => action(`test-${i}-${j}`, 'tests', `${suite}, ${kind}`, null))),
      action('clean', 'other', say('Clean', 'Limpiar'), say('Deletes what was compiled.', 'Borra lo compilado.')),
    ],
  });
}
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
  const summary = platform === 'ios' ? { en: '2.3.0 (' + code + ') is on its way to TestFlight', es: 'La 2.3.0 (' + code + ') va camino a TestFlight' } : { en: '2.3.0 (' + code + ') is now in internal testing on Google Play', es: 'La 2.3.0 (' + code + ') ya está en la prueba interna de Google Play' };
  if (/play$|testflight/.test(lane)) fs.writeFileSync(s.result, JSON.stringify({ [platform]: code, summary }));
})();
`, 0o755);
// One check that fails, to see it happen.
write('tools/tsc', `#!/bin/sh\nsleep ${PAUSE / 1000}\necho "src/trail/elevation.ts(41,18): error TS2551: Property 'metres' does not exist on type 'Point'. Did you mean 'meters'?"\nexit 2\n`, 0o755);
write('tools/npm', '#!/bin/sh\nmkdir -p node_modules\necho "added 1284 packages in 9s"\n', 0o755);
// The AI: it doesn't read anything, but takes its time as if it did. It has an answer for each thing that it is asked.
write('tools/claude', `#!/usr/bin/env node
const [notes, why] = ${JSON.stringify([say(
  'Your trails now go with you when there is no signal: save them and open them anywhere.\n\n• Share a trail with a link.\n• See your heart rate from your watch while you walk.\n• The map no longer goes blank with a weak signal, and steep trails show the right elevation.',
  'Ahora tus rutas van contigo aunque no haya señal: guárdalas y ábrelas donde sea.\n\n• Comparte una ruta con un enlace.\n• Mira tu pulso desde el reloj mientras caminas.\n• El mapa ya no se queda en blanco con mala señal, y las rutas empinadas muestran bien la altura.',
), say(
  'The program that uploads the native symbols got the option --skip-on-conflict twice, and it does not take it repeated. The app had compiled well: only that last step failed.\n\n• Look for --skip-on-conflict in android/app/build.gradle and in the settings of the plugin that uploads the symbols, and leave it in only one of them.\n• If you updated that plugin lately, read what changed: it may add the option on its own now.',
  'El programa que sube los símbolos nativos recibió dos veces la opción --skip-on-conflict, y no la acepta repetida. La app había compilado bien: solo falló ese último paso.\n\n• Busca --skip-on-conflict en android/app/build.gradle y en los ajustes del plugin que sube los símbolos, y déjala en uno solo.\n• Si actualizaste ese plugin hace poco, mira qué cambió: puede que ahora ponga la opción él.',
)])};
if (process.argv.includes('--help')) console.log('--tools --strict-mcp-config');
else setTimeout(() => console.log(/^You explain why/.test(process.argv[process.argv.indexOf('--system-prompt') + 1]) ? why : notes), ${PAUSE * 2});
`, 0o755);
// The one that installs programs: it only writes down that they are there.
write('tools/fastlane-gui', `#!/usr/bin/env node
const fs = require('node:fs');
${TALK}
const at = process.argv.indexOf('--only');
const wanted = at > 0 ? process.argv[at + 1].split(',') : ['flutter'];
(async () => {
  if (process.argv[2] === 'clean') {
    await talk([${JSON.stringify(say('Deleted: trail, harbor-2, 6.42GB', 'Borré: trail, harbor-2, 6.42GB'))}], ${PAUSE / 2});
    return fs.writeFileSync(process.env.FASTLANE_GUI_RESULT, JSON.stringify({ summary: { en: '6.42GB free again: the copies of trail, harbor-2 are gone', es: '6.42GB libres otra vez: ya no están las copias de trail, harbor-2' } }));
  }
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

  /** What the stores would answer: people still have the 2.2.0. */
  async live(app, platform) {
    return app.id === 'trail' ? { version: '2.2.0', build: platform === 'android' ? 55 : null, at: null } : null;
  }
}

// ── the panel ────────────────────────────────────────────────────────────────

// The address is made up: the code leads nowhere.
const open = process.env.DEMO_LAN !== '0';
const panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared'), reach: () => ({ lan: open, addresses: open ? [`http://192.168.1.20:${PORT}`] : [] }) });
panel.store.setToken('mac', sha256(TOKEN));
panel.store.setSetting('password', await hashPassword('demo demo demo'));

const HOUR = 3600e3;
const past = (hours, appId, actionId, status, minutes, { version, android, ios, inputs = {}, branch = null, commit = null, output = null, summary = null, files = [] }) => {
  const app = checkDefinition(definitions.find((d) => d.id === appId), Object.keys(PRESETS));
  const action = app.actions.find((a) => a.id === actionId);
  const startedAt = Date.now() - hours * HOUR;
  const id = `${new Date(startedAt).toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${sha256(`${appId}${actionId}${hours}`).slice(0, 4)}`;
  const text = output ?? [...(LINES[{ 'google-play': 'google_play', testflight: 'testflight_beta', 'android-build': 'android signed_build' }[actionId]] ?? []), say('Done', 'Listo')].join('\n');
  const steps = new PhaseTracker(phasesOf(app, action, { branch }));
  steps.feed(`${text}\n`);
  steps.finish(status);
  panel.store.addRun({ id, app: appId, action: actionId, label: action.label, group: action.group, platform: action.platform, audience: action.audience, place: action.where, inputs: { ...inputs, ...(branch ? { branch: `refs/heads/${branch}` } : {}) }, status: 'running', requestedBy: 'web', requestedAt: startedAt, bumps: action.bumps });
  const numbers = (less) => ({ version, ...(android ? { android: android - less } : {}), ...(ios ? { ios: ios - less } : {}) });
  panel.store.updateRun(id, { status, startedAt, endedAt: startedAt + minutes * 60e3, exitCode: status === 'ok' ? 0 : 1, command: action.command.join(' '), phases: steps.list(), before: numbers(1), after: numbers(status === 'ok' ? 0 : 1), error: status === 'ok' ? null : troubleIn(text), summary, git: { branch: branch ?? 'main', commit: (commit ?? sha256(id)).slice(0, 7), subject: say('feat: what was made this week', 'feat: mejoras de la semana'), committedAt: startedAt, changes: 0 } });
  panel.store.appendLog(id, 0, Buffer.from(`${text.split('\n').map((line) => (line ? `[10:12:04]: ${line}` : '')).join('\n')}\n`));
  panel.store.packLog(id);
  for (const [name, kind, size] of files) panel.store.addArtifact(id, { name, kind, size, sha256: sha256(name) }, 'pruned');
};
/** How Gradle ends when it fails. */
const gradle = (...lines) => [...ANDROID.slice(0, 4), '', 'FAILURE: Build failed with an exception.', '', '* What went wrong:', ...lines, '', '* Try:', '> Run with --stacktrace option to get the stack trace.', '> Get more help at https://help.gradle.org.', '', 'BUILD FAILED in 3m 24s', '', "\u001b[31m[!] Exit status of command './gradlew :app:bundleRelease' was 1 instead of 0.\u001b[0m"].join('\n');
past(26 * 24, 'trail', 'google-play', 'ok', 6.9, { version: '2.2.0', android: 55, commit: published, inputs: { track: 'internal' }, files: [['trail-2.2.0-55.aab', 'aab', 38102331]] });
past(9 * 24 + 1, 'roast', 'google-play', 'failed', 3.4, { version: '1.8.0', android: 40, inputs: { track: 'internal', flavor: 'cafe' }, output: gradle("Execution failed for task ':app:mergeReleaseNativeLibs'.", '> A failure occurred while executing com.android.build.gradle.internal.tasks.MergeNativeLibsTask$MergeNativeLibsTaskWorkAction', '   > No space left on device') });
past(9 * 24, 'roast', 'google-play', 'ok', 5.2, { version: '1.8.0', android: 40, inputs: { track: 'internal', flavor: 'cafe' }, files: [['roast-cafe-1.8.0-40.aab', 'aab', 24118920]] });
// A failure of each kind: one that goes away on its own, one of the code, and one that is solved in the store.
const REFUSED = { en: "Google Play doesn't let that account into com.example.trail. Invite its email in Play Console → Users and permissions, with 'Release apps to testing tracks'.", es: 'Google Play no deja entrar a com.example.trail con esa cuenta. Invita su correo en Play Console → Usuarios y permisos, con «Lanzar apps a los segmentos de pruebas».' };
past(74, 'trail', 'google-play', 'failed', 0.4, { version: '2.3.0', android: 57, inputs: { track: 'internal' }, summary: REFUSED, output: `Driving the lane 'android google_play' 🚀\n--- Step: google_play_track_version_codes ---\n\n\u001b[31m[!] ${say(REFUSED.en, REFUSED.es)}\u001b[0m` });
past(52, 'trail', 'testflight', 'failed', 6.1, { version: '2.3.0', ios: 60, output: [...LINES.testflight_beta.slice(0, 6), '', "❌  /Users/you/dev/trail/ios/Trail/HeartRate.swift:32:17: cannot find type 'HeartSample' in scope", '', '    init(sample: HeartSample) {', '                 ^', '', '** ARCHIVE FAILED **', 'Exit status: 65', '', '\u001b[31m[!] Error building the application - see the log above\u001b[0m'].join('\n') });
past(29, 'trail', 'android-build', 'failed', 0.7, { version: '2.3.0', android: 57, inputs: { format: 'apk', phones: 'all' }, output: '── Dependencies\n   $ npm ci --prefer-offline --no-audit --no-fund\nnpm error code ENOTFOUND\nnpm error syscall getaddrinfo\nnpm error errno ENOTFOUND\nnpm error network request to https://registry.npmjs.org/expo failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org\nnpm error network This is a problem related to network connectivity.\n✖ npm failed with code 1' });
past(50, 'trail', 'testflight', 'ok', 12.4, { version: '2.3.0', ios: 61, files: [['trail-2.3.0-61.ipa', 'ipa', 41250113]] });
past(49, 'trail', 'google-play', 'ok', 6.6, { version: '2.3.0', android: 57, inputs: { track: 'internal' }, summary: { en: '2.3.0 (57) is now in internal testing on Google Play', es: 'La 2.3.0 (57) ya está en la prueba interna de Google Play' }, files: [['trail-2.3.0-57.aab', 'aab', 38412907]] });
past(28, 'trail', 'android-build', 'ok', 4.1, { version: '2.3.0', android: 57, inputs: { format: 'apk', phones: 'all' }, branch: 'develop', files: [['trail-2.3.0-57.apk', 'apk', 61240118]] });
for (let i = 0; BIG && i < 26; i++) {
  const [id, bump] = [['release-both', 'both'], ['release-android', 'android'], ['release-ios', 'ios']][i % 3];
  past(300 - i * 9, 'harbor', id, i % 7 === 3 ? 'failed' : 'ok', 6 + (i % 5) * 2.3, { version: i < 14 ? '2.3.1' : '2.4.0', ...(bump === 'ios' ? {} : { android: 9 + i }), ...(bump === 'android' ? {} : { ios: 4 + i }), ...(i % 7 === 3 ? { output: gradle("Execution failed for task ':app:uploadNativeSymbolsRelease'.", "> Process 'command 'npx'' finished with non-zero exit value 2").replace('FAILURE', "> Task :app:uploadNativeSymbolsRelease FAILED\nerror: the argument '--skip-on-conflict' cannot be used multiple times\n\nUsage: symbols upload [OPTIONS]\n\nFAILURE") } : { files: [[`harbor-${i}.aab`, 'aab', 64040000 + i * 12345]] }) });
}
past(5, 'roast', 'google-play', 'ok', 5.1, { version: '1.8.1', android: 41, inputs: { track: 'alpha', flavor: 'cafe' }, files: [['roast-cafe-1.8.1-41.aab', 'aab', 24120044]] });

const server = http.createServer(panel.handle);
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
const agent = new DemoAgent({ config: { url: `http://127.0.0.1:${PORT}`, token: TOKEN, tunnel: false, language: LANGUAGE, projects: ['~/dev'] }, base, env: { ...process.env, PATH: `${path.join(box, 'tools')}:${process.env.PATH}` }, ...(asks ? {} : { confirm: async () => true }) });
await agent.start();
while (!agent.connected) await new Promise((resolve) => setTimeout(resolve, 50));
panel.store.orderApps(['trail', 'roast', ...(BIG ? ['harbor'] : [])]);
console.log(`The demo is at http://localhost:${PORT}, and its password is: demo demo demo`);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    fs.rmSync(box, { recursive: true, force: true });
    process.exit(0);
  });
}
