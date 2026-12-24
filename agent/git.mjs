// What git knows of a project: where the code is now, and the branches a build can take instead.
//
// git runs programs that a folder can bring in its own configuration. So nobody asks it how the folder is until something
// of that app has been launched from here; before that, the names of its branches are read from its files. What it can be
// asked at any time is its history, which with these options runs nothing.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { readText } from './files.mjs';

const MOST = 80;
/** What somebody wrote in a commit, without what a terminal would take as an order. */
export const printable = (text) => text.replace(/[^\P{Cc}\n]+/gu, ' ').trim();
/** To read: without the programs that a configuration can hang from it. */
export const READING = ['-c', 'safe.bareRepository=explicit', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'log.showSignature=false', '--no-optional-locks'];
/** A partial clone brings what it lacks from wherever it says, with the program it says. Reading never goes to the network. */
export const readingEnv = () => ({ ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_TERMINAL_PROMPT: '0' });

function run(folder, args, options = {}) {
  return new Promise((resolve) => {
    execFile('git', [...READING, '-C', folder, ...args], { timeout: 8000, maxBuffer: 16 * 1024 * 1024, env: readingEnv(), ...options }, (error, stdout) => resolve(error ? null : stdout));
  });
}

/** Of what isn't committed, how many files are said by their name. */
const MOST_NAMES = 12;

/** What isn't committed, out of `git status -z`: [{ state, name }]. A rename says its old name apart, right after. */
function looseIn(status) {
  const parts = status.split('\0').filter(Boolean);
  const loose = [];
  for (let i = 0; i < parts.length; i++) {
    loose.push({ state: parts[i].slice(0, 2), name: parts[i].slice(3) });
    if (/[RC]/.test(parts[i].slice(0, 2))) i++;
  }
  return loose;
}

/** Which files are uncommitted, all of them, in a few letters. */
const whichOf = (loose) => createHash('sha256').update(loose.map(({ name }) => name).sort().join('\0')).digest('hex').slice(0, 16);

/** What tells whether the uncommitted changes are still the same ones, without reading what is in them. */
function markOf(folder, loose) {
  const { top } = repositoryOf(folder) ?? { top: folder };
  const hash = createHash('sha256');
  for (const { state, name } of loose.slice(0, 2000)) {
    const about = fs.statSync(path.join(top, name), { throwIfNoEntry: false });
    hash.update(`${state} ${name}\0${about ? `${about.size} ${about.mtimeMs}` : ''}\0`);
  }
  return hash.digest('hex').slice(0, 16);
}

/** Where the code of a folder is: its branch, its commit, and how many changes there are in no commit, with their names. */
export async function gitOf(folder) {
  const [branch, head, status] = await Promise.all([run(folder, ['rev-parse', '--abbrev-ref', 'HEAD']), run(folder, ['log', '-1', '--format=%H%x00%s%x00%ct']), run(folder, ['status', '--porcelain', '-z'])]);
  if (!branch || !head) return null;
  const [commit, subject, time] = head.trim().split('\0');
  const loose = looseIn(status ?? '');
  return {
    branch: branch.trim(), commit, subject: printable(subject.slice(0, 200)), committedAt: Number(time) * 1000, changes: loose.length,
    ...(loose.length ? { files: loose.slice(0, MOST_NAMES).map(({ name }) => printable(name.slice(0, 200))), which: whichOf(loose), mark: markOf(folder, loose) } : {}),
  };
}

/** The folder with the repository of a project, going up from it, or null. For a worktree, the one they share. */
export function repositoryOf(folder) {
  for (let at = folder; at !== path.dirname(at); at = path.dirname(at)) {
    const dot = path.join(at, '.git');
    const stat = fs.statSync(dot, { throwIfNoEntry: false });
    if (stat?.isDirectory()) return { top: at, dir: dot };
    if (stat?.isFile()) {
      const inside = /^gitdir: *(.+)$/m.exec(readText(dot) ?? '')?.[1];
      if (!inside) return null;
      const dir = path.resolve(at, inside.trim());
      return { top: at, dir: path.resolve(dir, readText(path.join(dir, 'commondir'))?.trim() || '.') };
    }
  }
  return null;
}

