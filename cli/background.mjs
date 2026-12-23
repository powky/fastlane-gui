#!/usr/bin/env node
// What runs when there is no page: the queue, its database and what builds, in one program that only answers at a file
// of ~/.fastlane-gui. No service keeps it and it opens no port. The command starts it when it needs it (service.mjs),
// and after half an hour with nothing to do it leaves. A build doesn't need it to go on: the next one picks it up.
//
//   node background.mjs start   leaves it running, and comes back
//   node background.mjs         runs it here

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { Agent, trimLog } from '../agent/main.mjs';
import { BASE, HOME, PANEL_DATA, readConfig } from '../agent/config.mjs';
import { readText } from '../agent/files.mjs';
import { createPanel } from '../server/panel.mjs';
import { background, PID_FILE } from './service.mjs';

const LOG = path.join(BASE, 'agent.log');
const IDLE = (Number(process.env.FASTLANE_GUI_IDLE) || 30 * 60) * 1000;

if (process.argv[2] === 'start') {
  trimLog(LOG);
  // The command starts this, and this the one that stays: so it is nobody's child, and closing the terminal or stopping
  // everything that came out of it doesn't take it along.
  const log = fs.openSync(LOG, 'a', 0o600);
  spawn(process.execPath, [import.meta.filename], { detached: true, stdio: ['ignore', log, log], cwd: HOME }).unref();
  process.exit(0);
}

/** Only one at a time, and two commands can start it at once: this file can only be made by one of them. */
function take() {
  for (let tries = 0; tries < 20; tries++) {
    try {
      fs.writeFileSync(PID_FILE, String(process.pid), { flag: 'wx', mode: 0o600 });
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const old = readText(PID_FILE);
    if (background()) return false;
    // Of one that was killed. It is moved away and looked at again: the other command may have just made its own.
    const aside = `${PID_FILE}.${randomBytes(4).toString('hex')}`;
    try {
      fs.renameSync(PID_FILE, aside);
      if (readText(aside) !== old) fs.linkSync(aside, PID_FILE);
    } catch {
      /* the other one was faster */
    }
    fs.rmSync(aside, { force: true });
  }
  return false;
}
if (!take()) process.exit(0);

const config = readConfig();
const panel = createPanel({ data: PANEL_DATA, web: path.join(import.meta.dirname, '../web'), shared: path.join(import.meta.dirname, '../shared') });
const agent = new Agent({ config: { ...config, tunnel: false } });
let usedAt = Date.now();
let ready;
const started = new Promise((resolve) => (ready = resolve));

const server = http.createServer(async (req, res) => {
  // Nobody gets an answer before the agent is in: without it there are no apps to talk about.
  if (!req.url.startsWith('/agent/')) {
    usedAt = Date.now();
    await started;
  }
  panel.handle(req, res);
});
server.requestTimeout = 45 * 60e3;
server.on('connection', (socket) => (socket.fromSocket = true));
fs.rmSync(config.socket, { force: true });
await new Promise((resolve) => server.listen(config.socket, resolve));
fs.chmodSync(config.socket, 0o600);

let ending = false;
async function end() {
  if (ending) return;
  ending = true;
  await agent.stop();
  panel.close();
  server.close();
  server.closeAllConnections();
  fs.rmSync(config.socket, { force: true });
  if (readText(PID_FILE) === String(process.pid)) fs.rmSync(PID_FILE, { force: true });
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, end);

await agent.start();
const connecting = setInterval(() => {
  if (!agent.connected) return;
  clearInterval(connecting);
  ready();
}, 20);
setInterval(() => {
  // One that waits for permission can wait without this.
  if (agent.runs.size || panel.store.active().some((run) => run.status !== 'waiting')) usedAt = Date.now();
  else if (Date.now() - usedAt > IDLE) end();
}, Math.min(IDLE, 60_000));
