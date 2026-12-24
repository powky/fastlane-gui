#!/usr/bin/env node
// Builds another branch without touching your folder: `node checkout.mjs spec.json -- command…`
//
// The branch goes to a copy of its own, a git worktree in ~/.fastlane-gui/checkouts that stays from one build to the
// next, so its dependencies and what was compiled are still there. The files that git ignores and a build needs (.env,
// google-services.json, signing) come from your folder each time.
//
// The copy shares the repository with your folder, so nothing here tidies up or configures it: other worktrees, stashes
// and branches of yours live there too.

import fs from 'node:fs';
import path from 'node:path';

import { writeFile } from './config.mjs';
import { readText } from './files.mjs';
import { withoutLogin } from './git.mjs';
import { ask, handOver, heading, readStep, say, show, step, StepError } from './step.mjs';
import { raiseVersion, readVersion } from './versions.mjs';

const { spec, command } = readStep();
const { top, target, ref, prefix } = spec;
const FETCH_LIMIT = 90_000;

// Hooks of the project are for whoever works in it, not for a copy. And a server that goes quiet can't hold the turn of
// everybody else: git has no limit of its own for that.
const git = (folder, ...args) => ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'advice.detachedHead=false', '-c', 'http.lowSpeedLimit=1', '-c', 'http.lowSpeedTime=60', '-C', folder, ...args];

