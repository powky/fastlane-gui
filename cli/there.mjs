// The machine where the panel lives, to do there what the way in from outside takes: this one, or the server that the Mac
// enters by ssh. What it is asked goes as separate arguments, and never as a line that somebody has to put together.

import { spawn, spawnSync } from 'node:child_process';

import { shell } from '../agent/plan.mjs';
import { Tunnel } from '../agent/tunnel.mjs';
import { fail } from './text.mjs';

/** What a machine says of itself and ends up in one of its files or its commands: only what looks like a path gets through. */
const PATH = /^\/[\w./@+-]+$/;

/** The first of some programs that is there: by its name, wherever the terminal finds it, or by its whole path. */
const FIND = 'for one in "$@"; do case "$one" in /*) [ -x "$one" ] && { printf %s "$one"; exit 0; };; *) found=$(command -v "$one" 2>/dev/null) && [ -x "$found" ] && { printf %s "$found"; exit 0; };; esac; done; exit 1';
/** Whole or not at all, and only for its owner. */
const WRITE = 'umask 077; mkdir -p "$(dirname "$1")" && cat > "$1.new" && mv -f "$1.new" "$1"';

export class There {
  /** `options` are the ones of ssh for where the Mac is now. Without a `server` it is this machine. */
  constructor(server = null, options = []) {
    this.server = server;
    this.options = options;
  }

  static async of(config) {
    if (!config.server) return new There();
    const options = await new Tunnel(config, () => {}).way();
    if (!options) fail("Can't reach the server: it's off, or this Mac is on another network", 75);
    return new There(config.server, options);
  }

  /** Whoever has to type something, or stop it halfway, needs a terminal there too. */
  line(argv, terminal = false) {
    return this.server ? ['ssh', ...this.options, ...(terminal ? ['-tt'] : []), this.server, shell(argv)] : argv;
  }

  /** Runs something and waits for it: { ok, out, said }. `said` is all of what it wrote. */
  run(argv, { input = '', timeout = 60_000 } = {}) {
    const [program, ...rest] = this.line(argv);
    const { status, stdout, stderr } = spawnSync(program, rest, { encoding: 'utf8', input, timeout, maxBuffer: 8 * 1024 * 1024 });
    return { ok: status === 0, out: stdout?.trim() ?? '', said: `${stdout ?? ''}${stderr ?? ''}`.trim() };
  }

  /** The same with a person in front, who sees what it writes and can answer it. */
  show(argv) {
    const [program, ...rest] = this.line(argv, Boolean(process.stdin.isTTY));
    return new Promise((resolve) => {
      const child = spawn(program, rest, { stdio: ['inherit', 'pipe', 'pipe'] });
      let said = '';
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', (data) => {
          said += data;
          process.stderr.write(data);
        });
      }
      child.on('error', (error) => resolve({ ok: false, said: error.message }));
      child.on('close', (code) => resolve({ ok: code === 0, said: said.trim() }));
    });
  }

  find(names) {
    const { ok, out } = this.run(['sh', '-c', FIND, 'sh', ...names]);
    return ok && PATH.test(out) ? out : null;
  }

  has(file) {
    return this.run(['test', '-f', file]).ok;
  }

  read(file) {
    const { ok, out } = this.run(['cat', file]);
    return ok ? out : null;
  }

  write(file, text) {
    const { ok, said } = this.run(['sh', '-c', WRITE, 'sh', file], { input: text });
    if (!ok) fail(`Couldn't write ${file}: ${said}`);
  }

  /** { home, mac, chip }: its folder, whether it is a Mac, and its processor. */
  about() {
    if (this.known) return this.known;
    const [home, system, chip] = this.run(['sh', '-c', 'printf "%s\\n" "$HOME"; uname -s; uname -m']).out.split('\n');
    if (!PATH.test(home ?? '')) fail(this.server ? `Couldn't get into ${this.server} by ssh with your key` : "Couldn't make out your home folder", 75);
    return (this.known = { home, mac: system === 'Darwin', chip });
  }
}
