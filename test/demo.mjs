// The panel with made-up apps: `npm run demo`, and http://localhost:4971. The password is «demo demo demo».
// Nothing gets built, published or installed: stand-ins for fastlane, npm, the doctor and an AI print what the real ones
// print, faster. Its password is no secret, so it only answers to this computer.
//
//   PORT=4971          where it listens
//   PAUSE=2            seconds between lines, to see a run go by
//   DEMO_LANGUAGE=es   its data in Spanish, and the panel too
//   DEMO_BIG=1         one more app, with sixty actions and a long history, to see the pages at their longest
//   DEMO_SOLD=1        the App Store has no version of Trail that can be edited, only the one for sale
//   DEMO_REVIEW=1      Google is reviewing the version of Harbor that goes to everyone, and turned down one of Trail. The one of
//                      Trail for the Mac is in review in the App Store
//   DEMO_ASLEEP=1      the Mac goes to sleep once everything is there, to see the pages without it
//   DEMO_MOVED=1       somebody goes on working after asking for the update that waits for a yes
//   DEMO_FIRST=1       the first day: one app that only gets built, and no account in any store
//   DEMO_LAN=0         as a panel that only answers to its own computer: without a code for the phone
//   DEMO_LAN=container as one in Docker, which is open to the network and doesn't know its own address
//   DEMO_REMOTE=1      its way in from anywhere is open to the devices of its owner. With `public`, to anybody
//   DEMO_START=1       nobody created the password yet: it says the link that does it
//
// Roast is made with Flutter, which this Mac doesn't have: installing it from the page is part of the demo.
// The account of Roast doesn't get into Google Play any more: «Check it», in its Configure, says so.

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
const { hashPassword, recoveryPrint } = await import('../server/auth.mjs');
const { createPanel } = await import('../server/panel.mjs');
const { sha256 } = await import('../server/store.mjs');
const { phasesOf, PhaseTracker, PRESETS, troubleIn } = await import('../shared/phases.mjs');
const { checkDefinition } = await import('../shared/definition.mjs');
const { demoChanges, demoStores } = await import('./demo-listing.mjs');