/** The environment to go to a server with: nobody is there to answer, and by ssh it gives up too. */
async function online() {
  const { GIT_SSH_COMMAND, GIT_SSH } = process.env;
  const own = GIT_SSH_COMMAND || GIT_SSH || (await ask(git(top, 'config', '--get', 'core.sshCommand')));
  return { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(own ? {} : { GIT_SSH_COMMAND: ['ssh', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4'].join(' ') }) };
}

const filesOf = async (folder) => new Set(((await ask(git(folder, 'ls-files', '-z'), { trim: false })) ?? '').split('\0'));

/** Folders that are never configuration, however ignored they are. */
const HEAVY = /(^|\/)(node_modules|Pods|build|dist|out|\.gradle|\.cxx|\.kotlin|DerivedData|\.build|\.expo|\.dart_tool|\.next|\.turbo|\.cache|coverage|vendor|target|\.venv|\.idea|\.vscode|android|ios|\.git)\/$/;
const SETTINGS = /^\.env(\..+)?$|\.(properties|xcconfig|jks|keystore|p12|p8|pem|cer|mobileprovision)$|^google-services.*\.json$|^GoogleService-Info.*\.plist$|service-account.*\.json$|^(secrets?|config|local|credentials)\.[\w.]+$|^\.(npmrc|yarnrc\.yml|netrc|sentryclirc|xcode\.env\.local)$/i;
const PRIVATE_FOLDER = /(^|\/)[\w.-]*(secret|cert|key|credential|config|env)[\w.-]*\/$/i;
const EXAMPLE = /example|sample|template/i;

/** The ignored files that a build may need, from the top of the repository. */
async function ignored() {
  const out = await ask([...git(top, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z')], { trim: false });
  const files = [];
  for (const entry of (out ?? '').split('\0').filter(Boolean)) {
    if (!entry.endsWith('/')) {
      if (SETTINGS.test(path.basename(entry))) files.push(entry);
    } else if (!HEAVY.test(entry)) {
      const inside = fs.readdirSync(path.join(top, entry), { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).slice(0, 300);
      for (const one of inside) if (PRIVATE_FOLDER.test(entry) || SETTINGS.test(one.name)) files.push(path.relative(top, path.join(one.parentPath, one.name)));
    }
  }
  // What the app asks for on its own, and where its numbers are written, if git doesn't keep that file: when it does,
  // each branch has the one it wants, or none.
  const asked = spec.carry.flatMap((pattern) => fs.globSync(pattern, { cwd: path.join(top, prefix) }));
  const kept = await filesOf(top);
  const numbers = spec.written.map((file) => path.join(prefix, file)).filter((file) => !kept.has(file));
  return [...new Set([...files, ...asked.map((file) => path.join(prefix, file)), ...numbers])].filter((file) => !EXAMPLE.test(path.basename(file)));
}

async function carry() {
  const tracked = await filesOf(target);
  // What the last build brought and is no longer in your folder can't stay here: a .env.local that you deleted would
  // go on deciding which server the app talks to.
  const note = `${target}.json`;
  let before = [];
  try {
    before = JSON.parse(readText(note)) ?? [];
  } catch {
    /* the first time */
  }
  const home = fs.realpathSync(target);
  const inside = (file) => path.join(home, path.normalize(`/${file}`));
  /** A branch can have a link where your folder has a folder: nothing is written on the other side of it. */
  const stays = (file) => {
    const place = fs.existsSync(path.dirname(file)) ? fs.realpathSync(path.dirname(file)) : null;
    return place === home || place?.startsWith(`${home}${path.sep}`);
  };
  for (const file of before) if (!tracked.has(file) && stays(inside(file))) fs.rmSync(inside(file), { force: true });
  const copied = [];
  for (const file of await ignored()) {
    const from = path.join(top, file);
    const stat = fs.statSync(from, { throwIfNoEntry: false });
    // What this branch has in git is of the branch.
    if (!stat?.isFile() || stat.size > 5 * 1024 * 1024 || tracked.has(file)) continue;
    fs.mkdirSync(path.dirname(inside(file)), { recursive: true });
    if (!stays(inside(file))) continue;
    // Keys are often read-only, and the copy too: it can't be written over.
    fs.rmSync(inside(file), { force: true });
    fs.copyFileSync(from, inside(file));
    copied.push(file);
  }
  fs.writeFileSync(note, JSON.stringify(copied), { mode: 0o600 });
  if (copied.length) say(`Copied from your folder, because git ignores them: ${copied.slice(0, 12).join(', ')}${copied.length > 12 ? '…' : ''}`);
}

/** The address of a submodule, which can be written from the one of the repository: «../lib.git». */
function addressOf(url, origin) {
  if (!/^\.\.?\//.test(url)) return url;
  let base = origin.replace(/\/+$/, '');
  let rest = url;
  for (let found = /^(\.\.?)\/+/.exec(rest); found; found = /^(\.\.?)\/+/.exec(rest)) {
    if (found[1] === '..') base = base.replace(/[/:][^/:]*$/, '');
    rest = rest.slice(found[0].length);
  }
  return `${base}/${rest}`;
}

/** The submodules that a folder says it has: name → { url, path }. */
async function modulesOf(folder) {
  const modules = new Map();
  if (!readText(path.join(folder, '.gitmodules'))) return modules;
  const said = (await ask(git(folder, 'config', '-z', '-f', '.gitmodules', '--get-regexp', '^submodule\\..*\\.(url|path)$'), { trim: false })) ?? '';
  for (const entry of said.split('\0').filter(Boolean)) {
    const [, name, field, value] = /^submodule\.([\s\S]+)\.(url|path)\n([\s\S]*)$/.exec(entry) ?? [];
    if (name) modules.set(name, { ...modules.get(name), [field]: value });
  }
  return modules;
}

/**
 * The submodules of the branch. Their address goes in the command and not in the configuration, which is the one of
 * your repository. The ones inside of a submodule are configured in the copy's own.
 */
async function submodules(env) {
  const modules = await modulesOf(target);
  if (!modules.size) return;
  const yours = await modulesOf(top);
  const origin = (await ask(git(target, 'config', '--get', 'remote.origin.url'))) || top;
  const settings = [];
  for (const [name, { url, path: place }] of modules) {
    if (!url || !place) continue;
    // The one you set in your repository counts more than the one of the file, unless this branch brings another.
    const own = yours.get(name)?.url === url ? await ask(git(top, 'config', '--get', `submodule.${name}.url`)) : null;
    const address = own || addressOf(url, origin);
    settings.push('-c', `submodule.${name}.active=true`, '-c', `submodule.${name}.url=${address}`);
    // One that this copy already had can come from somewhere else in this branch.
    if (fs.existsSync(path.join(target, place, '.git'))) await ask(git(path.join(target, place), 'remote', 'set-url', 'origin', address));
  }
  if (!settings.length) return;
  await show(['git', ...settings, ...git(target, 'submodule', '--quiet', 'update', '--force').slice(1)], { quiet: true, env });
  await show(git(target, 'submodule', '--quiet', 'foreach', '--quiet', 'git submodule --quiet update --init --recursive --force'), { quiet: true, env });
}

step(async () => {
  heading('Branch', spec.label);
  const env = await online();
  // The one that somebody said yes to was looked at a moment ago, and it goes out like that, whatever comes after it.
  if (!spec.commit && ref.startsWith('refs/remotes/origin/')) {
    const name = ref.slice('refs/remotes/origin/'.length);
    const news = await ask(git(top, 'fetch', '--no-tags', '--quiet', 'origin', `+refs/heads/${name}:${ref}`), { env, limit: FETCH_LIMIT, onError: (text) => console.error(withoutLogin(text)) });
    if (news === null) say('Could not bring the latest from the server: using what this Mac already had');
  }
  const commit = await ask(git(top, 'rev-parse', '--verify', '--quiet', `${spec.commit ?? ref}^{commit}`));
  if (!commit) throw new StepError('That branch is no longer there');

  const common = async (folder) => {
    const said = await ask(git(folder, 'rev-parse', '--git-common-dir'));
    return said && fs.realpathSync(path.resolve(folder, said));
  };
  const ours = fs.existsSync(path.join(target, '.git')) && (await common(target)) === (await common(top));
  if (ours) {
    // Nobody else works in this copy: a lock of its own is of a build that was cut.
    const own = await ask(git(target, 'rev-parse', '--absolute-git-dir'));
    if (path.basename(path.dirname(own ?? '')) === 'worktrees') for (const lock of fs.globSync('**/*.lock', { cwd: own })) fs.rmSync(path.join(own, lock), { force: true });
    await show(git(target, 'checkout', '--quiet', '--force', '--detach', commit), { quiet: true });
    // What was installed stays, also in a project that forgot to ignore it.
    await show(git(target, 'clean', '--quiet', '-fd', '-e', 'node_modules', '-e', 'Pods', '-e', '.gradle'), { quiet: true });
  } else {
    for (const one of [target, `${target}.json`]) fs.rmSync(one, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    // With --force it also takes the place of a copy that was deleted, and twice, of one that was cut while it was being
    // made. Pruning would do it too, and would forget the worktrees of yours that are on a disk that isn't connected now.
    await show(git(top, 'worktree', 'add', '--quiet', '--force', '--force', '--detach', target, commit), { quiet: true });
  }
  await submodules(env);
  const [short, subject, at] = ((await ask(git(target, 'log', '-1', '--format=%h%x00%s%x00%ct'))) ?? '').split('\0');
  say(`${short} ${subject}`);

  // The folder can be there with only what an earlier build left in it.
  const folder = path.join(target, prefix);
  if (prefix && !(await ask(git(target, 'ls-files', '--', prefix)))) throw new StepError(`That branch doesn't have the folder ${prefix}`);
  await carry();
  // A number that already went out can't go again: the copy starts from the highest one there is.
  for (const { name, source, value } of spec.versions) {
    if (Number(readVersion(folder, source)) < value && raiseVersion(folder, source, value)) say(`${name}: this branch was behind, so it goes on from ${value}`);
  }
  // What was built in the end: the branch may have moved since it was asked for.
  writeFile(spec.ready, JSON.stringify({ commit, subject: (subject ?? '').slice(0, 200), committedAt: Number(at) * 1000 }));
  handOver(command, { cwd: spec.cwd });
});
