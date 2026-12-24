// A code for the camera of a phone, which downloads a file from the panel. It is for a computer: on the phone itself, a
// button does it.

import { bytes } from '../shared/format.mjs';
import { locale, t } from '../shared/i18n.mjs';
import { api } from './api.js';
import { button, copyText, h, icon, raw, swap } from './dom.js';
import { qrCode } from './qr.js';
import { S } from './state.js';

/** The names of this same computer: a phone that asks for them finds itself. */
const HERE = /^(?:localhost|(?:[\w-]+\.)+localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;

/** Where a phone finds the panel: the address of this page, or the one that the panel has in the network, or null. */
export const phoneAddress = () => (HERE.test(location.hostname) ? S.reach?.addresses?.[0] ?? null : location.origin);

/**
 * The code of a file, with how long it works. When the link is over it says so, and makes another one. Whoever uses it
 * calls `tick` every second.
 */
export function phoneCode(run, file) {
  const el = h('div', { class: 'phone-code' });
  /** Until when the link works. Without one, there is nothing that can be over. */
  let ends = null;

  async function make() {
    const address = phoneAddress();
    if (!address) return swap(el, shut());
    ends = null;
    swap(el, h('div', { class: 'qr waiting' }, icon('spinner', 'spin')));
    try {
      const { url, lasts } = await api.post(`/api/runs/${run.id}/files/${encodeURIComponent(file.name)}`);
      ends = Date.now() + lasts;
      const until = new Date(ends).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, '\u00a0');
      swap(el, qrCode(`${address}${url}`, `Code to download ${file.name}`), h('p', { class: 'sub' }, `It works until ${until}`));
    } catch (error) {
      swap(el, h('p', { class: 'sub' }, error.message), another('Try again'));
    }
  }

  const another = (label) => button(label, { small: true, onclick: make, data: { key: `code-${file.name}` } });

  make();
  return {
    el,
    tick() {
      if (ends === null || Date.now() < ends) return;
      ends = null;
      swap(el, h('div', { class: 'qr waiting' }, h('p', { class: 'sub' }, 'That link is over')), another('Make another one'));
    },
  };
}

/** A code that goes nowhere is worse than none: why there isn't one, and how to have it. */
const shut = () => [
  h('p', { class: 'strong' }, 'To take it to your phone with a code'),
  // Inside of a container it is open to the network, but the only address that it sees is one of its own.
  ...(S.reach?.lan ? [h('p', { class: 'sub' }, "I don't know the address of this panel in your network. Open this page with it, and the code shows up here.")] : [
  h('p', { class: 'sub' }, 'The panel only answers to this computer. Open it to your network with this, in the folder of fastlane-gui:'),
  h('div', { class: 'invite' }, h('code', { class: 'mono' }, './install.sh --lan'), button('Copy', { icon: 'copy', small: true, onclick: () => copyText('./install.sh --lan') })),
  ]),
];

/** «trail-2.3.0-58.apk · 61.24MB». */
export const fileLine = (file) => raw(`${file.name} · ${bytes(file.size)}${file.state === 'ready' ? '' : ` · ${t(file.state === 'pending' ? 'on its way from your Mac' : 'no longer kept here')}`}`);