const REF = /^refs\/(heads|remotes\/origin)\/([^\s~^:?*[\\\x00-\x20\x7f]{1,200})$/;

/** A branch as the panel shows it. `value` is its whole name, which says whether it is of this Mac or of the server. */
function branch(ref, { commit, subject = null, at = null }) {
  const [, side, name] = REF.exec(ref) ?? [];
  if (!name || name === 'HEAD' || name.includes('..')) return null;
  return { value: ref, label: side === 'heads' ? name : `origin/${name}`, remote: side !== 'heads', commit, subject: subject ? printable(subject.slice(0, 120)) : null, at };
}

/**
 * One of the server that says the same as the one here is left out: they are the same code. The one here answers to both
 * names.
 */
const tidy = (all) => {
  const here = new Map(all.filter((one) => one && !one.remote).map((one) => [`origin/${one.label}`, one]));
  return all
    .filter((one) => {
      const same = one?.remote && here.get(one.label)?.commit === one.commit;
      if (same) here.get(one.label).also = one.label;
      return one && !same;
    })
    .slice(0, MOST);
};

/** The branches of a project as its files say, without starting git. */
export function branchesFromFiles(folder) {
  const repository = repositoryOf(folder);
  if (!repository) return [];
  const { dir } = repository;
  const found = new Map();
  for (const line of (readText(path.join(dir, 'packed-refs')) ?? '').split('\n')) {
    const [commit, ref] = line.split(' ');
    if (/^[0-9a-f]{40,64}$/.test(commit) && REF.test(ref)) found.set(ref, commit);
  }
  for (const base of ['refs/heads', 'refs/remotes/origin']) {
    if (!fs.existsSync(path.join(dir, base))) continue;
    for (const entry of fs.readdirSync(path.join(dir, base), { recursive: true, withFileTypes: true })) {
      const file = path.join(entry.parentPath, entry.name);
      const commit = entry.isFile() && fs.statSync(file).size < 200 ? (readText(file) ?? '').trim() : '';
      if (/^[0-9a-f]{40,64}$/.test(commit)) found.set(path.relative(dir, file), commit);
    }
  }
  return tidy([...found].map(([ref, commit]) => branch(ref, { commit })).sort((a, b) => Number(a?.remote) - Number(b?.remote) || String(a?.label).localeCompare(String(b?.label))));
}

/** Where the code is now, as its files say it, without starting git: { branch, commit }, or null. */
export function headFromFiles(folder) {
  const repository = repositoryOf(folder);
  if (!repository) return null;
  // A worktree has a HEAD of its own.
  const dot = path.join(repository.top, '.git');
  const inside = /^gitdir: *(.+)$/m.exec(readText(dot) ?? '')?.[1];
  const head = readText(path.join(inside ? path.resolve(repository.top, inside.trim()) : repository.dir, 'HEAD'))?.trim() ?? '';
  const ref = /^ref: (refs\/heads\/[^\s]{1,200})$/.exec(head)?.[1];
  if (!ref) return /^[0-9a-f]{40,64}$/.test(head) ? { branch: 'HEAD', commit: head } : null;
  const branch = ref.slice('refs/heads/'.length);
  return { branch, commit: branchesFromFiles(folder).find((one) => one.label === branch)?.commit ?? null };
}

/**
 * The branches of a project, the latest first, with when and what of each one. The ones of the server only when
 * `server` says that this Mac allowed them.
 */
export async function branchesOf(folder, { server = false } = {}) {
  const all = await everyBranch(folder);
  return server ? all : all.filter((one) => !one.remote);
}

async function everyBranch(folder) {
  try {
    if (!repositoryOf(folder)) return [];
    const out = await run(folder, ['for-each-ref', `--count=${MOST * 2}`, '--sort=-committerdate', '--format=%(refname)%00%(objectname)%00%(committerdate:unix)%00%(contents:subject)', 'refs/heads', 'refs/remotes/origin']);
    if (out === null) return branchesFromFiles(folder);
    return tidy(out.split('\n').filter(Boolean).map((line) => {
      const [ref, commit, at, subject] = line.split('\0');
      return branch(ref, { commit, subject, at: Number(at) * 1000 });
    }));
  } catch {
    return [];
  }
}

/** git says the whole address of the server when it fails, and an address can have a password inside. */
export const withoutLogin = (text) => text.replace(/(\/\/)[^/@\s'"]+@/g, '$1');

/** Whether a project has a server to bring branches from. */
export const hasServer = async (folder) => Boolean(await run(folder, ['remote', 'get-url', 'origin']));

/** The line of git that says why it couldn't reach the server, among the ones that say it always. */
function reasonOf(stderr) {
  const lines = stderr.split('\n').map((line) => line.trim()).filter((line) => line && !/^(warning|hint)\b|^fatal: Could not read from remote|^Please make sure you have|^and the repository exists/i.test(line));
  return withoutLogin(lines.at(-1) ?? '').replace(/^(fatal|error): /, '').slice(0, 300);
}

/**
 * Brings the news of the server, or only the ones of a branch of it, and says why when it can't. The branches that are no
 * longer there stay here: what one of them points to may be nowhere else.
 */
export async function fetchBranches(folder, ref = null) {
  const [, , name] = REF.exec(ref ?? '') ?? [];
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', folder, 'fetch', '--no-tags', '--quiet', 'origin', ...(name ? [`+refs/heads/${name}:${ref}`] : [])], { timeout: 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } }, (error, stdout, stderr) => {
      if (!error) resolve();
      else reject(new Error(error.killed ? "the server didn't answer in 60s" : reasonOf(stderr) || 'git said nothing else'));
    });
  });
}

/** The text of a file as it is in a branch, or null. */
export const fileAt = (folder, ref, file) => run(folder, ['show', `${ref}:./${file}`]);

/** What a branch points to: { commit, subject, at }. */
export async function headOf(folder, ref) {
  const out = await run(folder, ['log', '-1', '--format=%H%x00%s%x00%ct', ref, '--']);
  if (!out) return null;
  const [commit, subject, at] = out.trim().split('\0');
  return { commit, subject: printable(subject.slice(0, 200)), at: Number(at) * 1000 };
}
