// The API of App Store Connect, asked with the key of an account. The key is read here and goes nowhere: with it a pass
// is signed that lasts ten minutes. It only reads: what changes something in the store goes through a lane, as a job.

import { createSign } from 'node:crypto';
import fs from 'node:fs';

import { ask, base64 } from './web.mjs';

const API = 'https://api.appstoreconnect.apple.com';
/** Pages of a long list. Nothing that is asked here has so many. */
const MOST_PAGES = 5;

function passFor({ keyId, issuerId, key }) {
  const now = Math.floor(Date.now() / 1000);
  const claim = `${base64({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${base64({ iss: issuerId, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' })}`;
  return `${claim}.${createSign('SHA256').update(claim).sign({ key: fs.readFileSync(key, 'utf8'), dsaEncoding: 'ieee-p1363' }, 'base64url')}`;
}

/**
 * What the account can see. `account` is { keyId, issuerId, key }, with the key as a path that is already whole.
 *
 *   const store = appStore(account);
 *   const { data } = await store.get('/v1/apps', { 'filter[bundleId]': 'com.example.app' });
 *   const { data, included } = await store.all('/v1/builds', { 'filter[app]': id, include: 'preReleaseVersion' });
 *
 * `all` follows the pages of a list and puts them together.
 */
export function appStore(account) {
  const headers = { Authorization: `Bearer ${passFor(account)}` };
  const get = (path, params = {}) => ask(`${API}${path}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`, { headers });
  async function all(path, params = {}) {
    let page = await get(path, params);
    const [data, included] = [[...page.data], [...(page.included ?? [])]];
    for (let n = 1; n < MOST_PAGES && page.links?.next?.startsWith(`${API}/`); n++) {
      page = await ask(page.links.next, { headers });
      data.push(...page.data);
      included.push(...(page.included ?? []));
    }
    return { data, included };
  }
  return {
    get,
    all,
    /** The app with that bundle ID: { id, name, language }, or null when the account has none. */
    async app(bundleId) {
      const { data } = await get('/v1/apps', { 'filter[bundleId]': bundleId, 'fields[apps]': 'name,bundleId,primaryLocale' });
      // The filter takes what starts like it: com.example.app also finds com.example.app.beta.
      const found = data.find((one) => one.attributes.bundleId === bundleId);
      return found ? { id: found.id, name: found.attributes.name, language: found.attributes.primaryLocale } : null;
    },
  };
}
