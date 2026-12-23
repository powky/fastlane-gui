// The door: a password, or how to open it from the Mac when there isn't one yet.

import { api, setSession } from '../api.js';
import { h, icon, swap, write } from '../dom.js';

export async function loginView(onEnter, message = null) {
  const box = h('div', { class: 'card door' });
  const el = h('main', { class: 'login' }, box);
  let hasPassword = true;
  try {
    ({ hasPassword } = await api.get('/api/session'));
  } catch (error) {
    swap(box, h('h1', {}, 'Releases'), h('p', { class: 'sub' }, `${error.message}. Checking again in a few seconds.`));
    setTimeout(() => location.reload(), 5000);
    return el;
  }
  if (!hasPassword) {
    swap(box, h('img', { src: '/icon.svg', alt: '', width: 56, height: 56 }), h('h1', {}, 'Releases'), h('p', { class: 'sub' }, message ?? 'There is no password yet. Sign in from your Mac first with this command and create it in “Settings”.'), h('code', { class: 'mono command' }, 'fastlane-gui open'));
    return el;
  }
  const problem = h('p', { class: 'problem', role: 'alert' }, message);
  const input = h('input', { type: 'password', autocomplete: 'current-password', required: true, maxlength: 200, 'aria-label': 'Password', placeholder: 'Password' });
  const enter = h('button', { type: 'submit', class: 'btn primary' }, 'Sign in');
  swap(
    box,
    h('img', { src: '/icon.svg', alt: '', width: 56, height: 56 }),
    h('h1', {}, 'Releases'),
    h(
      'form',
      {
        onsubmit: async (event) => {
          event.preventDefault();
          enter.disabled = true;
          swap(enter, icon('spinner', 'spin'), 'Signing in');
          problem.textContent = '';
          try {
            const { token } = await api.post('/api/login', { password: input.value });
            setSession(token);
            onEnter();
          } catch (error) {
            write(problem, error.message);
            enter.disabled = false;
            swap(enter, 'Sign in');
            input.select();
          }
        },
      },
      h('input', { type: 'text', autocomplete: 'username', value: 'fastlane-gui', hidden: true, readonly: true }),
      input,
      problem,
      enter,
    ),
    h('p', { class: 'sub' }, "If you don't remember it, on your Mac: ", h('code', { class: 'mono' }, 'fastlane-gui reset-password')),
  );
  setTimeout(() => input.focus(), 0);
  return el;
}
