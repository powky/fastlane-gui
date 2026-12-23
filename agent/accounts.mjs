// The store accounts of this Mac, which any app can share: a Google Play service account, an App Store Connect key.
// ~/.fastlane-gui/accounts.json only says where each file is. The panel gets their names and whether they are in place.

import fs from 'node:fs';
import path from 'node:path';

import { DefinitionError, ID } from '../shared/definition.mjs';
import { expand, tilde, writeFile } from './config.mjs';

const TYPES = { google: 'Google Play', apple: 'App Store Connect' };

function required(value, label, pattern, example) {
  const text = String(value ?? '').trim();
  if (!pattern.test(text)) throw new DefinitionError(`${label}: ${text ? "doesn't look right" : 'is missing'}${example ? `, for example ${example}` : ''}`);
  return text;
}

/** A file that is there and is what it should be. What it says never goes in the message. */
function keyFile(value, label, check, wrong) {
  const file = expand(String(value ?? '').trim());
  if (!path.isAbsolute(file)) throw new DefinitionError(`${label}: write the whole path, like ~/keys/file`);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new DefinitionError(`${label}: can't find that file on your Mac`);
  }
  let good = false;
  try {
    // A key is a small file. Anything else (a folder, a disk, a pipe that never ends) isn't even opened.
    good = stat.isFile() && stat.size < 64 * 1024 && check(fs.readFileSync(file, 'utf8'));
  } catch {
    /* not even readable */
  }
  if (!good) throw new DefinitionError(`${label}: ${wrong}`);
  return tilde(file);
}

export class Accounts {
  constructor(file) {
    this.file = file;
  }

  all() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')).accounts ?? [];
    } catch {
      return [];
    }
  }

  get(type, id) {
    return this.all().find((account) => account.type === type && account.id === id) ?? null;
  }

  /** How each account is: its name, whether its file is there, and for Google the address to invite in Play Console. */
  facts() {
    return this.all().map(({ type, id, name, key, team }) => {
      const missing = fs.existsSync(expand(key)) ? [] : [key];
      let email = null;
      if (type === 'google' && !missing.length) {
        try {
          email = JSON.parse(fs.readFileSync(expand(key), 'utf8')).client_email ?? null;
        } catch {
          missing.push(key);
        }
      }
      return { type, id, name, ok: !missing.length, missing, email, team: team ?? null };
    });
  }

  add(raw) {
    const type = raw?.type;
    if (!TYPES[type]) throw new DefinitionError("That kind of account doesn't exist");
    const name = required(raw.name, 'Name', /^.{1,40}$/);
    const accounts = this.all();
    if (accounts.some((a) => a.type === type && a.name.toLowerCase() === name.toLowerCase())) throw new DefinitionError(`You already have a ${TYPES[type]} account called “${name}”`);
    const base = name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);
    const taken = accounts.filter((a) => a.type === type).map((a) => a.id);
    let id = ID.test(base) ? base : type;
    for (let n = 2; taken.includes(id); n++) id = `${base || type}-${n}`;
    const account = { type, id, name };
    if (type === 'google') {
      account.key = keyFile(raw.key, 'JSON key', (text) => JSON.parse(text).type === 'service_account', "that file isn't the key of a service account");
    } else {
      account.team = required(raw.team, 'Team ID', /^[A-Z0-9]{10}$/, 'AB12CD34EF');
      account.keyId = required(raw.keyId, 'Key ID', /^[A-Z0-9]{8,14}$/, '2X9R4HXF34');
      account.issuerId = required(raw.issuerId, 'Issuer ID', /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i, '57246542-96fe-1a63-e053-0824d011072a');
      account.key = keyFile(raw.key, '.p8 key', (text) => /^-----BEGIN PRIVATE KEY-----/.test(text.trim()), "that file isn't a .p8 key from Apple");
    }
    writeFile(this.file, `${JSON.stringify({ accounts: [...accounts, account] }, null, 2)}\n`);
    return account;
  }

  remove(type, id) {
    const accounts = this.all();
    const rest = accounts.filter((a) => a.type !== type || a.id !== id);
    if (rest.length === accounts.length) throw new DefinitionError('That account is gone');
    writeFile(this.file, `${JSON.stringify({ accounts: rest }, null, 2)}\n`);
  }
}
