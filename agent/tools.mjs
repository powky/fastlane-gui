// The programs that builds need: which ones each project asks for, where they are on this machine, and how to install
// the ones that are missing. What is found stays in ~/.fastlane-gui/tools.json, and every run starts with it: it
// doesn't matter whether a terminal of yours knows where Java or the Android SDK are.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { HOME, writeFile } from './config.mjs';
import { readText } from './files.mjs';

const MAC = process.platform === 'darwin';

/** Where installers usually leave things, for what isn't in the PATH. The tests empty it: what they count on is what they put. */
export const PLACES = [
  ...(MAC ? ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin'] : ['/home/linuxbrew/.linuxbrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin']),
  ...['.local/bin', '.bun/bin', 'Library/pnpm', '.local/share/pnpm', '.volta/bin', '.asdf/shims', '.local/share/mise/shims', '.rbenv/shims', '.rbenv/bin', '.fastlane/bin', 'flutter/bin', 'development/flutter/bin', 'fvm/default/bin'].map((place) => path.join(HOME, place)),
];

const major = (version) => Number(/^(?:1\.)?(\d+)/.exec(version ?? '')?.[1]) || 0;
/** Whether a version is the one asked for, or one of its family: 22.4.1 is a 22. */
const fits = (version, wanted) => version === wanted || version?.startsWith(`${wanted}.`);
const newest = (a, b) => b.localeCompare(a, 'en', { numeric: true });

const isFile = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
const isFolder = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isDirectory() ?? false;
const namesIn = (folder) => {
  try {
    return fs.readdirSync(folder);
  } catch {
    return [];
  }
};

function run(command, args, { env = process.env, cwd = '/', timeout = 20_000 } = {}) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout, env, cwd, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => resolve(error ? null : `${stdout}\n${stderr}`));
  });
}

// ── finding ──────────────────────────────────────────────────────────────────

const foldersOf = (env) => [...new Set([...(env.PATH ?? '').split(':'), ...PLACES])].filter((folder) => folder.startsWith('/'));

function which(name, folders) {
  for (const folder of folders) {
    const file = path.join(folder, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (isFile(file)) return file;
    } catch {
      /* not here */
    }
  }
  return null;
}

/** The version of a program. Homebrew says it in the path; the others are asked, once for each copy. */
async function versionOf(file, env, known) {
  const real = fs.realpathSync(file);
  const brewed = /\/(?:Cellar|Caskroom)\/[^/]+\/(\d[\w.]*)/.exec(real)?.[1];
  if (brewed) return brewed;
  const stamp = `${real} ${fs.statSync(real).mtimeMs}`;
  if (known?.stamp === stamp) return known.version;
  // From nowhere: some programs, like Yarn, start with whatever the folder they are called from tells them to.
  const said = await run(file, ['--version'], { env: { ...env, YARN_IGNORE_PATH: '1' }, cwd: '/' });
  return /\d+(?:\.\d+)+/.exec(said ?? '')?.[0] ?? null;
}

/** Every Java of this machine: [{ home, version, major }], read from its own `release` file. */
export function findJavas(env = process.env) {
  const homes = [
    env.JAVA_HOME,
    ...(MAC
      ? [
          ...['/Library/Java/JavaVirtualMachines', path.join(HOME, 'Library/Java/JavaVirtualMachines')].flatMap((base) => namesIn(base).map((name) => path.join(base, name, 'Contents/Home'))),
          ...['/opt/homebrew/opt', '/usr/local/opt'].flatMap((base) => namesIn(base).filter((name) => /^openjdk(@\d+)?$/.test(name)).map((name) => path.join(base, name, 'libexec/openjdk.jdk/Contents/Home'))),
          '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
        ]
      : [...namesIn('/usr/lib/jvm').map((name) => path.join('/usr/lib/jvm', name)), '/opt/android-studio/jbr']),
    ...namesIn(path.join(HOME, '.sdkman/candidates/java')).map((name) => path.join(HOME, '.sdkman/candidates/java', name)),
    ...namesIn(path.join(HOME, '.local/share/mise/installs/java')).map((name) => path.join(HOME, '.local/share/mise/installs/java', name)),
  ].filter(Boolean);
  const found = new Map();
  for (const home of homes) {
    const version = /^JAVA_VERSION="([^"]+)"/m.exec(readText(path.join(home, 'release')) ?? '')?.[1];
    if (!version || !isFile(path.join(home, 'bin/javac'))) continue;
    const real = fs.realpathSync(home);
    if (!found.has(real)) found.set(real, { home, version, major: major(version) });
  }
  return [...found.values()];
}

