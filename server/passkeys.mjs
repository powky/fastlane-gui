// Passkeys: getting in with Face ID, Touch ID or a security key. The device keeps the key and signs with it, and here there
// is only what checks that signature. Nothing of what is here opens anything by itself.
//
// Each one is of a name: the browser only offers it at the one where it was made, so a page that pretends to be this one
// gets nothing. It takes HTTPS or the computer itself, and it doesn't work with an address made of numbers.

import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';

import { HttpError } from './http.mjs';

const LIFE = 5 * 60e3;
const print = (data) => createHash('sha256').update(data).digest();
const bytesOf = (text) => Buffer.from(typeof text === 'string' ? text.slice(0, 20_000) : '', 'base64url');
const fail = () => {
  throw new HttpError(401, "That passkey can't be checked. Try again, or use the password");
};

/**
 * What a device has to sign, which is another one each time. It carries when it ends and what it is for, so nothing is kept
 * of the ones that nobody signs: only of the ones that were used, for as long as they would be good.
 */
export class Challenges {
  constructor(now = Date.now) {
    this.now = now;
    this.key = randomBytes(32);
    this.used = new Map();
  }

  #seal(head, what) {
    return createHmac('sha256', this.key).update(`${what}|`).update(head).digest().subarray(0, 16);
  }

  create(what) {
    const head = Buffer.alloc(24, randomBytes(16));
    head.writeBigUInt64BE(BigInt(this.now() + LIFE), 16);
    return Buffer.concat([head, this.#seal(head, what)]).toString('base64url');
  }

  use(what, text) {
    const all = bytesOf(text);
    // The same one can be written in several ways, and it is still good only once.
    if (all.length !== 40 || all.toString('base64url') !== text) return false;
    const head = all.subarray(0, 24);
    const ends = Number(head.readBigUInt64BE(16));
    if (!timingSafeEqual(all.subarray(24), this.#seal(head, what)) || ends < this.now() || this.used.has(text)) return false;
    for (const [one, over] of this.used) if (over < this.now()) this.used.delete(one);
    this.used.set(text, ends);
    return true;
  }
}

/** What the browser says of what was signed. `isOurs` looks at the address of the page that asked for it. */
function readClient(text, type, isOurs) {
  let said;
  try {
    said = JSON.parse(bytesOf(text).toString('utf8'));
  } catch {
    fail();
  }
  if (said?.type !== type || said.crossOrigin === true || typeof said.challenge !== 'string' || !isOurs(said.origin)) fail();
  return said;
}

/** What the device says: for which name, whether somebody was there, whether it knew who, and how many times it signed. */
function readDevice(data, place) {
  if (data.length < 37 || !data.subarray(0, 32).equals(print(place))) fail();
  const flags = data[32];
  // Somebody touched it, and it was its owner: a finger, a face or its code.
  if (!(flags & 1) || !(flags & 4)) fail();
  return { flags, counter: data.readUInt32BE(33) };
}

/** The keys that are taken, which are the ones that devices make. */
function readKey(text) {
  let key;
  try {
    key = createPublicKey({ key: bytesOf(text), format: 'der', type: 'spki' });
  } catch {
    fail();
  }
  const { asymmetricKeyType: type, asymmetricKeyDetails: about } = key;
  if (!(type === 'ed25519' || (type === 'ec' && about.namedCurve === 'prime256v1') || (type === 'rsa' && about.modulusLength >= 2048))) fail();
  return key;
}

/** A new one, from somebody who is already in: { id, key, counter }. `takes` spends the challenge. */
export function readNew({ id, clientData, data, key }, { place, isOurs, takes }) {
  const said = readClient(clientData, 'webauthn.create', isOurs);
  const bytes = bytesOf(data);
  const { flags, counter } = readDevice(bytes, place);
  // It says its own name in there too: 16 bytes of which kind of device it is, 2 with its length, and the name.
  const size = flags & 64 && bytes.length >= 55 ? bytes.readUInt16BE(53) : 0;
  if (!size || size > 1023 || typeof id !== 'string' || !bytes.subarray(55, 55 + size).equals(bytesOf(id)) || bytesOf(id).toString('base64url') !== id) fail();
  readKey(key);
  if (!takes(said.challenge)) fail();
  return { id, key: bytesOf(key).toString('base64url'), counter };
}

/** Checks that `known` signed this one, and returns how many times it did, to keep it. */
export function checkSigned({ clientData, data, signature }, known, { place, isOurs, takes }) {
  const said = readClient(clientData, 'webauthn.get', isOurs);
  const bytes = bytesOf(data);
  const { counter } = readDevice(bytes, place);
  const key = readKey(known.key);
  const signed = Buffer.concat([bytes, print(bytesOf(clientData))]);
  if (!verify(key.asymmetricKeyType === 'ed25519' ? null : 'sha256', signed, key, bytesOf(signature))) fail();
  // The ones that count never go back. If one does, there are two with the same key.
  if ((counter || known.counter) && counter <= known.counter) fail();
  if (!takes(said.challenge)) fail();
  return counter;
}
