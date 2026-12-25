// One job. While it goes: where it is, and what it prints. When it ends, first what came out of it or why it failed, with
// what to do next; then its files and how it was asked; and folded, its steps and its output.

import { bytes, duration, isActive, notesOf, STATUS, when } from '../../shared/format.mjs';
import { language, t } from '../../shared/i18n.mjs';
import { aboutFile, answersOf, APK_WARNING, commandOf, forYourAi, nameOfFile, neededBy, outcomeOf } from '../../shared/outcome.mjs';
import { lastLineOf, relevantPart } from '../../shared/phases.mjs';
import { isStep } from '../../shared/stores.mjs';
import { failureOf, isAsking, waysOf } from '../../shared/troubles.mjs';
import { api } from '../api.js';
import { allowButton, approvalFacts } from '../approval.js';
import { askToRun } from '../ask.js';
import { button, copyButton, copyText, h, icon, raw, swap, toast, write } from '../dom.js';
import { actionOf, isListing, takenBy } from '../listing.js';
import { terminal, textOf, watch } from '../log.js';
import { appIcon, askedFor, askToCancel, badge, inputsOf, phaseList, progress, versionLine, waitingFor } from '../parts.js';
import { fileLine, phoneAddress, phoneCode } from '../phone-code.js';
import { appOf, findRun, launchedFrom, S } from '../state.js';
import { take } from '../stores.js';

const ASKED = { web: 'from the panel', mac: "from your Mac's terminal" };
const PHONE = matchMedia('(max-width: 780px)');
/** Where there is a mouse there is no camera to install from: that is what the code is for. */
const COMPUTER = matchMedia('(min-width: 781px) and (pointer: fine)');
/** While it goes, on a window like this one the page doesn't scroll: each of its two columns does. */
const SCROLLS = matchMedia('(min-width: 1001px) and (min-height: 640px)');
/** How long it has to be quiet to look at the screen of the Mac. */
const QUIET = 2 * 60_000;

async function reveal(run, file, control) {
  control.disabled = true;
  try {
    const { path } = await api.post(`/api/runs/${run.id}/files/${encodeURIComponent(file.name)}/reveal`);
    toast(`In Finder: ${path}`);
  } catch (error) {
    toast(error.message);
  }
  control.disabled = false;
}

async function download(run, file) {
  try {
    const { url } = await api.post(`/api/runs/${run.id}/files/${encodeURIComponent(file.name)}`);
    location.href = url;
  } catch (error) {
    toast(error.message);
  }
}

/** A command, which only goes on in the next line between its parts: cut after its hyphens, an option looks like another. */
const commandLine = (text) => h('code', { class: 'mono typed' }, text.split(' ').flatMap((part, i) => [i > 0 && raw(' '), h('span', {}, raw(part))]));

/** Something to run in a terminal, or to paste somewhere: whole, and with its button. */
const toCopy = (text, label = null) => h('div', { class: 'invite' }, label && h('span', {}, label), commandLine(text), copyButton(text, { of: text }));

/** What somebody has to know before they go on. The mark says the same as the color. */
const heed = (text, props = {}) => h('div', { class: 'heed', ...props }, icon('hand'), h('p', { class: 'main' }, text));

const toLink = ({ label, url }, kind) => h('a', { class: `btn ${kind}`, href: url, target: '_blank', rel: 'noreferrer', data: { key: `to-${url}` } }, label, icon('link'));

/** A part that is there for whoever wants it, behind its name. `note` says what is inside. */
function fold(key, title, note, content, { open = false, ontoggle = null } = {}) {
  return h('details', { class: 'group', open, ontoggle, data: { part: key } }, h('summary', { data: { key } }, h('span', { class: 'main' }, h('span', { class: 'line' }, h('h2', {}, title), note)), icon('down', 'chevron')), content);
}