/** Since which Gradle each Java works: with an older one it fails with «Unsupported class file major version». */
const GRADLE_JAVA = [[9, 1, 25], [8, 14, 24], [8, 10, 23], [8, 8, 22], [8, 5, 21], [8, 3, 20], [7, 6, 19], [7, 5, 18], [7, 3, 17], [7, 0, 16], [6, 7, 15]];

/** The range of Java that a project can build with: { min, max }. */
export function javaRange(android) {
  const [big, small = 0] = (android?.gradle ?? '8.14').split('.').map(Number);
  const max = big > 9 ? 99 : GRADLE_JAVA.find(([a, b]) => big > a || (big === a && small >= b))?.[2] ?? 11;
  return { min: big >= 8 ? 17 : big === 7 ? 11 : 8, max };
}

/** The Java for a project: the one it asks for, yours if it works, or the closest one that does. */
export function javaFor({ android, pins = {} }, javas, env = process.env) {
  const asked = Number(pins.java ? major(pins.java) : android?.java) || null;
  const { min, max } = javaRange(android);
  const good = javas.filter((java) => java.major >= min && java.major <= max);
  return (
    javas.find((java) => asked && java.major === asked) ?? good.find((java) => java.home === env.JAVA_HOME) ?? [17, 21].map((wanted) => good.find((java) => java.major === wanted)).find(Boolean) ?? good.sort((a, b) => a.major - b.major)[0] ?? null
  );
}

export function findAndroidSdk(env = process.env) {
  const places = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT, path.join(HOME, 'Library/Android/sdk'), path.join(HOME, 'Android/Sdk'), '/opt/homebrew/share/android-commandlinetools', '/usr/lib/android-sdk'];
  const home = places.find((place) => place && (isFolder(path.join(place, 'platforms')) || isFolder(path.join(place, 'platform-tools'))));
  if (!home) return null;
  return {
    home, licensed: isFile(path.join(home, 'licenses/android-sdk-license')), tools: isFile(path.join(home, 'cmdline-tools/latest/bin/sdkmanager')),
    version: namesIn(path.join(home, 'platforms')).map((name) => /^android-(\d+)/.exec(name)?.[1]).filter(Boolean).sort(newest)[0] ?? null,
  };
}

const XCODE = /^Xcode.*\.app$/;
/** Every Xcode of this Mac: [{ developer, version }]. The first is the one in use. */
export async function findXcodes() {
  if (!MAC) return [];
  const selected = (await run('/usr/bin/xcode-select', ['-p']))?.trim() ?? '';
  const others = namesIn('/Applications').filter((name) => XCODE.test(name)).sort(newest).map((name) => path.join('/Applications', name, 'Contents/Developer'));
  const out = [];
  for (const developer of [...new Set([selected, ...others])]) {
    const version = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)/.exec(readText(path.join(developer, '../version.plist')) ?? '')?.[1];
    if (version && isFile(path.join(developer, 'usr/bin/xcodebuild'))) out.push({ developer, version, selected: developer === selected });
  }
  return out;
}

