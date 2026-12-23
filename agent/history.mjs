// The versions that an app has had, out of its git: when each one came, and what was done since. The code of a build is
// the one of the commit that gave it its number.

import { spawn } from 'node:child_process';

import { printable, READING, readingEnv } from './git.mjs';
import { readVersion } from './versions.mjs';

const MOST_CHANGES = 400;
export const MOST_COMMITS = 500;
/** Nobody writes longer ones, except to see what happens. */
const MOST_SUBJECT = 300;
const MOST_BODY = 4000;

/** Runs git with `input` and returns what it says as bytes, or null. */
function git(folder, args, input = '') {
  return new Promise((resolve) => {
    const child = spawn('git', [...READING, '-C', folder, ...args], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 20_000, env: readingEnv() });
    const out = [];
    let size = 0;
    child.stdout.on('data', (data) => {
      size += data.length;
      if (size > 64 * 1024 * 1024) child.kill();
      else out.push(data);
    });
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code === 0 ? Buffer.concat(out) : null));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
const lines = (data) => (data?.toString('utf8') ?? '').split('\n').filter(Boolean);

/** The text of many files as they were in many commits, with a single git: [{ commit, file }] → [text or null]. */
async function textsAt(folder, wanted) {
  const out = await git(folder, ['cat-file', '--batch'], wanted.map(({ commit, file }) => `${commit}:./${file}\n`).join(''));
  const texts = [];
  let at = 0;
  for (let i = 0; out && i < wanted.length && at < out.length; i++) {
    const end = out.indexOf(0x0a, at);
    const [, kind, size] = out.subarray(at, end).toString('utf8').split(' ');
    at = end + 1;
    if (kind !== 'blob') {
      texts.push(null);
      continue;
    }
    texts.push(out.subarray(at, at + Number(size)).toString('utf8'));
    at += Number(size) + 1;
  }
  return texts;
}

/**
 * Every time that the version or the build number of a platform changed, the newest first: { version, build, commit, at }.
 * `sources` says where each one is written.
 */
export async function stepsOf(folder, sources, platform, ref = 'HEAD') {
  const { version, [platform]: build } = sources;
  const files = [...new Set([version, build].map((source) => source?.file).filter(Boolean))];
  if (!version?.file) return [];
  const commits = lines(await git(folder, ['log', `-n${MOST_CHANGES}`, '--format=%H %ct', ref, '--', ...files])).map((line) => line.split(' '));
  const texts = await textsAt(folder, commits.flatMap(([commit]) => files.map((file) => ({ commit, file }))));
  const numbers = commits.map(([commit, at], i) => {
    const read = (source) => (source?.file ? readVersion(folder, source, texts[i * files.length + files.indexOf(source.file)] ?? null) : null);
    return { version: read(version) === null ? null : String(read(version)), build: Number.isSafeInteger(read(build)) ? read(build) : null, commit, at: Number(at) * 1000 };
  });
  // Only the commit that brought each number: whatever came later with that same number was not in it.
  return numbers.filter((step, i) => step.version && !(numbers[i + 1]?.version === step.version && numbers[i + 1]?.build === step.build));
}

const TAG = /^(?:v|ver|version|release|rel|store|app|android|ios|mobile)?[-_/@]?v?(\d+(?:\.\d+){1,3})(?:\+(\d+))?$/i;

/** The tags that name a version: v2.0.0, release/2.0, 2.0.0+34. */
export async function tagsOf(folder, ref = 'HEAD') {
  const found = lines(await git(folder, ['for-each-ref', `--merged=${ref}`, '--sort=-creatordate', '--count=500', '--format=%(refname:short)%00%(objectname)%00%(*objectname)%00%(creatordate:unix)', 'refs/tags']));
  return found.flatMap((line) => {
    const [name, object, inside, at] = line.split('\0');
    const [, version, build] = TAG.exec(name) ?? [];
    return version ? [{ version, build: build ? Number(build) : null, commit: inside || object, at: Number(at) * 1000 }] : [];
  });
}

/** The whole name of a commit, or null when this repository doesn't have it. */
export async function commitOf(folder, name) {
  if (!/^[0-9a-f]{7,64}$/.test(String(name))) return null;
  return lines(await git(folder, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`]))[0] ?? null;
}

/**
 * What was done between two points, the oldest first: { commit, subject, body, at }. Without `base`, everything. Only
 * what touches the folder of the app, or all of it when that is nothing: in a monorepo the rest is of other apps.
 */
export async function commitsBetween(folder, base, ref = 'HEAD') {
  const range = base ? `${base}..${ref}` : ref;
  const read = async (...where) =>
    (await git(folder, ['log', '--no-merges', `-n${MOST_COMMITS}`, '--format=%H%x00%ct%x00%s%x00%b%x1e', range, ...where]))?.toString('utf8').split('\x1e').map((one) => one.trim()).filter(Boolean).map((one) => {
      const [commit, at, subject, body = ''] = one.split('\0');
      return { commit, at: Number(at) * 1000, subject: printable((subject ?? '').slice(0, MOST_SUBJECT)), body: printable(body.slice(0, MOST_BODY)) };
    }).filter((one) => /^[0-9a-f]{40,64}$/.test(one.commit) && one.subject) ?? [];
  const here = await read('--', '.');
  return (here.length ? here : await read()).reverse();
}
