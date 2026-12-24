// The door: a password, or how to open it from the Mac when there isn't one yet.

import { api, setSession } from '../api.js';
import { h, icon, secretInput, swap, write } from '../dom.js';
import { isLocal } from '../here.js';

export async function loginView(onEnter, message = null) {
  const box = h('div', { class: 'card door' });
  const el = h('main', { class: 'login' }, box);
  let hasPassword = true;
  try {
    ({ hasPassword } = await api.get('/api/session'));
  } catch (error) {
    swap(box, h('h1', {}, 'fastlane-gui'), h('p', { class: 'sub' }, `${error.message}. Checking again in a few seconds.`));
    setTimeout(() => location.reload(), 5000);
    return el;
  }
  if (!hasPassword) {
    swap(box, h('img', { src: '/icon.svg', alt: '', width: 56, height: 56 }), h('h1', {}, 'fastlane-gui'), h('p', { class: 'sub' }, message ?? (isLocal() ? 'There is no password yet. Sign in from your Mac first with this command and create it in “Settings”.' : 'There is no password yet. Create it on your Mac, with this command in its Terminal:')), h('code', { class: 'mono command' }, isLocal() ? 'fastlane-gui open' : 'fastlane-gui phone'));
    return el;
  }
  const problem = h('p', { class: 'problem', role: 'alert' }, message);
  const { el: secret, input } = secretInput({ autocomplete: 'current-password', 'aria-label': 'Password', placeholder: 'Password' });
  const enter = h('button', { type: 'submit', class: 'btn primary' }, 'Sign in');
  swap(
    box,
    h('img', { src: '/icon.svg', alt: '', width: 56, height: 56 }),
    h('h1', {}, 'fastlane-gui'),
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
      secret,
      problem,
      enter,
    ),
    h('p', { class: 'sub' }, "If you don't remember it, on your Mac: ", h('code', { class: 'mono' }, 'fastlane-gui reset-password')),
  );
  setTimeout(() => input.focus(), 0);
  return el;
}