export function runView([id]) {
  let run = findRun(id);
  let stop = null;
  /** How it is laid out: «going», «good» or «bad». Its pieces only move from one place to another when it changes. */
  let layout = null;
  /** When it last said something, as far as this page knows. */
  let heard = Date.now();
  let stuck = false;
  /** What the AI is being asked, or why it couldn't: { busy } or { text, signIn }. */
  let asking = null;
  /** Whether all of its output is here, or it is known that it won't be, and why. */
  let whole = false;
  let lost = null;
  /** What it says while the AI reads. It is always the same element: a new one isn't read aloud. */
  const saying = h('p', { class: 'sub', role: 'status' });
  const codes = new Map();

  const head = h('header', { class: 'page-head' });
  const result = h('section', { class: 'result', hidden: true });
  const now = h('section', { class: 'now' });
  const steps = h('div', { class: 'steps-of' });
  const stepsNote = h('span', { class: 'count' });
  const files = h('section', { class: 'files' });
  const facts = h('section', { class: 'facts' });
  const output = h('pre', { class: 'terminal', tabindex: '0', 'aria-label': 'Output' });
  const toEnd = button('Go to the end', { icon: 'down', small: true, class: 'to-end', hidden: true, onclick: () => screen.toEnd() });
  const screen = terminal(output, (following) => (toEnd.hidden = following));
  const placeholder = h('p', { class: 'empty' }, 'Loading the output…');
  const copyOutput = button('Copy the output', { icon: 'copy', kind: 'ghost', small: true, onclick: () => copyText(textOf(id), 'Output copied') });
  const box = h('div', { class: 'output' }, placeholder, output, h('div', { class: 'output-foot' }, toEnd, copyOutput));
  const body = h('div', { class: 'run-body' });
  const el = h('div', { class: 'page run-page' }, head, result, body);

  const appNow = () => appOf(run.app);
  const actionNow = () => appNow()?.actions.find((one) => one.id === run.action) ?? null;

  /** Its output, from the first moment that somebody may want it. */
  function listen() {
    stop ??= watch(id, {
      write(text) {
        if (!text) return;
        [heard, stuck] = [Date.now(), false];
        placeholder.hidden = true;
        screen.write(text);
      },
      ready() {
        whole = true;
        draw();
      },
      failed(error) {
        [whole, lost] = [true, `Couldn't read the output: ${error.message}`];
        draw();
      },
    });
  }

  const again = (kind) => {
    const [app, action] = [appNow(), actionNow()];
    return action && button('Run again', { icon: 'play', kind, onclick: () => askToRun(app, action, run.inputs, { ask: Boolean(run.inputs?.branch), version: (run.after ?? run.before)?.version }), data: { key: 'repeat' } });
  };

  // ── where each part goes ───────────────────────────────────────────────────

  function arrange() {
    const next = isActive(run) ? 'going' : run.status === 'failed' ? 'bad' : 'good';
    if (next === layout) return;
    const before = layout;
    // Whoever went up to read something goes on reading it.
    const reading = before === 'going' && !toEnd.hidden;
    const held = head.contains(document.activeElement);
    const place = output.scrollTop;
    layout = next;
    el.dataset.layout = next;
    // Where this column scrolls on its own, whoever has no mouse gets to its end with the keyboard.
    if (next === 'going') swap(body, h('aside', SCROLLS.matches ? { tabindex: '0', 'aria-label': 'How it is going' } : {}, now, steps, files, facts), box);
    else {
      const read = next === 'good' && run.status === 'ok' && outcomeOf(run, { app: appNow(), mac: S.mac }).read;
      const open = reading || (next === 'bad' && run.logSize > 0 && !PHONE.matches) || read;
      const [one, other] = [fold('steps', 'Steps', stepsNote, steps), fold('output', 'Output', null, box, { open, ontoggle: (event) => {
        if (!event.target.open) return;
        listen();
        if (!reading) screen.toEnd();
      } })];
      box.hidden = false;
      // What never got to start has neither.
      one.hidden = !run.phases.length;
      other.hidden = !run.logSize && (!run.startedAt || run.command === '—');
      if (next === 'good') swap(body, files, facts, h('div', { class: 'card list run-parts' }, one, other));
      else swap(body, h('aside', { 'aria-label': 'About this job' }, facts, h('div', { class: 'card list run-parts' }, one), files), h('div', { class: 'card list run-parts' }, other));
      // A failure is copied for an AI, and one that was cancelled may have been waiting for somebody: both need what it said.
      if (open || next === 'bad' || run.status === 'cancelled') listen();
      if (reading) {
        output.scrollTop = place;
        box.scrollIntoView({ block: 'nearest' });
      }
    }
    if (before !== 'going') return;
    // It ended in front of somebody. What just came in doesn't take the press of who was going for something else, and
    // it is where whoever was on a button that is no longer there goes on from.
    el.classList.add('just-ended');
    setTimeout(() => el.classList.remove('just-ended'), 800);
    if (!reading) scrollTo(0, 0);
    if (held) queueMicrotask(() => result.querySelector('h2')?.focus({ preventScroll: true }));
  }

  // ── what it is ─────────────────────────────────────────────────────────────

  function drawHead() {
    const app = appNow();
    const version = versionLine(app, run);
    swap(
      head,
      appIcon(app ?? { name: run.app }, 48),
      h(
        'div',
        { class: 'title' },
        h('h1', {}, run.label),
        h('p', { class: 'sub' }, h('a', { href: app?.system ? '#/settings' : `#/app/${run.app}` }, app?.system ? app.name : raw(app?.name ?? run.app)), [inputsOf(run), version].filter(Boolean).map((part) => raw(` · ${part}`))),
      ),
      // Only while it can be cancelled. What comes after goes somewhere else, or a finger would press the one for the other.
      isActive(run) && run.status !== 'waiting' && h('div', { class: 'links' }, button('Cancel', { icon: 'stop', kind: 'stop', disabled: run.cancelRequested, onclick: () => askToCancel(run), data: { key: 'cancel' } })),
    );
  }

  const time = h('span', { class: 'num' });
  const far = progress();

  function drawNow() {
    if (layout !== 'going') return;
    const waits = run.status === 'waiting';
    swap(
      now,
      h('div', { class: 'state' }, badge(run.status), h('div', {}, h('h2', {}, STATUS[run.status]), run.note && !waits && time)),
      waits && [
        h('p', { class: 'note' }, askedFor(run)), run.note && heed(run.note), approvalFacts(run), takenBy(run),
        h('div', { class: 'answer' }, button('Decline', { kind: 'ghost', onclick: () => askToCancel(run), data: { key: 'decline' } }), allowButton(run)),
      ],
      run.status === 'running' && !run.note && far.el,
      run.status === 'queued' && h('p', { class: 'note' }, waitingFor(run)),
      run.status === 'running' && (run.note || !S.agent.online) && h('p', { class: 'note' }, S.agent.online ? run.note : "Your Mac went offline. The job goes on there, and this catches up when it's back."),
      stuck && heed('It has been quiet for a while, at a point where Xcode sometimes asks for the keychain. Look at the screen of your Mac: if there is a window, answer it there.', { role: 'status' }),
    );
    // Until it starts there is nothing to read.
    box.hidden = ['waiting', 'queued'].includes(run.status);
    write(placeholder, 'Everything it says will show here once it starts.');
    tick();
  }

  function drawSteps() {
    const { phases } = run;
    const [over, cut] = [phases.filter((phase) => phase.state === 'done').length, phases.find((phase) => ['failed', 'cancelled'].includes(phase.state))];
    swap(steps, phases.length > 0 && phaseList(phases));
    swap(stepsNote, cut ? `It stopped at “${t(cut.label)}”` : over === 1 ? '1 step' : `${over} steps`);
  }

  function tick() {
    if (run?.note) write(time, 'waiting its turn');
    else if (run?.status === 'running') {
      far.tick(run);
      if (stuck || Date.now() - heard < QUIET || !isAsking(lastLineOf(textOf(id)))) return;
      stuck = true;
      drawNow();
    }
    codes.forEach((code) => code.tick());
  }
  const timer = setInterval(tick, 1000);

  // ── how it ended ───────────────────────────────────────────────────────────

  /** A program is installed for some app: going back to it is what comes next. Where they were goes first. */
  function appsWaiting() {
    const from = launchedFrom.get(id);
    const all = neededBy(run, S.apps);
    const first = appOf(from?.app);
    return [...(first ? [{ app: first, href: from.href }] : []), ...all.filter((app) => app !== first).map((app) => ({ app, href: `#/app/${app.id}` }))].slice(0, 3);
  }

  function drawGood() {
    const app = appNow();
    const outcome = outcomeOf(run, { app, mac: S.mac });
    const back = app?.system ? appsWaiting().map(({ app: one, href }, i) => h('a', { class: `btn ${i ? 'quiet' : 'primary'}`, href, data: { key: `back-${one.id}` } }, icon('back'), `Back to ${one.name}`)) : [];
    // What comes next is done here, and seeing it in its store takes somewhere else.
    const links = outcome.links.map((link, i) => toLink(link, outcome.onward || i ? 'ghost' : 'quiet'));
    swap(
      result,
      badge(run.status),
      h('div', { class: 'main' },
        h('h2', { tabindex: '-1', data: { key: 'result' } }, outcome.own ? raw(outcome.title) : outcome.title),
        outcome.now.length > 0 && h('p', {}, outcome.now.flatMap((text) => [text, ' '])),
        outcome.next && h('p', { class: 'sub' }, outcome.next),
        outcome.problem && heed(outcome.problem),
        run.status === 'cancelled' && isAsking(lastLineOf(textOf(id))) && heed('It was at a point where Xcode sometimes asks for the keychain. Next time, look at the screen of your Mac: if there is a window, answer it there.'),
        h('div', { class: 'buttons' }, back, outcome.onward && onwardButton(app, outcome.onward), links, run.status !== 'ok' && again('primary'))),
    );
  }

  /** What usually comes after it, with what this job already knows: its question only has what is left to decide. */
  function onwardButton(app, { recipe, page, label, inputs }) {
    if (page) return h('a', { class: 'btn quiet', href: page, data: { key: 'onward' } }, label, icon('next'));
    return button(label, { icon: 'play', data: { key: 'onward' }, onclick: (event) => take(app.id, { recipe, given: inputs }, run.after?.version, event.currentTarget) });
  }

  /** Something that can be done about a failure, as what the page has for it. */
  function wayButton(way, kind) {
    const app = appNow();
    if (way.url) return toLink(way, kind);
    if (way.page) return h('a', { class: `btn ${kind}`, href: way.page, data: { key: `to-${way.page}` } }, way.label);
    if (way.addon) {
      return button(way.label, { icon: 'bolt', kind, data: { key: 'addon' }, onclick: async (event) => {
        event.currentTarget.disabled = true;
        await api.patch(`/api/apps/${app.id}`, { addons: { [way.addon]: true } }).then(() => toast('It has more memory from the next one on'), (error) => toast(error.message));
        draw();
      } });
    }
    const owner = way.mac ? S.mac : app;
    return button(way.label, { icon: way.mac ? 'wrench' : 'play', kind, data: { key: `do-${way.action}` }, onclick: () => askToRun(owner, owner.actions.find((one) => one.id === way.action), way.inputs ?? null) });
  }

  async function explain(more = false) {
    if (!S.agent.online) return toast('Your Mac is offline, and the AI is there');
    asking = { busy: true };
    drawBad();
    try {
      run = (await api.post(`/api/runs/${id}/explain`, { language: language(), again: more })).run;
      asking = null;
    } catch (error) {
      asking = { text: t(error.message), signIn: error.body?.signIn };
    }
    draw();
  }

  /** What an AI thinks of it, or how to ask one. What it gets is said before it gets it. */
  function opinion(known) {
    const { explanation } = run;
    const ai = S.ai.label;
    swap(saying, asking?.busy ? [icon('spinner', 'spin'), `${ai} is reading the end of the output. It can take a minute.`]
      : !known && !explanation && ai && `If you ask it, ${ai} gets the name of the app, the command, the error and the end of the output, with your passwords and the values of your .env files covered. It uses the account that is open on your Mac, answers with a text and touches nothing.`);
    return [
      explanation && h('div', { class: 'card opinion' }, h('h3', {}, `What ${explanation.writer} thinks`), h('p', { class: 'notes' }, raw(explanation.text)),
        h('p', { class: 'sub' }, 'It only read the end of the output, and it can be wrong: it has done nothing on its own. ', ai && !asking?.busy && button('Ask it again', { kind: 'link', small: true, onclick: () => explain(true), data: { key: 'explain-again' } }))),
      saying,
      asking && !asking.busy && h('div', { class: 'note trouble-note', role: 'alert' }, asking.signIn
        ? [h('p', {}, `${ai ?? t('That AI')} has no session open on your Mac. Open it there with this command:`), h('div', { class: 'news-tools' }, commandLine(asking.signIn), copyButton(asking.signIn))]
        : h('p', {}, asking.text)),
    ];
  }

  function drawBad() {
    const app = appNow();
    const failure = failureOf(run, app, S.recent);
    // The words of its lane are already in the language of whoever looks.
    const said = (text) => (failure.own ? raw(text) : text);
    const ways = waysOf(failure, { app, mac: S.mac, accounts: S.accounts });
    const [doable, pasted] = [ways.filter((way) => way.url || way.page || way.addon || way.action), ways.filter((way) => way.copy || (way.command && !way.action && !way.addon))];
    const ai = S.ai.label;
    const controls = [
      // Only what goes away on its own is worth running again as it is.
      failure.passes && again('primary'),
      ...doable.map((way) => (kind) => wayButton(way, kind)),
      !failure.known && ai && !run.explanation && ((kind) => button(`Explain it with ${ai}`, { icon: asking?.busy ? 'spinner' : 'help', kind, class: asking?.busy ? 'busy' : '', disabled: Boolean(asking?.busy), onclick: () => explain(), data: { key: 'explain' } })),
      // It is the first thing to do when nobody knows, or when what has to change is the code.
      run.logSize > 0 && ((kind) => button('Copy it for your AI', { icon: 'copy', kind, disabled: !whole, onclick: () => copyText(forYourAi(run, app, relevantPart(textOf(id), run.error)), 'Copied: paste it to your AI'), data: { key: 'for-ai' } })),
    ].filter(Boolean);
    const first = failure.passes || doable.length > 0 || !failure.known || failure.inProject ? 0 : -1;
    swap(
      result,
      badge('failed'),
      h('div', { class: 'main' },
        h('h2', { tabindex: '-1', data: { key: 'result' } }, said(failure.what)),
        failure.detail && h('p', { class: 'detail mono' }, raw(failure.detail)),
        failure.todo && h('p', {}, said(failure.todo)),
        pasted.map((way) => toCopy(way.copy ?? way.command, way.label)),
        h('div', { class: 'buttons' }, controls.map((one, i) => (typeof one === 'function' ? one(i === first ? 'primary' : 'quiet') : one)), !failure.passes && again('ghost')),
        opinion(failure.known),
        run.error && run.logSize > 0 && h('div', { class: 'raw-lines' }, h('h3', {}, 'What stands out in its output'), h('pre', { tabindex: '0', 'aria-label': 'What stands out in its output', data: { key: 'said' } }, raw(run.error)))),
    );
  }

  // ── its files and how it was asked ─────────────────────────────────────────

  /** A file that it left. Finder is on the Mac, so its button is only for a computer. */
  function fileCard(file) {
    const action = actionNow();
    const name = nameOfFile(file, action);
    const ready = file.state === 'ready';
    const scan = ready && file.kind === 'apk' && COMPUTER.matches;
    if (scan && !codes.has(file.name)) codes.set(file.name, phoneCode(run, file));
    const installs = file.kind === 'apk' && /Android/.test(navigator.userAgent);
    const finder = file.state !== 'pruned' && S.agent.platform !== 'linux' && button('Open in Finder', { icon: 'finder', class: 'only-desktop', disabled: !S.agent.online, title: S.agent.online ? `Shows it on ${S.agent.host ?? 'your Mac'}` : 'Your Mac is offline', onclick: (event) => reveal(run, file, event.currentTarget), data: { key: `finder-${file.name}` } });
    // On a phone the file is what somebody came for, unless it already went to its store.
    const get = ready && button(installs ? 'Install on this phone' : 'Download', { icon: 'download', kind: COMPUTER.matches || run.group === 'release' ? 'quiet' : 'primary', onclick: () => download(run, file), data: { key: `file-${file.name}` } });
    const about = file.state === 'pruned' ? null : aboutFile(file, run, action, { scan: scan && Boolean(phoneAddress()) });
    return h('article', { class: `card file ${ready ? '' : 'off'}`.trim() },
      h('div', { class: 'file-about' },
        h('h3', {}, file.state === 'pending' && icon('spinner', 'spin'), name ?? raw(file.name)),
        h('p', { class: 'sub' }, name ? fileLine(file) : bytes(file.size)),
        about && h('p', {}, about),
        about && file.kind === 'apk' && run.group !== 'release' && h('p', { class: 'sub' }, APK_WARNING),
        (finder || get) && h('div', { class: 'file-actions' }, finder, get)),
      scan && codes.get(file.name).el);
  }

  function drawFiles() {
    // One that changes the page of a store leaves no files: in their place goes what it changes. While it waits for a yes,
    // it is with what goes out.
    if (isListing(actionOf(run))) {
      files.hidden = run.status === 'waiting';
      if (!files.hidden) swap(files, h('h2', {}, run.status === 'ok' ? 'What changed in the store' : isActive(run) ? 'What changes in the store' : 'What it was taking to the store'), takenBy(run));
      return;
    }
    // The one that goes on a phone is what people wait for.
    const all = (run.artifacts ?? []).toSorted((a, b) => (b.kind === 'apk') - (a.kind === 'apk'));
    files.hidden = !all.length;
    if (all.length) swap(files, h('h2', {}, all.length === 1 ? 'File' : 'Files'), all.map(fileCard));
  }

  function drawFacts() {
    const fact = (label, ...value) => h('div', {}, h('dt', {}, label), h('dd', {}, ...value));
    const short = (label, ...value) => h('div', { class: 'half' }, h('dt', {}, label), h('dd', {}, ...value));
    const { git } = run;
    const [app, action, over] = [appNow(), actionNow(), !isActive(run)];
    const asked = [!run.startedAt && when(run.requestedAt), ASKED[run.requestedBy]].filter(Boolean);
    const text = notesOf(action, run.inputs);
    const same = over && !(run.status === 'ok' && isListing(action)) && commandOf(run, app);
    // What came out of it goes first, and doing it again, at the end. One that installed something has nothing to do again,
    // and neither has one that published what changed, or took a version one step further: the next one is in its path.
    const repeat = run.status === 'ok' && !app?.system && !isListing(action) && !isStep(action) && again('quiet');
    swap(
      facts,
      h('h2', { class: over ? null : 'sr' }, 'Details'),
      h(
        'dl',
        {},
        run.startedAt && short('Started', when(run.startedAt)),
        over && run.startedAt && run.endedAt && short('Took', h('span', { class: 'num' }, duration(run.endedAt - run.startedAt))),
        run.status !== 'waiting' && asked.length > 0 && short('Requested', asked.map((one) => h('span', {}, one))),
        run.status !== 'waiting' && run.asked?.auto && short('Allowed', h('span', {}, 'by itself: this app is set that way')),
        over && !app?.system && answersOf(run, action).map(([label, answer]) => short(label, answer)),
        git && fact('Code', h('span', { class: 'mono' }, raw(`${git.branch} · ${git.commit?.slice(0, 7)}`)), h('span', { class: 'sub' }, raw(git.subject)), git.changes > 0 && h('span', { class: 'wait' }, git.changes === 1 ? '1 uncommitted change' : `${git.changes} uncommitted changes`)),
        // While it waits for a yes, it is with what goes out.
        text && run.status !== 'waiting' && fact("What's new", h('span', { class: 'notes' }, raw(text))),
        same && fact('The same from a terminal', h('span', { class: 'with-copy' }, commandLine(same), copyButton(same, { done: 'Command copied', of: same, tight: true, key: 'same' }))),
        run.command && run.command !== '—' && !(over && app?.system) && fact(over ? 'What it started on your Mac' : 'Command', commandLine(run.command)),
      ),
      repeat && h('div', { class: 'once-more' }, repeat),
    );
  }

  function draw() {
    arrange();
    drawHead();
    result.hidden = layout === 'going';
    if (layout === 'good') drawGood();
    else if (layout === 'bad') drawBad();
    drawNow();
    drawSteps();
    drawFiles();
    drawFacts();
    if (lost || layout !== 'going') write(placeholder, lost ?? (run.logSize ? 'Loading the output…' : 'It left no output.'));
    copyOutput.hidden = !run.logSize;
  }

  function begin() {
    draw();
    if (layout === 'going') listen();
  }

  const sizes = () => run && draw();
  COMPUTER.addEventListener('change', sizes);

  if (run) begin();
  else {
    api.get(`/api/runs/${id}`).then(
      (answer) => {
        run = answer.run;
        begin();
      },
      (error) => swap(head, h('h1', {}, error.status === 404 ? "That job doesn't exist" : error.message)),
    );
  }

  return {
    el,
    get title() {
      return run ? `${run.status === 'running' ? '● ' : ''}${t(run.label)} · ${t(appOf(run.app)?.name ?? run.app)}` : 'Job';
    },
    get app() {
      return run?.app;
    },
    /** Where going back from an installation goes, when nobody remembers where it was asked: to the app that needs it. */
    get up() {
      const needed = run ? neededBy(run, S.apps) : [];
      return needed.length === 1 ? `#/app/${needed[0].id}` : null;
    },
    update(change) {
      if (!run) return;
      const mine = change.run?.id === id;
      // Of another one, only what it means for the turn of this one.
      if (change.run && !mine) return change.type === 'run' && run.status === 'queued' ? drawNow() : undefined;
      run = mine ? change.run : findRun(id) ?? run;
      if (change.type !== 'phases') return draw();
      drawNow();
      drawSteps();
    },
    dispose() {
      clearInterval(timer);
      COMPUTER.removeEventListener('change', sizes);
      stop?.();
    },
  };
}