/** Where version managers keep each version of a program, to use the one a project asks for. */
const MANAGED = {
  node: ['.local/share/fnm/node-versions/v*/installation/bin', 'Library/Application Support/fnm/node-versions/v*/installation/bin', '.nvm/versions/node/v*/bin', '.local/share/mise/installs/node/*/bin', '.asdf/installs/nodejs/*/bin', '.volta/tools/image/node/*/bin'],
  ruby: ['.rbenv/versions/*/bin', '.local/share/mise/installs/ruby/*/bin', '.asdf/installs/ruby/*/bin', '.rvm/rubies/ruby-*/bin'],
  flutter: ['fvm/versions/*/bin', '.fvm/versions/*/bin', '.local/share/mise/installs/flutter/*/bin', '.asdf/installs/flutter/*/bin'],
};

/** The folder with the version of a program that a project asks for, or null. */
export function managed(tool, wanted) {
  const found = [];
  for (const pattern of MANAGED[tool] ?? []) {
    const [before, after] = pattern.split('*');
    const base = path.join(HOME, path.dirname(`${before}x`));
    const start = path.basename(`${before}x`).slice(0, -1);
    for (const name of namesIn(base)) {
      const version = /\d+(?:\.\d+)*/.exec(name.slice(start.length))?.[0];
      const folder = path.join(base, `${name}${after}`);
      if (name.startsWith(start) && fits(version, wanted) && isFile(path.join(folder, tool))) found.push({ version, folder });
    }
  }
  return found.sort((a, b) => newest(a.version, b.version))[0]?.folder ?? null;
}

// ── what there is ────────────────────────────────────────────────────────────

const brew = (...packages) => ({ brew: packages });
const cask = (...packages) => ({ cask: packages });

/**
 * Each program: its name, what it is for, and how Homebrew calls it. `platform` is the one that needs it, when it isn't
 * for both, and `how` is for what nobody can install for you.
 */
export const TOOLS = {
  xcode: { label: 'Xcode', platform: 'ios', what: 'Builds and signs iOS apps', how: 'Install it from the App Store, open it once and accept its license.', link: 'https://apps.apple.com/app/xcode/id497799835' },
  brew: { label: 'Homebrew', what: 'Installs everything else', how: 'Paste in the terminal the command of its page.', link: 'https://brew.sh' },
  git: { label: 'git', what: 'Reads the branch and the commit of each build', command: 'git', install: brew('git') },
  node: { label: 'Node', what: 'Builds the JavaScript of the app', command: 'node', install: brew('node') },
  npm: { label: 'npm', what: 'Installs the packages of the project', command: 'npm', install: brew('node') },
  pnpm: { label: 'pnpm', what: 'Installs the packages of the project', command: 'pnpm', install: brew('pnpm') },
  yarn: { label: 'Yarn', what: 'Installs the packages of the project', command: 'yarn', install: brew('yarn') },
  bun: { label: 'Bun', what: 'Installs the packages of the project', command: 'bun', install: brew('oven-sh/bun/bun') },
  fastlane: { label: 'fastlane', what: 'Builds, signs and uploads', command: 'fastlane', install: brew('fastlane') },
  bundler: { label: 'Bundler', what: "Runs the project's own fastlane and CocoaPods", command: 'bundle', install: brew('ruby') },
  java: { label: 'Java', platform: 'android', what: 'Runs Gradle, which builds Android' },
  'android-sdk': { label: 'Android SDK', platform: 'android', what: 'Builds Android apps', link: 'https://developer.android.com/tools/sdkmanager' },
  'android-tools': { label: 'Android command-line tools', platform: 'android', what: 'With them Flutter also checks each bundle', link: 'https://developer.android.com/tools/sdkmanager' },
  flutter: { label: 'Flutter', what: 'Builds Flutter apps', command: 'flutter', install: cask('flutter'), link: 'https://docs.flutter.dev/get-started/install' },
  cocoapods: { label: 'CocoaPods', platform: 'ios', what: 'Installs the iOS libraries of the project', command: 'pod', install: brew('cocoapods') },
  carthage: { label: 'Carthage', platform: 'ios', what: 'Installs the iOS libraries of the project', command: 'carthage', install: brew('carthage') },
  xcodegen: { label: 'XcodeGen', platform: 'ios', what: 'Makes the Xcode project', command: 'xcodegen', install: brew('xcodegen') },
  tuist: { label: 'Tuist', platform: 'ios', what: 'Makes the Xcode project', command: 'tuist', install: brew('tuist') },
  ccache: { label: 'ccache', what: 'Remembers the C++ that was already compiled', command: 'ccache', install: brew('ccache') },
};
/** Handy, but nothing stops without them. */
export const EXTRAS = new Set(['ccache', 'android-tools']);

