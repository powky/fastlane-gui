// How people get in, in Settings: the password, the passkeys, the second step, the code to get back in, and after how long the
// panel asks again. What changes any of them asks who it is first (sure.js).

import { dayOf, when } from '../../shared/format.mjs';
import { api, renew } from '../api.js';
import { button, copyButton, h, icon, raw, secretInput, swap, toast, write } from '../dom.js';
import { canHave, make } from '../passkey.js';
import { qrCode } from '../qr.js';
import { openDialog } from '../sheet.js';
import { beSure, doing, sure } from '../sure.js';

const IDLE = { '1h': '1 hour', '1d': '1 day', '30d': '30 days', '90d': '90 days' };

const head = (title, about) => h('header', {}, h('div', {}, h('h2', {}, title), about && h('p', { class: 'sub' }, about)));

/** A question with something to write. `work` does it, and what goes wrong is said over the buttons. */
function askFor({ title, about, label, danger = false }, work, ...content) {
  const problem = h('p', { class: 'problem', role: 'alert' });
  const go = h('button', { type: 'submit', class: `btn ${danger ? 'danger' : 'primary'}` }, label);
  const dialog = openDialog(h('form', { class: 'ask', onsubmit: async (event) => {
    event.preventDefault();
    go.disabled = true;
    problem.textContent = '';
    try {
      await work(dialog);
    } catch (error) {
      write(problem, error.message);
      go.disabled = false;
    }
  } }, head(title, about), content.length > 0 && h('div', { class: 'ask-body' }, content), problem, h('div', { class: 'buttons' }, button('Cancel', { kind: 'ghost', onclick: () => dialog.close() }), go)));
  dialog.querySelector('input:not([hidden])')?.focus();
  return dialog;
}

/** A recovery code is only shown once, also here. */
export function showRecovery(code, { title = 'Your recovery code', about = "It creates another password if you forget yours. It works once, and it isn't shown again." } = {}) {
  const dialog = openDialog(h('div', { class: 'ask' },
    head(title, about),
    h('div', { class: 'ask-body' }, h('p', { class: 'code mono' }, raw(code))),
    h('div', { class: 'buttons' }, h('div', { class: 'left' }, copyButton(code, { done: 'Code copied', of: 'Recovery code' })), button('I have it', { kind: 'primary', onclick: () => dialog.close() }))));
}

