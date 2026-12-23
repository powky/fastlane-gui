// Finds the projects on this Mac that could be in the panel, and what each one can do: its fastlane lanes and the
// scripts of its package.json. «Agregar app» chooses from here.

import fs from 'node:fs/promises';
import path from 'node:path';

import { ID } from '../shared/definition.mjs';
import { expand, tilde } from './config.mjs';
import { MAX_TEXT } from './files.mjs';

const SKIP = new Set(['node_modules', 'Pods', 'build', 'dist', 'DerivedData', 'target', 'vendor', 'ios', 'android', 'fastlane', 'src', 'assets', 'docs', 'scripts', 'tools', 'test', 'tests']);
const MAX_FOLDERS = 3000;
const RELEASE_SCRIPT = /(^|[:_-])(release|publish|deploy|ship|beta|testflight|store|ota|build|bump|archive|aab|apk|ipa|check|lint|typecheck|test)([:_-]|$)/i;
const HOOK = /^(pre|post)(.+)$/;

/** The text of a file of a project, or null. A link to a device, which never ends, or something huge isn't one. */
async function read(file) {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() && stat.size < MAX_TEXT ? await fs.readFile(file, 'utf8') : null;
  } catch {
    return null;
  }
}

async function readJson(file) {
  try {
    return JSON.parse(await read(file));
  } catch {
    return null;
  }
}

async function exists(file) {
  return fs.access(file).then(() => true, () => false);
}

