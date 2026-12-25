// The way in from outside, as the command tells it to the panel once the tunnel is there: { kind, address, name, public }.
// `public` is that anybody on the Internet finds it. With Tailscale it can be only for the devices of its owner.

import { HttpError } from './http.mjs';
import { isInHouse } from './reach.mjs';

const KINDS = ['tailscale', 'letsencrypt', 'cloudflare', 'proxy'];
const NAME = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])$/;

export function remoteFrom({ kind, address, public: open }) {
  if (!KINDS.includes(kind)) throw new HttpError(400, `Say how: ${KINDS.join(', ')}`);
  const url = typeof address === 'string' && URL.canParse(address) ? new URL(address) : null;
  // Only where it is: a path or a user in there would end up in what a phone opens.
  if (url?.protocol !== 'https:' || ![url.origin, `${url.origin}/`].includes(url.href) || !NAME.test(url.hostname) || isInHouse(url.hostname)) throw new HttpError(400, 'The address has to be like https://panel.example.com');
  return { kind, address: url.origin, name: url.hostname, public: kind !== 'tailscale' || open === true };
}
