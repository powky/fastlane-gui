// Getting in from anywhere, in Settings: with Tailscale, or with a domain of yours. As with the phone, opening it is for the
// person who is at the Mac, with one command, which also says what to write in the DNS. This says which one, checks itself,
// and closes it at once from any device.

import { when } from '../../shared/format.mjs';
import { api } from '../api.js';
import { button, guide, h, icon, raw, swap, toast } from '../dom.js';
import { segmented } from '../parts.js';
import { openDialog } from '../sheet.js';
import { S } from '../state.js';
import { copyLine } from '../walk.js';
import { wayIn } from '../way-in.js';
import { twoWays } from './needs.js';

const EXAMPLE = 'panel.example.com';
const isName = (text) => /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])$/.test(text);

/** How a domain gets here, and what the command is told for each one. The first one goes with any domain. */
const ROADS = [
  { value: 'direct', option: '', label: 'Straight to your server', about: "With any domain. The certificate is of Let's Encrypt, and renews itself. It takes a record in your DNS and two ports in your router: the command says which ones, and waits for them." },
  { value: 'cloudflare', option: ' --cloudflare', label: 'By a tunnel of Cloudflare', about: 'If your domain is in Cloudflare, also in the free plan. No port is opened, and it puts the record of the DNS and the certificate by itself.' },
  { value: 'proxy', option: ' --proxy', label: 'I have a proxy already', about: 'Caddy, nginx, Traefik, Coolify… The certificate is its business, and the panel only has to know the name.' },
];

const list = (...steps) => h('ol', { class: 'few-steps' }, steps.map((step) => h('li', {}, step)));
const out = (label, url) => h('a', { href: url, target: '_blank', rel: 'noreferrer' }, label);
const more = (title, ...content) => h('details', { class: 'how' }, h('summary', {}, title, icon('down', 'chevron')), ...content);

export function remoteSection() {
  const el = h('section', { class: 'section', id: 'from-anywhere' });
  let shown = null;
  /** Which of the two somebody is reading about, and the name that they are writing. */
  let way = 'tailscale';
  let name = '';
  let road = 'direct';

  function withTailscale() {
    return [
      h('p', { class: 'said good' }, icon('check'), h('span', {}, 'Only your devices get in. It is free for personal use, and the safest of the two.')),
      list(
        ['Put Tailscale on your phone and on the computer of the panel, and sign in with the same account on both. ', out('Get Tailscale', 'https://tailscale.com/download')],
        ['Run this on your Mac, in its Terminal. It asks you before it opens anything:', copyLine('fastlane-gui remote tailscale')],
      ),
      more('Without the app on your phone',
        h('p', {}, 'Tailscale can also give it an address that any browser opens. Anybody who finds it sees the page where you sign in, and your password is all that there is in between.'),
        copyLine('fastlane-gui remote tailscale --public')),
    ];
  }

  function withDomain() {
    const line = h('div', {});
    const write = () => swap(line, copyLine(`fastlane-gui remote domain ${isName(name) ? name : EXAMPLE}${ROADS.find((one) => one.value === road).option}`));
    write();
    const box = h('input', { type: 'text', value: name, placeholder: EXAMPLE, inputmode: 'url', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'The name that the panel will have', data: { key: 'remote-name' }, oninput: () => {
      name = box.value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      write();
    } });
    return [
      h('p', { class: 'said mind' }, icon('hand'), h('span', {}, 'Any browser opens it, with nothing to install. Anybody who finds the address sees the page where you sign in: a second step, in “How you get in”, is worth it here.')),
      twoWays('road', h('span', { class: 'sr' }, 'How the domain gets to the panel'), ROADS, road, (next) => {
        road = next;
        write();
      }),
      list(
        ['Choose the name that the panel will have:', box],
        ['Run this on your Mac, in its Terminal. It asks you first, and goes with you step by step:', line],
      ),
      h('a', { class: 'btn ghost small', href: guide({ en: 'from-anywhere', es: 'desde-cualquier-parte' }), target: '_blank', rel: 'noreferrer' }, 'See the guide', icon('link')),
    ];
  }

  function ways(remote) {
    const body = h('div', { class: 'one-way' });
    const show = () => swap(body, way === 'tailscale' ? withTailscale() : withDomain());
    show();
    return h('div', { class: 'card form' },
      remote?.closed
        ? h('p', {}, 'You closed it from the panel, and nobody gets in from outside. The tunnel is still up, and goes nowhere: “fastlane-gui remote off”, on your Mac, takes it down. To open it again:')
        : h('p', {}, 'Away from home, from any network and with HTTPS. Choose how:'),
      segmented([{ value: 'tailscale', label: 'Tailscale' }, { value: 'domain', label: 'A domain of yours' }], way, (next) => {
        way = next;
        show();
      }, 'How to get in from anywhere'),
      body);
  }

  function askToClose(here) {
    const dialog = openDialog(h('div', { class: 'ask' },
      h('header', {}, h('div', {}, h('h2', {}, 'Close the way in from outside?'))),
      h('p', {}, 'It stops answering there at once, and whoever got in by it is out. To open it again, somebody has to be at your Mac.'),
      here && h('p', { class: 'wait' }, 'You came in by it: this page stops working too, until you are on your network or on your Mac.'),
      h('div', { class: 'buttons' }, button('Cancel', { kind: 'ghost', onclick: () => dialog.close() }), button('Close it', { kind: 'danger', class: 'go', onclick: async () => {
        dialog.close();
        await api.delete('/api/remote').then(() => toast('Closed: nobody gets in from outside'), (error) => toast(error.message));
      } }))));
  }

  function open({ kind, address, public: isPublic, seenAt }) {
    const here = location.origin === address;
    const code = wayIn(address);
    return h('div', { class: 'card form' },
      here ? [h('p', { class: 'said good' }, icon('check'), h('span', { class: 'strong' }, 'You are in by here now')), h('p', { class: 'mono' }, raw(address))] : code,
      h('div', { class: 'one-way' },
        isPublic
          ? h('p', { class: 'said mind' }, icon('hand'), h('span', {}, 'Anybody who finds the address sees the page where you sign in. Make the password long and only for this, and turn on the second step in “How you get in”.'))
          : h('p', { class: 'said good' }, icon('check'), h('span', {}, 'Only the devices of your Tailscale get in. Your phone needs its app, with your account and turned on.')),
        kind === 'letsencrypt' && h('p', { class: 'sub' }, "The certificate is of Let's Encrypt, and renews itself. If it stops opening, “fastlane-gui remote” on your Mac says what is wrong: your DNS, your router or its address."),
        h('p', { class: 'sub' }, seenAt ? `Somebody came by there ${when(seenAt)}.` : 'Nobody has come by there yet.')),
      h('div', { class: 'folds' },
        here && more('Open it on another device', code),
        h('div', { class: 'last' }, h('span', { class: 'after sub' }, 'If you don’t recognize somebody, or you lost a device, close this way in.'), h('div', { class: 'buttons' }, button('Close it…', { kind: 'stop', small: true, onclick: () => askToClose(here), data: { key: 'close-remote' } })))));
  }

  function draw() {
    const { remote } = S.reach;
    // Only when something changed: somebody can be in the middle of writing a name, or with a code in front of a camera.
    const now = JSON.stringify(remote);
    if (now === shown) return;
    shown = now;
    swap(el, h('h2', {}, 'From anywhere'), remote && !remote.closed ? open(remote) : ways(remote));
  }

  draw();
  return { el, draw };
}
