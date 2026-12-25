// Getting in from a phone, in Settings: a password, the panel open to the network, and the address with a code for the
// camera. Each step says how it really is and checks itself. Opening the panel can't be done from the page: it is the
// person, on their Mac, with one command that does it all.

import { api } from '../api.js';
import { button, h, icon, raw, secretInput, swap, toast, write } from '../dom.js';
import { isLocal } from '../here.js';
import { qrCode } from '../qr.js';
import { S } from '../state.js';
import { copyLine } from '../walk.js';

/** Whether another device finds the panel: by the network, by a name with a proxy, or because this one just did. */
const isOpen = () => !isLocal() || S.reach.lan || S.reach.addresses.length > 0;
/** Where it finds it. If this one came from outside, that address works for sure. */
const addressNow = () => (isLocal() ? S.reach.addresses[0] ?? null : location.origin);

/** The password: the first one, or another in its place. `onDone` runs once it is saved. */
function passwordForm(onDone) {
  const values = { current: '', next: '' };
  const problem = h('p', { class: 'problem', role: 'alert' });
  const box = (key, label, autocomplete) => h('label', { class: 'field' }, h('span', { class: 'label' }, label), secretInput({ of: label, autocomplete, minlength: key === 'next' ? 10 : 1, oninput: (event) => (values[key] = event.target.value) }).el);
  const { hasPassword } = S;
  return h(
    'form',
    {
      class: 'password',
      onsubmit: async (event) => {
        event.preventDefault();
        problem.textContent = '';
        try {
          await api.post('/api/password', hasPassword ? values : { next: values.next });
          S.hasPassword = true;
          // What is said has to be true: with the panel closed, a password alone doesn't let anybody in.
          toast(hasPassword ? 'Password changed: your other devices have to sign in again' : isOpen() ? 'Password created: you can sign in from your phone now' : 'Password created. Now, open the panel to your network');
          onDone();
        } catch (error) {
          write(problem, error.message);
        }
      },
    },
    h('input', { type: 'text', autocomplete: 'username', value: 'fastlane-gui', hidden: true, readonly: true }),
    hasPassword && box('current', 'Current password', 'current-password'),
    box('next', hasPassword ? 'New password' : 'Password', 'new-password'),
    h('small', {}, 'At least 10 characters. Your password manager can make it and keep it. The panel only keeps a print of it, and nobody can get your password out of that.'),
    problem,
    h('div', { class: 'buttons' }, h('button', { type: 'submit', class: 'btn primary' }, hasPassword ? 'Change' : 'Create password')),
  );
}