const ROOT = path.join(import.meta.dirname, '..');
const PORT = Number(process.env.PORT || 4971);
const PAUSE = Number(process.env.PAUSE || 2) * 1000;
const LANGUAGE = process.env.DEMO_LANGUAGE === 'es' ? 'es' : 'en';
const BIG = Boolean(process.env.DEMO_BIG);
const FIRST = Boolean(process.env.DEMO_FIRST);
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
write('mac/accounts.json', { accounts: FIRST ? [] : [{ type: 'google', id: 'main', name: say('My Play Console', 'Mi Play Console'), key: '~/keys/play.json' }, { type: 'apple', id: 'main', name: say('My Apple account', 'Mi cuenta de Apple'), team: 'AB12CD34EF', keyId: 'DEMO123456', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key: '~/keys/AuthKey_DEMO123456.p8' }] });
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
      ...['google-play', 'testflight', 'android-build', 'ios-build', 'ios-simulator', 'google-play-status', 'google-play-listing', 'app-store-listing', 'google-play-production', 'google-play-rollout', 'app-store-review', 'app-store-release', 'apple-device'].map((id) => ({ id, recipe: id })),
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
      action('release-android', 'release', 'Android → Play', say('Builds the AAB on this Mac and uploads it to internal testing on Google Play.', 'Compila el AAB en esta Mac y lo sube a la prueba interna de Google Play.'), { ...release, platform: 'android', bumps: ['android'], phases: 'android-release' }),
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
if (FIRST) {
  definitions.splice(0, Infinity, {
    id: 'tempo', name: 'Tempo', folder: '~/dev/tempo', icon: 'app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', packages: { android: 'com.example.tempo' }, setup: { kind: 'android' },
    versions: { version: { file: 'app/build.gradle.kts', pattern: 'versionName = "([\\d.]+)"' }, android: last }, actions: [{ id: 'android-build', recipe: 'android-build' }],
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
  google_play_listing: ["Driving the lane 'android google_play_listing' 🚀", say('── Looking at Google Play', '── Mirando Google Play'), say('── Texts', '── Textos'), 'es-419: short_description', say('── Screenshots', '── Capturas'), 'en-US: phoneScreenshots, 4', say('── Publishing', '── Publicando')],
  app_store_listing: ["Driving the lane 'ios app_store_listing' 🚀", '--- Step: app_store_connect_api_key ---', say('── Looking at the App Store', '── Mirando la App Store'), say('── Texts', '── Textos'), 'es-MX: promotional_text'],
  simulator_build: ["Driving the lane 'ios simulator_build' 🚀", 'Installing CocoaPods', '── Building for the simulator', '▸ Compiling Trail', '── Packing'],
  google_play_production: ["Driving the lane 'android google_play_production' 🚀", say('── Checking Google Play', '── Revisando Google Play'), say('2.3.0 (57) is in internal testing, and production has 2.2.0 (55)', 'La 2.3.0 (57) está en la prueba interna, y producción tiene la 2.2.0 (55)'), say('── Sending it to production', '── Mandándola a producción')],
  google_play_rollout: ["Driving the lane 'android google_play_rollout' 🚀", say('── Checking Google Play', '── Revisando Google Play'), say('── Changing who gets it', '── Cambiando a quién le llega')],
  app_store_review: ["Driving the lane 'ios app_store_review' 🚀", '--- Step: app_store_connect_api_key ---', say('── Checking App Store Connect', '── Revisando App Store Connect'), say('2.3.0 (61) is ready in TestFlight, and it is the one that goes', 'La 2.3.0 (61) está lista en TestFlight, y es la que va'),
    say('── Preparing the version', '── Preparando la versión'), say("What's new is in en-US, es-MX", 'Las novedades están en en-US, es-MX'), say('── Reading the listing', '── Leyendo la ficha'), '--- Step: check_app_store_metadata ---', '✅  Passed: No placeholder text', say('── Sending it to review', '── Mandándola a revisión')],
  app_store_release: ["Driving the lane 'ios app_store_release' 🚀", '--- Step: app_store_connect_api_key ---', say('── Checking App Store Connect', '── Revisando App Store Connect'), say('── Changing who gets it', '── Cambiando a quién le llega')],
  apple_device: ["Driving the lane 'ios apple_device' 🚀", '--- Step: app_store_connect_api_key ---', say('── Checking your Apple account', '── Revisando tu cuenta de Apple'), say('── Registering it', '── Registrándolo'), say("Apple allows 100 of each kind a year, and one can't be taken out until the membership is renewed. In a new membership, from the 11th on it takes up to 3 days to process each one", 'Apple permite 100 de cada tipo al año, y no se puede quitar ninguno hasta que se renueva la membresía. En una membresía nueva, del 11 en adelante tarda hasta 3 días en procesar cada uno')],
};
/** What each lane leaves said when it goes well, [English, Spanish], as the real ones do. It goes whole in the stand-in. */
const summaryOf = (lane, code, asked, device) => ({
  google_play_listing: () => ['Google Play has it. It can take a few hours to show up', 'Google Play ya lo tiene. Puede tardar unas horas en verse'],
  app_store_listing: () => ['It is saved in version 2.3.0 of the App Store. People see it when that version goes out', 'Quedó guardado en la versión 2.3.0 de la App Store. La gente lo ve cuando esa versión salga'],
  google_play: () => (asked.track === 'alpha' ? [`2.3.0 (${code}) is now in closed testing on Google Play`, `La 2.3.0 (${code}) ya está en la prueba cerrada de Google Play`] : [`2.3.0 (${code}) is now in internal testing on Google Play`, `La 2.3.0 (${code}) ya está en la prueba interna de Google Play`]),
  testflight_beta: () => [`2.3.0 (${code}) is on its way to TestFlight: Apple takes a few minutes to process it`, `La 2.3.0 (${code}) va camino a TestFlight: Apple tarda unos minutos en procesarla`],
  google_play_production: () => (asked.rollout === '100' ? ['2.3.0 (57) goes out to everyone on Google Play, as soon as Google reviews it', 'La 2.3.0 (57) les llega a todos en Google Play en cuanto Google la revise']
    : [`2.3.0 (57) goes out to ${asked.rollout}% of the people who have the app, as soon as Google reviews it`, `La 2.3.0 (57) le llega al ${asked.rollout}% de la gente que tiene la app en cuanto Google la revise`]),
  google_play_rollout: () => ({ halt: ['2.3.0 (57) is stopped: nobody else gets it, and whoever has it keeps it', 'La 2.3.0 (57) quedó detenida: no le llega a nadie más, y quien la tiene la conserva'], 100: ['2.3.0 (57) now reaches everyone who has the app', 'La 2.3.0 (57) ya les llega a todos los que tienen la app'] })[asked.to]
    ?? [`2.3.0 (57) now reaches ${asked.to}% of the people who have the app`, `La 2.3.0 (57) ya le llega al ${asked.to}% de la gente que tiene la app`],
  app_store_review: () => ({ manual: ["2.3.0 (61) is waiting for Apple's review, and then waits for you to release it", 'La 2.3.0 (61) espera la revisión de Apple, y después espera a que la lances'], phased: ["2.3.0 (61) is waiting for Apple's review, and then goes out little by little, in 7 days", 'La 2.3.0 (61) espera la revisión de Apple, y después sale poco a poco, en 7 días'] })[asked.release]
    ?? ["2.3.0 (61) is waiting for Apple's review, and reaches everyone as soon as they approve it", 'La 2.3.0 (61) espera la revisión de Apple, y les llega a todos en cuanto la aprueben'],
  app_store_release: () => ({ pause: ['2.3.0 (61) is paused at 1%: no other phone updates to it by itself', 'La 2.3.0 (61) está pausada en el 1%: ningún otro teléfono se actualiza solo a ella'], resume: ['2.3.0 (61) goes on little by little, and today it reaches 1% of the phones', 'La 2.3.0 (61) sigue saliendo poco a poco, y hoy le llega al 1% de los teléfonos'],
    everyone: ['2.3.0 (61) now reaches everyone, without waiting for the 7 days', 'La 2.3.0 (61) ya les llega a todos, sin esperar los 7 días'] })[asked.what] ?? ['2.3.0 (61) is on its way to everyone in the App Store, where it can take some hours to show up', 'La 2.3.0 (61) va camino a todos en la App Store, donde puede tardar unas horas en aparecer'],
  apple_device: () => [`${device?.name} is registered: the next 'Signed iOS app' can be installed on it`, `${device?.name} quedó registrado: la próxima «App firmada de iOS» se puede instalar en él`],
})[lane]?.();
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
const summaryOf = ${summaryOf};
const [platform, lane, settings, ...rest] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(settings.slice(9), 'utf8'));
const asked = Object.fromEntries(rest.map((one) => [one.slice(0, one.indexOf(':')), one.slice(one.indexOf(':') + 1)]));
(async () => {
  const code = (platform === 'android' ? s.lastAndroid : s.lastIos) + 1;
  if (s.listing) fs.writeFileSync('${path.join(box, 'published')}', '');
  // They are told as the ones of Trail. What takes a version one step further says the one that goes.
  const named = (line) => (s.goes ? line.replace(/2\\.3\\.0 \\(\\d+\\)/g, s.goes.version + ' (' + s.goes.build + ')') : line);
  const summary = summaryOf(lane, code, asked, s.device)?.map(named);
  await talk([...(lines[lane] ?? lines[platform + ' ' + lane] ?? ['${say('Done', 'Listo')}']).map(named), ...(summary ? [summary[s.language === 'es' ? 1 : 0]] : [])], ${PAUSE});
  const builds = /play$|_beta$|_build$/.test(lane);
  const kinds = !builds ? [] : lane === 'simulator_build' ? ['zip'] : platform === 'ios' ? ['ipa'] : s.format === 'both' ? ['apk', 'aab'] : [s.format ?? 'aab'];
  const size = { aab: 38412907, apk: 61240118, ipa: 41250113, zip: 52117420 };
  for (const kind of kinds) fs.writeFileSync(s.output + '/' + [s.app, s.flavor, { tempo: '0.9.0', roast: '1.8.1', harbor: '2.4.1' }[s.app] ?? '2.3.0', code].filter(Boolean).join('-') + '.' + kind, Buffer.alloc(size[kind], 1));
  if (summary) fs.writeFileSync(s.result, JSON.stringify({ ...(builds ? { [platform]: code } : {}), summary: { en: summary[0], es: summary[1] } }));
})();
`, 0o755);
// Java, for the key of an app that isn't on Google Play yet: it only leaves its file.
write('tools/keytool', '#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = -keystore ] && : > "$2"; shift; done\n', 0o755);
// One check that fails, to see it happen.
write('tools/tsc', `#!/bin/sh\nsleep ${PAUSE / 1000}\necho "src/trail/elevation.ts(41,18): error TS2551: Property 'metres' does not exist on type 'Point'. Did you mean 'meters'?"\nexit 2\n`, 0o755);
write('tools/npm', '#!/bin/sh\nmkdir -p node_modules\necho "added 1284 packages in 9s"\n', 0o755);
// The one of Xcode that knows the iPhones: one on the table, and two that are somewhere else.
const phone = (name, deviceType, marketingName, udid, state) => ({ hardwareProperties: { deviceType, marketingName, udid }, connectionProperties: { tunnelState: state }, deviceProperties: { name } });
write('tools/devices.json', { result: { devices: [
  phone(say('Ana’s iPhone', 'iPhone de Ana'), 'iPhone', 'iPhone 17 Pro', '00008150-000D4C8E2E47801C', 'connected'), phone(say('Studio iPad', 'iPad del estudio'), 'iPad', 'iPad mini (A17 Pro)', '00008130-001C396A0A81401E', 'unavailable'),
  phone(say('Old iPhone', 'iPhone viejo'), 'iPhone', 'iPhone 8', 'a3c1f09b7d5e2468ace013579bdf2468ace01357', 'unavailable'),
] } });
write('tools/xcrun', `#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = --json-output ] && sleep ${PAUSE / 2000} && cp "$(dirname "$0")/devices.json" "$2"; shift; done\n`, 0o755);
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
    demoStores(this, { published: path.join(box, 'published'), sold: Boolean(process.env.DEMO_SOLD), ...(process.env.DEMO_REVIEW ? { named: false } : {}) });
  }

  look() {
    this.toolbox.load();
    return this.sync();
  }

  async show() {}

  /** What the stores would say to each account: Trail is there, Roast has not invited this one, and nobody knows the rest. */
  async checkAccount({ type, app, file }) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE));
    if (type === 'signing') return file.includes('Downloads') ? { ok: false, why: 'fields', missing: ['storePassword'] } : { ok: true };
    if (app === 'com.example.trail') return { ok: true, ...(type === 'apple' ? { name: 'Trail' } : {}) };
    return { ok: false, why: type === 'google' && app === 'com.example.roast' ? 'invite' : 'first' };
  }

  /** What the stores would answer. No real one is asked for anything. */
  async askStore(platform, id) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE / 2));
    const said = SHELVES[id]?.[platform];
    if (!said) return { id, at: Date.now(), ...(platform === 'android' ? { tracks: [], error: `Google Play doesn't know ${id} yet` } : { whole: false, testflight: [], versions: [], error: `App Store Connect has no app with ${id}` }), reason: 'missing' };
    return structuredClone({
      id, at: Date.now(), ...said, ...(said.versions && { testflight: said.testflight.map(processed), versions: said.versions.map(reviewed) }),
      ...(said.tracks && { tracks: said.tracks.map((one) => ({ ...one, releases: one.releases.map(letOut) })) }),
    });
  }

  /** What is launched here moves its version along, as it would in its store. */
  async launch(asked) {
    await super.launch(asked);
    const run = this.runs.get(asked.id);
    if (!run) return;
    const { onEnd } = run;
    run.onEnd = (ended) => {
      // «This Mac» isn't an app, and nothing of it is in a store.
      const app = this.apps.get(asked.app);
      if (app && ended.info.result.status === 'ok') moveAlong(app, asked, ended.info.result.after ?? {});
      onEnd(ended);
    };
  }
}

