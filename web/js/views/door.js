// The door: creating the password, which is the first thing of the first day, signing in, and getting back in without it.
// Whoever gets through leaves with a token, and that is what opens the panel. Until then this page has nothing of it.

import { api, setSession } from '../api.js';
import { button, copyButton, h, icon, raw, secretInput, swap, toast, write } from '../dom.js';
import { isLocal } from '../here.js';
import { canHave, isEasy, make, sign } from '../passkey.js';
import { sure } from '../sure.js';
import { copyLine } from '../walk.js';

const RULES = 'At least 10 characters. Your password manager can make it and keep it.';

/** So a password manager keeps it under a name, and offers it here the next time. */
const owner = () => h('input', { type: 'text', autocomplete: 'username', value: 'fastlane-gui', hidden: true, readonly: true });

/** A form with one button. What goes wrong is said over it, and `work` can go on to another screen. */
function form({ label, doing, work }, ...boxes) {
  const problem = h('p', { class: 'problem', role: 'alert' });
  const go = h('button', { type: 'submit', class: 'btn primary' }, label);
  return h('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      if (go.disabled) return;
      go.disabled = true;
      swap(go, icon('spinner', 'spin'), doing);
      problem.textContent = '';
      try {
        await work();
      } catch (error) {
        write(problem, error.message);
        go.disabled = false;
        swap(go, label);
      }
    },
  }, owner(), ...boxes, problem, go);
}

