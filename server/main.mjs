#!/usr/bin/env node
// The panel: the web, its queue and its database. install.sh leaves it as a service, on a server or on this same Mac.
//
//   node server/main.mjs                       serves the panel
//   node server/main.mjs token <name> <hash>   lets in the machine that has the token with that SHA-256
//
//   FASTLANE_GUI_DATA   where the database, the files and the copies live
//   PORT / HOST         4970, and only for this computer; 0.0.0.0 opens it to the network
//   FASTLANE_GUI_HOSTS  names of your own for it, separated by commas, when it sits behind a reverse proxy
//   FASTLANE_GUI_SOCKET a file to answer on as well, for the Mac: another account can take a port, but not this
//   FASTLANE_GUI_CONTAINER, FASTLANE_GUI_ADDRESS, FASTLANE_GUI_PORT
//                       in a container, where Docker lets people in, which can't be seen from inside

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { gatewayOf } from './origin.mjs';
import { createPanel } from './panel.mjs';
import { reachOf } from './reach.mjs';
import { Store } from './store.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.FASTLANE_GUI_DATA || path.join(os.homedir(), process.platform === 'darwin' ? '.fastlane-gui/panel' : '.local/share/fastlane-gui');
const PORT = Number(process.env.PORT || 4970);
const HOST = process.env.HOST || '127.0.0.1';

// Everything it writes is only for the account that runs it.
process.umask(0o077);
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
fs.chmodSync(DATA, 0o700);
for (const name of ['panel.db', 'panel.db-wal', 'panel.db-shm']) if (fs.existsSync(path.join(DATA, name))) fs.chmodSync(path.join(DATA, name), 0o600);

const [command, ...args] = process.argv.slice(2);
if (command === 'token') {
  const [name, hash] = args;
  if (!/^[\w-]{1,40}$/.test(name ?? '') || !/^[0-9a-f]{64}$/.test(hash ?? '')) {
    console.error('usage: main.mjs token <name> <sha256>');
    process.exit(2);
  }
  const store = new Store(path.join(DATA, 'panel.db'));
  store.setToken(name, hash);
  store.close();
  console.log(`${name} can connect`);
} else if (command) {
  console.error(`${command} is unknown`);
  process.exit(2);
} else {
  const hosts = (process.env.FASTLANE_GUI_HOSTS ?? '').toLowerCase().split(',').map((name) => name.trim()).filter((name) => /^[a-z0-9.-]+$/.test(name));
  const { FASTLANE_GUI_CONTAINER: container, FASTLANE_GUI_ADDRESS: published, FASTLANE_GUI_PORT: publishedPort } = process.env;
  const inside = Boolean(container) || fs.existsSync('/.dockerenv');
  const reach = () => reachOf({ host: HOST, port: PORT, hosts, container: inside, published, publishedPort });
  const panel = createPanel({ data: DATA, web: path.join(HERE, '../web'), shared: path.join(HERE, '../shared'), hosts, reach, gateway: inside ? gatewayOf() : null });
  const servers = [];
  /** `mark` is what each connection says of itself when the door that it came by already tells where it is from. */
  const listen = (where, name, mark = null) => {
    const server = http.createServer(panel.handle);
    // A bundle can take a while to come up over a slow connection.
    server.requestTimeout = 45 * 60e3;
    server.maxConnections = 300;
    if (mark) server.on('connection', (socket) => (socket[mark] = true));
    server.on('error', (error) => {
      // A computer without IPv6 has no ::1, and nobody can take its place there.
      if (where.host === '::1' && ['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(error.code)) return;
      console.error(error.code === 'EADDRINUSE' ? `${name} is taken` : error);
      // Without the one for a tunnel, everything else goes on.
      if (mark !== 'fromStreet') process.exit(1);
    });
    if (where.path) fs.rmSync(where.path, { force: true });
    server.listen(where, () => {
      if (where.path) fs.chmodSync(where.path, 0o600);
      console.log(`fastlane-gui at ${name}`);
    });
    servers.push(server);
  };
  listen({ host: HOST, port: PORT }, `http://${HOST}:${PORT}`);
  // Browsers try ::1 first for a .localhost name. Left free, another account of this computer could answer there.
  listen({ host: '::1', port: PORT }, `http://[::1]:${PORT}`);
  if (process.env.FASTLANE_GUI_SOCKET) listen({ path: process.env.FASTLANE_GUI_SOCKET }, process.env.FASTLANE_GUI_SOCKET, 'fromSocket');
  // Another one for a tunnel in a container, which gets this folder and nothing else of this computer. What comes by here is
  // from the street, whatever it says.
  const street = path.join(DATA, 'outside', 'panel.sock');
  fs.mkdirSync(path.dirname(street), { recursive: true, mode: 0o700 });
  listen({ path: street }, street, 'fromStreet');
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      for (const server of servers) server.close();
      panel.close();
      for (const server of servers) server.closeAllConnections();
      process.exit(0);
    });
  }
}