/** `onPassword` runs when the password changes: the sessions of the other devices close with it. */
export function phoneSection({ onPassword = () => {} } = {}) {
  const el = h('section', { class: 'section', id: 'from-phone' });
  let shown = null;
  /** The phones that are in, by the name of their browser. It changes on its own: somebody can be writing a password. */
  const who = h('p', { class: 'said', role: 'status', hidden: true });
  let changing = false;

  const saved = () => {
    changing = false;
    shown = null;
    draw();
    if (document.activeElement === document.body) el.querySelector('.now .btn, summary')?.focus({ preventScroll: true });
    onPassword();
  };

  /** `state` is done, now, or next: one that waits for the ones before. */
  function step(number, state, title, ...content) {
    const done = state === 'done';
    return h('li', { class: state }, h('i', { 'aria-hidden': 'true' }, done ? icon('check') : String(number)), h('div', { class: 'step' }, h('h3', {}, title, done && h('span', { class: 'sr' }, ', done')), ...content));
  }

  /** What to know of the way in, which isn't the same with HTTPS. */
  const facts = (address) => (address.startsWith('https:')
    ? 'It asks for the password.'
    : "It asks for the password, and the phone has to be on the same network. Without HTTPS, its browser doesn't let this page tell you anything with the screen off: to know how a build went, open it.");

  function change() {
    return h('details', { class: 'how', open: changing }, h('summary', { onclick: (event) => (changing = !event.currentTarget.parentElement.open) }, 'Change the password', icon('down', 'chevron')), passwordForm(saved));
  }

  function ready(address) {
    const others = S.reach.addresses.filter((one) => one !== address);
    return h('div', { class: 'card form' },
      h('div', { class: 'way-in' },
        qrCode(address, 'The address of the panel, for the camera of a phone'),
        h('div', { class: 'way-about' },
          h('p', { class: 'strong' }, 'Point the camera of your phone at the code, or open this address in it'),
          copyLine(address, 'Address copied'),
          others.length > 0 && h('p', { class: 'sub' }, 'Also at ', h('span', { class: 'mono' }, raw(others.join(', ')))),
          h('p', { class: 'sub' }, facts(address)),
          who)),
      h('div', { class: 'folds' },
        change(),
        !address.startsWith('https:') && h('details', { class: 'how' }, h('summary', {}, "If your phone doesn't open it", icon('down', 'chevron')), h('ul', {},
          h('li', {}, 'It has to be on the wifi of your home, and not on mobile data. A wifi for guests usually keeps its devices apart.'),
          h('li', {}, 'If macOS asks whether node can take connections from the network, say yes. If you said no, it is in System Settings → Network → Firewall → Options.'),
          h('li', {}, 'The address can change when your router gives another one. The one that is here is always the good one.'))),
        S.reach.lan && h('details', { class: 'how' }, h('summary', {}, 'Close it, or get in from outside', icon('down', 'chevron')),
          h('p', {}, 'To close it, on your Mac:'), copyLine('fastlane-gui phone off'),
          h('p', {}, 'To get in from anywhere, and with HTTPS, look right below, in “From anywhere”.'))));
  }

  /** This device already came in by that address: there is nothing to do but to know it. */
  function inside(address) {
    return h('div', { class: 'card form' },
      h('p', { class: 'said' }, icon('check'), h('span', { class: 'strong' }, 'You are already in from this device')),
      h('p', { class: 'mono' }, raw(address)),
      !address.startsWith('https:') && h('p', { class: 'sub' }, "It works while it is on the same network. Without HTTPS, its browser doesn't let this page tell you anything with the screen off: to know how a build went, open it."),
      h('div', { class: 'folds' }, change(), h('details', { class: 'how' }, h('summary', {}, 'Open it on another one', icon('down', 'chevron')), h('div', { class: 'way-in' }, qrCode(address, 'The address of the panel, for the camera of a phone'), h('div', { class: 'way-about' }, copyLine(address, 'Address copied'))))));
  }

  function steps() {
    const open = isOpen();
    const { container } = S.reach;
    return h('ol', { class: 'card walk ways-in' },
      step(1, S.hasPassword ? 'done' : 'now', S.hasPassword ? 'It has a password' : 'Create a password', S.hasPassword ? change() : [h('p', {}, 'It is what your phone signs in with. Your Mac gets in by itself.'), passwordForm(saved)]),
      step(2, open ? 'done' : 'now', open ? 'It answers to your network' : 'Open it to your network', !open && [
        h('p', {}, "For now it only answers to your Mac, and this page can't change that. Run this on your Mac, in its Terminal:"), copyLine('fastlane-gui phone', 'Copied'),
        h('p', { class: 'sub' }, S.hasPassword ? "It asks you before opening it. This step checks itself when it's done." : "It asks you before opening it, and for the password too if you haven't created it. This step checks itself when it's done."),
        S.reach.names && h('p', { class: 'sub' }, `If a proxy of yours already lets people in by ${S.reach.names.join(', ')}, open it there: from here it can't be seen.`)]),
      step(3, open && S.hasPassword ? 'now' : 'next', 'Open it on your phone', !open || !S.hasPassword
        ? h('p', { class: 'sub' }, 'A code for its camera will be here, with the address.')
        : container
        ? [h('p', {}, "The panel is in a container, and from in there it can't see the address of its server. Say it once, on your Mac:"), copyLine('fastlane-gui phone --host 192.168.1.20', 'Copied'), h('p', { class: 'sub' }, 'With the address of your server in the place of that one, or a name of yours.')]
        : h('p', {}, "Your Mac isn't on any network now. When it is, its address will be here.")));
  }

  /** With the way from anywhere open, a phone doesn't need the one of the network: it gets in at home too. */
  function elsewhere({ address }) {
    return h('div', { class: 'card form' },
      h('p', { class: 'said' }, icon('check'), h('span', { class: 'strong' }, 'Your phone already gets in, at home too, by the address of “From anywhere”')),
      h('p', { class: 'mono' }, raw(address)),
      h('div', { class: 'folds' }, change()));
  }

  function draw() {
    const { remote } = S.reach;
    const anywhere = remote && !remote.closed && isLocal() && !S.reach.lan && S.hasPassword ? remote : null;
    const address = addressNow();
    // When somebody came by there is of the other section.
    const now = JSON.stringify([S.hasPassword, { ...S.reach, remote: remote && { ...remote, seenAt: null } }, address]);
    // Only when something changed: somebody can be in the middle of writing a password.
    if (now === shown && el.childNodes.length) return;
    shown = now;
    swap(el, h('h2', {}, 'From your phone'), anywhere ? elsewhere(anywhere) : !S.hasPassword || !address ? steps() : isLocal() ? ready(address) : inside(address));
  }

  draw();
  return {
    el, draw,
    /** Who is in, to say when a phone got there. */
    devices(sessions) {
      const phones = [...new Set(sessions.filter((one) => !one.current && /iPhone|iPad|Android/.test(one.device)).map((one) => one.device.replace(' on ', ' · ')))];
      who.hidden = !phones.length;
      swap(who, phones.length > 0 && [icon('check'), h('span', {}, 'It is in already: ', raw(phones.join(', ')))]);
      draw();
    },
  };
}
