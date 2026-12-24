// The steps an action goes through, read from its output: a line that matches a step starts it and closes the
// ones before. The first step starts with the run.

import { goesAway, tellingLines } from './troubles.mjs';

// Some steps are only for some projects ({ kinds }) or for a run of another branch ({ branch }).
const JS = { kinds: ['expo', 'react-native'] };
const GENERATED = { kinds: ['expo', 'capacitor'] };
const START = [
  ['Getting ready', /Driving the lane/],
  ['Getting the branch', /^── (Branch|Rama)/, { branch: true }],
  ['Installing dependencies', /^── (Dependencies|Dependencias)/],
];
const ANDROID = [
  ['Regenerating android/', /expo prebuild|Clearing android|Created native director|cap sync/, GENERATED],
  ['Compiling', /> Configure project|> Task :|Running Gradle task/],
  ['Bundling the JS', /createBundle\w*JsAndAssets|Android Bundled/, JS],
  ['Shrinking the code', /minify\w*WithR8/],
  ['Signing', /sign\w*Bundle|package\w*(Bundle|Release)\b/],
  ['Checking', /BUILD SUCCESSFUL|Built build\/app/],
];
const IOS = [
  ['Regenerating ios/', /expo prebuild|Clearing ios|cap sync/, GENERATED],
  ['Installing pods', /Installing CocoaPods|pod install|Installing pods/, { kinds: ['expo', 'react-native', 'flutter', 'capacitor'] }],
];

/** What a release looks like with the usual tools. A definition can bring its own. */
export const PRESETS = {
  'android-build': [...START, ...ANDROID],
  'android-release': [...START, ['Checking Google Play', /validate_play_store_json_key|google_play_track/], ...ANDROID, ['Uploading to Google Play', /Step: upload_to_play_store|Step: supply|Preparing aab at path/]],
  'ios-build': [...START, ...IOS, ['Archiving', /Step: build_app|Building workspace|xcodebuild.*archive|Running Xcode build/], ['Exporting', /exportArchive|Successfully exported/]],
  'ios-simulator': [...START, ...IOS, ['Compiling', /── (Building for the simulator|Compilando para el simulador)|Running Xcode build/], ['Packing', /── (Packing|Empaquetando)/]],
  'ios-release': [
    ...START,
    ['Checking App Store Connect', /app_store_connect_api_key/],
    ...IOS,
    ['Archiving', /Step: build_app|Building workspace|xcodebuild.*archive|Running Xcode build/],
    ['Exporting', /exportArchive|Successfully exported/],
    ['Uploading to TestFlight', /Step: upload_to_testflight|Step: pilot|Upload succeeded|Uploading package/],
  ],
  // The ones that only talk to a store say each step themselves, in the language of the Mac.
  'google-production': [START[0], ['Checking Google Play', /── (Checking Google Play|Revisando Google Play)/], ['Sending it to production', /── (Sending it to production|Mandándola a producción)/]],
  'google-rollout': [START[0], ['Checking Google Play', /── (Checking Google Play|Revisando Google Play)/], ['Changing who gets it', /── (Changing who gets it|Cambiando a quién le llega)/]],
  'app-store-review': [
    START[0],
    ['Checking App Store Connect', /── (Checking App Store Connect|Revisando App Store Connect)/],
    ['Preparing the version', /── (Preparing the version|Preparando la versión)/],
    ['Reading the listing', /── (Reading the listing|Leyendo la ficha)/],
    ['Sending it to review', /── (Sending it to review|Mandándola a revisión)/],
  ],
  'app-store-release': [START[0], ['Checking App Store Connect', /── (Checking App Store Connect|Revisando App Store Connect)/], ['Changing who gets it', /── (Changing who gets it|Cambiando a quién le llega)/]],
  'apple-device': [START[0], ['Checking your Apple account', /── (Checking your Apple account|Revisando tu cuenta de Apple)/], ['Registering it', /── (Registering it|Registrándolo)/]],
};
/** What a run of another branch does before the steps of its action. */
const BRANCH = [['Getting the branch', /^── (Branch|Rama)/], ['Installing dependencies', /^── (Dependencies|Dependencias)/]];

