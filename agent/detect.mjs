// Finds the projects on this Mac that could be in the panel, and what each one can do: its fastlane lanes and the
// scripts of its package.json. «Agregar app» chooses from here.

import fs from 'node:fs/promises';
import path from 'node:path';

import { ID } from '../shared/definition.mjs';
import { expand, tilde } from './config.mjs';
import { printable, repositoryOf } from './git.mjs';
import { androidIn, iosIn, namesIn, read, readJson } from './native.mjs';

const SKIP = new Set(['node_modules', 'Pods', 'build', 'dist', 'DerivedData', 'target', 'vendor', 'ios', 'android', 'fastlane', 'src', 'assets', 'docs', 'scripts', 'tools', 'test', 'tests']);
const MAX_FOLDERS = 3000;
/** The tasks of a project as they are shown: each command, written as in a terminal. */
export const shownTasks = (tasks) => tasks.map(({ command, ...task }) => ({ ...task, command: command.join(' ') }));
const RELEASE_SCRIPT = /(^|[:_-])(release|publish|deploy|ship|beta|testflight|store|ota|build|bump|archive|aab|apk|ipa|check|lint|typecheck|test)([:_-]|$)/i;
const HOOK = /^(pre|post)(.+)$/;
/** What a command runs, whatever it is started with and given: a lane is the same one with a Gemfile, or with its text of what's new. */
export const whatRuns = (command) => command.filter((part) => !/\{\w+\}/.test(part)).join(' ').replace(/^bundle exec /, '');
/** What a folder with an app has in sight. */
const PROJECT_FILE = /^(package\.json|pubspec\.yaml|settings\.gradle(\.kts)?|project\.yml|Project\.swift|Workspace\.swift|fastlane|android|ios|iosApp|.+\.(xcodeproj|xcworkspace))$/;

const exists = (file) => fs.access(file).then(() => true, () => false);

/** How a lane usually calls the text of a version, when it takes one. */
const NOTES_OPTION = /^(notes|changelog|release_notes|releaseNotes|whats_new)$/;