/** `start` is the code of the link that creates the first password, when somebody came by it. */
export async function doorView({ onEnter, message = null, start = null }) {
  const box = h('div', { class: 'card door', role: 'group', tabindex: '-1' });
  const el = h('main', { class: 'login' }, box);
  const face = () => h('img', { src: '/icon.svg', alt: '', width: 56, height: 56 });
  /** One screen in the place of another, with its first box ready to write in it. A code to keep isn't passed by with an Enter. */
  const show = (...content) => {
    swap(box, ...content);
    // Whoever listens to the page hears which one it is before the box.
    box.setAttribute('aria-label', box.querySelector('h1').textContent);
    setTimeout(() => (box.querySelector('input:not([hidden])') ?? box).focus(), 0);
  };
  let panel = null;

  // ── signing in ────────────────────────────────────────────────────────────

  function signIn(said = null) {
    const { el: secret, input } = secretInput({ autocomplete: 'current-password', 'aria-label': 'Password', placeholder: 'Password' });
    const work = async () => {
      try {
        setSession((await api.post('/api/login', { password: input.value })).token);
      } catch (error) {
        if (error.body?.needs === 'numbers') return numbers(input.value);
        input.select();
        throw error;
      }
      onEnter();
    };
    const byPasskey = button('Sign in with a passkey', { icon: 'passkey', kind: 'ghost', onclick: async () => {
      byPasskey.disabled = true;
      try {
        setSession((await api.post('/api/login/passkey', await sign())).token);
        onEnter();
      } catch (error) {
        toast(error.message);
        byPasskey.disabled = false;
      }
    } });
    show(face(), h('h1', {}, 'fastlane-gui'), said && h('p', { class: 'sub' }, said),
      form({ label: 'Sign in', doing: 'Signing in', work }, secret),
      panel.passkey && canHave && byPasskey,
      button('I forgot the password', { kind: 'link', small: true, onclick: () => forgot() }));
  }

  /** The second step: the numbers that the app of their phone says now. */
  function numbers(password) {
    const input = h('input', { type: 'text', class: 'numbers', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, required: true, 'aria-label': 'The 6 numbers', placeholder: '000000', oninput: () => input.value.replace(/\D/g, '').length === 6 && entry.requestSubmit() });
    const entry = form({ label: 'Sign in', doing: 'Signing in', async work() {
      try {
        setSession((await api.post('/api/login', { password, numbers: input.value })).token);
      } catch (error) {
        input.select();
        throw error;
      }
      onEnter();
    } }, input);
    show(face(), h('h1', {}, 'The second step'), h('p', { class: 'sub' }, 'Write the 6 numbers that your app says now for fastlane-gui.'), entry,
      button('I lost that app', { kind: 'link', small: true, onclick: () => forgot('With your recovery code you create another password, and the second step is turned off. You can turn it on again in Settings.') }));
  }

  // ── getting back in ───────────────────────────────────────────────────────

  function forgot(about = null) {
    const code = h('input', { type: 'text', class: 'recovery', autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', maxlength: 60, required: true, placeholder: 'XXXXX-XXXXX-XXXXX-XXXXX-XXXXX' });
    const { el: secret, input } = secretInput({ of: 'New password', autocomplete: 'new-password', minlength: 10 });
    show(
      h('h1', {}, 'Get in without the password'),
      about && h('p', { class: 'sub' }, about),
      h('section', {}, h('h2', {}, 'On your Mac'), h('p', { class: 'sub' }, 'This command, in its Terminal, changes the password for another one:'), copyLine('fastlane-gui password')),
      h('section', {}, h('h2', {}, 'From here'), !panel.recovery
        ? h('p', { class: 'sub' }, 'With a recovery code, but this panel has none. It is made in Settings.')
        : form({ label: 'Change it and get in', doing: 'Changing it', async work() {
          const { token, recovery } = await api.post('/api/recover', { code: code.value, password: input.value });
          setSession(token);
          const more = panel.passkey && [' ', 'The passkeys of before no longer open the panel either.'];
          panel.passkey = false;
          keepCode(recovery, ['The one that you used no longer works. This is the next one.', more]);
        } }, h('label', { class: 'field' }, h('span', { class: 'label' }, 'Recovery code'), code), h('label', { class: 'field' }, h('span', { class: 'label' }, 'New password'), secret))),
      button('Go back', { kind: 'link', small: true, onclick: () => signIn() }),
    );
  }

  // ── the first day ─────────────────────────────────────────────────────────

  function first() {
    const { el: secret, input } = secretInput({ autocomplete: 'new-password', 'aria-label': 'Password', placeholder: 'Password', minlength: 10 });
    show(face(), h('h1', {}, 'Create your password'), h('p', { class: 'sub' }, 'It comes first: without it nobody gets into the panel, not even from your Mac.'),
      form({ label: 'Create it and go in', doing: 'Creating it', async work() {
        const { token, recovery } = await api.post('/api/start', { code: start, password: input.value });
        setSession(token);
        keepCode(recovery);
      } }, secret, h('small', {}, RULES)));
  }

  /** It is only shown now. Nobody goes on without saying that it is kept somewhere. */
  function keepCode(code, about = null) {
    show(h('h1', {}, 'Keep your recovery code'),
      h('p', { class: 'sub' }, about, about && ' ', "If you forget the password, this creates another one from any device. It works once, and it isn't shown again: your password manager is a good place for it."),
      h('p', { class: 'code mono' }, raw(code)),
      copyButton(code, { done: 'Code copied', of: 'Recovery code' }),
      button('I have it', { kind: 'primary', onclick: async () => ((await isEasy()) && !panel.passkey ? offer() : onEnter()) }));
  }

  /** Only where the device can do it by itself. The password still opens, and this can also be done later. */
  function offer() {
    const yes = button('Create a passkey', { icon: 'passkey', kind: 'primary', onclick: async () => {
      yes.disabled = true;
      try {
        await sure(make);
        onEnter();
      } catch (error) {
        toast(error.message);
        yes.disabled = false;
      }
    } });
    show(face(), h('h1', {}, 'Next time, without writing it'), h('p', { class: 'sub' }, 'With a passkey this device lets you in with your face, your finger or its code. The password goes on working.'),
      yes, button('Not now', { kind: 'ghost', onclick: onEnter }));
  }

  /** Nobody created it yet. Whoever is at the Mac does it with a command, and this page finds out by itself. */
  function none() {
    show(face(), h('h1', {}, 'This panel has no password yet'), h('p', { class: 'sub' }, 'It is the first thing to do, and only from your Mac. In its Terminal:'), copyLine('fastlane-gui open'),
      h('p', { class: 'sub' }, isLocal() ? 'It opens the page where you create it.' : 'It opens there the page where you create it. Then you sign in here with it.'));
    const look = setInterval(async () => {
      if (!el.isConnected) return clearInterval(look);
      const now = await api.get('/api/session').catch(() => null);
      if (!now?.hasPassword) return;
      clearInterval(look);
      panel = now;
      signIn();
    }, 3000);
  }

  try {
    panel = await api.get('/api/session');
  } catch (error) {
    show(h('h1', {}, 'fastlane-gui'), h('p', { class: 'sub' }, `${error.message}. Checking again in a few seconds.`));
    setTimeout(() => location.reload(), 5000);
    return el;
  }
  if (panel.hasPassword) signIn(message);
  else if (start) first();
  else none();
  return el;
}