/** What a project needs to build for these platforms: { java: { min, max }, node: { wanted: '22' }, … }. */
export function needsOf(project, platforms = project.platforms) {
  const needs = {};
  const { kind, android, ios, js, pins = {} } = project;
  const bundled = Boolean(project.bundled);
  needs[bundled ? 'bundler' : 'fastlane'] = bundled && pins.ruby ? { wanted: pins.ruby } : {};
  if (js) {
    needs.node = pins.node ? { wanted: pins.node } : {};
    needs[js.manager] = {};
  }
  if (kind === 'flutter') needs.flutter = pins.flutter ? { wanted: pins.flutter } : {};
  if (platforms.includes('android')) {
    needs.java = { ...javaRange(android), ...(pins.java ? { wanted: pins.java } : {}) };
    needs['android-sdk'] = {};
    if (kind === 'flutter') needs['android-tools'] = {};
  }
  if (platforms.includes('ios') && MAC) {
    needs.xcode = pins.xcode ? { wanted: pins.xcode } : {};
    if (['expo', 'react-native'].includes(kind) || ios?.pods) needs.cocoapods = {};
    if (ios?.carthage) needs.carthage = {};
    if (ios?.generator) needs[ios.generator] = {};
  }
  return needs;
}

export class Toolbox {
  constructor(file, env = process.env) {
    this.file = file;
    this.env = env;
    this.load();
  }

  load() {
    try {
      this.known = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.stamp = fs.statSync(this.file).mtimeMs;
    } catch {
      this.known = null;
    }
    return this.known;
  }

  /** What the command of the terminal found out in the meantime. */
  refresh() {
    const at = fs.statSync(this.file, { throwIfNoEntry: false })?.mtimeMs ?? null;
    if (at !== null && at !== this.stamp) this.load();
  }

  /** Looks for everything again and remembers it. */
  async look() {
    const folders = foldersOf(this.env);
    const env = { ...this.env, PATH: folders.join(':') };
    const found = {};
    // Several say their version by starting a whole Ruby: a few at a time.
    const names = Object.entries(TOOLS).filter(([, tool]) => tool.command);
    for (let i = 0; i < names.length; i += 4) {
      await Promise.all(names.slice(i, i + 4).map(async ([id, { command }]) => {
        const file = which(command, folders);
        if (!file) return;
        const real = fs.realpathSync(file);
        found[id] = { path: file, version: await versionOf(file, env, this.known?.tools?.[id]), stamp: `${real} ${fs.statSync(real).mtimeMs}` };
      }));
    }
    const brewed = which('brew', folders);
    if (brewed) found.brew = { path: brewed, version: null };
    const xcodes = await findXcodes();
    const android = findAndroidSdk(this.env);
    this.known = {
      checkedAt: Date.now(), tools: found, javas: findJavas(this.env), android, xcodes,
      memory: Math.round(Number((await run(MAC ? '/usr/sbin/sysctl' : 'getconf', MAC ? ['-n', 'hw.memsize'] : ['_PHYS_PAGES']))?.trim() ?? 0) * (MAC ? 1 : 4096) / 1024 ** 3),
    };
    writeFile(this.file, `${JSON.stringify(this.known, null, 2)}\n`);
    this.stamp = fs.statSync(this.file).mtimeMs;
    return this.known;
  }

