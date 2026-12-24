// One run: where it goes, why it failed, what it left, and everything it printed.

import { bytes, duration, isActive, notesOf, STATUS, when } from '../../shared/format.mjs';
import { t } from '../../shared/i18n.mjs';
import { api } from '../api.js';
import { approvalFacts } from '../approval.js';
import { askToRun } from '../ask.js';
import { button, copyText, h, icon, raw, swap, toast, write } from '../dom.js';
import { actionOf, isListing, takenBy } from '../listing.js';
import { terminal, textOf, watch } from '../log.js';
import { appIcon, askedFor, askToCancel, badge, inputsOf, phaseList, progress, versionLine, waitingFor } from '../parts.js';
import { appOf, findRun, S } from '../state.js';

const ASKED = { web: 'from the panel', mac: "from your Mac's terminal" };
const KIND = { aab: 'AAB for Google Play', apk: 'APK to install', ipa: 'iOS IPA', zip: 'App for the simulator' };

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

/** A file the run left. Finder is on the Mac, so its button is only for the desktop; a phone downloads or installs. */
function fileCard(run, file) {
  const name = h('span', { class: 'file-name' }, h('span', { class: 'strong' }, KIND[file.kind] ?? raw(file.name)), h('span', { class: 'sub num' }, bytes(file.size), file.state !== 'ready' && [', ', file.state === 'pending' ? 'on its way from your Mac' : 'no longer kept here']));
  const finder = run.status === 'ok' && S.agent.platform !== 'linux' && button('Open in Finder', { icon: 'finder', small: true, class: 'only-desktop', disabled: !S.agent.online, title: S.agent.online ? `Shows it on ${S.agent.host ?? 'your Mac'}` : 'Your Mac is offline', onclick: (event) => reveal(run, file, event.currentTarget), data: { key: `finder-${file.name}` } });
  const installs = file.kind === 'apk' && /Android/.test(navigator.userAgent);
  const get = file.state === 'ready' && button(h('span', { class: 'get-label' }, installs ? 'Install on this phone' : 'Download'), { icon: 'download', small: true, title: 'Download', onclick: () => download(run, file), data: { key: `file-${file.name}` } });
  return h('div', { class: `file ${file.state === 'ready' ? '' : 'off'}` }, h('div', { class: 'file-head' }, file.state === 'pending' && icon('spinner', 'spin'), name), (finder || get) && h('div', { class: 'file-actions' }, finder, get));
}

async function download(run, file) {
  try {
    const { url } = await api.post(`/api/runs/${run.id}/files/${encodeURIComponent(file.name)}`);
    location.href = url;
  } catch (error) {
    toast(error.message);
  }
}

