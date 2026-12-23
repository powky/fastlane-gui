// What changed for the people who use an app: from the version that they have to the one that goes out now. Builds that
// only testers got don't count: after five builds of the 2.1, the news of the 2.1 are still everything since the 2.0.

import { commitOf, commitsBetween, stepsOf, tagsOf } from './history.mjs';

/** -1, 0 or 1: 2.10 goes after 2.9. */
export function compareVersions(a, b) {
  const [left, right] = [a, b].map((version) => String(version).split('.').map((part) => parseInt(part, 10) || 0));
  for (let i = 0; i < Math.max(left.length, right.length); i++) if ((left[i] ?? 0) !== (right[i] ?? 0)) return (left[i] ?? 0) < (right[i] ?? 0) ? -1 : 1;
  return 0;
}

/**
 * The points to count from, the newest first: { version, build, commit, at, from }. What went out from the panel knows its
 * commit for sure. Then come the tags, and at last the commits that wrote each number in the project.
 */
export async function basesOf(folder, sources, platform, { ref = 'HEAD', runs = [] } = {}) {
  const found = [];
  for (const run of runs) {
    const commit = await commitOf(folder, run.commit);
    if (commit && run.version) found.push({ version: String(run.version), build: Number.isSafeInteger(run.build) ? run.build : null, commit, at: Number(run.at) || 0, from: 'panel' });
  }
  const [steps, tags] = await Promise.all([stepsOf(folder, sources, platform, ref), tagsOf(folder, ref)]);
  found.push(...tags.map((tag) => ({ ...tag, from: 'tag' })), ...steps.map((step) => ({ ...step, from: 'file' })));
  const bases = [];
  for (const one of found) {
    // A tag of a version whose builds are known says nothing new about them.
    const same = bases.find((other) => other.version === one.version && (other.build === one.build || other.commit === one.commit));
    if (!same) bases.push(one);
    else same.build ??= one.build;
  }
  return bases.sort((a, b) => b.at - a.at || compareVersions(b.version, a.version) || (b.build ?? 0) - (a.build ?? 0)).slice(0, 40);
}

/**
 * From where to count. `live` is what the store has: { version, build }, null when it has nothing yet, or undefined when
 * nobody could ask. `why` says how it was chosen, because the person has the last word.
 */
export function pickBase(bases, current, live) {
  if (live) {
    const exact = bases.find((base) => live.build !== null && base.build === live.build && (!live.version || base.version === live.version)) ?? bases.find((base) => live.build !== null && base.build === live.build);
    const base = exact ?? bases.find((one) => one.version === live.version);
    if (base) return { base, why: 'store' };
    const near = live.version && bases.find((one) => compareVersions(one.version, live.version) <= 0);
    if (near) return { base: near, why: 'near' };
  }
  const before = bases.find((base) => compareVersions(base.version, current) < 0);
  if (before) return { base: before, why: live === null ? 'none' : 'version' };
  return { base: null, why: 'first' };
}

const CONVENTIONAL = /^([a-z]{1,20})(?:\(([^)]{0,80})\))?(!)?:\s{1,20}(\S.*)$/is;
/** What nobody notices in the app, for the projects that name their commits like this. */
const INTERNAL = new Set(['chore', 'ci', 'test', 'tests', 'build', 'docs', 'doc', 'style', 'refactor', 'release', 'wip', 'revert', 'merge']);
/** A fix of these isn't one of the app either. Only what can't be the name of something in an app. */
const PLUMBING = new Set(['ci', 'deps', 'deps-dev', 'dependencies', 'lint', 'eslint', 'tooling']);

/** The commits that could be worth telling. In a project without that custom, all of them. */
export function worthTelling(commits) {
  const read = commits.map((commit) => ({ commit, parts: CONVENTIONAL.exec(commit.subject) }));
  if (read.filter(({ parts }) => parts).length * 2 < commits.length) return commits;
  const isQuiet = ([, type, scope]) => INTERNAL.has(type.toLowerCase()) || PLUMBING.has(scope?.trim().toLowerCase());
  const telling = read.filter(({ parts }) => !parts || parts[3] || !isQuiet(parts)).map(({ commit }) => commit);
  // With nothing but that, better those than nothing.
  return telling.length ? telling : commits;
}

/** The commits as a list for people, without anybody writing it: what is new first, and then what was fixed. */
export function listOf(commits, max) {
  const read = worthTelling(commits).map(({ subject }) => ({ kind: CONVENTIONAL.exec(subject)?.[1].toLowerCase() ?? '', text: (CONVENTIONAL.exec(subject)?.[4] ?? subject).trim() })).reverse();
  const order = [...read.filter(({ kind }) => kind === 'feat'), ...read.filter(({ kind }) => kind !== 'feat')];
  let text = '';
  for (const line of new Set(order.map((one) => `• ${one.text[0].toUpperCase()}${one.text.slice(1)}`))) {
    if (text.length + line.length + 1 > max) break;
    text += `${text ? '\n' : ''}${line}`;
  }
  return text;
}

/** Everything about what changed: { version, live, bases, base, why, commits, total }. `since` is a point chosen by hand. */
export async function changesOf({ folder, sources, platform, version, ref = 'HEAD', runs = [], live, since = null }) {
  const bases = await basesOf(folder, sources, platform, { ref, runs });
  let { base, why } = pickBase(bases, version, live);
  if (since === 'start') [base, why] = [null, 'chosen'];
  else if (since) {
    const commit = await commitOf(folder, since);
    if (!commit) throw new Error('That commit is not in this project');
    [base, why] = [bases.find((one) => one.commit === commit) ?? { version: null, build: null, commit, at: 0, from: 'commit' }, 'chosen'];
  }
  const commits = await commitsBetween(folder, base?.commit ?? null, ref);
  return { version, live: live ?? null, bases, base, why, commits, telling: worthTelling(commits) };
}
