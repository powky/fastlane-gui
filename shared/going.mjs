// What goes out with a job, said before it does: in one sentence for whoever is about to press the button, and fact by
// fact for whoever has to say yes to it. It is here so the page and the command say it with the same words.
//
// What isn't ours, like a branch or a commit, goes apart from the text: { text, data }. See `pieces` in i18n.mjs.

import { nextVersion, notesOf, uncommitted } from './format.mjs';
import { SLOTS, t } from './i18n.mjs';
import { isBrake, RECIPES } from './recipes.mjs';
import { isStep, stepFacts, versionName, versionThatGoes } from './stores.mjs';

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
  const data = [version ?? t(action.label), code?.branch === 'HEAD' ? code.commit?.slice(0, 7) : code?.branch];
  const say = (text) => ({ text, data });
  if (!takesCode(app, action)) {
    // Its own words say it: which program is installed, or what moves in the store.
    const own = (app.system && action.confirm) || RECIPES[action.recipe]?.says?.(values, app) || action.description;
    return own ? { text: own } : say(`“${A}” runs.`);
  }
  const [from, to, file] = [whereFrom(code, values), whereTo(action, values), RECIPES[action.recipe]?.leaves?.(values)];
  if (file) return say(values.format === 'both' ? `${file} come out, ${from}.` : `${file} comes out, ${from}.`);
  if (version) return say(to ? `${A} goes out, ${from}, to ${to}.` : `${A} goes out, ${from}.`);
  // Until the Mac says which one a branch has, it is only known that one goes out.
  if (RECIPES[action.recipe]?.goes) return say(`A new version goes out, ${from}, to ${to}.`);
  if (action.group === 'ota' && to) return say(`An OTA update goes out, ${from}, to ${to}.`);
  return say(to ? `“${A}” runs, ${from}, and reaches ${to}.` : `“${A}” runs, ${from}.`);
}

// ── the facts ────────────────────────────────────────────────────────────────

/** A fact: its name, and its lines, or null without any. The `kind` of a line is how it is seen: `strong`, `mono`, `sub`, `notes` or `wait`. */
function fact(id, label, ...said) {
  const lines = said.filter(Boolean);
  return lines.length ? { id, label, lines } : null;
}
/** Something that isn't ours, as it is. */
const asIs = (value, kind = null) => value && { text: A, data: [value], kind };

/** The version that goes out. An update over the air has to say for which apps it is, which is what its runtime says. */
function versionFact(versions, action) {
  const version = nextVersion({ versions }, action) ?? versions?.version;
  const runtime = action.group === 'ota' && versions?.runtime;
  return version && fact('version', 'Version', asIs(version, 'strong'), runtime && { text: `It only gets to the apps that were built with its same native part, which is runtime ${A}.`, data: [runtime], kind: 'sub' });
}

// Two words that somebody may see here for the first time.
const OTA = { text: 'An update over the air (OTA) changes what the app shows, without going through the stores.' };
const LANE = { text: 'It is a lane: steps for fastlane, written in the Fastfile of your project.', kind: 'sub' };
const isLane = ({ command }) => /^(bundle exec )?fastlane /.test(String(command));

/** What goes out and is in no commit: nobody can go back to it afterwards. */
function looseFact(code) {
  if (!code || code.changes === 0) return null;
  if (code.changes === undefined) return fact('loose', 'Not committed', { text: "It isn't known whether there is something: git is only asked after something of this app runs from here.", kind: 'wait' });
  const names = (code.files ?? []).join(', ');
  return fact('loose', 'Not committed', { text: code.changes === 1 ? '1 uncommitted change goes out too' : `${code.changes} uncommitted changes go out too`, kind: 'wait' }, asIs(names && `${names}${code.files.length < code.changes ? '…' : ''}`, 'sub'));
}

/** That there is nothing to read is said too, before somebody finds out in the store. */
export const NO_NOTES = 'None: it goes out without a text';
const notesFact = (action, inputs, text = notesOf(action, inputs)) => (text || action?.inputs.some(({ type }) => type === 'notes')) && fact('notes', "What's new", text ? asIs(text, 'notes') : { text: NO_NOTES, kind: 'wait' });

/** What somebody wrote for it goes out as it is. What is new has a fact of its own. */
const textFacts = (action, inputs) => (action?.inputs ?? []).filter(({ id, type }) => type === 'text' && id !== 'notes' && inputs?.[id]).map(({ id, label }) => fact(id, label, asIs(inputs[id], 'notes')));

/** What the store of a step says that matters before taking it, as facts: which version goes, and what would stop it. */
export const factsOfStore = (app, action, inputs) => (isStep(action) ? stepFacts(app.stores, action.recipe, inputs).map(([label, text, kind], i) => fact(`store-${i}`, label, { text, kind })) : []);

