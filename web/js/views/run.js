// One run: where it goes, why it failed, what it left, and everything it printed.

import { bytes, clock, duration, isActive, STATUS, when } from '../../shared/format.mjs';
import { api } from '../api.js';
import { button, copyText, h, icon, swap, toast } from '../dom.js';
import { terminal, textOf, watch } from '../log.js';
import { appIcon, askToRun, badge, cancelRun, inputsOf, phaseList, versionLine, waitingFor } from '../parts.js';
import { appOf, findRun, S } from '../state.js';

const ASKED = { web: 'desde el panel', mac: 'desde la terminal de tu Mac' };
const KIND = { aab: 'AAB para Google Play', apk: 'APK para instalar', ipa: 'IPA de iOS' };

async function reveal(run, file, control) {
  control.disabled = true;
  try {
    const { path } = await api.post(`/api/runs/${run.id}/files/${encodeURIComponent(file.name)}/reveal`);
    toast(`En Finder: ${path}`);
  } catch (error) {
    toast(error.message);
  }
  control.disabled = false;
}

/** A file the run left. Finder is on the Mac, so its button is only for the desktop; a phone downloads or installs. */
function fileCard(run, file) {
  const name = h('span', { class: 'file-name' }, h('span', { class: 'strong' }, KIND[file.kind] ?? file.name), h('span', { class: 'sub num' }, file.state === 'ready' ? bytes(file.size) : `${bytes(file.size)}, ${file.state === 'pending' ? 'llegando desde tu Mac' : 'ya no se guarda aquí'}`));
  const finder = run.status === 'ok' && button('Abrir en Finder', { icon: 'finder', small: true, class: 'only-desktop', disabled: !S.agent.online, title: S.agent.online ? `Lo enseña en ${S.agent.host ?? 'tu Mac'}` : 'Tu Mac no está conectada', onclick: (event) => reveal(run, file, event.currentTarget), data: { key: `finder-${file.name}` } });
  const installs = file.kind === 'apk' && /Android/.test(navigator.userAgent);
  const get = file.state === 'ready' && button(h('span', { class: 'get-label' }, installs ? 'Instalar en este teléfono' : 'Descargar'), { icon: 'download', small: true, title: 'Descargar', onclick: () => download(run, file), data: { key: `file-${file.name}` } });
  return h('div', { class: `file ${file.state === 'ready' ? '' : 'off'}`, title: file.name }, h('div', { class: 'file-head' }, file.state === 'pending' && icon('spinner', 'spin'), name), (finder || get) && h('div', { class: 'file-actions' }, finder, get));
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
  const output = h('pre', { class: 'terminal', tabindex: '0', 'aria-label': 'Salida' });
  const toEnd = button('Ir al final', { icon: 'down', small: true, class: 'to-end', hidden: true, onclick: () => screen.toEnd() });
  const screen = terminal(output, (following) => (toEnd.hidden = following));
  const placeholder = h('p', { class: 'empty' }, 'Cargando la salida…');
  const body = h('div', { class: 'run-body' }, aside, h('div', { class: 'output' }, placeholder, output, toEnd));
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
        h('p', { class: 'sub' }, h('a', { href: `#/app/${run.app}` }, app?.name ?? run.app), [inputsOf(run), version].filter(Boolean).map((part) => ` · ${part}`)),
      ),
      h(
        'div',
        { class: 'links' },
        isActive(run) && run.status !== 'waiting' && button('Cancelar', { icon: 'stop', kind: 'stop', disabled: run.cancelRequested, onclick: () => cancelRun(run), data: { key: 'cancel' } }),
        run.status === 'waiting' && button('Rechazar', { kind: 'ghost', onclick: () => cancelRun(run) }),
        run.status === 'waiting' && button('Permitir y publicar', { kind: 'danger', onclick: () => api.post(`/api/runs/${id}/approve`).catch((error) => toast(error.message)) }),
        !isActive(run) && canRepeat && button('Repetir', { icon: 'play', kind: 'quiet', onclick: () => askToRun(app, app.actions.find((a) => a.id === run.action), run.inputs), data: { key: 'repeat' } }),
      ),
    );
  }

  const time = h('span', { class: 'num' });
  function tick() {
    if (run?.note) time.textContent = 'espera su turno';
    else if (run?.status === 'running') time.textContent = `${clock(Date.now() + (S.skew ?? 0) - run.startedAt)}${run.estimateMs ? ` de ~${duration(run.estimateMs)}` : ''}`;
    else if (run?.startedAt && run.endedAt) time.textContent = duration(run.endedAt - run.startedAt);
  }
  const timer = setInterval(tick, 1000);

  function drawAside() {
    const fact = (label, ...value) => h('div', {}, h('dt', {}, label), h('dd', {}, ...value));
    const { git } = run;
    const files = run.artifacts ?? [];
    tick();
    swap(
      aside,
      h('div', { class: 'state' }, badge(run.status), h('div', {}, h('span', { class: 'strong' }, STATUS[run.status]), (run.startedAt || run.endedAt) && time)),
      run.status === 'queued' && h('p', { class: 'note' }, waitingFor(run)),
      run.status === 'running' && (run.note || !S.agent.online) && h('p', { class: 'note' }, S.agent.online ? run.note : 'Tu Mac se desconectó. El trabajo sigue allá y esto se pone al día cuando vuelva.'),
      run.phases.length > 0 && phaseList(run.phases),
      files.length > 0 &&
        h('div', { class: 'files' }, files.map((file) => fileCard(run, file))),
      h(
        'dl',
        {},
        fact('Empezó', when(run.startedAt ?? run.requestedAt)),
        ASKED[run.requestedBy] && fact('Se pidió', ASKED[run.requestedBy]),
        git && fact('Código', h('span', { class: 'mono' }, `${git.branch} · ${git.commit}`), h('span', { class: 'sub' }, git.subject), git.changes > 0 && h('span', { class: 'wait' }, git.changes === 1 ? '1 cambio sin commit' : `${git.changes} cambios sin commit`)),
        run.inputs?.notes && fact('Novedades', h('span', { class: 'notes' }, run.inputs.notes)),
        run.command && fact('Comando', h('code', { class: 'mono' }, run.command)),
      ),
      h('div', { class: 'tools' }, button('Copiar la salida', { icon: 'copy', kind: 'ghost', small: true, onclick: () => copyText(textOf(id), 'Salida copiada'), data: { key: 'copy' } })),
    );
    trouble.hidden = !run.error;
    if (run.error) swap(trouble, h('h2', {}, run.status === 'failed' ? 'Qué falló' : 'Qué pasó'), h('pre', {}, run.error));
    placeholder.textContent = isActive(run) ? 'Aquí sale todo lo que diga cuando empiece.' : 'No dejó salida.';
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
      failed: (error) => (placeholder.textContent = `No pude leer la salida: ${error.message}`),
    });
  }

  if (run) begin();
  else {
    api.get(`/api/runs/${id}`).then(
      (answer) => {
        run = answer.run;
        begin();
      },
      (error) => swap(head, h('h1', {}, error.status === 404 ? 'Ese trabajo no existe' : error.message)),
    );
  }

  return {
    el,
    get title() {
      return run ? `${run.status === 'running' ? '● ' : ''}${run.label} · ${appOf(run.app)?.name ?? run.app}` : 'Trabajo';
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

