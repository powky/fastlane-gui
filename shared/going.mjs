// What goes out with a job, said before it does: in one sentence for whoever is about to press the button, and fact by
// fact for whoever has to say yes to it. It is here so the page and the command say it with the same words.
//
// What isn't ours, like a branch or a commit, goes apart from the text: { text, data }. See `pieces` in i18n.mjs.

import { nextVersion, notesOf, uncommitted } from './format.mjs';
import { SLOTS } from './i18n.mjs';
import { RECIPES } from './recipes.mjs';

const [A, B] = SLOTS;

/** Whether an action takes the code of the project. What installs programs, or only talks to a store, doesn't. */
export const takesCode = (app, action) => !app?.system && RECIPES[action?.recipe]?.inside !== false;

/** The code that a job takes if it starts now: the folder as it is, or its branch. `app` is any with `git` and `options`. */
export function codeOf(app, inputs) {
  if (!inputs?.branch) return app.git ?? null;
  const branch = (app.options?.branches ?? []).find(({ value }) => value === inputs.branch);
  return branch ? { branch: branch.label, commit: branch.commit, subject: branch.subject, committedAt: branch.at, changes: 0 } : null;
}

// ── the sentence ─────────────────────────────────────────────────────────────

/** Where it goes, or who gets it. */
function whereTo({ recipe, audience, platform, group }, values) {
  const goes = RECIPES[recipe]?.goes;
  if (goes) return goes(values);
  if (audience === 'everyone') return { android: 'everyone on Android', ios: 'everyone on iOS' }[platform] ?? 'everyone';
  if (audience === 'testers') return group === 'release' && platform === 'both' ? 'your testers in both stores' : 'your testers';
  return null;
}

function whereFrom(code, values) {
  if (values.branch) return `from the branch ${B}`;
  if (!code?.branch) return 'from your folder as it is now';
  return code.branch === 'HEAD' ? `from the commit ${B}` : `from ${B} as it is now`;
}

/**
 * The versions of a branch, with the numbers that the folder already has: one that went out is never repeated, even when the
 * branch is behind.
 */
export const versionsOver = (folder, versions, bumps) => ({ ...versions, ...Object.fromEntries(bumps.map((one) => [one, Math.max(versions?.[one] ?? 0, folder?.[one] ?? 0) || null])) });

/**
 * What is about to happen: «2.3.0 (58) goes out, from main as it is now, to internal testing on Google Play». Of a lane
 * that nobody described it says as much as is known: its name, its code and who gets it.
 */
export function sentenceOf(app, action, values, { code = codeOf(app, values), versions = app.versions } = {}) {
  const version = action.group === 'release' ? nextVersion({ versions }, action) : null;
  const data = [version ?? action.label, code?.branch === 'HEAD' ? code.commit?.slice(0, 7) : code?.branch];
  const say = (text) => ({ text, data });
  if (!takesCode(app, action)) {
    // Its own words say it: which program is installed, or what moves in the store.
    const own = (app.system && action.confirm) || action.description;
    return own ? { text: own } : say(`“${A}” runs.`);
  }
  const [from, to, file] = [whereFrom(code, values), whereTo(action, values), RECIPES[action.recipe]?.leaves?.(values)];
  if (file) return say(`${file} comes out, ${from}.`);
  if (version) return say(to ? `${A} goes out, ${from}, to ${to}.` : `${A} goes out, ${from}.`);
  // Until the Mac says which one a branch has, it is only known that one goes out.
  if (RECIPES[action.recipe]?.goes) return say(`A new version goes out, ${from}, to ${to}.`);
  if (action.group === 'ota' && to) return say(`An OTA update goes out, ${from}, to ${to}.`);
  return say(to ? `“${A}” runs, ${from}, and reaches ${to}.` : `“${A}” runs, ${from}.`);
}

// ── the facts ────────────────────────────────────────────────────────────────

/** A fact: its name, and its lines. The `kind` of a line is how it is seen: `strong`, `mono`, `sub`, `notes` or `wait`. */
const fact = (id, label, ...lines) => ({ id, label, lines: lines.filter(Boolean) });
/** Something that isn't ours, as it is. */
const asIs = (value, kind = null) => value && { text: A, data: [value], kind };

/** The version that goes out. An update over the air has to say for which apps it is, which is what its runtime says. */
function versionFact(versions, action) {
  const version = nextVersion({ versions }, action) ?? versions?.version;
  const runtime = action.group === 'ota' && versions?.runtime;
  return version && fact('version', 'Version', asIs(version, 'strong'), runtime && { text: `It is for the apps with runtime ${A}`, data: [runtime], kind: 'sub' });
}