export function runView([id]) {
  let run = findRun(id);
  let stop = null;
  const head = h('header', { class: 'page-head' });
  const trouble = h('section', { class: 'trouble', hidden: true });
  const aside = h('aside', {});
  const output = h('pre', { class: 'terminal', tabindex: '0', 'aria-label': 'Output' });
  const toEnd = button('Go to the end', { icon: 'down', small: true, class: 'to-end', hidden: true, onclick: () => screen.toEnd() });
  const screen = terminal(output, (following) => (toEnd.hidden = following));
  const placeholder = h('p', { class: 'empty' }, 'Loading the output…');
  const box = h('div', { class: 'output' }, placeholder, output, toEnd);
  const body = h('div', { class: 'run-body' }, aside, box);
  const el = h('div', { class: 'page run-page' }, head, trouble, body);

  function drawHead() {
    const app = appOf(run.app);
    const version = versionLine(app, run);
    const canRepeat = app?.actions.some((a) => a.id === run.action);
    swap(
      head,
      appIcon(app, 48),
      h(
        'div',
        { class: 'title' },
        h('h1', {}, run.label),
        h('p', { class: 'sub' }, h('a', { href: app?.system ? '#/settings' : `#/app/${run.app}` }, app?.system ? app.name : raw(app?.name ?? run.app)), [inputsOf(run), version].filter(Boolean).map((part) => raw(` · ${part}`))),
      ),
      h(
        'div',
        { class: 'links' },
        isActive(run) && run.status !== 'waiting' && button('Cancel', { icon: 'stop', kind: 'stop', disabled: run.cancelRequested, onclick: () => askToCancel(run), data: { key: 'cancel' } }),
        run.status === 'waiting' && button('Decline', { kind: 'ghost', onclick: () => askToCancel(run) }),
        run.status === 'waiting' && button('Allow and publish', { kind: 'danger', onclick: () => api.post(`/api/runs/${id}/approve`).catch((error) => toast(error.message)) }),
        // One that already published what changed has nothing else to publish.
        !isActive(run) && canRepeat && !(run.status === 'ok' && isListing(actionOf(run))) && button('Run again', { icon: 'play', kind: 'quiet', onclick: () => askToRun(app, app.actions.find((a) => a.id === run.action), run.inputs, { ask: Boolean(run.inputs?.branch), version: (run.after ?? run.before)?.version }), data: { key: 'repeat' } }),
      ),
    );
  }

  const time = h('span', { class: 'num' });
  const far = progress();
  function tick() {
    if (run?.note) write(time, 'waiting its turn');
    else if (run?.status === 'running') far.tick(run);
    else if (run?.startedAt && run.endedAt) time.textContent = duration(run.endedAt - run.startedAt);
  }
  const timer = setInterval(tick, 1000);

  function drawAside() {
    const fact = (label, ...value) => h('div', {}, h('dt', {}, label), h('dd', {}, ...value));
    const short = (label, ...value) => h('div', { class: 'half' }, h('dt', {}, label), h('dd', {}, ...value));
    const asked = [!run.startedAt && when(run.requestedAt), ASKED[run.requestedBy]].filter(Boolean);
    const { git } = run;
    const files = run.artifacts ?? [];
    const text = notesOf(appOf(run.app)?.actions.find((a) => a.id === run.action), run.inputs);
    tick();
    // Until it starts there is nothing to read.
    box.hidden = ['waiting', 'queued'].includes(run.status);
    swap(
      aside,
      h('div', { class: 'state' }, badge(run.status), h('div', {}, h('span', { class: 'strong' }, STATUS[run.status]), (run.note || run.endedAt) && time)),
      run.status === 'waiting' && h('p', { class: 'note' }, askedFor(run)),
      approvalFacts(run),
      run.status === 'running' && !run.note && far.el,
      run.status === 'queued' && h('p', { class: 'note' }, waitingFor(run)),
      run.status === 'running' && (run.note || !S.agent.online) && h('p', { class: 'note' }, S.agent.online ? run.note : "Your Mac went offline. The job goes on there, and this catches up when it's back."),
      run.phases.length > 0 && phaseList(run.phases),
      files.length > 0 &&
        h('div', { class: 'files' }, files.map((file) => fileCard(run, file))),
      takenBy(run) && h('div', { class: 'field' }, h('span', { class: 'label' }, run.status === 'ok' ? 'What changed in the store' : 'What changes in the store'), takenBy(run)),
      h(
        'dl',
        {},
        run.startedAt && short('Started', when(run.startedAt)),
        run.status !== 'waiting' && asked.length > 0 && short('Requested', asked.map((one) => h('span', {}, one))),
        git && fact('Code', h('span', { class: 'mono' }, raw(`${git.branch} · ${git.commit}`)), h('span', { class: 'sub' }, raw(git.subject)), git.changes > 0 && h('span', { class: 'wait' }, git.changes === 1 ? '1 uncommitted change' : `${git.changes} uncommitted changes`)),
        text && fact("What's new", h('span', { class: 'notes' }, raw(text))),
        run.command && fact('Command', h('code', { class: 'mono' }, raw(run.command))),
      ),
      !box.hidden && h('div', { class: 'tools' }, button('Copy the output', { icon: 'copy', kind: 'ghost', small: true, onclick: () => copyText(textOf(id), 'Output copied'), data: { key: 'copy' } })),
    );
    trouble.hidden = !run.error;
    if (run.error) swap(trouble, h('h2', {}, run.status === 'failed' ? 'What failed' : 'What happened'), h('pre', { tabindex: '0', 'aria-label': 'What failed' }, raw(run.error.split('\n').map(t).join('\n'))));
    write(placeholder, isActive(run) ? 'Everything it says will show here once it starts.' : 'It left no output.');
  }

  function begin() {
    drawHead();
    drawAside();
    stop = watch(id, {
      write(text) {
        if (!text) return;
        placeholder.hidden = true;
        screen.write(text);
      },
      ready: () => drawAside(),
      failed: (error) => write(placeholder, `Couldn't read the output: ${error.message}`),
    });
  }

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
    update(change) {
      if (!run) return;
      if (change.type === 'run' && change.run.id !== id) return change.run.status !== 'running' || run.status === 'queued' ? drawAside() : undefined;
      if (change.type === 'phases' && change.run.id !== id) return;
      run = findRun(id) ?? run;
      if (change.type === 'phases') return drawAside();
      drawHead();
      drawAside();
    },
    dispose() {
      clearInterval(timer);
      stop?.();
    },
  };
}

