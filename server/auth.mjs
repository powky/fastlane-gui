// Who can use the panel: a password for people, one-time codes for the Mac's own browser, and slowing down guesses.

import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
/** What it costs to try one password: 32MB of memory, three times over. */
const COST = { N: 2 ** 15, r: 8, p: 3 };
const MOST_MEMORY = 64 * 1024 * 1024;

export const MIN_PASSWORD = 10;

/** Long, and still the first ones that anybody would try. */
export const isEasy = (password) => new Set(password).size < 5 || /^(?:0?1234567|9?8765432|qwerty|asdfgh|password|contrase[nñ]a|fastlane|iloveyou|teamo)/i.test(password.normalize('NFKC').replace(/[\s_.-]/g, ''));
/** A session that goes this long unused ends. */
export const SESSION_IDLE = 90 * 24 * 3600e3;
const CODE_LIFE = 2 * 60e3;

export const newToken = () => randomBytes(32).toString('base64url');

const derive = (password, salt, length, cost) => scrypt(password.normalize('NFKC'), salt, length, { ...cost, maxmem: MOST_MEMORY });

/**
 * What is kept instead of the password: a print of it, that nobody can turn back into the password. It carries what it
 * cost to make, so the cost can go up later without leaving anybody out: scrypt.15.8.3.<salt>.<key>.
 */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, 32, COST);
  return ['scrypt', Math.log2(COST.N), COST.r, COST.p, salt.toString('base64url'), key.toString('base64url')].join('.');
}

function readHash(stored) {
  const parts = stored.split('.');
  const [salt, key] = parts.slice(-2).map((part) => Buffer.from(part, 'base64url'));
  // The first ones were only the salt and the key.
  const cost = parts[0] === 'scrypt' ? { N: 2 ** Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]) } : { N: 2 ** 15, r: 8, p: 1 };
  return { cost, salt, key };
}

export async function checkPassword(password, stored) {
  const { cost, salt, key } = readHash(stored);
  return timingSafeEqual(await derive(password, salt, key.length, cost), key);
}

/** Whether it was made with another cost than today's. It is made again when somebody signs in, which is when the password is known. */
export const isOldHash = (stored) => Object.entries(readHash(stored).cost).some(([name, value]) => COST[name] !== value);

/** Codes that open the panel once, for `fastlane-gui open`. They live in memory for two minutes. */
export class LoginCodes {
  constructor(now = Date.now) {
    this.now = now;
    this.codes = new Map();
  }

  create() {
    for (const [code, ends] of this.codes) if (ends < this.now()) this.codes.delete(code);
    const code = newToken();
    this.codes.set(code, this.now() + CODE_LIFE);
    return code;
  }

  use(code) {
    const ends = this.codes.get(code);
    this.codes.delete(code);
    return ends !== undefined && ends >= this.now();
  }
}

/** How many wrong tries go by before an address has to wait. */
const FREE = 5;
/** All of the ones that come from outside count together too: whoever has a thousand addresses doesn't get a thousand times more. */
export const STREET = 'everybody';
/** The same for the ones that a proxy says that are at home. In some containers anybody of the network can say that they are one. */
export const HOUSE = 'household';
const FREE_TOGETHER = 50;

/** After some wrong tries an address waits a minute, and twice as long with each one after that, up to an hour. */
export class Attempts {
  constructor(now = Date.now) {
    this.now = now;
    this.failed = new Map();
  }

  /** Seconds left to wait, or 0. */
  wait(address) {
    const entry = this.failed.get(address);
    if (!entry) return 0;
    if (this.now() - entry.last > 2 * 3600e3) {
      this.failed.delete(address);
      return 0;
    }
    return Math.max(0, Math.ceil((entry.until - this.now()) / 1000));
  }

  fail(address) {
    const count = (this.failed.get(address)?.count ?? 0) + 1;
    const free = [STREET, HOUSE].includes(address) ? FREE_TOGETHER : FREE;
    const pause = count < free ? 0 : Math.min(3600e3, 60e3 * 2 ** (count - free));
    // The ones that have been quiet for the longest go first when there are too many. Forgetting them all would let everybody start over.
    this.failed.delete(address);
    this.failed.set(address, { count, last: this.now(), until: this.now() + pause });
    if (this.failed.size > 5000) this.failed.delete(this.failed.keys().next().value);
  }

  succeed(address) {
    this.failed.delete(address);
  }
}

/** A name a person recognizes for a browser: «Safari en iPhone». */
export function deviceName(agent = '') {
  const system = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : null;
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\/|FxiOS/.test(agent) ? 'Firefox' : /Chrome\/|CriOS/.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : null;
  return [browser ?? 'Browser', system && `on ${system}`].filter(Boolean).join(' ');
}