export const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[()][0-9A-Za-z]/g;
export const plain = (text) => text.replace(ANSI, '');

/** The phases of an action, from the app's own lists or the ones here, for a run with these inputs. */
export function phasesOf(app, action, inputs = {}) {
  const list = typeof action.phases === 'string' ? app.phases[action.phases] ?? PRESETS[action.phases] ?? [] : action.phases;
  const kind = app.setup?.kind ?? app.kind;
  const steps = list
    .filter(([, , only]) => !only || ((!only.kinds || !kind || only.kinds.includes(kind)) && (!only.branch || inputs.branch)))
    .map(([label, source]) => [label, source]);
  // As texts: the agent writes them down, to go on with them if it restarts in the middle.
  return (inputs.branch && !action.recipe ? [...BRANCH, ...(steps.length ? steps : [['Running the command', '^── (Command|Comando)']])] : steps).map(([label, source]) => [label, source.source ?? source]);
}

const LONGEST_LINE = 64 * 1024;

export class PhaseTracker {
  /** `queue` is how a job queue of your own announces the wait: see noteOf. */
  constructor(phases, queue = null) {
    this.queue = queue;
    this.phases = phases.map(([label, source]) => ({ label, re: new RegExp(source) }));
    this.states = this.phases.map((_, i) => (i === 0 ? 'active' : 'pending'));
    this.current = this.phases.length ? 0 : -1;
    this.rest = '';
    this.note = null;
  }

  /** Reads more output. True when a phase or the note changed. */
  feed(text) {
    const lines = (this.rest + text).split(/\r\n|\r|\n/);
    this.rest = lines.pop().slice(-LONGEST_LINE);
    let changed = false;
    for (const line of lines) if (this.line(plain(line))) changed = true;
    return changed;
  }

  line(line) {
    const note = noteOf(line, this.queue);
    if (note !== undefined && note !== this.note) {
      this.note = note;
      return true;
    }
    if (this.current === -1) return false;
    for (let i = this.current + 1; i < this.phases.length; i++) {
      if (!this.phases[i].re.test(line)) continue;
      for (let j = this.current; j < i; j++) this.states[j] = this.states[j] === 'active' ? 'done' : 'skipped';
      this.states[i] = 'active';
      this.current = i;
      return true;
    }
    return false;
  }

  /** Closes the phases when the run ends as ok, failed or cancelled. */
  finish(status) {
    if (this.rest) this.line(plain(this.rest));
    this.rest = '';
    this.note = null;
    this.states = this.states.map((state) => {
      // A step a good run never announced didn't happen (no prebuild, say).
      if (status === 'ok') return state === 'active' || state === 'done' ? 'done' : 'skipped';
      return state === 'active' ? (status === 'failed' ? 'failed' : 'cancelled') : state;
    });
  }

  list() {
    return this.phases.map((phase, i) => ({ label: phase.label, state: this.states[i] }));
  }
}

/**
 * What a queue says while a job waits its turn: a note, null when the wait is over, undefined for any other line.
 * `queue.waiting` is a list of [expression, note], where the note can use $1; `queue.running` announces the start.
 */
export function noteOf(line, queue) {
  if (!queue) return undefined;
  for (const [source, note] of queue.waiting ?? []) {
    const found = new RegExp(source).exec(line);
    if (found) return note.replace(/\$(\d)/g, (_, n) => found[n] ?? '');
  }
  return queue.running && new RegExp(queue.running).test(line) ? null : undefined;
}