  /** Whether one need is covered: { ok, version, path, problem }. */
  check(id, { min = 17, max = 99, wanted } = {}) {
    const { tools = {}, javas = [], android = null, xcodes = [] } = this.known ?? {};
    const here = (version, place) => ({ ok: true, version, path: place });
    const missing = (problem, version = null) => ({ ok: false, version, path: null, problem });
    if (id === 'java') {
      if (!javas.length) return missing('is missing');
      const asked = wanted ? major(wanted) : null;
      const java = asked ? javas.find((one) => one.major === asked) : javas.find((one) => one.major >= min && one.major <= max);
      return java ? here(java.version, java.home) : missing(asked ? `the project asks for Java ${asked}` : max === 99 ? `it has to be ${min} or newer` : `it has to be between ${min} and ${max}`, javas.map((one) => one.major).join(', '));
    }
    if (id === 'android-sdk') return !android ? missing('is missing') : android.licensed ? here(android.version, android.home) : missing('its licenses are not accepted', android.version);
    if (id === 'android-tools') return android?.tools ? here(null, path.join(android.home, 'cmdline-tools/latest')) : missing('are missing from the Android SDK');
    if (id === 'xcode') {
      if (!xcodes.length) return missing('is missing');
      const one = wanted ? xcodes.find((xcode) => fits(xcode.version, wanted)) : xcodes[0];
      return one ? here(one.version, one.developer) : missing(`the project asks for Xcode ${wanted}`, xcodes[0].version);
    }
    if (wanted && MANAGED[id === 'bundler' ? 'ruby' : id]) {
      const name = id === 'bundler' ? 'ruby' : id;
      const folder = managed(name, wanted);
      if (folder) return here(wanted, folder);
      // Another version of the same family builds almost always: it is said, and nothing stops.
      if (tools[id]) return fits(tools[id].version, wanted) ? here(tools[id].version, tools[id].path) : { ...here(tools[id].version, tools[id].path), note: `the project asks for ${wanted}` };
    }
    return tools[id] ? here(tools[id].version, tools[id].path) : missing('is missing');
  }

  /** The programs that matter on this machine, whether they are there or not. */
  names() {
    return Object.keys(TOOLS).filter((id) => (id !== 'xcode' && id !== 'cocoapods') || MAC);
  }

  /** The state of everything that a project of a kind needs: [{ id, label, platform, ok, missing, version, … }]. */
  report(needs, kind = null) {
    return Object.entries(needs).map(([id, need]) => {
      const state = this.check(id, need);
      // The licenses of the Android SDK are accepted by a person, in a terminal and after reading them.
      const licenses = !state.ok && canInstall(id) && id.startsWith('android-') && !this.known?.android?.licensed;
      const how = licenses ? { how: 'Run this in a terminal of your Mac, where you can read and accept the licenses of the Android SDK: fastlane-gui doctor --fix' } : byHand(id);
      // In Kotlin Multiplatform the iOS app is built with Gradle too.
      const platform = id === 'java' && kind === 'multiplatform' ? null : TOOLS[id].platform ?? null;
      return { id, label: TOOLS[id].label, what: TOOLS[id].what, platform, installs: canInstall(id) && !licenses, ...how, ...state, missing: !state.ok && !EXTRAS.has(id) };
    });
  }

  /**
   * Whether something that was here is gone, or something that was missing came, by the hand of somebody. It only looks at
   * whether the files are there: nothing starts.
   */
  get changed() {
    const { tools = {}, javas = [], android = null, xcodes = [] } = this.known ?? {};
    const gone = [...Object.values(tools).map((tool) => tool.path), ...javas.map((java) => java.home), ...xcodes.map((xcode) => xcode.developer), android?.home].some((place) => place && !fs.existsSync(place));
    if (gone) return true;
    const folders = foldersOf(this.env);
    const sdk = findAndroidSdk(this.env);
    return (
      [['brew', { command: 'brew' }], ...Object.entries(TOOLS)].some(([id, { command }]) => command && !tools[id] && which(command, folders) !== null) ||
      findJavas(this.env).some((java) => !javas.some((one) => one.home === java.home)) || (!xcodes.length && MAC && namesIn('/Applications').some((name) => XCODE.test(name))) ||
      Boolean(sdk && (!android || (sdk.licensed && !android.licensed)))
    );
  }

