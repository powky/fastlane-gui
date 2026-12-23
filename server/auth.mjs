// Who can use the panel: a password for people, one-time codes for the Mac's own browser, and slowing down guesses.

import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const MIN_PASSWORD = 10;
/** A session that goes this long unused ends. */
export const SESSION_IDLE = 90 * 24 * 3600e3;
const CODE_LIFE = 2 * 60e3;

export const newToken = () => randomBytes(32).toString('base64url');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 32, COST);
  return `${salt.toString('base64url')}.${key.toString('base64url')}`;
}

export async function checkPassword(password, stored) {
  const [salt, key] = stored.split('.').map((part) => Buffer.from(part, 'base64url'));
  return timingSafeEqual(await scrypt(password.normalize('NFKC'), salt, key.length, COST), key);
}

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

/** After five wrong tries an address waits a minute, and twice as long with each one after that, up to an hour. */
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
    if (this.failed.size > 5000) this.failed.clear();
    const count = (this.failed.get(address)?.count ?? 0) + 1;
    const pause = count < 5 ? 0 : Math.min(3600e3, 60e3 * 2 ** (count - 5));
    this.failed.set(address, { count, last: this.now(), until: this.now() + pause });
  }

  succeed(address) {
    this.failed.delete(address);
  }
}

/** A name a person recognizes for a browser: «Safari en iPhone». */
export function deviceName(agent = '') {
  const system = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : null;
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\/|FxiOS/.test(agent) ? 'Firefox' : /Chrome\/|CriOS/.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : null;
  return [browser ?? 'Navegador', system && `en ${system}`].filter(Boolean).join(' ');
}
