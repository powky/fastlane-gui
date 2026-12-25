// The way in for the camera of a phone: a code with the address of the panel. When somebody asks for it, that code also lets
// the phone in without the password, once and only for a moment. It goes away as soon as it is used or it isn't in sight.

import { locale } from '../shared/i18n.mjs';
import { api } from './api.js';
import { button, h, swap, toast } from './dom.js';
import { qrCode } from './qr.js';
import { listen } from './state.js';
import { doing, sure } from './sure.js';
import { copyLine } from './walk.js';

/** `about` is what else there is to know of that address. */
export function wayIn(address, ...about) {
  const el = h('div', { class: 'way-in' });
  /** With a code that lets them in: until when it works. */
  let ends = null;
  let stop = () => {};

  function draw(code = null) {
    const until = ends && new Date(ends).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, '\u00a0');
    swap(el,
      qrCode(code ? `${address}/#/enter/${code}` : address, code ? 'A code that lets a phone in, for its camera' : 'The address of the panel, for the camera of a phone'),
      h('div', { class: 'way-about' }, code
        ? [
          h('p', { class: 'strong' }, 'Point the camera of your phone at it, and it is in'),
          h('p', { class: 'sub' }, `It works once, until ${until}. Whoever points a camera at it gets in: don't show it to anybody else.`),
          button('Take it away', { small: true, onclick: back, data: { key: `way-code-${address}` } }),
        ]
        : [
          h('p', { class: 'strong' }, 'Point the camera of your phone at the code, or open this address in it'),
          copyLine(address, 'Address copied'),
          ...about,
          button('Let it in without writing the password', { icon: 'phone', small: true, onclick: doing(letIn), data: { key: `way-code-${address}` } }),
        ]));
  }

  async function letIn() {
    const { code, lasts } = await sure(() => api.post('/api/link'));
    ends = Date.now() + lasts;
    draw(code);
    const timer = setInterval(() => {
      if (!el.isConnected) return back();
      if (Date.now() < ends) return;
      back(false);
      toast('That code is over. Make another one if you need it');
    }, 1000);
    const deaf = listen(({ type, came }) => type === 'door' && came?.how === 'device' && back(false));
    stop = () => {
      clearInterval(timer);
      deaf();
    };
  }

  /** Back to the address. The code that was there opens nothing any more. */
  function back(forget = true) {
    stop();
    stop = () => {};
    if (forget !== false && ends) api.delete('/api/link').catch(() => {});
    ends = null;
    draw();
  }

  draw();
  return el;
}