/** What goes out and is in no commit: nobody can go back to it afterwards. */
function looseFact(code) {
  if (!code || code.changes === 0) return null;
  if (code.changes === undefined) return fact('loose', 'Not committed', { text: "It isn't known whether there is something: git is only asked after something of this app runs from here.", kind: 'wait' });
  const names = (code.files ?? []).join(', ');
  return fact('loose', 'Not committed', { text: code.changes === 1 ? '1 uncommitted change goes out too' : `${code.changes} uncommitted changes go out too`, kind: 'wait' }, asIs(names && `${names}${code.files.length < code.changes ? '…' : ''}`, 'sub'));
}

/** That there is nothing to read is said too, before somebody finds out in the store. */
const notesFact = (action, inputs, text = notesOf(action, inputs)) =>
  (text || action?.inputs.some(({ type }) => type === 'notes')) && fact('notes', "What's new", text ? asIs(text, 'notes') : { text: 'None: it goes out without a text', kind: 'wait' });

/** What whoever is going to run an action has to know besides its sentence. `text` is what is new, when it takes it. */
export function factsBefore(app, action, values, { code = codeOf(app, values), versions = app.versions, text = '' } = {}) {
  const who = RECIPES[action.recipe]?.who?.(values);
  const own = !action.recipe && !app.system;
  const takes = takesCode(app, action) && code;
  const everyone = action.audience === 'everyone';
  return [
    who && fact('who', 'Who gets it', { text: who }),
    // What a lane does, only its project knows: its command says more than nothing.
    own && fact('what', 'What it does', asIs(action.description), asIs(action.command, 'mono')),
    // The sentence already says the version of what goes to a store.
    takesCode(app, action) && ['build', 'ota'].includes(action.group) && versionFact(versions, action),
    takes && fact('code', 'Code', asIs([code.commit?.slice(0, 7), code.subject].filter(Boolean).join(' ')), !everyone && code.changes > 0 && { text: uncommitted(code.changes), kind: 'wait' }),
    takes && everyone && looseFact(code),
    !text && notesFact(action, values, null),
  ].filter(Boolean);
}

const sameCommit = (a, b) => a === b || Boolean(a && b && (a.startsWith(b) || b.startsWith(a)));
const nameOf = ({ commit, subject }) => [commit?.slice(0, 7), subject].filter(Boolean).join(' ');

/** What is different in the code from when a job was asked, in sentences. What isn't known of then isn't compared. */
export function movedOf(asked, now) {
  const [then, code] = [asked?.git, now?.git];
  if (!then || !code) return [];
  const out = [];
  if (then.branch !== code.branch) out.push({ text: `Your folder was on ${A}, and now it is on ${B}.`, data: [then.branch, code.branch] });
  if (!sameCommit(then.commit, code.commit)) out.push({ text: `The code was ${A}, and now it is ${B}.`, data: [nameOf(then), nameOf(code)] });
  if (then.changes !== undefined && code.changes !== undefined) {
    if (then.changes === 0 && code.changes) out.push({ text: `Everything was committed, and now it has ${uncommitted(code.changes)}.` });
    else if (then.changes && !code.changes) out.push({ text: `It had ${uncommitted(then.changes)}, and now everything is committed.` });
    else if (then.changes !== code.changes) out.push({ text: `It had ${uncommitted(then.changes)}, and now it has ${uncommitted(code.changes)}.` });
    else if (then.mark !== code.mark) out.push({ text: 'What is not committed was touched after that.' });
  }
  const [before, version] = [asked.versions?.version, now.versions?.version];
  if (before && version && before !== version) out.push({ text: `The version was ${A}, and now it is ${B}.`, data: [String(before), String(version)] });
  return out;
}

/**
 * What a person needs in front to say yes to a job that waits for it: { facts, moved }. What goes out is the folder at the
 * moment that it starts, so the facts are of now, and `moved` says in what it is no longer what was asked for.
 */
export function approvalOf(run, app) {
  const action = app?.actions.find((one) => one.id === run.action) ?? null;
  const { asked } = run;
  const ofBranch = Boolean(run.inputs?.branch);
  const takes = takesCode(app, action);
  const code = !takes ? null : (app && codeOf(app, run.inputs)) ?? asked?.git ?? null;
  const versions = (ofBranch ? asked?.versions : app?.versions ?? asked?.versions) ?? null;
  return {
    facts: [
      versionFact(versions, run),
      code && fact('code', 'Code', asIs([code.branch, code.commit?.slice(0, 7)].filter(Boolean).join(' · '), 'mono'), asIs(code.subject, 'sub')),
      code && looseFact(code),
      notesFact(action, run.inputs),
    ].filter(Boolean),
    moved: takes ? movedOf(asked, { git: code, versions: ofBranch ? null : versions }) : [],
  };
}