/** What whoever is going to run an action has to know besides its sentence. What is new in it goes apart, with its text. */
export function factsBefore(app, action, values, { code = codeOf(app, values), versions = app.versions } = {}) {
  const who = RECIPES[action.recipe]?.who;
  const own = !action.recipe && !app.system;
  const takes = takesCode(app, action) && code;
  const everyone = action.audience === 'everyone';
  return [
    // Once it went well, who gets it and how soon is no longer news.
    who && action.estimateMs == null && fact('who', 'Who gets it', { text: who(values) }),
    // What a lane does, only its project knows: its command says more than nothing.
    fact('what', 'What it does', action.group === 'ota' && OTA, ...(own ? [asIs(action.description), asIs(action.command, 'mono'), isLane(action) && LANE] : [])),
    // The sentence already says the version of what goes to a store.
    takesCode(app, action) && ['build', 'ota'].includes(action.group) && versionFact(versions, action),
    takes && fact('code', 'Code', asIs([code.commit?.slice(0, 7), code.subject].filter(Boolean).join(' ')), !everyone && code.changes > 0 && { text: uncommitted(code.changes), kind: 'wait' }),
    takes && everyone && looseFact(code),
  ].filter(Boolean);
}

const sameCommit = (a, b) => a === b || Boolean(a && b && (a.startsWith(b) || b.startsWith(a)));

/**
 * In what the code is no longer as it was when a job was asked: how it was then, in sentences. How it is now is in the
 * facts. What isn't known of then isn't compared.
 */
export function movedOf(asked, now) {
  const [then, code] = [asked?.git, now?.git];
  if (!then || !code) return [];
  const out = [];
  if (then.branch !== code.branch) out.push({ text: `Your folder was on ${A}.`, data: [then.branch] });
  if (!sameCommit(then.commit, code.commit)) out.push({ text: `The code was ${A}.`, data: [[then.commit?.slice(0, 7), then.subject].filter(Boolean).join(' ')] });
  if (then.changes !== undefined && code.changes !== undefined) {
    if (then.changes !== code.changes) out.push({ text: then.changes ? `It had ${uncommitted(then.changes)}.` : 'Everything was committed.' });
    else if (then.which && code.which && then.which !== code.which) out.push({ text: 'The uncommitted files were other ones.' });
    else if (then.mark && code.mark && then.mark !== code.mark) out.push({ text: 'What is not committed was touched after that.' });
  }
  const [before, version] = [asked.versions?.version, now.versions?.version];
  if (before && version && before !== version) out.push({ text: `The version was ${A}.`, data: [String(before)] });
  return out;
}

/**
 * What tells one look at the code from another: its whole commit, because the first letters of two can be the same, and
 * which files go without one. That a file that already went uncommitted was touched again doesn't count here: with one that
 * changes all the time, like a log, nobody could ever say yes.
 */
export const stampOf = (code) => (code ? [code.branch, code.commit, code.changes ?? '?', code.which ?? (code.files ?? []).join('\n')].join('\n') : '');

/**
 * Whether the code is still what somebody said yes to. What wasn't known then isn't compared. `exact` is for what nobody is
 * going to look at: there, that a file was touched again counts too.
 */
export const isStill = (then, now, { exact = false } = {}) =>
  !then?.commit || (stampOf(then) === stampOf(then.changes === undefined && now ? { branch: now.branch, commit: now.commit } : now) && !(exact && then.mark && then.mark !== now?.mark));

/** What is run when an action is launched, as it is written in a terminal. In the page it already comes like that. */
export const runsOf = (action) => [action.command].flat().join(' ');

/**
 * What is in front of whoever says yes, in parts. It goes back with the yes: a page that was asleep can be showing the one
 * of an hour ago. Each part is compared on its own, so what else a yes has to be tied to goes here as one more, with what
 * to say when it changed. The `version` is of what takes one further in a store: '' when nobody knows which one it is.
 */
export const seenOf = (app, action, inputs, { code = codeOf(app, inputs) } = {}) => ({
  code: takesCode(app, action) ? stampOf(code) : '', runs: runsOf(action), version: isStep(action) ? versionThatGoes(app.stores, action.recipe, inputs) : '',
});
const LOOK_AGAIN = {
  code: 'It is no longer the code that you had in front. Look at what goes out now before you say yes',
  runs: 'What it runs was changed. Look at what goes out now before you say yes',
  version: 'The store has another version now, and not the one that you had in front. Look at which one goes out before you say yes',
};
const NOW_KNOWN = 'Now it is known which version goes out. Look at it before you say yes';
const NOBODY_KNOWS = "The store can't be asked now, so it isn't known which version goes out. Look at that before you say yes";
/** Why a yes to what was `seen` isn't good for what there is `now`, or null. A part without words of its own stops it too. */
export function lookAgain(seen, now) {
  const part = Object.keys(now).find((one) => seen[one] !== now[one]);
  if (part === 'version' && !(seen.version && now.version)) return now.version ? NOW_KNOWN : NOBODY_KNOWS;
  return part ? LOOK_AGAIN[part] ?? LOOK_AGAIN.code : null;
}

