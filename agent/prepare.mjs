#!/usr/bin/env node
// Leaves a project ready to build: `node prepare.mjs spec.json -- command…`
//
// Each project installs its dependencies its own way: npm, pnpm, Yarn or Bun, CocoaPods, Carthage, gems, a project of
// Xcode that XcodeGen or Tuist make, generated Dart. This finds out which ones and runs only what is missing.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { writeFile } from './config.mjs';
import { easProfiles, projectIn } from './detect.mjs';
import { readText } from './files.mjs';
import { ask, handOver, heading, readStep, say, show, step } from './step.mjs';

const { spec, command } = readStep();
const { folder, platform } = spec;
const has = (...parts) => fs.existsSync(path.join(folder, ...parts));
const same = (a, b) => a !== null && a === b;

let announced = false;
/** Runs one of the steps, with the heading of all of them in front of the first. */
async function install(argv, options = {}) {
  if (!announced) heading('Dependencies');
  announced = true;
  await show(argv, { cwd: folder, ...options });
}

/** What was installed the last time in each folder, so what didn't change isn't installed again. */
function readMarks() {
  try {
    return JSON.parse(fs.readFileSync(spec.marks, 'utf8')) ?? {};
  } catch {
    return {};
  }
}
/** Over what the file says now, and not when this began: another build can be installing its own at the same time. */
const mark = (place, value) => writeFile(spec.marks, JSON.stringify({ ...readMarks(), [place]: value }, null, 1));

async function packages({ manager, root, lock, modern }) {
  const before = readMarks()[root];
  const installed = fs.existsSync(path.join(root, 'node_modules')) || fs.existsSync(path.join(root, '.pnp.cjs'));
  const now = lock ? createHash('sha256').update(fs.readFileSync(path.join(root, lock))).digest('hex') : 'none';
  // In your folder, what is installed is yours: it only counts as old when the lock file changes from here on.
  if (installed && (before === now || (before === undefined && !spec.copy))) return mark(root, now);
  const ways = {
    npm: lock ? ['npm', 'ci', '--prefer-offline', '--no-audit', '--no-fund'] : ['npm', 'install', '--no-package-lock', '--no-audit', '--no-fund'],
    pnpm: ['pnpm', 'install', '--frozen-lockfile', '--prefer-offline'],
    yarn: modern ? ['yarn', 'install', '--immutable'] : ['yarn', 'install', '--frozen-lockfile', '--prefer-offline', '--non-interactive'],
    bun: ['bun', 'install', '--frozen-lockfile'],
  };
  // One that is cut in half can't pass for good the next time.
  mark(root, 'cut');
  // Without CI some of them stop to ask whether they may start over.
  await install(ways[manager], { cwd: root, env: { ...process.env, CI: '1' } });
  mark(root, now);
}

const isThere = async (...argv) => (await ask(argv, { cwd: folder })) !== null;

async function gems() {
  // Nobody installs in the Ruby of macOS without a password: then they go to a folder of ours. One that the project has
  // chosen in its .bundle/config weighs more than this.
  const place = await ask(['ruby', '-e', 'print Gem.dir'], { cwd: folder });
  if (place && !process.env.BUNDLE_PATH) {
    try {
      fs.accessSync(place, fs.constants.W_OK);
    } catch {
      process.env.BUNDLE_PATH = path.join(path.dirname(spec.marks), 'gems');
    }
  }
  if (!(await isThere('bundle', 'check'))) await install(['bundle', 'install']);
}

async function xcodeProject(ios) {
  const base = path.join(folder, ios.root);
  // When git keeps the project, it is what the team opens: it's used as it is.
  const kept = ios.project && (await ask(['git', '-C', base, 'ls-files', '--error-unmatch', `${ios.project}/project.pbxproj`])) !== null;
  if (kept) return;
  if (ios.generator === 'xcodegen') await install(['xcodegen', 'generate', '--quiet'], { cwd: base });
  else {
    await install(['tuist', 'install'], { cwd: base });
    await install(['tuist', 'generate', '--no-open'], { cwd: base });
  }
}

async function pods(ios) {
  const base = path.join(folder, ios.root);
  if (same(readText(path.join(base, 'Podfile.lock')), readText(path.join(base, 'Pods/Manifest.lock')))) return;
  // Every React Native project comes with a Gemfile that asks for CocoaPods, and almost nobody installs it that way:
  // with the one of this Mac there is no need to.
  const bundled = /cocoapods/.test(readText(path.join(folder, 'Gemfile')) ?? '') && ((await isThere('bundle', 'check')) || !(await isThere('pod', '--version')));
  if (bundled) await gems();
  const pod = [...(bundled ? ['bundle', 'exec'] : []), 'pod', 'install'];
  // The list of versions of this Mac may be older than what the project asks for.
  await install(pod, { cwd: base }).catch(() => install([...pod, '--repo-update'], { cwd: base }));
}

/** Dart that a generator writes and git ignores: a copy of a branch comes without it. */
async function generatedDart() {
  if (!/^\s+build_runner:/m.test(readText(path.join(folder, 'pubspec.yaml')) ?? '')) return;
  const missing = fs.globSync('lib/**/*.dart', { cwd: folder }).some((file) => {
    const part = /^part '([\w./-]+\.(?:g|freezed)\.dart)';/m.exec(readText(path.join(folder, file)) ?? '')?.[1];
    return part && !fs.existsSync(path.join(folder, path.dirname(file), part));
  });
  if (missing) await install(['dart', 'run', 'build_runner', 'build', '--delete-conflicting-outputs']);
}

step(async () => {
  let project = await projectIn(folder);
  for (const argv of spec.prepare) await install(argv);
  if (project?.js) await packages(project.js);
  if (spec.bundled && has('Gemfile')) await gems();
  if (project?.kind === 'flutter') await generatedDart();
  if (platform !== 'android' && project?.ios) {
    if (project.ios.generator) {
      await xcodeProject(project.ios);
      project = await projectIn(folder);
    }
    if (project.ios.carthage && !fs.existsSync(path.join(folder, project.ios.root, 'Carthage/Build'))) await install(['carthage', 'bootstrap', '--use-xcframeworks', '--platform', 'iOS'], { cwd: path.join(folder, project.ios.root) });
    // Expo, Flutter and Capacitor install theirs in the middle of the build, when the project of Xcode is ready.
    if (project.ios.pods && !['expo', 'flutter', 'capacitor'].includes(project.kind)) await pods(project.ios);
  }

  const env = { ...process.env };
  if (spec.profile) {
    const variables = (await easProfiles(folder))[spec.profile] ?? {};
    for (const [name, value] of Object.entries(variables)) if (/^[A-Za-z_]\w*$/.test(name)) env[name] = String(value);
    say(`Profile ${spec.profile}: ${Object.keys(variables).join(', ') || '—'}`);
  }
  if (spec.settings) {
    // The lanes take from here where everything is, already in the branch that is being built.
    const settings = JSON.parse(fs.readFileSync(spec.settings, 'utf8'));
    Object.assign(settings, { kind: settings.kind ?? project?.kind, android: project?.android ?? null, ios: project?.ios ?? null });
    fs.writeFileSync(spec.settings, JSON.stringify(settings), { mode: 0o600 });
  }
  if (spec.shown) heading('Command', spec.shown);
  handOver(command, { cwd: spec.cwd, env });
});