  /** What a run needs in its environment to find everything, on top of the terminal's. */
  environment(project) {
    const { tools = {}, javas = [], android, xcodes = [] } = this.known ?? {};
    const { pins = {} } = project;
    const out = {};
    const first = [];
    for (const tool of ['node', 'ruby', 'flutter']) {
      const folder = pins[tool] && managed(tool, pins[tool]);
      if (folder) first.push(folder);
    }
    const mine = new Set((this.env.PATH ?? '').split(':'));
    const last = [...new Set(Object.values(tools).map((tool) => path.dirname(tool.path)))].filter((folder) => !mine.has(folder));
    const java = project.android || project.platforms?.includes('android') ? javaFor(project, javas, this.env) : null;
    if (java) {
      out.JAVA_HOME = java.home;
      first.push(path.join(java.home, 'bin'));
    }
    if (android) {
      out.ANDROID_HOME = android.home;
      out.ANDROID_SDK_ROOT = android.home;
      last.push(path.join(android.home, 'platform-tools'));
    }
    const xcode = pins.xcode && xcodes.find((one) => fits(one.version, pins.xcode));
    if (xcode && !xcode.selected) out.DEVELOPER_DIR = xcode.developer;
    out.PATH = [...new Set([...first, ...(this.env.PATH ?? '').split(':'), ...last].filter(Boolean))].join(':');
    return out;
  }
}

// ── installing ───────────────────────────────────────────────────────────────

/** What Homebrew installs whole, like Flutter or Google's installer of the Android SDK, it only has for macOS. */
export const canInstall = (id) => (TOOLS[id].install?.brew || id === 'java' ? true : MAC && Boolean(TOOLS[id].install || ['android-sdk', 'android-tools'].includes(id)));

/** How to install by hand what can't be installed from here: { how, link }, or nothing. */
export const byHand = (id) => (canInstall(id) || !(TOOLS[id].how || TOOLS[id].link) ? {} : { how: TOOLS[id].how ?? 'It has to be installed by hand.', link: TOOLS[id].link });

/**
 * The commands that install something, in order: [{ argv, input }]. `needs` says which version, and `accept` that the
 * person accepted the licenses of the Android SDK, which nobody can do for them.
 */
export function installSteps(id, { needs = {}, known, accept = false }) {
  const brewed = known?.tools?.brew?.path;
  const { install } = TOOLS[id];
  if (id === 'brew' || id === 'xcode' || !canInstall(id)) return null;
  if (!brewed) return null;
  const packages = (list, ...options) => ({ argv: [brewed, 'install', ...options, ...list] });
  if (install?.brew) return [packages(install.brew)];
  if (install?.cask) return [packages(install.cask, '--cask')];
  if (id === 'java') return [packages([`openjdk@${needs.wanted ? major(needs.wanted) : (needs.min ?? 17) <= 17 && (needs.max ?? 21) >= 17 ? 17 : 21}`])];
  // The Android SDK: Google's own installer, which comes with its command-line tools.
  const home = known?.android?.home ?? path.join(HOME, MAC ? 'Library/Android/sdk' : 'Android/Sdk');
  const manager = known?.android?.tools ? path.join(home, 'cmdline-tools/latest/bin/sdkmanager') : path.join(path.dirname(brewed), 'sdkmanager');
  const sdk = (...args) => ({ argv: [manager, `--sdk_root=${home}`, ...args], android: true });
  return [
    ...(known?.android?.tools ? [] : [packages(['android-commandlinetools'], '--cask')]),
    ...(id === 'android-sdk' || !known?.android?.licensed ? [{ ...sdk('--licenses'), licenses: true, input: accept ? 'y\n'.repeat(40) : null }] : []),
    sdk('cmdline-tools;latest', ...(id === 'android-sdk' ? ['platform-tools', 'platforms;android-36', 'build-tools;36.0.0'] : [])),
  ];
}