// ── the stores ───────────────────────────────────────────────────────────────

const daysAgo = (days) => Date.now() - days * 86_400e3;
const release = (version, build, status = 'completed', more = {}) => ({ version, build, status, fraction: null, review: 'out', notes: null, language: null, at: null, ...more });
const track = (name, ...releases) => ({ track: name, releases });
const fine = { error: null, reason: null };
const connect = { ...fine, app: '6446998023', whole: true };
const build = (version, number, days, more = {}) => ({ version, build: number, state: 'ready', outside: null, at: daysAgo(days), ...more });
const version = (number, one, state, more = {}) => ({ version: number, build: one, state, release: 'auto', phased: null, on: null, notes: null, at: null, ...more });
const HELD = Boolean(process.env.DEMO_REVIEW);
/** Trail has a version ahead in testing in both stores. Harbor, one that reaches some people and another in review. Roast, a store that says no. */
const SHELVES = {
  'com.example.trail': {
    android: { ...fine, tracks: [track('internal', release('2.3.0', 57)), track('production', ...(HELD ? [release('2.2.1', 56, 'completed', { review: 'refused' })] : []), release('2.2.0', 55, 'completed', { at: daysAgo(25) }))] },
    ios: { ...connect, testflight: [build('2.3.0', 61, 2), build('2.2.0', 58, 27)], versions: [version('2.2.0', 58, 'live', { at: daysAgo(24) })] },
  },
  'com.example.harbor': {
    android: { ...fine, tracks: [track('internal', release('2.4.0', 34)), track(say('captains', 'capitanes'), release('2.4.0', 34)), track('production', release('2.4.0', 34, 'inProgress', { fraction: 0.2, at: daysAgo(3), ...(HELD ? { review: 'reviewing' } : {}) }), release('2.3.1', 22, 'completed', { at: daysAgo(12) }))] },
    ios: { ...connect, testflight: [build('2.4.1', 29, 0.01, { state: 'processing' }), build('2.4.0', 27, 3.7)], versions: [version('2.4.0', 27, 'review', { release: 'manual', at: daysAgo(1) }), version('2.3.1', 21, 'live', { at: daysAgo(11) })] },
  },
  'com.example.roast': { android: { tracks: [], error: "Google Play doesn't let that account into com.example.roast", reason: 'permission' } },
};