/** The public lanes of a Fastfile: [{ platform, name, description, takes }]. `takes` is the option where it reads what's new. */
export function lanesOf(text) {
  const lanes = [];
  let platform = null;
  let indent = null;
  let description = null;
  // The lane that is being read, and what it calls its options.
  let inside = null;
  let given = null;
  for (const line of text.split('\n')) {
    let found;
    if (inside && given && !line.trim().startsWith('#')) inside.takes ??= [...line.slice(0, 500).matchAll(/(\w+)(?:\.fetch\(|\[):(\w+)/g)].find(([, from, name]) => from === given && NOTES_OPTION.test(name))?.[2] ?? null;
    if ((found = /^(\s*)platform\s+:(\w+)\s+do\b/.exec(line))) {
      [, indent, platform] = found;
      description = null;
    } else if (platform && line.startsWith(`${indent}end`) && /^\s*end\b/.test(line) && line.search(/\S/) === indent.length) {
      platform = null;
    } else if ((found = /^\s*desc\s*\(?\s*(["'])(.*?)\1\s*\)?\s*$/.exec(line))) {
      description = description ? `${description} ${found[2]}` : found[2];
    } else if ((found = /^\s*(private_lane|lane)\s+:(\w+)/.exec(line))) {
      inside = { platform, name: found[2], description, takes: null };
      given = /\bdo\s*\|\s*(\w+)/.exec(line)?.[1] ?? null;
      if (found[1] === 'lane') lanes.push(inside);
      description = null;
    } else if (line.trim() && !line.trim().startsWith('#')) {
      description = null;
    }
  }
  return lanes;
}

const LOCKS = { 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun', 'package-lock.json': 'npm', 'npm-shrinkwrap.json': 'npm' };

/**
 * Which package manager a project uses, and from which folder it installs: in a monorepo, the one with the lock file.
 * It never looks above the repository: a stray lock file in your home folder has nothing to do with the project. With
 * several lock files it is the one that package.json names, or the one that changed last.
 */
export async function jsOf(folder) {
  const top = repositoryOf(folder)?.top ?? folder;
  for (let at = folder; ; at = path.dirname(at)) {
    const names = await namesIn(at);
    const locks = Object.keys(LOCKS).filter((name) => names.includes(name));
    if (locks.length) {
      const said = /^(npm|pnpm|yarn|bun)@/.exec((await readJson(path.join(at, 'package.json')))?.packageManager ?? '')?.[1];
      const dated = await Promise.all(locks.map(async (name) => ({ name, at: (await fs.stat(path.join(at, name)).catch(() => null))?.mtimeMs ?? 0 })));
      const lock = dated.find(({ name }) => LOCKS[name] === said)?.name ?? dated.sort((a, b) => b.at - a.at)[0].name;
      return { manager: LOCKS[lock], root: at, lock, modern: names.includes('.yarnrc.yml') };
    }
    if (at === top || at === path.dirname(at)) break;
  }
  return { manager: 'npm', root: folder, lock: null, modern: false };
}

/** The versions that a project asks for: { node, java, ruby, flutter, xcode }. */
export async function pinsOf(folder) {
  const first = async (...names) => {
    for (const name of names) {
      const found = /^\s*v?([\w.+-]+)/.exec((await read(path.join(folder, name))) ?? '')?.[1];
      if (found) return found;
    }
    return null;
  };
  const tools = Object.fromEntries([...((await read(path.join(folder, '.tool-versions'))) ?? '').matchAll(/^(\w+)\s+(\S+)/gm)].map(([, name, version]) => [name, version]));
  const mise = Object.fromEntries([...((await read(path.join(folder, 'mise.toml'))) ?? (await read(path.join(folder, '.mise.toml'))) ?? '').matchAll(/^(\w+)\s*=\s*"([^"]+)"/gm)].map(([, name, version]) => [name, version]));
  const pins = {
    node: (await first('.nvmrc', '.node-version')) ?? tools.nodejs ?? tools.node ?? mise.node,
    java: (await first('.java-version')) ?? tools.java ?? mise.java,
    ruby: (await first('.ruby-version')) ?? tools.ruby ?? mise.ruby,
    flutter: (await readJson(path.join(folder, '.fvmrc')))?.flutter ?? tools.flutter ?? mise.flutter,
    xcode: await first('.xcode-version'),
  };
  // «lts/jod» or «temurin-17.0.9»: what counts is the number.
  const number = (value) => (['string', 'number'].includes(typeof value) ? /\d+(?:\.\d+)*/.exec(String(value).slice(0, 100))?.[0] ?? null : null);
  return Object.fromEntries(Object.entries(pins).map(([name, value]) => [name, number(value)]).filter(([, value]) => value));
}

/** The build profiles of eas.json that set variables, with everything they inherit: { staging: { APP_ENV: 'staging' } }. */
export async function easProfiles(folder) {
  const build = (await readJson(path.join(folder, 'eas.json')))?.build;
  if (!build || typeof build !== 'object') return {};
  const envOf = (name, seen = []) => {
    const profile = build[name];
    if (!profile || typeof profile !== 'object' || seen.includes(name)) return {};
    return { ...(profile.extends ? envOf(profile.extends, [...seen, name]) : {}), ...(profile.env && typeof profile.env === 'object' ? profile.env : {}) };
  };
  return Object.fromEntries(Object.keys(build).filter((name) => /^[\w.-]{1,40}$/.test(name)).map((name) => [name, envOf(name)]).filter(([, env]) => Object.keys(env).length));
}

/**
 * What app.config.js or .ts says, as far as it can be read without running it: the values written as they are. The names
 * are the ones of app.json.
 */
async function expoConfig(folder, names) {
  const file = names.find((name) => /^app\.config\.(js|ts|mjs|cjs)$/.test(name));
  const text = file ? ((await read(path.join(folder, file))) ?? '').slice(0, 200_000) : '';
  const said = (key, value) => new RegExp(`(?:^|[\\s{,])["']?${key}["']?\\s*:\\s*["'\`](${value})["'\`]`, 'm').exec(text)?.[1];
  const id = '[a-zA-Z]\\w*(?:\\.[\\w-]+)+';
  return {
    file, name: said('name', '[^"\'`$\\n]{1,60}'), icon: said('icon', '[^"\'`$\\n]+\\.png'), team: said('appleTeamId', '[A-Z0-9]{10}'), packages: { android: said('package', id), ios: said('bundleIdentifier', id) },
    version: said('version', '\\d+(?:\\.\\d+)+') ? { file, pattern: '(?:^|[\\s{,])version\\s*:\\s*["\'`](\\d+(?:\\.\\d+)+)["\'`]' } : null,
  };
}

/** What the Appfile of fastlane says with its own words, without what comes from somewhere else. */
async function appfileOf(folder) {
  const text = (await read(path.join(folder, 'fastlane/Appfile'))) ?? '';
  const said = (key) => new RegExp(`^\\s*${key}[\\s(]+["']([^"'\\n]+)["']`, 'm').exec(text)?.[1] ?? null;
  return { android: said('package_name'), ios: said('app_identifier'), team: said('team_id'), googleKey: said('json_key_file') };
}

async function expoIcon(folder, expo) {
  for (const icon of [expo?.ios?.icon, expo?.icon, expo?.android?.adaptiveIcon?.foregroundImage, './assets/images/icon.png', './assets/icon.png']) {
    if (typeof icon !== 'string' || !icon.endsWith('.png')) continue;
    if (await exists(path.join(folder, icon))) return path.normalize(icon);
  }
  return null;
}

async function xcodeIcon(folder) {
  let best = null;
  for await (const file of fs.glob('**/AppIcon.appiconset/*.png', { cwd: folder, exclude: (name) => ['node_modules', 'Pods', 'build', 'DerivedData'].includes(typeof name === 'string' ? path.basename(name) : name.name) })) {
    const { size } = await fs.stat(path.join(folder, file));
    // The dark and tinted versions of an icon are only for some home screens.
    const plain = !/dark|tint/i.test(path.basename(file));
    if (!best || Number(plain) - Number(best.plain) > 0 || (plain === best.plain && size > best.size)) best = { file, size, plain };
  }
  return best?.file ?? null;
}

/** The icon of a native Android app: the one for the store when it is there, or the biggest of the launcher. */
async function androidIcon(folder, { root, module }) {
  const main = path.join(root, module, 'src/main');
  for (const file of ['ic_launcher-playstore.png', ...['xxxhdpi', 'xxhdpi', 'xhdpi'].flatMap((size) => ['png', 'webp'].map((type) => `res/mipmap-${size}/ic_launcher.${type}`))]) {
    if (await exists(path.join(folder, main, file))) return path.normalize(path.join(main, file));
  }
  return null;
}

/** At most so many things of a project, and none with a name that nobody would read. */
const some = (list, most, name = (one) => one) => list.filter((one) => String(name(one)).length <= 100).slice(0, most);

const appName = async (folder, { root, module }) => /<string name="app_name"[^>]*>([^<@]{1,60})<\/string>/.exec((await read(path.join(folder, root, module, 'src/main/res/values/strings.xml'))) ?? '')?.[1]?.trim() ?? null;

/** What a folder is, or null when it isn't an app. It only reads: nothing of the project runs. */
export async function projectIn(folder) {
  const names = await namesIn(folder);
  const has = (name) => names.includes(name);
  const pkg = has('package.json') ? await readJson(path.join(folder, 'package.json')) : null;
  const fastfile = await read(path.join(folder, 'fastlane/Fastfile'));
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  const project = { folder: tilde(folder), name: path.basename(folder), kind: null, platforms: [], packages: {}, icon: null, versions: {}, setup: {}, options: {}, android: null, ios: null, js: null };

  const iosIcon = async () => {
    const icon = project.ios && (await xcodeIcon(path.join(folder, project.ios.root)));
    return icon ? path.normalize(path.join(project.ios.root, icon)) : null;
  };
  const anyIcon = async () => (await iosIcon()) ?? (project.android ? await androidIcon(folder, project.android) : null);
  /** The name that people read under the icon, which can say more than the one of the folder or of the package. */
  const called = () => project.ios?.label ?? project.android?.label;
  const sides = async (android, ios) => {
    [project.android, project.ios] = await Promise.all([android ? androidIn(folder, android) : null, ios ? iosIn(folder, ios) : null]);
    project.platforms = [project.android && 'android', project.ios && 'ios'].filter(Boolean);
    project.packages = { android: project.android?.id, ios: project.ios?.id };
  };

  const capacitor = names.find((name) => /^capacitor\.config\.(ts|js|json)$/.test(name));
  if (pkg?.dependencies?.expo) {
    const expo = (await readJson(path.join(folder, 'app.json')))?.expo;
    const config = await expoConfig(folder, names);
    await sides(['android'], ['ios']);
    project.kind = 'expo';
    project.name = expo?.name ?? config.name ?? pkg.name ?? project.name;
    project.packages = { android: expo?.android?.package ?? config.packages.android ?? project.android?.id, ios: expo?.ios?.bundleIdentifier ?? config.packages.ios ?? project.ios?.id };
    project.platforms = ['android', 'ios'];
    project.icon = await expoIcon(folder, expo ?? { icon: config.icon });
    project.setup.team = expo?.ios?.appleTeamId ?? config.team ?? project.ios?.team ?? null;
    if (config.version) project.versions = { version: config.version };
    project.options.profiles = Object.keys(await easProfiles(folder));
    if (expo?.version) {
      project.versions = { version: { file: 'app.json', json: 'expo.version' } };
      if (typeof expo.runtimeVersion === 'string') project.versions.runtime = { file: 'app.json', json: 'expo.runtimeVersion' };
      if (expo.android?.versionCode) project.versions.android = { file: 'app.json', json: 'expo.android.versionCode' };
      if (expo.ios?.buildNumber) project.versions.ios = { file: 'app.json', json: 'expo.ios.buildNumber' };
    }
  } else if (pkg?.dependencies?.['react-native']) {
    await sides(['android'], ['ios']);
    project.kind = 'react-native';
    project.name = ((await readJson(path.join(folder, 'app.json')))?.displayName ?? called() ?? pkg.name) || project.name;
    project.icon = await anyIcon();
    project.versions = { version: project.ios?.version ?? project.android?.version };
  } else if (deps['@capacitor/core'] && capacitor) {
    const config = (await read(path.join(folder, capacitor))) ?? '';
    const said = (key) => new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`).exec(config)?.[1];
    await sides(['android'], ['ios/App', 'ios']);
    project.kind = 'capacitor';
    project.name = said('appName') ?? pkg.name ?? project.name;
    project.packages = { android: project.packages.android ?? said('appId'), ios: project.packages.ios ?? said('appId') };
    project.icon = await anyIcon();
    project.versions = { version: project.android?.version ?? project.ios?.version };
  } else if (has('pubspec.yaml') && /^\s*flutter:/m.test((await read(path.join(folder, 'pubspec.yaml'))) ?? '')) {
    const pubspec = await read(path.join(folder, 'pubspec.yaml'));
    await sides(['android'], ['ios']);
    project.kind = 'flutter';
    project.name = called() ?? /^name:\s*(\S+)/m.exec(pubspec)?.[1] ?? project.name;
    project.icon = await anyIcon();
    project.versions = {
      version: { file: 'pubspec.yaml', pattern: '^version:\\s*([\\d.]+)' },
      android: { file: 'pubspec.yaml', pattern: '^version:\\s*[\\d.]+\\+(\\d+)' },
      ios: { file: 'pubspec.yaml', pattern: '^version:\\s*[\\d.]+\\+(\\d+)' },
    };
  } else {
    // Native: Kotlin, Swift, both in one repository, or Kotlin Multiplatform with its iOS app on the side.
    const inside = !has('settings.gradle') && !has('settings.gradle.kts');
    await sides(inside && has('android') ? ['android'] : ['.'], ['.', 'iosApp', 'ios']);
    if (project.platforms.length) {
      project.kind = project.platforms.length === 1 ? (project.android ? 'android' : 'xcode') : project.android.root === '.' && project.ios.root !== '.' ? 'multiplatform' : 'native';
      project.name = called() ?? ((project.android && (await appName(folder, project.android))) || project.ios?.name || project.name);
      project.icon = await anyIcon();
      project.versions = { version: project.android?.version ?? project.ios?.version, ...(project.kind === 'xcode' ? { ios: project.ios.number } : {}) };
    } else if (fastfile) project.kind = 'fastlane';
    else return null;
  }

  // Whatever the project calls itself, here it is a text.
  if (typeof project.name !== 'string' || !project.name.trim()) project.name = path.basename(folder);
  project.name = printable(project.name).slice(0, 40) || path.basename(folder);
  if (pkg && ['expo', 'react-native', 'capacitor'].includes(project.kind)) project.js = await jsOf(folder);
  project.pins = await pinsOf(folder);
  Object.assign(project.options, {
    flavors: some(project.android?.flavors.map((flavor) => flavor.name) ?? [], 60), buildTypes: some(project.android?.buildTypes ?? [], 20), schemes: some(project.ios?.schemes ?? [], 60),
    configurations: some((project.ios?.configurations ?? []).filter((name) => project.kind !== 'flutter' || !/^(Profile|Release(-|$))/.test(name)), 30), profiles: some(project.options.profiles ?? [], 30),
  });

  const appfile = await appfileOf(folder);
  for (const platform of ['android', 'ios']) {
    if (project.platforms.includes(platform)) project.packages[platform] ??= appfile[platform];
    // An identifier is what the stores take as one. Anything else would only be a text that somebody put there.
    if (!/^[\w.-]{1,155}$/.test(project.packages[platform] ?? '')) delete project.packages[platform];
  }
  const team = [project.setup.team, project.ios?.team, appfile.team].find((one) => typeof one === 'string' && /^[A-Z0-9]{10}$/.test(one));
  delete project.setup.team;
  if (project.ios || project.platforms.includes('ios')) if (team) project.setup.team = team;
  // The key of Google that its lanes already use, if it says where.
  if (appfile.googleKey) {
    const file = path.resolve(folder, expand(appfile.googleKey));
    if (await exists(file)) project.setup.googleKey = tilde(file);
  }
  // The signing: by its usual names, or by the one that its Gradle reads.
  const own = project.android?.signing ? [path.join(project.android.root, project.android.signing), path.join(project.android.root, project.android.module, project.android.signing)] : [];
  for (const file of ['android/key.properties', 'key.properties', 'android/keystore.properties', 'keystore.properties', ...own]) {
    if (!project.setup.signing && project.kind !== 'xcode' && (await exists(path.join(folder, file)))) project.setup.signing = tilde(path.join(folder, path.normalize(file)));
  }

  const runner = pkg ? (await jsOf(folder)).manager : 'npm';
  const gemfile = has('Gemfile') && /fastlane/.test((await read(path.join(folder, 'Gemfile'))) ?? '');
  const scripts = pkg?.scripts ?? {};
  project.tasks = [
    ...some(lanesOf(fastfile ?? ''), 100, (lane) => lane.name).map((lane) => ({
      id: `lane:${lane.platform ?? ''}:${lane.name}`, kind: 'lane', name: lane.name, platform: ['android', 'ios'].includes(lane.platform) ? lane.platform : null, description: lane.description ? printable(lane.description).slice(0, 300) : null, takes: lane.takes,
      command: [...(gemfile ? ['bundle', 'exec'] : []), 'fastlane', ...(lane.platform ? [lane.platform] : []), lane.name],
    })),
    ...some(Object.keys(scripts).filter((name) => RELEASE_SCRIPT.test(name) && !/\p{Cc}/u.test(name) && !(HOOK.test(name) && scripts[HOOK.exec(name)[2]])), 150)
      .map((name) => ({
        id: `script:${name}`, kind: 'script', name, platform: /android|aab|apk|play/i.test(name) ? 'android' : /ios|ipa|testflight/i.test(name) ? 'ios' : null, description: printable(String(scripts[name]).slice(0, 200)),
        command: [runner, 'run', name],
      })),
  ];
  return project;
}

/**
 * Every project under the given folders. Copies of a project that git keeps on the side (worktrees) don't count.
 * `look` is how each folder is read: the agent does it in a thread apart.
 */
export async function scan(roots, known, look = projectIn) {
  const found = [];
  let seen = 0;
  const visit = async (folder, depth) => {
    if (++seen > MAX_FOLDERS) return;
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
    if (entries.some((e) => e.name === '.git' && e.isFile())) return;
    // The folder of this same program has a Fastfile, and there is no app in it.
    if (entries.some((e) => e.name === 'recipes') && entries.some((e) => e.name === 'agent') && (await readJson(path.join(folder, 'package.json')))?.name === 'fastlane-gui') return;
    // One that can't be understood doesn't leave the others out. Most folders have nothing: they aren't even asked.
    if (!entries.some((entry) => PROJECT_FILE.test(entry.name))) return depth > 0 && visitInside(folder, entries, depth);
    const project = await look(folder).catch(() => null);
    if (project) {
      found.push({ ...project, tasks: shownTasks(project.tasks), added: known.get(expand(project.folder)) ?? null });
      return;
    }
    if (depth > 0) await visitInside(folder, entries, depth);
  };
  const visitInside = async (folder, entries, depth) => {
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name) && !/\.(xcodeproj|xcworkspace|xcassets|app)$/.test(entry.name)) await visit(path.join(folder, entry.name), depth - 1);
    }
  };
  for (const root of roots) await visit(expand(root), 3);
  return found.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
}

const slug = (text) => text.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

/** An id that is free and says what it is: «release-android», «beta». */
export function freeId(name, taken) {
  const base = ID.test(slug(name)) ? slug(name) : 'app';
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base.slice(0, 36)}-${n}`;
    if (!taken.includes(id)) return id;
  }
}

/** Where the build of a project leaves what it makes, for a lane or a script of its own. */
function filesOf({ kind, android, ios }, platform) {
  if (platform === 'android') {
    const base = kind === 'flutter' ? 'build/app/outputs' : path.normalize(path.join(android?.root ?? 'android', android?.module ?? 'app', 'build/outputs'));
    return [{ kind: 'aab', path: `${base}/bundle/**/*.aab` }, { kind: 'apk', path: kind === 'flutter' ? `${base}/flutter-apk/*.apk` : `${base}/apk/**/*.apk` }];
  }
  if (platform === 'ios') return [...new Set(['*.ipa', 'build/*.ipa', 'build/ios/ipa/*.ipa', path.normalize(path.join(ios?.root ?? 'ios', '*.ipa'))])].map((file) => ({ kind: 'ipa', path: file }));
  return [];
}

/** The action for a command somebody wrote and allowed on this Mac. */
export function customAction(choice, argv, taken) {
  const publishes = ['release', 'ota'].includes(choice.group);
  const heavy = publishes || choice.group === 'build';
  return {
    id: freeId(choice.label || argv[0], taken), group: choice.group ?? 'other', label: String(choice.label || argv.join(' ')).slice(0, 60), description: choice.description || null, platform: choice.platform || null,
    where: heavy ? 'mac' : 'mac-light', command: argv, audience: choice.audience ?? null,
  };
}

/** A lane that reads what's new gets it, under the name that it gives it. */
export const withNotes = ({ takes }, action) => (takes ? { ...action, command: [...action.command, `${takes}:{notes}`], inputs: [...(action.inputs ?? []), { id: 'notes', type: 'notes', label: "What's new" }] } : action);

/** The action for a lane or a script, with what the person chose for it. */
export function actionFor(project, task, choice, taken) {
  const publishes = choice.group === 'release';
  const platform = choice.platform === undefined ? task.platform : choice.platform;
  const heavy = publishes || choice.group === 'build' || task.kind === 'lane';
  return withNotes(publishes ? task : {}, {
    id: freeId(task.kind === 'lane' && task.platform ? `${task.platform}-${task.name}` : task.name, taken),
    group: choice.group,
    label: choice.label || task.name,
    description: choice.description || null,
    platform,
    where: heavy ? 'mac' : 'auto',
    command: task.command,
    audience: choice.audience ?? null,
    confirm: publishes ? (choice.audience === 'everyone' ? 'This reaches everyone.' : choice.audience === 'testers' ? 'This reaches your testers.' : null) : null,
    bumps: publishes && ['android', 'ios'].includes(platform) && project.versions?.[platform] ? [platform] : [],
    artifacts: publishes || choice.group === 'build' ? filesOf(project, platform) : [],
    phases: platform === 'android' && heavy ? (publishes ? 'android-release' : 'android-build') : platform === 'ios' && heavy ? 'ios-release' : [],
  });
}
