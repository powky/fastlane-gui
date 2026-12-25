// Where each request comes from. What a tunnel or a proxy brings from the street arrives from this same computer, just as
// the Mac does. What tells them apart is what the tunnel writes on it, which whoever is at the other end can't take off.
// The name that it was asked by says nothing: some tunnels let through whatever the other side writes there.

import fs from 'node:fs';
import net from 'node:net';

import { isLoopback } from './http.mjs';

const WRITTEN = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'cf-connecting-ip', 'tailscale-funnel-request'];

/** The networks that a home or an office has. */
const HOME = new net.BlockList();
for (const [network, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['127.0.0.0', 8]]) HOME.addSubnet(network, bits);
for (const [network, bits] of [['::1', 128], ['fe80::', 10], ['fc00::', 7]]) HOME.addSubnet(network, bits, 'ipv6');
/** The one that Tailscale gives to each device, wherever it is. */
const TAILNET = new net.BlockList();
TAILNET.addSubnet('100.64.0.0', 10);
TAILNET.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6');
const isIn = (list, address) => net.isIP(address) !== 0 && list.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4');
const isAtHome = (address) => isIn(HOME, address) && !isIn(TAILNET, address);

const plainOf = (address) => address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '').toLowerCase();

/**
 * The address that the wrong tries are counted by. Of IPv6 it is the whole network: whoever has one address there has
 * millions of them, and would never run out of tries.
 */
export function neighborhoodOf(address = '') {
  const plain = plainOf(address);
  if (!net.isIPv6(plain)) return plain;
  const [head, tail] = plain.split('::').map((side) => side.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/**
 * { near, passed, outside, tailnet, address }. `near` is the Mac, or a browser on this same computer. `passed` came through a
 * tunnel or a proxy, and `outside` is that it saw them on the street, or didn't say where: a proxy that somebody has at home
 * also brings the phone that is at home. Who comes by the network of Tailscale, which is `tailnet`, is outside too: they can
 * be anywhere.
 *
 * What the network writes on its own isn't believed: only what comes from this computer, or from `gateway`, which in a
 * container is where the tunnels of its server come in. There is a door that is only for a tunnel, and by there nobody has to
 * say anything. And `byName` is that they said the name of the way in: then they are outside wherever its proxy is, which can
 * be another computer.
 */
export function originOf({ socket, headers }, { gateway = null, byName = false } = {}) {
  const sure = byName || Boolean(socket.fromStreet);
  const here = !socket.fromStreet && (Boolean(socket.fromSocket) || isLoopback(socket.remoteAddress));
  const passed = sure || (WRITTEN.some((name) => headers[name] !== undefined) && (here || (gateway !== null && neighborhoodOf(socket.remoteAddress) === gateway)));
  if (!passed) {
    // Some Tailscale bring them as if they were this same computer. The address that they asked for still says it.
    const asked = String(headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    const tailnet = [socket.remoteAddress ?? '', asked].some((address) => isIn(TAILNET, plainOf(address)));
    return { near: here && !tailnet, passed, outside: tailnet, tailnet, address: neighborhoodOf(socket.remoteAddress) };
  }
  // The last one is what the tunnel saw. The ones before are what the other side said.
  const last = plainOf(String(headers['x-forwarded-for'] ?? '').split(',').at(-1).trim());
  const known = net.isIP(last) !== 0;
  return { near: false, passed, outside: sure || !known || !isAtHome(last), tailnet: isIn(TAILNET, last), address: known ? neighborhoodOf(last) : 'somebody' };
}

/** The address that a container sees its server by, or null outside of one. */
export function gatewayOf(routes = readRoutes()) {
  const hex = routes.split('\n').map((line) => line.trim().split(/\s+/)).find(([, to, by]) => to === '00000000' && /^[0-9A-F]{8}$/i.test(by ?? ''))?.[2];
  return hex ? hex.match(/../g).reverse().map((part) => parseInt(part, 16)).join('.') : null;
}

function readRoutes() {
  try {
    return fs.readFileSync('/proc/net/route', 'utf8');
  } catch {
    return '';
  }
}
