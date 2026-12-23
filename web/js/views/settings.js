// The password for other devices, who is signed in, the Mac that builds, the daily copies and the theme.

import { when } from '../../shared/format.mjs';
import { api, setSession } from '../api.js';
import { button, h, remember, remembered, swap, toast } from '../dom.js';
import { macLine, segmented } from '../parts.js';
import { S } from '../state.js';
import { accountForm } from './form.js';

export function applyTheme(theme = remembered('theme', 'system')) {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

/** panel-2026-12-23.db → «23 de diciembre». */
const dayOf = (name) => new Date(`${name.slice(6, 16)}T12:00`).toLocaleDateString('es-DO', { day: 'numeric', month: 'long' });

export function settingsView() {
  const mac = h('section', { class: 'section' });
  const password = h('section', { class: 'section' });
  const devices = h('section', { class: 'section' });
  const accounts = h('section', { class: 'section' });
  let adding = null;
  const el = h(
    'div',
    { class: 'page narrow' },
    h('header', { class: 'page-head' }, h('h1', {}, 'Ajustes')),
    mac,
    accounts,
    password,
    devices,
    h('section', { class: 'section' }, h('h2', {}, 'Apariencia'), h('div', { class: 'card form' }, segmented([{ value: 'system', label: 'La del sistema' }, { value: 'light', label: 'Clara' }, { value: 'dark', label: 'Oscura' }], remembered('theme', 'system'), (theme) => {
      remember('theme', theme === 'system' ? null : theme);
      applyTheme(theme);
    }, 'Apariencia'))),
  );

  function drawMac(backups = null) {
    const { state, text, title } = macLine();
    swap(
      mac,
      h('h2', {}, 'La Mac que compila'),
      h('div', { class: 'card form' }, h('p', { class: `mac ${state}` }, h('i'), h('span', { class: 'strong' }, text), title && h('span', { class: 'sub' }, title)),
        h('p', { class: 'sub' }, 'Las llaves de las tiendas se quedan en ella: aquí solo se sabe si están. Si está apagada, lo que pidas espera en la cola hasta 12h.'),
        backups && h('p', { class: 'sub' }, `La base se copia cada día, también en la Mac. ${backups.length ? `Última copia: ${dayOf(backups.at(-1))}.` : 'La primera copia sale hoy.'}`)),
    );
  }

  function drawAccounts() {
    const stop = () => {
      adding = null;
      drawAccounts();
    };
    const add = (type, label) => button(label, { icon: 'plus', kind: 'ghost', small: true, onclick: () => {
      adding = type;
      drawAccounts();
    } });
    swap(
      accounts,
      h('h2', {}, 'Cuentas de las tiendas'),
      S.accounts.length > 0 && h('div', { class: 'card list' }, S.accounts.map((account) =>
        h('div', { class: 'row' },
          h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, account.name), h('span', { class: 'tag' }, account.type === 'google' ? 'Google Play' : 'App Store')), h('span', { class: account.ok ? 'sub' : 'wait' }, account.ok ? account.email ?? `Equipo ${account.team}` : `No encuentro ${account.missing.join(', ')}`)),
          button('Quitar', { kind: 'ghost', small: true, 'aria-label': `Quitar ${account.name}`, onclick: () => api.delete(`/api/accounts/${account.type}/${account.id}`).then(() => toast('Cuenta quitada. Su archivo sigue en tu Mac.'), (error) => toast(error.message)) })))),
      adding ? h('div', { class: 'card form' }, accountForm(adding, stop, stop)) : h('div', { class: 'with-note' }, add('google', 'Google Play'), add('apple', 'App Store Connect'), h('small', {}, 'Para las acciones listas para usar. Sirven en todas tus apps.')),
    );
  }

  function drawPassword() {
    const values = { current: '', next: '' };
    const problem = h('p', { class: 'problem', role: 'alert' });
    const field = (key, label, autocomplete) => h('label', { class: 'field' }, h('span', { class: 'label' }, label), h('input', { type: 'password', autocomplete, required: true, minlength: key === 'next' ? 10 : 1, maxlength: 200, oninput: (event) => (values[key] = event.target.value) }));
    const form = h(
      'form',
      {
        class: 'card form',
        onsubmit: async (event) => {
          event.preventDefault();
          problem.textContent = '';
          try {
            await api.post('/api/password', S.hasPassword ? values : { next: values.next });
            toast(S.hasPassword ? 'Contraseña cambiada: los otros aparatos tienen que volver a entrar' : 'Contraseña creada: ya puedes entrar desde otros aparatos');
            S.hasPassword = true;
            drawPassword();
            load();
          } catch (error) {
            problem.textContent = error.message;
          }
        },
      },
      h('input', { type: 'text', autocomplete: 'username', value: 'fastlane-gui', hidden: true, readonly: true }),
      S.hasPassword ? field('current', 'La de ahora', 'current-password') : h('p', { class: 'sub' }, 'Tu Mac entra sola. Para entrar desde el teléfono u otra computadora, crea una contraseña.'),
      field('next', S.hasPassword ? 'La nueva' : 'Contraseña', 'new-password'),
      h('small', {}, 'Al menos 10 caracteres.'),
      problem,
      h('div', { class: 'buttons' }, h('button', { type: 'submit', class: 'btn primary' }, S.hasPassword ? 'Cambiar' : 'Crear contraseña')),
    );
    swap(password, h('h2', {}, 'Contraseña'), form);
  }

  async function load() {
    try {
      const { sessions, backups } = await api.get('/api/sessions');
      drawMac(backups);
      swap(
        devices,
        h('h2', {}, 'Dónde está abierto'),
        h('div', { class: 'card list' }, sessions.map((session) =>
          h('div', { class: 'row' }, h('span', { class: 'main' }, h('span', { class: 'strong' }, session.device), h('span', { class: 'sub' }, session.current ? 'este aparato' : `usado ${when(session.seenAt)}`)),
            session.current
              ? button('Salir', { kind: 'ghost', small: true, onclick: async () => {
                  await api.post('/api/logout').catch(() => {});
                  setSession(null);
                  location.reload();
                } })
              : button('Cerrar', { kind: 'ghost', small: true, onclick: async () => {
                  await api.delete(`/api/sessions/${session.id}`).catch((error) => toast(error.message));
                  load();
                } })),
        )),
      );
    } catch (error) {
      toast(error.message);
    }
  }

  drawMac();
  drawAccounts();
  drawPassword();
  load();
  return { el, title: 'Ajustes', update(change) {
    if (change.type === 'agent' || change.type === 'all') drawMac();
    if (change.type === 'accounts' && !adding) drawAccounts();
  } };
}
