// The addresses that this computer has in its network: it is where a phone finds the panel.

import os from 'node:os';

/** The ones that programs make: containers, virtual machines and tunnels. A phone at home doesn't get to them. */
const MADE = /^(lo|docker|br-|veth|virbr|vmnet|vboxnet|bridge|cni|flannel|utun|tun|tap|wg|zt|tailscale|awdl|llw|anpi)/;
const AT_HOME = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** «http://192.168.1.20:4970»…, the ones of a home network first. */
export function addressesOf(port, interfaces = os.networkInterfaces()) {
  const own = Object.entries(interfaces).filter(([name]) => !MADE.test(name)).flatMap(([, list]) => list ?? []).filter((one) => one.family === 'IPv4' && !one.internal).map((one) => one.address);
  return [...own.filter((address) => AT_HOME.test(address)), ...own.filter((address) => !AT_HOME.test(address))].map((address) => `http://${address}:${port}`);
}
