// The API of Google Play, asked as the service account of an app. Its key is read here and goes nowhere: what travels is
// a pass that Google gives for it, and that lasts ten minutes.

import { createSign } from 'node:crypto';
import fs from 'node:fs';

import { ask, base64 } from './web.mjs';

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const PASSES = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';

async function passFor(file) {
  const { client_email: email, private_key: key } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const claim = `${base64({ alg: 'RS256', typ: 'JWT' })}.${base64({ iss: email, scope: SCOPE, aud: PASSES, iat: now, exp: now + 600 })}`;
  const assertion = `${claim}.${createSign('RSA-SHA256').update(claim).sign(key, 'base64url')}`;
  return (await ask(PASSES, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) })).access_token;
}

/** The last draft of each app that was asked for. */
const drafts = new Map();

/**
 * Opens a draft of an app (an «edit»), hands it to `work`, and throws it away: nothing done in it reaches the store.
 * Google allows one open draft per account and app, and opening another one closes the one before. Two that ask here wait
 * for each other, but don't call it while something of that app is being published.
 *
 *   await withDraft('com.example.app', '/…/key.json', async ({ get }) => (await get('tracks')).tracks)
 *
 * `get(path, params)` asks for something of the draft, like `tracks`, `listings` or `listings/es-419/phoneScreenshots`, and
 * `see(path)` for something of the app as it is, which needs none: `tracks/production/releases`.
 */
export function withDraft(id, keyFile, work) {
  const turn = (drafts.get(id) ?? Promise.resolve()).catch(() => {}).then(() => openDraft(id, keyFile, work));
  drafts.set(id, turn);
  return turn;
}

async function openDraft(id, keyFile, work) {
  const headers = { Authorization: `Bearer ${await passFor(keyFile)}` };
  const edits = `${API}/${encodeURIComponent(id)}/edits`;
  const { id: draft } = await ask(edits, { method: 'POST', headers });
  const get = (path, params = {}) => ask(`${edits}/${draft}/${path}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`, { headers });
  const see = (path) => ask(`${API}/${encodeURIComponent(id)}/${path}`, { headers });
  try {
    return await work({ get, see });
  } finally {
    await ask(`${edits}/${draft}`, { method: 'DELETE', headers }).catch(() => {});
  }
}