/**
 * The job of `active` that goes before another one, or null: one that is running, or that was in the queue before it. The Mac
 * builds one at a time. And in a store there is only one of each app at a time, whatever it does there: Google throws away the
 * draft of whoever was in it, and a version could go to Apple with half of its screenshots. `stores` are the ones that it talks
 * to: see `talksTo` in stores.mjs.
 */
export function firstOf({ id = null, place, stores = [] }, active) {
  const mine = active.findIndex((one) => one.id === id);
  const isBefore = (one, i) => one.id !== id && (one.status === 'running' || (one.status === 'queued' && (mine < 0 || i < mine)));
  const isInTheWay = (one) => (place === 'mac' && one.place === 'mac') || (one.asked?.stores ?? []).some((store) => stores.includes(store));
  return active.find((one, i) => isBefore(one, i) && isInTheWay(one)) ?? null;
}

/**
 * What goes before a job, said, or null. What goes out is the folder at the moment that it starts, and until then it can
 * change. `active` are the jobs that there are, and `nameOf` says the name of an app.
 */
export function aheadOf({ id = null, place, stores = [], takes }, active, nameOf) {
  const first = firstOf({ id, place, stores }, active);
  if (!first) return null;
  return { text: takes ? `“${A}” in ${B} goes first. This starts when it ends, with your folder as it is then.` : `“${A}” in ${B} goes first. This starts when it ends.`, data: [t(first.label), t(nameOf(first.app))] };
}

/**
 * The jobs that go away once somebody stops a release: what was going to give it to more people, and didn't start yet. `action`
 * is the one of all of them, and `values` the answers of the one that stops it.
 */
export const stoppedBy = ({ id = null, app }, action, values, active) => (!action || !isBrake(action, values) ? [] : active.filter((one) => one.id !== id && one.app === app && one.action === action.id && one.status !== 'running' && !isBrake(action, one.inputs)));
/** The same as a fact, for whoever is about to stop it, or null. */
export const stoppedFact = (...about) => (stoppedBy(...about).length ? fact('stops', 'Also', { text: "The job that was going to give it to more people is cancelled, as it didn't start yet." }) : null);

/**
 * What a person needs in front to say yes to a job that waits for it: { facts, moved, commit, ahead, seen }. What goes out
 * is the folder at the moment that it starts, so the facts are of now, and `moved` says in what it is no longer what was
 * asked for. `commit` is the one that there is now, when it is another one, and `seen` goes back with the yes.
 */
export function approvalOf(run, app, { active = [], nameOf = String } = {}) {
  const action = app?.actions.find((one) => one.id === run.action) ?? null;
  const { asked } = run;
  // What a listing does depends on how its version was when it was asked: that one is what its job changes.
  const then = asked?.open ? { ...app, listing: { ...app?.listing, [run.platform]: { open: asked.open } } } : app;
  const ofBranch = Boolean(run.inputs?.branch);
  const takes = takesCode(app, action);
  const code = !takes ? null : (app && codeOf(app, run.inputs)) ?? asked?.git ?? null;
  const step = isStep(action);
  const versions = (ofBranch ? asked?.versions : app?.versions ?? asked?.versions) ?? null;
  return {
    facts: [
      // What only talks to a store doesn't go by the folder: its sentence says what it does, with its answers.
      fact('what', 'What it does', run.group === 'ota' && OTA, action && !takes && sentenceOf(then, action, run.inputs)),
      // Which version goes is what matters most. What is new in it can be long, and goes last.
      takes && versionFact(versions, run),
      ...factsOfStore(app, action, run.inputs),
      stoppedFact(run, action, run.inputs, active),
      code && fact('code', 'Code', asIs([code.branch, code.commit?.slice(0, 7)].filter(Boolean).join(' · '), 'mono'), asIs(code.subject, 'sub')),
      code && looseFact(code),
      ...textFacts(action, run.inputs),
      notesFact(action, run.inputs),
    ].filter(Boolean),
    moved: takes ? movedOf(asked, { git: code, versions: ofBranch ? null : versions }) : step && asked?.goes && versionThatGoes(app.stores, action.recipe, run.inputs) !== versionName(asked.goes) ? [{ text: `The version was ${A}.`, data: [versionName(asked.goes)] }] : [],
    commit: asked?.git && code && !sameCommit(asked.git.commit, code.commit) ? code.commit : null,
    ahead: aheadOf({ id: run.id, place: run.place, stores: asked?.stores, takes: takes && !ofBranch }, active, nameOf),
    seen: action ? seenOf(app, action, run.inputs) : {},
  };
}
