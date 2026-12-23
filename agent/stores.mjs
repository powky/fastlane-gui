// What people have now, asked to each store: the version, its build number and what its notes said. Nothing changes
// there. Google Play needs the service account of the app, and opens a draft that is thrown away. The App Store says it
// to anybody.

import { createSign } from 'node:crypto';
import fs from 'node:fs';

const GOOGLE = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const PATIENCE = 12_000;
/** The first country is the one of this Mac: an app can be for sale only there. */
const COUNTRIES = ['us'];

const base64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

async function ask(url, options = {}) {
  const answer = await fetch(url, { ...options, signal: AbortSignal.timeout(PATIENCE) });
  if (answer.status === 204) return null;
  const body = await answer.json().catch(() => null);
  if (!answer.ok) throw new Error(body?.error?.message ?? body?.error_description ?? `it answered ${answer.status}`);
  return body;
}

/** A pass of one hour for the service account whose key is in `file`. The key itself doesn't go anywhere. */
async function googlePass(file) {
  const { client_email: email, private_key: key } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const claim = `${base64({ alg: 'RS256', typ: 'JWT' })}.${base64({ iss: email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 600 })}`;
  const assertion = `${claim}.${createSign('RSA-SHA256').update(claim).sign(key, 'base64url')}`;
  return (await ask('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) })).access_token;
}

/** What is in the production track: { version, build, notes, language }, or null when there is nothing yet. */
export async function onGooglePlay(id, keyFile) {
  const headers = { Authorization: `Bearer ${await googlePass(keyFile)}` };
  const edits = `${GOOGLE}/${encodeURIComponent(id)}/edits`;
  const edit = await ask(edits, { method: 'POST', headers });
  try {
    const { releases = [] } = await ask(`${edits}/${edit.id}/tracks/production`, { headers });
    // One that is only reaching some people is still not what most of them have.
    const live = releases.filter((release) => release.status === 'completed' && release.versionCodes?.length).at(-1);
    if (!live) return null;
    const note = live.releaseNotes?.[0];
    return { version: /\d+(?:\.\d+)+/.exec(live.name ?? '')?.[0] ?? null, build: Math.max(...live.versionCodes.map(Number)), notes: note?.text ?? null, language: note?.language ?? null, at: null };
  } finally {
    await ask(`${edits}/${edit.id}`, { method: 'DELETE', headers }).catch(() => {});
  }
}

/** What the App Store shows to anybody: { version, notes, at }, or null when it isn't there. */
export async function onAppStore(id, countries = COUNTRIES) {
  for (const country of new Set(countries)) {
    const { results } = await ask(`https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(id)}&country=${encodeURIComponent(country)}`);
    const [found] = results ?? [];
    if (found?.version) return { version: String(found.version), build: null, notes: found.releaseNotes ?? null, language: null, at: Date.parse(found.currentVersionReleaseDate) || null };
  }
  return null;
}