/** `onChange` runs when the ones who are in can be others. */
export function accessSection({ onChange = () => {} } = {}) {
  const el = h('section', { class: 'section', id: 'access' });
  let now = null;
  let shown = null;

  async function load() {
    try {
      keep(await api.get('/api/access'));
    } catch (error) {
      toast(error.message);
    }
  }
  function keep(next) {
    now = next;
    draw();
  }

  async function changePassword() {
    await beSure();
    const { el: secret, input } = secretInput({ of: 'New password', autocomplete: 'new-password', minlength: 10 });
    const out = now.passkeys.length > 0 && h('input', { type: 'checkbox', checked: true });
    askFor({ title: 'Another password', about: 'Your other devices have to sign in again with it. This one stays in.', label: 'Change it' }, async () => {
      const { recovery } = await sure(() => renew('/api/password', { next: input.value, keepPasskeys: Boolean(out) && !out.checked }));
      showRecovery(recovery, {
        title: 'Password changed',
        about: ["Keep this too: it is your new recovery code, and the one of before no longer works. It creates another password if you forget yours, and it isn't shown again.", now.second && [' ', "The second step is still on. If it wasn't you who turned it on, turn it off here."]],
      });
      load();
      onChange();
    }, h('input', { type: 'text', autocomplete: 'username', value: 'fastlane-gui', hidden: true, readonly: true }),
    h('label', { class: 'field' }, h('span', { class: 'label' }, 'New password'), secret, h('small', {}, 'At least 10 characters. Your password manager can make it and keep it. The panel only keeps a print of it, and nobody can get your password out of that.')),
    out && h('label', { class: 'pick' }, out, h('span', { class: 'main' }, h('span', {}, now.passkeys.length === 1 ? 'Take out the passkey too' : `Take out the ${now.passkeys.length} passkeys too`), h('small', {}, 'Whoever knew the password of before could have made one for themselves. If they are all yours, you can leave them.'))));
  }

  async function addPasskey() {
    keep(await sure(make));
    toast('This device gets in without the password now');
  }

  function takePasskey(one) {
    askFor({ title: 'Take that passkey out?', about: 'It stops opening the panel at once. Your device goes on showing it until you delete it there too.', label: 'Take it out', danger: true }, async (dialog) => {
      dialog.close();
      await sure(() => api.delete(`/api/passkeys/${one.id}`)).then(keep, (error) => error.message && toast(error.message));
    });
  }

  async function turnOn() {
    const { secret, url } = await sure(() => api.post('/api/second-step'));
    const input = h('input', { type: 'text', class: 'numbers', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, required: true, placeholder: '000000' });
    askFor({ title: 'A second step', label: 'Turn it on' }, async (dialog) => {
      keep(await api.put('/api/second-step', { numbers: input.value }));
      dialog.close();
      toast('On: after the password, it asks for the numbers of your app');
    }, h('ol', { class: 'few-steps' },
      h('li', {}, 'Point the camera of your app at this code. Google Authenticator, 1Password, or the Passwords app of Apple are good for it.', h('div', { class: 'second-code' }, qrCode(url, 'The code for the app that says the numbers'), h('details', { class: 'how' }, h('summary', {}, 'Without a camera', icon('down', 'chevron')), h('p', { class: 'sub' }, 'Write this in the app, as a key that changes with the time:'), h('div', { class: 'copy-line' }, h('code', { class: 'mono' }, raw(secret.match(/.{4}/g).join(' '))), copyButton(secret, { of: 'The key', tight: true }))))),
      h('li', {}, h('label', { class: 'field' }, h('span', {}, 'Write the 6 numbers that it says now:'), input))));
    input.focus();
  }

  function turnOff() {
    askFor({ title: 'Turn the second step off?', about: 'The password will be enough again, from outside too.', label: 'Turn it off', danger: true }, async (dialog) => {
      dialog.close();
      await sure(() => api.delete('/api/second-step')).then(keep, (error) => error.message && toast(error.message));
    });
  }

  async function anotherCode() {
    const { recovery } = await sure(() => api.post('/api/recovery'));
    showRecovery(recovery);
    load();
  }

  const row = (title, about, ...controls) => h('div', { class: 'row' }, h('span', { class: 'main' }, h('span', { class: 'strong' }, title), h('span', { class: 'sub' }, about)), controls);

  function draw() {
    if (!now) return;
    const next = JSON.stringify(now);
    if (next === shown) return;
    shown = next;
    const { password, passkeys, second, recovery, idle } = now;
    swap(el,
      h('h2', {}, 'How you get in'),
      h('div', { class: 'card list' },
        row('Password', password?.at ? `Created on ${dayOf(password.at)}. Every device asks for it, your Mac too.` : 'Every device asks for it, your Mac too.', button('Change', { kind: 'ghost', small: true, 'aria-label': 'Change the password', onclick: doing(changePassword), data: { key: 'change-password' } })),
        h('div', { class: 'row passkeys' },
          h('span', { class: 'main' }, h('span', { class: 'strong' }, 'Passkeys'), h('span', { class: 'sub' }, canHave ? 'With your face, your finger or a security key, without writing the password.' : 'With your face, your finger or a security key. They take HTTPS: make them on your Mac, or by the address of “From anywhere”.')),
          canHave && button('Make one here', { icon: 'passkey', kind: 'ghost', small: true, onclick: doing(addPasskey), data: { key: 'add-passkey' } }),
          passkeys.length > 0 && h('ul', { class: 'keys' }, passkeys.map((one) => h('li', {},
            h('span', { class: 'main' }, h('span', {}, raw(one.name.replace(' on ', ' · '))), h('span', { class: 'sub' }, h('span', {}, raw(one.place)), ' · ', one.usedAt ? `last used ${when(one.usedAt)}` : 'not used yet')),
            button('Take out', { kind: 'stop', small: true, 'aria-label': `Take out the passkey of ${one.name.replace(' on ', ' · ')}`, onclick: () => takePasskey(one), data: { key: `passkey-${one.id}` } }))))),
        row('Second step', second ? `On since ${dayOf(second.at)}. After the password, it asks for the numbers of your app.` : 'After the password, 6 numbers that only the app on your phone knows, like Google Authenticator. Turn it on if anybody can find the address of your panel.',
          second ? button('Turn off', { kind: 'stop', small: true, onclick: turnOff, data: { key: 'second-step' } }) : button('Turn on', { kind: 'ghost', small: true, onclick: doing(turnOn), data: { key: 'second-step' } })),
        row('Recovery code', recovery ? `Made on ${dayOf(recovery.at)}. It creates another password if you forget yours.` : 'There is none: if you forget the password, you only get back in from your Mac.',
          button(recovery ? 'Make another' : 'Make it', { kind: recovery ? 'ghost' : 'quiet', small: true, 'aria-label': 'Make a recovery code', onclick: doing(anotherCode), data: { key: 'recovery-code' } })),
        h('label', { class: 'row idle' }, h('span', { class: 'main' }, h('span', { class: 'strong' }, 'Ask for it again'), h('span', { class: 'sub' }, 'When a device goes this long without using the panel.')),
          h('select', { data: { key: 'idle' }, onchange: async (event) => {
            const wanted = event.target.value;
            await sure(() => api.put('/api/idle', { idle: wanted })).then((next) => {
              keep(next);
              toast('Saved');
            }, (error) => {
              if (error.message) toast(error.message);
              shown = null;
              draw();
            });
          } }, Object.entries(IDLE).map(([value, label]) => h('option', { value, selected: value === idle }, label)))),
      ));
  }

  load();
  return { el, load, hasPasskeys: () => now?.passkeys.length > 0 };
}
