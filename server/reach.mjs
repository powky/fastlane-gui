// How a phone gets to the panel: whether it answers to other devices of the network, and at which addresses.

import os from 'node:os';

/** The ones that programs make: containers, virtual machines and tunnels. A phone at home doesn't get to them. */
const MADE = /^(lo|docker|br-|veth|virbr|vmnet|vboxnet|bridge|cni|flannel|utun|tun|tap|wg|zt|tailscale|awdl|llw|anpi)/;
const AT_HOME = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const ONLY_HERE = /^(127\.|::1$|\[::1\]$|([\w-]+\.)*localhost$)/;
const NUMBERS = /^\d{1,3}(\.\d{1,3}){3}$/;
/** Names that only exist inside of a network. Nobody gives a certificate for one of these. */
const IN_HOUSE = /^[\w-]+$|\.(local|lan|home|internal|localdomain|localhost|home\.arpa)$/;
export const isInHouse = (name) => NUMBERS.test(name) || IN_HOUSE.test(name);

/** «http://192.168.1.20:4970»…, the ones of a home network first. */
export function addressesOf(port, interfaces = os.networkInterfaces()) {
  const own = Object.entries(interfaces).filter(([name]) => !MADE.test(name)).flatMap(([, list]) => list ?? []).filter((one) => one.family === 'IPv4' && !one.internal).map((one) => one.address);
  return [...own.filter((address) => AT_HOME.test(address)), ...own.filter((address) => !AT_HOME.test(address))].map((address) => `http://${address}:${port}`);
}

/** A name of the Internet has a reverse proxy in front, which is what `--host` is for: people get in by its door. */
const addressOf = (name, port) => (isInHouse(name) ? `http://${name}:${port}` : `https://${name}`);

/**
 * What is known from here: { lan, addresses, container }, with the addresses that somebody gave it first. `host` is where
 * it listens. Inside of a container that says nothing, and its own address is of no use to anybody: only whoever started
 * it knows where Docker lets people in, and says it in `published` and `publishedPort`. `names` are the ones that may have
 * a proxy in front that lets people in with the panel closed: nobody can tell from here.
 */
export function reachOf({ host, port, hosts = [], container = false, published = null, publishedPort = null }, interfaces) {
  const where = (container && published) || host;
  const door = (container && Number(publishedPort)) || port;
  const lan = !ONLY_HERE.test(where);
  const own = hosts.filter((name) => !ONLY_HERE.test(name));
  const given = own.map((name) => addressOf(name, door)).filter((address) => lan || address.startsWith('https:'));
  const seen = !lan ? [] : NUMBERS.test(where) && where !== '0.0.0.0' ? [`http://${where}:${door}`] : container ? [] : addressesOf(door, interfaces);
  const names = lan ? [] : own.filter((name) => IN_HOUSE.test(name));
  return { lan, addresses: [...new Set([...given, ...seen])], container, ...(names.length ? { names } : {}) };
}