const TROUBLE = /\[!\]|✖|❌|\berror:|\bfatal:|^Error\b|Error: |\bERROR\b|\berror TS\d|^e: |FAILURE:|FAILED|^FAIL\b|npm (?:ERR!|error)|\bERR_PNPM_|\bYN0028\b|What went wrong|Exception\b/;
const NOISE = /0 errors?\b|error_reporter|--stacktrace|--info or --debug|help\.gradle\.org|Get more help|^\* Try|BUILD FAILED in|A complete log of this run|^npm (?:ERR!|error)(?: network)?$/;
/** How much of the end of an output is looked at: for what stands out, and for what is known, which can be further up. */
const [NEAR, FAR] = [500, 2000];
/** What a heading announces is on the lines after it: Gradle has one cause inside of another, and fastlane is brief. */
const HEADINGS = [[/What went wrong/, 14], [/\[!\] .*:$/, 3]];

/**
 * The lines of an output, without its colors or anything else that a terminal obeys instead of showing: the output is of
 * others, and these lines are shown in terminals and given to paste.
 */
const shownLines = (text) => plain(text).split(/\r\n|\r|\n/).map((line) => line.replaceAll('\t', '  ').replace(/[\p{Cc}\p{Cf}]+/gu, ''));
/** And without what fastlane puts in front of each one. */
const linesOf = (text) => shownLines(text).map((line) => line.replace(/^(?:[A-Z]+ )?\[[\d:. -]{8,24}\]: /, '').replace(/^▸\s*/, '').trim()).filter(Boolean);

/** The last thing that an output says. */
export const lastLineOf = (text) => linesOf(text.slice(-4000)).at(-1) ?? '';

/** The lines that say why a run failed, from the end of its output. The ones that tell what it was are always there. */
export function troubleIn(text, max = 8) {
  const lines = linesOf(text).slice(-FAR);
  const found = new Set();
  for (let i = Math.max(0, lines.length - NEAR); i < lines.length; i++) {
    if (!TROUBLE.test(lines[i]) || NOISE.test(lines[i])) continue;
    const [, after] = HEADINGS.find(([heading]) => heading.test(lines[i])) ?? [null, 0];
    // The one of Gradle says nothing on its own.
    if (!/What went wrong/.test(lines[i])) found.add(i);
    for (let j = i + 1; j < lines.length && j <= i + after && !/^\* |^BUILD FAILED/.test(lines[j]); j++) if (!NOISE.test(lines[j])) found.add(j);
  }
  // What goes away on its own, like a cut of the network, may have been solved before something else went wrong.
  const failure = lines.findLastIndex((line) => /^FAILURE:/.test(line));
  const last = failure < 0 ? lines.length - 80 : failure - 60;
  const telling = tellingLines(lines, (i) => found.has(i) && i >= last);
  const once = (list) => [...new Map(list.map((i) => [lines[i], i])).values()];
  const rest = once([...found].filter((i) => !telling.includes(i) && (i >= last || !goesAway(lines[i]))));
  const picked = telling.length || rest.length ? [...telling, ...rest.slice(-Math.max(1, max - telling.length))] : lines.map((_, i) => i).slice(-3);
  return once(picked.sort((a, b) => a - b)).map((i) => lines[i].slice(0, 500)).join('\n');
}

/**
 * The part of an output that is worth reading to know why it failed: from a bit before what `error` says to the end.
 * When that is too much, what is around it and how it ended.
 */
export function relevantPart(text, error = '', { most = 160, size = 16_000 } = {}) {
  const lines = shownLines(text).map((line) => line.trimEnd().slice(0, 1000)).filter((line) => line.trim() && !/> Task \S+ (?:UP-TO-DATE|NO-SOURCE|FROM-CACHE|SKIPPED)$/.test(line)).slice(-FAR);
  const [first] = (error ?? '').split('\n');
  const at = first ? lines.findIndex((line) => line.includes(first)) : -1;
  const from = at < 0 ? lines.length - most : Math.max(0, at - 30);
  const part = lines.length - from <= most ? lines.slice(Math.max(0, from)) : [...lines.slice(from, from + most - 41), '…', ...lines.slice(-40)];
  let left = size;
  const kept = [];
  // What comes last says how it ended: if something doesn't fit, it is what was before.
  for (const line of part.reverse()) {
    if ((left -= line.length + 1) < 0) break;
    kept.unshift(line);
  }
  return kept.join('\n');
}