/** Each store takes its time too: what gets there is processed, and what is sent is reviewed, a while after. */
const MINUTE = 60e3;
const letOut = (one) => (one.review === 'reviewing' && one.sentAt && Date.now() - one.sentAt > MINUTE ? { ...one, review: 'out' } : one);
const processed = (one) => (one.sentAt && Date.now() - one.sentAt > MINUTE / 3 ? { ...one, state: 'ready' } : one);
function reviewed(one) {
  const since = one.sentAt ? Date.now() - one.sentAt : 0;
  if (since < MINUTE / 3) return one;
  if (since < MINUTE) return { ...one, state: 'review' };
  return one.release === 'manual' ? { ...one, state: 'approved', at: null } : { ...one, state: 'live', at: one.sentAt + MINUTE, phased: one.release === 'phased' ? { state: 'active', day: 1 } : null };
}

function moveAlong(app, { action: id, inputs }, after) {
  const { recipe, bumps } = app.actions.find((one) => one.id === id);
  const { android, ios } = SHELVES[app.packages.android ?? app.packages.ios] ?? {};
  const now = Date.now();
  const place = (name) => android.tracks.find((one) => one.track === name) ?? android.tracks[android.tracks.push(track(name)) - 1];
  const people = android?.tracks && (() => place('production').releases.filter((one) => one.status === 'completed'));
  if (android?.tracks && bumps.includes('android') && after.android) place(inputs.track ?? 'internal').releases = [release(after.version, after.android)];
  if (ios && bumps.includes('ios') && after.ios) ios.testflight.unshift(build(after.version, after.ios, 0, { state: 'processing', sentAt: now }));
  if (recipe === 'google-play-production') {
    const [one] = place(inputs.from).releases;
    const share = Number(inputs.rollout) / 100;
    // Google never says since when. The panel knows, because it went out from here.
    const sent = { ...one, at: null, review: 'reviewing', sentAt: now };
    if (one) place('production').releases = share < 1 ? [{ ...sent, status: 'inProgress', fraction: share }, ...people()] : [sent];
  }
  if (recipe === 'google-play-rollout') {
    const [one, ...rest] = place('production').releases;
    if (inputs.to === '100') place('production').releases = [{ ...one, at: null, status: 'completed', fraction: null }];
    else place('production').releases = [{ ...one, ...(inputs.to === 'halt' ? { status: 'halted' } : { status: 'inProgress', fraction: Number(inputs.to) / 100 }) }, ...rest];
  }
  if (recipe === 'app-store-review') {
    const one = ios.testflight.map(processed).find((other) => other.state === 'ready');
    if (one) ios.versions = [version(one.version, one.build, 'waiting', { release: inputs.release, at: now, sentAt: now }), ...ios.versions.map(reviewed).filter((other) => other.state === 'live')];
  }
  if (recipe === 'app-store-release') {
    const all = ios.versions.map(reviewed).map(({ sentAt, ...one }) => one);
    const phased = (state) => all.map((one) => (one.phased ? { ...one, phased: { ...one.phased, state } } : one));
    if (inputs.what === 'release') ios.versions = all.filter((one) => one.state === 'approved').slice(0, 1).map((one) => ({ ...one, state: 'live', at: now }));
    else ios.versions = phased({ pause: 'paused', resume: 'active', everyone: 'complete' }[inputs.what]);
  }
}

