// What each way in is made of: the password and its print, the codes that work once, the numbers of an app, and slowing down
// whoever guesses. What is done with them is in door.mjs.

import { createHash, createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
/** What it costs to try one password: 32MB of memory, three times over. */
const COST = { N: 2 ** 15, r: 8, p: 3 };
const MOST_MEMORY = 64 * 1024 * 1024;

export const MIN_PASSWORD = 10;

/** Long, and still the first ones that anybody would try. */
export const isEasy = (password) => new Set(password).size < 5 || /^(?:0?1234567|9?8765432|qwerty|asdfgh|password|contrase[nñ]a|fastlane|iloveyou|teamo)/i.test(password.normalize('NFKC').replace(/[\s_.-]/g, ''));
/** After how long without using it a device has to sign in again. A person chooses. */
export const IDLE = { '1h': 3600e3, '1d': 24 * 3600e3, '30d': 30 * 24 * 3600e3, '90d': 90 * 24 * 3600e3 };
export const USUAL_IDLE = '30d';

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

/** How long each code works: the one that creates the first password, and the one that lets another device in. */
export const CODE_LIFE = { first: 15 * 60e3, device: 2 * 60e3 };

/** Codes that work once, each one only for what it was made. They live in memory, and not for long. */
export class Codes {
  constructor(now = Date.now) {
    this.now = now;
    this.codes = new Map();
  }

  /** `session` is whose page made it: with that one closed, it is worth nothing. */
  create(kind, session = null) {
    for (const [code, { ends }] of this.codes) if (ends < this.now()) this.codes.delete(code);
    // It fits in a small QR, and there are more of them than anybody can go through.
    const code = randomBytes(16).toString('base64url');
    this.codes.set(code, { kind, session, ends: this.now() + CODE_LIFE[kind] });
    return code;
  }

  has(kind, code) {
    const one = this.codes.get(code);
    return one !== undefined && one.kind === kind && one.ends >= this.now();
  }

  use(kind, code) {
    const works = this.has(kind, code);
    if (works) this.codes.delete(code);
    return works;
  }

  /** Takes out the ones that a session made: its page doesn't show them any more. */
  drop(session) {
    for (const [code, one] of this.codes) if (one.session === session) this.codes.delete(code);
  }

  /** Takes out the ones of the sessions that are not in `alive` any more. */
  keepOnly(alive) {
    for (const [code, { session }] of this.codes) if (session !== null && !alive.has(session)) this.codes.delete(code);
  }
}

/** Letters and numbers that nobody takes for another one, also when it is written by hand. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const inLetters = (bytes, letters) => {
  let bits = 0n;
  for (const byte of bytes) bits = (bits << 8n) | BigInt(byte);
  const size = Math.floor((bytes.length * 8) / 5);
  bits >>= BigInt(bytes.length * 8 - size * 5);
  return Array.from({ length: size }, (_, i) => letters[Number((bits >> BigInt((size - 1 - i) * 5)) & 31n)]).join('');
};

/** The code that creates another password without the one that there was: «7K3QF-9XWMB-…». It is as strong as a key. */
export const newRecovery = () => inLetters(randomBytes(16), LETTERS).match(/.{5}/g).join('-');
/** What is kept of it, and what is looked at when it comes back: however it was written, with its dashes or without them. */
export const recoveryPrint = (code) => createHash('sha256').update(String(code).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')).digest();

/** The numbers of an app like the one of Google, 1Password or Apple: six that change every 30s, from a secret of both. */
const STEP = 30e3;
export const newSecret = () => inLetters(randomBytes(20), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
export function numbersAt(secret, step) {
  let bits = 0n;
  for (const letter of secret) bits = (bits << 5n) | BigInt('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter));
  const key = Buffer.from(bits.toString(16).padStart((secret.length * 5) / 4, '0'), 'hex');
  const count = Buffer.alloc(8);
  count.writeBigUInt64BE(BigInt(step));
  const print = createHmac('sha1', key).update(count).digest();
  return String((print.readUInt32BE(print.at(-1) & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/**
 * In which moment those numbers were good, or null. The one of before and the one that comes are good too: no two clocks say
 * the same. `last` is the moment of the ones that were used last: neither those nor older ones work again.
 */
export function momentOf(secret, numbers, { now, last = 0 }) {
  const said = Buffer.from(String(numbers).replace(/\s/g, ''));
  const step = Math.floor(now / STEP);
  return [step - 1, step, step + 1].find((one) => one > last && said.length === 6 && timingSafeEqual(said, Buffer.from(numbersAt(secret, one)))) ?? null;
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
    this.#count(address, (this.failed.get(address)?.count ?? 0) + 1);
  }

  /** The last one wasn't wrong, only half way: it doesn't count. The others do. */
  giveBack(address) {
    const count = (this.failed.get(address)?.count ?? 0) - 1;
    if (count > 0) this.#count(address, count);
    else this.failed.delete(address);
  }

  #count(address, count) {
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
