// The way to a panel on another machine: an ssh tunnel from this Mac, with two ends here. A socket file, for the agent
// and the command, and http://fastlane.localhost:4970 for the browser. Over there both come out at another file that only
// your user can open. When the server can't be reached directly it tries through `jump`, if there is one.

import { spawn } from 'node:child_process';
import net from 'node:net';

const BASE_OPTIONS = ['BatchMode=yes', 'ConnectTimeout=8', 'ServerAliveInterval=5', 'ServerAliveCountMax=3', 'LogLevel=ERROR', 'ControlPath=none', 'ExitOnForwardFailure=yes', 'StreamLocalBindUnlink=yes', 'StreamLocalBindMask=0177'];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** macOS can keep programs from Homebrew off the local network, but not its own nc and ssh. */
function reaches(address, port = 22) {
  if (process.platform !== 'darwin') return opens({ host: address, port }, 2000);
  return new Promise((resolve) => {
    const child = spawn('/usr/bin/nc', ['-z', '-G', '2', '-w', '2', address, String(port)], { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

function opens(where, patience = 1000) {
  return new Promise((resolve) => {
    const socket = net.connect(where);
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(patience, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** What ssh forwards. An installation from before `serverSocket` goes on with the port. */
export function forwards({ port, socket, serverSocket }) {
  const there = serverSocket ?? `127.0.0.1:${port}`;
  return [socket, `127.0.0.1:${port}`, `[::1]:${port}`].flatMap((here) => ['-L', `${here}:${there}`]);
}

export class Tunnel {
  constructor(config, log) {
    this.config = config;
    this.log = log;
    this.child = null;
    this.state = 'starting';
    this.stopped = false;
  }

  say(state, message) {
    if (this.state === state) return;
    this.state = state;
    this.log(message);
  }

  /** The ssh options for where the Mac is now, or null when there is no way. */
  async way() {
    const { server, jump, jumpAlias } = this.config;
    const options = BASE_OPTIONS.flatMap((option) => ['-o', option]);
    if (await reaches(server.split('@').at(-1))) return options;
    if (!jump || !(await reaches(jump.split('@').at(-1)))) return null;
    return [...options, '-o', `ProxyCommand=ssh -o BatchMode=yes -o ConnectTimeout=8 -o LogLevel=ERROR ${jumpAlias ? `-o HostKeyAlias=${jumpAlias} ` : ''}-W %h:%p ${jump}`];
  }

  async keep() {
    const { server, socket } = this.config;
    while (!this.stopped) {
      const options = await this.way();
      if (!options) {
        this.say('away', "can't reach the server: it's off, or this Mac is on another network");
        await wait(10_000);
        continue;
      }
      let complaint = '';
      const child = spawn('/usr/bin/ssh', [...options, '-N', ...forwards(this.config), server], { stdio: ['ignore', 'ignore', 'pipe'] });
      this.child = child;
      child.stderr.on('data', (data) => (complaint = (complaint + data).slice(-500)));
      const ended = new Promise((resolve) => {
        child.on('error', resolve);
        child.on('close', resolve);
      });
      for (let i = 0; i < 40 && child.exitCode === null; i++) {
        if (await opens({ path: socket })) {
          this.say('open', 'tunnel open');
          break;
        }
        await wait(250);
      }
      await ended;
      this.child = null;
      if (this.stopped) return;
      this.say(`closed ${complaint}`, `the tunnel closed${complaint ? `: ${complaint.trim().split('\n').at(-1)}` : ''}`);
      await wait(2000);
    }
  }

  stop() {
    this.stopped = true;
    this.child?.kill();
  }
}
