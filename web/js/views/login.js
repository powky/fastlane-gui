// The door: a password, or how to open it from the Mac when there isn't one yet.

import { api, setSession } from '../api.js';
import { h, icon, swap } from '../dom.js';

export async function loginView(onEnter, message = null) {
  const box = h('div', { class: 'card door' });
  const el = h('main', { class: 'login' }, box);
  let hasPassword = true;
  try {
    ({ hasPassword } = await api.get('/api/session'));
  } catch (error) {
    swap(box, h('h1', {}, 'Publicaciones'), h('p', { class: 'sub' }, `${error.message}. Reviso otra vez en unos segundos.`));
    setTimeout(() => location.reload(), 5000);
    return el;
  }
  if (!hasPassword) {
    swap(box, h('img', { src: '/icon.svg', alt: '', width: 56, height: 56 }), h('h1', {}, 'Publicaciones'), h('p', { class: 'sub' }, message ?? 'Todavía no hay contraseña. Entra primero desde tu Mac con este comando y créala en «Ajustes».'), h('code', { class: 'mono command' }, 'fastlane-gui open'));
    return el;
  }
  const problem = h('p', { class: 'problem', role: 'alert' }, message);
  const input = h('input', { type: 'password', autocomplete: 'current-password', required: true, maxlength: 200, 'aria-label': 'Contraseña', placeholder: 'Contraseña' });
  const enter = h('button', { type: 'submit', class: 'btn primary' }, 'Entrar');
  swap(
    box,
    h('img', { src: '/icon.svg', alt: '', width: 56, height: 56 }),
    h('h1', {}, 'Publicaciones'),
    h(
      'form',
      {
        onsubmit: async (event) => {
          event.preventDefault();
          enter.disabled = true;
          swap(enter, icon('spinner', 'spin'), 'Entrando');
          problem.textContent = '';
          try {
            const { token } = await api.post('/api/login', { password: input.value });
            setSession(token);
            onEnter();
          } catch (error) {
            problem.textContent = error.message;
            enter.disabled = false;
            swap(enter, 'Entrar');
            input.select();
          }
        },
      },
      h('input', { type: 'text', autocomplete: 'username', value: 'fastlane-gui', hidden: true, readonly: true }),
      input,
      problem,
      enter,
    ),
    h('p', { class: 'sub' }, 'Si no la recuerdas, en tu Mac: ', h('code', { class: 'mono' }, 'fastlane-gui reset-password')),
  );
  setTimeout(() => input.focus(), 0);
  return el;
}