// ── the panel ────────────────────────────────────────────────────────────────

const open = process.env.DEMO_LAN !== '0';
const container = process.env.DEMO_LAN === 'container';
const panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared'), reach: () => ({ lan: open, addresses: open && !container ? [`http://192.168.1.20:${PORT}`] : [], container }) });
panel.store.setToken('mac', sha256(TOKEN));
if (!process.env.DEMO_START) {
  panel.store.setSetting('password', await hashPassword('demo demo demo'));
  panel.store.setSetting('password-at', String(Date.now() - 26 * 24 * 3600e3));
  panel.store.setSetting('recovery', JSON.stringify({ print: recoveryPrint('DEMO0-DEMO1-DEMO2-DEMO3-DEMO4').toString('base64url'), at: Date.now() - 26 * 24 * 3600e3 }));
}

const HOUR = 3600e3;
const past = (hours, appId, actionId, status, minutes, { version, android, ios, inputs = {}, branch = null, commit = null, output = null, summary = null, files = [] }) => {
  if (!definitions.some((d) => d.id === appId)) return;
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
const REFUSED = { en: "Google Play doesn't let that account into com.example.trail. Invite its email in Play Console → Users and permissions, with 'Release apps to testing tracks'.", es: 'Google Play no deja entrar a com.example.trail con esa cuenta. Invita su correo en Play Console → Usuarios y permisos, con «Lanzar apps para segmentos de prueba».' };
past(74, 'trail', 'google-play', 'failed', 0.4, { version: '2.3.0', android: 57, inputs: { track: 'internal' }, summary: REFUSED, output: `Driving the lane 'android google_play' 🚀\n--- Step: google_play_track_version_codes ---\n\n\u001b[31m[!] ${say(REFUSED.en, REFUSED.es)}\u001b[0m` });
past(52, 'trail', 'testflight', 'failed', 6.1, { version: '2.3.0', ios: 60, output: [...LINES.testflight_beta.slice(0, 6), '', "❌  /Users/you/dev/trail/ios/Trail/HeartRate.swift:32:17: cannot find type 'HeartSample' in scope", '', '    init(sample: HeartSample) {', '                 ^', '', '** ARCHIVE FAILED **', 'Exit status: 65', '', '\u001b[31m[!] Error building the application - see the log above\u001b[0m'].join('\n') });
past(29, 'trail', 'android-build', 'failed', 0.7, { version: '2.3.0', android: 57, inputs: { format: 'apk', phones: 'all' }, output: '── Dependencies\n   $ npm ci --prefer-offline --no-audit --no-fund\nnpm error code ENOTFOUND\nnpm error syscall getaddrinfo\nnpm error errno ENOTFOUND\nnpm error network request to https://registry.npmjs.org/expo failed, reason: getaddrinfo ENOTFOUND registry.npmjs.org\nnpm error network This is a problem related to network connectivity.\n✖ npm failed with code 1' });
past(25 * 24, 'trail', 'google-play-production', 'ok', 0.3, { version: '2.2.0', android: 55, inputs: { from: 'internal', rollout: '100' }, summary: { en: '2.2.0 (55) goes out to everyone on Google Play, as soon as Google reviews it', es: 'La 2.2.0 (55) les llega a todos en Google Play en cuanto Google la revise' } });
past(50, 'trail', 'testflight', 'ok', 12.4, { version: '2.3.0', ios: 61, files: [['trail-2.3.0-61.ipa', 'ipa', 41250113]] });
past(49, 'trail', 'google-play', 'ok', 6.6, { version: '2.3.0', android: 57, inputs: { track: 'internal', profile: 'production' }, summary: { en: '2.3.0 (57) is now in internal testing on Google Play', es: 'La 2.3.0 (57) ya está en la prueba interna de Google Play' }, files: [['trail-2.3.0-57.aab', 'aab', 38412907]] });
past(28, 'trail', 'android-build', 'ok', 4.1, { version: '2.3.0', android: 57, inputs: { format: 'apk', phones: 'all', profile: 'staging' }, branch: 'develop', files: [['trail-2.3.0-57.apk', 'apk', 61240118]] });
for (let i = 0; BIG && i < 26; i++) {
  const [id, bump] = [['release-both', 'both'], ['release-android', 'android'], ['release-ios', 'ios']][i % 3];
  past(300 - i * 9, 'harbor', id, i % 7 === 3 ? 'failed' : 'ok', 6 + (i % 5) * 2.3, { version: i < 14 ? '2.3.1' : '2.4.0', ...(bump === 'ios' ? {} : { android: 9 + i }), ...(bump === 'android' ? {} : { ios: 4 + i }), ...(i % 7 === 3 ? { output: gradle("Execution failed for task ':app:uploadNativeSymbolsRelease'.", "> Process 'command 'npx'' finished with non-zero exit value 2").replace('FAILURE', "> Task :app:uploadNativeSymbolsRelease FAILED\nerror: the argument '--skip-on-conflict' cannot be used multiple times\n\nUsage: symbols upload [OPTIONS]\n\nFAILURE") } : { files: [[`harbor-${i}.aab`, 'aab', 64040000 + i * 12345]] }) });
}
past(5, 'roast', 'google-play', 'ok', 5.1, { version: '1.8.1', android: 41, inputs: { track: 'alpha', flavor: 'cafe' }, files: [['roast-cafe-1.8.1-41.aab', 'aab', 24120044]] });

const server = http.createServer(panel.handle);
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
const agent = new DemoAgent({ config: { url: `http://127.0.0.1:${PORT}`, token: TOKEN, tunnel: false, language: LANGUAGE, projects: ['~/dev'] }, base, env: { ...process.env, PATH: `${path.join(box, 'tools')}:${process.env.PATH}` }, ...(asks ? {} : { confirm: async () => true }) });
// Without a screen, the window to choose a key ends up with one that was just downloaded.
if (!asks) {
  write('Downloads/play-key.json', { type: 'service_account', client_email: 'releases@my-other-project.iam.gserviceaccount.com' });
  write('Downloads/AuthKey_DEMO654321.p8', '-----BEGIN PRIVATE KEY-----\n');
  write('Downloads/key.properties', 'storeFile=upload.jks\nkeyAlias=upload\n');
  agent.pickFile = async ({ ends }) => path.join(box, 'Downloads', { json: 'play-key.json', p8: 'AuthKey_DEMO654321.p8' }[ends] ?? 'key.properties');
}
await agent.start();
while (!agent.connected) await new Promise((resolve) => setTimeout(resolve, 50));
panel.store.orderApps(['trail', 'roast', ...(BIG ? ['harbor'] : [])]);
await demoChanges(async (method, route, body) => (await agent.client.request(method, route, { body, headers: typeof body === 'string' ? { 'Content-Type': 'application/json' } : {} })).json(), panel.store);
// Something for everybody, asked from a terminal, with two files that are in no commit: it waits for whoever opens the page.
await fetch(`http://127.0.0.1:${PORT}/api/runs`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ app: 'trail', action: 'ota' }) });
if (process.env.DEMO_MOVED) {
  write('dev/trail/map.txt', 'x');
  for (const args of [['add', 'map.txt'], ['commit', '-q', '-m', say('fix(map): wrong names in two parks', 'fix(mapa): nombres mal puestos en dos parques')]]) execFileSync('git', ['-C', path.join(box, 'dev/trail'), '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', ...args]);
  write('dev/trail/change-2.txt', '');
  await agent.sync();
}
if (process.env.DEMO_REMOTE) {
  const about = process.env.DEMO_REMOTE === 'public' ? { kind: 'cloudflare', address: 'https://panel.example.com' } : { kind: 'tailscale', address: 'https://my-mac.tail1234.ts.net' };
  await fetch(`http://127.0.0.1:${PORT}/mac/remote`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...about, person: true }) });
}
// Somebody already looked at each app, so the list knows what is going on in the stores.
await Promise.all(definitions.map(({ id }) => fetch(`http://127.0.0.1:${PORT}/api/apps/${id}/stores`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } })));
if (process.env.DEMO_ASLEEP) {
  await agent.stop();
  while (panel.agent.online) await new Promise((resolve) => setTimeout(resolve, 200));
}
if (process.env.DEMO_START) {
  const { code } = await (await fetch(`http://127.0.0.1:${PORT}/mac/code`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } })).json();
  console.log(`The demo is at http://localhost:${PORT}, and its password is created at: http://localhost:${PORT}/#/start/${code}`);
} else console.log(`The demo is at http://localhost:${PORT}, and its password is: demo demo demo`);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    fs.rmSync(box, { recursive: true, force: true });
    process.exit(0);
  });
}