/** The public lanes of a Fastfile: [{ platform, name, description }]. */
export function lanesOf(text) {
  const lanes = [];
  let platform = null;
  let indent = null;
  let description = null;
  for (const line of text.split('\n')) {
    let found;
    if ((found = /^(\s*)platform\s+:(\w+)\s+do\b/.exec(line))) {
      [, indent, platform] = found;
      description = null;
    } else if (platform && line.startsWith(`${indent}end`) && /^\s*end\b/.test(line) && line.search(/\S/) === indent.length) {
      platform = null;
    } else if ((found = /^\s*desc\s*\(?\s*(["'])(.*?)\1\s*\)?\s*$/.exec(line))) {
      description = description ? `${description} ${found[2]}` : found[2];
    } else if ((found = /^\s*(private_lane|lane)\s+:(\w+)/.exec(line))) {
      if (found[1] === 'lane') lanes.push({ platform, name: found[2], description });
      description = null;
    } else if (line.trim() && !line.trim().startsWith('#')) {
      description = null;
    }
  }
  return lanes;
}

function packageRunner(files) {
  if (files.includes('pnpm-lock.yaml')) return 'pnpm';
  if (files.includes('yarn.lock')) return 'yarn';
  if (files.includes('bun.lock') || files.includes('bun.lockb')) return 'bun';
  return 'npm';
}

async function expoIcon(folder, expo) {
  for (const icon of [expo?.ios?.icon, expo?.icon, expo?.android?.adaptiveIcon?.foregroundImage, './assets/images/icon.png', './assets/icon.png']) {
    if (typeof icon !== 'string' || !icon.endsWith('.png')) continue;
    if (await exists(path.join(folder, icon))) return path.normalize(icon);
  }
  return null;
}

async function schemesIn(project) {
  const found = await fs.readdir(path.join(project, 'xcshareddata/xcschemes')).catch(() => []);
  return found.filter((name) => name.endsWith('.xcscheme')).map((name) => name.slice(0, -9)).sort();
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

/** What a folder is, or null when it isn't an app. */
export async function projectIn(folder) {
  const names = await fs.readdir(folder).catch(() => []);
  const has = (name) => names.includes(name);
  const pkg = has('package.json') ? await readJson(path.join(folder, 'package.json')) : null;
  const fastfile = await read(path.join(folder, 'fastlane/Fastfile'));
  const xcode = names.find((name) => name.endsWith('.xcodeproj'));
  const project = { folder: tilde(folder), name: path.basename(folder), kind: null, packages: {}, icon: null, versions: {}, setup: {} };

  const nativeAndroid = async (base) => {
    const gradle = (await read(path.join(folder, base, 'app/build.gradle'))) ?? (await read(path.join(folder, base, 'app/build.gradle.kts'))) ?? '';
    return { id: /applicationId\s*=?\s*["']([\w.]+)["']/.exec(gradle)?.[1], version: /versionName\s*=?\s*["']([^"']+)/.test(gradle) && gradle.includes('versionName') };
  };
  const nativeIos = async (base) => {
    const inside = await fs.readdir(path.join(folder, base)).catch(() => []);
    const found = inside.find((name) => name.endsWith('.xcodeproj'));
    const text = found ? ((await read(path.join(folder, base, found, 'project.pbxproj'))) ?? '') : '';
    const ids = [...text.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([\w.-]+)"?;/g)].map(([, id]) => id);
    // The app's own is the shortest: tests and extensions hang from it.
    return { project: found ?? null, id: ids.sort((a, b) => a.length - b.length)[0], schemes: found ? await schemesIn(path.join(folder, base, found)) : [] };
  };

  if (pkg?.dependencies?.expo) {
    const expo = (await readJson(path.join(folder, 'app.json')))?.expo;
    project.kind = 'expo';
    project.name = expo?.name ?? pkg.name ?? project.name;
    project.packages = { android: expo?.android?.package, ios: expo?.ios?.bundleIdentifier };
    project.icon = await expoIcon(folder, expo);
    if (expo) {
      project.versions = { version: { file: 'app.json', json: 'expo.version' } };
      if (typeof expo.runtimeVersion === 'string') project.versions.runtime = { file: 'app.json', json: 'expo.runtimeVersion' };
      if (expo.android?.versionCode) project.versions.android = { file: 'app.json', json: 'expo.android.versionCode' };
      if (expo.ios?.buildNumber) project.versions.ios = { file: 'app.json', json: 'expo.ios.buildNumber' };
    }
  } else if (pkg?.dependencies?.['react-native']) {
    const [android, ios] = [await nativeAndroid('android'), await nativeIos('ios')];
    project.kind = 'react-native';
    project.name = ((await readJson(path.join(folder, 'app.json')))?.displayName ?? pkg.name) || project.name;
    project.packages = { android: android.id, ios: ios.id };
    project.setup.schemes = ios.schemes;
    project.icon = await xcodeIcon(path.join(folder, 'ios')).then((icon) => icon && path.join('ios', icon));
    if (ios.project) project.versions = { version: { file: `ios/${ios.project}/project.pbxproj`, pattern: 'MARKETING_VERSION = "?([\\w.]+)"?;' } };
  } else if (has('pubspec.yaml') && /^\s*flutter:/m.test((await read(path.join(folder, 'pubspec.yaml'))) ?? '')) {
    const pubspec = await read(path.join(folder, 'pubspec.yaml'));
    project.kind = 'flutter';
    project.name = /^name:\s*(\S+)/m.exec(pubspec)?.[1] ?? project.name;
    project.packages = { android: (await nativeAndroid('android')).id, ios: (await nativeIos('ios')).id };
    project.icon = await xcodeIcon(path.join(folder, 'ios')).then((icon) => icon && path.join('ios', icon));
    project.versions = {
      version: { file: 'pubspec.yaml', pattern: '^version:\\s*([\\d.]+)' },
      android: { file: 'pubspec.yaml', pattern: '^version:\\s*[\\d.]+\\+(\\d+)' },
      ios: { file: 'pubspec.yaml', pattern: '^version:\\s*[\\d.]+\\+(\\d+)' },
    };
  } else if (xcode) {
    const settings = `${xcode}/project.pbxproj`;
    const text = (await read(path.join(folder, settings))) ?? '';
    project.kind = 'xcode';
    project.name = xcode.replace(/\.xcodeproj$/, '');
    const ios = await nativeIos('.');
    project.packages = { ios: ios.id };
    project.setup.schemes = ios.schemes;
    project.icon = await xcodeIcon(folder);
    project.versions = { version: { file: settings, pattern: 'MARKETING_VERSION = "?([\\w.]+)"?;' }, ios: { file: settings, pattern: 'CURRENT_PROJECT_VERSION = "?(\\d+)"?;' } };
  } else if (names.some((name) => /^settings\.gradle(\.kts)?$/.test(name)) && has('app')) {
    const android = await nativeAndroid('.');
    project.kind = 'android';
    project.packages = { android: android.id };
    for (const file of ['app/build.gradle', 'app/build.gradle.kts']) if (await exists(path.join(folder, file))) project.versions = { version: { file, pattern: 'versionName\\s*=?\\s*["\']([^"\']+)' } };
  } else if (fastfile) {
    project.kind = 'fastlane';
  } else {
    return null;
  }

  // Whatever the project calls itself, here it is a text.
  if (typeof project.name !== 'string' || !project.name.trim()) project.name = path.basename(folder);

  for (const file of ['android/key.properties', 'key.properties', 'android/keystore.properties', 'keystore.properties']) {
    if (!project.setup.signing && project.kind !== 'xcode' && (await exists(path.join(folder, file)))) project.setup.signing = tilde(path.join(folder, file));
  }

  const runner = packageRunner(names);
  const gemfile = has('Gemfile') && /fastlane/.test((await read(path.join(folder, 'Gemfile'))) ?? '');
  const scripts = pkg?.scripts ?? {};
  project.tasks = [
    ...lanesOf(fastfile ?? '').map((lane) => ({
      id: `lane:${lane.platform ?? ''}:${lane.name}`, kind: 'lane', name: lane.name, platform: ['android', 'ios'].includes(lane.platform) ? lane.platform : null, description: lane.description,
      command: [...(gemfile ? ['bundle', 'exec'] : []), 'fastlane', ...(lane.platform ? [lane.platform] : []), lane.name],
    })),
    ...Object.keys(scripts)
      .filter((name) => RELEASE_SCRIPT.test(name) && !(HOOK.test(name) && scripts[HOOK.exec(name)[2]]))
      .map((name) => ({
        id: `script:${name}`, kind: 'script', name, platform: /android|aab|apk|play/i.test(name) ? 'android' : /ios|ipa|testflight/i.test(name) ? 'ios' : null, description: String(scripts[name]).slice(0, 200),
        command: [runner, 'run', name],
      })),
  ];
  return project;
}

/** Every project under the given folders. Copies of a project that git keeps on the side (worktrees) don't count. */
export async function scan(roots, known) {
  const found = [];
  let seen = 0;
  const visit = async (folder, depth) => {
    if (++seen > MAX_FOLDERS) return;
    const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
    if (entries.some((e) => e.name === '.git' && e.isFile())) return;
    // One that can't be understood doesn't leave the others out.
    const project = await projectIn(folder).catch(() => null);
    if (project) {
      found.push({ ...project, tasks: project.tasks.map(({ command, ...task }) => ({ ...task, command: command.join(' ') })), added: known.get(expand(project.folder)) ?? null });
      return;
    }
    if (depth === 0) return;
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name)) await visit(path.join(folder, entry.name), depth - 1);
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

const FILES = {
  expo: { android: [{ kind: 'aab', path: 'android/app/build/outputs/bundle/release/*.aab' }, { kind: 'apk', path: 'android/app/build/outputs/apk/release/*.apk' }], ios: [{ kind: 'ipa', path: '*.ipa' }, { kind: 'ipa', path: 'build/*.ipa' }] },
  flutter: { android: [{ kind: 'aab', path: 'build/app/outputs/bundle/release/*.aab' }, { kind: 'apk', path: 'build/app/outputs/flutter-apk/*-release.apk' }], ios: [{ kind: 'ipa', path: 'build/ios/ipa/*.ipa' }] },
  android: { android: [{ kind: 'aab', path: 'app/build/outputs/bundle/release/*.aab' }, { kind: 'apk', path: 'app/build/outputs/apk/release/*.apk' }] },
  xcode: { ios: [{ kind: 'ipa', path: '*.ipa' }, { kind: 'ipa', path: 'build/*.ipa' }] },
};

/** The action for a command somebody wrote and allowed on this Mac. */
export function customAction(choice, argv, taken) {
  const publishes = ['release', 'ota'].includes(choice.group);
  const heavy = publishes || choice.group === 'build';
  return {
    id: freeId(choice.label || argv[0], taken), group: choice.group ?? 'other', label: String(choice.label || argv.join(' ')).slice(0, 60), description: choice.description || null, platform: choice.platform || null,
    where: heavy ? 'mac' : 'mac-light', command: argv, audience: publishes ? choice.audience ?? null : null,
  };
}

/** The action for a lane or a script, with what the person chose for it. */
export function actionFor(project, task, choice, taken) {
  const publishes = choice.group === 'release';
  const platform = choice.platform === undefined ? task.platform : choice.platform;
  const heavy = publishes || choice.group === 'build' || task.kind === 'lane';
  return {
    id: freeId(task.kind === 'lane' && task.platform ? `${task.platform}-${task.name}` : task.name, taken),
    group: choice.group,
    label: choice.label || task.name,
    description: choice.description || null,
    platform,
    where: heavy ? 'mac' : 'auto',
    command: task.command,
    audience: choice.audience ?? null,
    confirm: publishes ? (choice.audience === 'everyone' ? 'Esto llega a todo el mundo.' : choice.audience === 'testers' ? 'Esto llega a tus testers.' : null) : null,
    bumps: publishes && ['android', 'ios'].includes(platform) && project.versions?.[platform] ? [platform] : [],
    artifacts: publishes || choice.group === 'build' ? (platform ? FILES[project.kind]?.[platform] ?? [] : []) : [],
    phases: platform === 'android' && heavy ? (publishes ? 'android-release' : 'android-build') : platform === 'ios' && heavy ? 'ios-release' : [],
  };
}
