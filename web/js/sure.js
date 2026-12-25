// Some things ask who it is again, although the session is open: making another way in, or taking one out. It is asked here,
// and what somebody was doing goes on. For a few minutes it isn't asked any more.

import { api } from './api.js';
import { button, h, icon, secretInput, swap, toast, write } from './dom.js';
import { canHave, sign } from './passkey.js';
import { openDialog } from './sheet.js';

/** They closed the question: nothing was done, and there is nothing to say. */
class Left extends Error {}

function ask() {
  return new Promise((resolve, reject) => {
    let done = false;
    const problem = h('p', { class: 'problem', role: 'alert' });
    const { el: secret, input } = secretInput({ autocomplete: 'current-password', 'aria-label': 'Password', placeholder: 'Password' });
    const go = h('button', { type: 'submit', class: 'btn primary' }, 'Go on');
    const prove = async (what) => {
      go.disabled = true;
      problem.textContent = '';
      try {
        await api.post('/api/prove', await what());
        done = true;
        dialog.close();
        resolve();
      } catch (error) {
        go.disabled = false;
        write(problem, error.message);
        input.select();
      }
    };
    const passkey = canHave && button('Use a passkey', { icon: 'passkey', kind: 'ghost', hidden: true, onclick: () => prove(async () => ({ passkey: await sign() })) });
    if (passkey) api.get('/api/session').then((now) => (passkey.hidden = !now.passkey), () => {});
    const dialog = openDialog(h('form', { class: 'ask', onsubmit: (event) => {
      event.preventDefault();
      prove(async () => ({ password: input.value }));
    } },
      h('header', {}, h('div', {}, h('h2', {}, 'Show that it is you'), h('p', { class: 'sub' }, 'This changes who gets into the panel, so it asks for your password again.'))),
      h('input', { type: 'text', autocomplete: 'username', value: 'fastlane-gui', hidden: true, readonly: true }),
      h('div', { class: 'ask-body who' }, secret, passkey),
      problem,
      h('div', { class: 'buttons' }, button('Cancel', { kind: 'ghost', onclick: () => dialog.close() }), go)), () => done || reject(new Left()));
    input.focus();
  });
}

/** Does something that may ask for it, and once they said who they are, does it again. */
export async function sure(work) {
  try {
    return await work();
  } catch (error) {
    if (!error.body?.prove) throw error;
  }
  await ask();
  return work();
}

/** The same before opening something that will need it. */
export const beSure = () => sure(() => api.get('/api/prove'));

/** What a button does: what goes wrong is said, and leaving it isn't wrong. While it goes, that button waits. */
export const doing = (work) => async (event) => {
  const pressed = event.currentTarget;
  pressed.disabled = true;
  try {
    await work(event);
  } catch (error) {
    if (!(error instanceof Left)) toast(error.message);
  } finally {
    pressed.disabled = false;
  }
};
