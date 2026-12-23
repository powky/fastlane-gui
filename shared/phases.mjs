// The steps an action goes through, read from its output: a line that matches a step starts it and closes the
// ones before. The first step starts with the run.

/** What a release looks like with the usual tools. A definition can bring its own. */
export const PRESETS = {
  'android-build': [
    ['Preparando', 'BUNDLE|Driving the lane|npm run|expo prebuild|flutter build'],
    ['Regenerando android/', 'expo prebuild|Clearing android|Created native director'],
    ['Compilando', '> Configure project|> Task :|Running Gradle task'],
    ['Empaquetando el JS', 'createBundleReleaseJsAndAssets|Android Bundled'],
    ['Reduciendo el código', 'minifyReleaseWithR8'],
    ['Firmando', 'signReleaseBundle|packageReleaseBundle|packageRelease\\b'],
    ['Revisando', 'BUILD SUCCESSFUL|Bundle revisado'],
  ],
  'android-release': [
    ['Revisando Google Play', 'BUNDLE|Driving the lane|validate_play_store_json_key|google_play_track'],
    ['Regenerando android/', 'expo prebuild|Clearing android|Created native director'],
    ['Compilando', '> Configure project|> Task :|Running Gradle task'],
    ['Empaquetando el JS', 'createBundleReleaseJsAndAssets|Android Bundled'],
    ['Reduciendo el código', 'minifyReleaseWithR8'],
    ['Firmando', 'signReleaseBundle|packageReleaseBundle'],
    ['Revisando', 'BUILD SUCCESSFUL|Bundle revisado'],
    ['Subiendo a Google Play', 'Step: upload_to_play_store|Step: supply|Preparing aab at path'],
  ],
  'ios-release': [
    ['Preparando', 'Driving the lane|app_store_connect_api_key'],
    ['Regenerando ios/', 'expo prebuild|Clearing ios'],
    ['Instalando pods', 'Installing CocoaPods|pod install|Installing pods'],
    ['Archivando', 'Step: build_app|Building workspace|xcodebuild.*archive'],
    ['Exportando', 'exportArchive|Successfully exported'],
    ['Subiendo a TestFlight', 'Step: upload_to_testflight|Step: pilot|Upload succeeded|Uploading package'],
  ],
};

export const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[()][0-9A-Za-z]/g;
export const plain = (text) => text.replace(ANSI, '');

/** The phases of an action, from the app's own lists or the ones here. */
export function phasesOf(app, action) {
  return typeof action.phases === 'string' ? app.phases[action.phases] ?? PRESETS[action.phases] ?? [] : action.phases;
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

const TROUBLE = /\[!\]|✖|\berror:|^Error\b|\bERROR\b|FAILURE:|FAILED|npm ERR!|What went wrong|Exception\b/;
const NOISE = /0 errors?\b|error_reporter|--stacktrace|--info or --debug|help\.gradle\.org|Get more help|^\* Try|BUILD FAILED in/;

/** The lines that say why a run failed, from the end of its output. */
export function troubleIn(text, max = 8) {
  const lines = plain(text)
    .split(/\r\n|\r|\n/)
    .slice(-500)
    .map((line) => line.replace(/^\[\d\d:\d\d:\d\d\]: /, '').replace(/^▸\s*/, '').trim())
    .filter(Boolean);
  const found = [];
  lines.forEach((line, i) => {
    if (!TROUBLE.test(line) || NOISE.test(line)) return;
    // Gradle says what went wrong on the lines after the heading.
    const taken = /What went wrong/.test(line) ? lines.slice(i + 1, i + 4).filter((next) => !NOISE.test(next)) : [line];
    for (const one of taken) if (!found.includes(one)) found.push(one);
  });
  return (found.length ? found : lines.slice(-3)).slice(-max).map((line) => line.slice(0, 400)).join('\n');
}
