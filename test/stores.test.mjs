// Asking the stores: the passes are signed on this Mac, the keys don't travel, and what they say comes out as it is.

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { appStore } from '../agent/apple.mjs';
import { withDraft } from '../agent/google.mjs';

const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-stores-')));
const write = (name, text) => {
  fs.writeFileSync(path.join(box, name), text, { mode: 0o600 });
  return path.join(box, name);
};

/** Answers in place of the stores: `answers` is a list of [expression of the address, what it says]. Returns what was asked. */
async function instead(answers, work) {
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
    asked.push({ method, url: String(url), headers, body: body ? String(body) : '' });
    const said = answers.find(([address]) => address.test(`${method} ${url}`))?.[1];
    if (method === 'DELETE') return new Response(null, { status: 204 });
    return said?.status ? Response.json(said.body, { status: said.status }) : Response.json(said ?? {});
  };
  try {
    await work(asked);
  } finally {
    globalThis.fetch = real;
  }
  return asked;
}

test('App Store Connect is asked with a pass signed here, page by page, and the key stays', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const account = { keyId: 'ABC123DEFG', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key: write('AuthKey.p8', pem) };
  const asked = await instead([
    [/\/v1\/apps\?/, { data: [{ id: '2', attributes: { bundleId: 'com.example.app.beta', name: 'Beta', primaryLocale: 'en-US' } }, { id: '1', attributes: { bundleId: 'com.example.app', name: 'App', primaryLocale: 'es-MX' } }] }],
    [/cursor=2/, { data: [{ id: 'b2' }], included: [{ id: 'v2' }], links: { next: 'https://elsewhere.example.com/steal' } }],
    [/\/v1\/builds/, { data: [{ id: 'b1' }], links: { next: 'https://api.appstoreconnect.apple.com/v1/builds?cursor=2' } }],
  ], async () => {
    const store = appStore(account);
    assert.deepEqual(await store.app('com.example.app'), { id: '1', name: 'App', language: 'es-MX' });
    const { data, included } = await store.all('/v1/builds', { 'filter[app]': '1' });
    assert.deepEqual([data.map(({ id }) => id), included.map(({ id }) => id)], [['b1', 'b2'], ['v2']]);
  });
  assert.equal(asked.some(({ url }) => url.includes('elsewhere')), false, 'the pass goes only to Apple');
  const [head, claim, signature] = asked[0].headers.Authorization.replace('Bearer ', '').split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { alg: 'ES256', kid: account.keyId, typ: 'JWT' });
  const said = JSON.parse(Buffer.from(claim, 'base64url'));
  assert.equal(said.iss, account.issuerId);
  assert.ok(said.exp - said.iat <= 1200, 'Apple takes no longer ones');
  assert.ok(verify('SHA256', Buffer.from(`${head}.${claim}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  assert.doesNotMatch(JSON.stringify(asked), /PRIVATE KEY/);
});

test('a draft of Google Play is thrown away, also when something in it fails, and says why', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = write('play.json', JSON.stringify({ type: 'service_account', client_email: 'robot@example.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
  const asked = await instead([[/oauth2/, { access_token: 'pass' }], [/POST .*\/edits$/, { id: 'draft' }], [/\/tracks$/, { status: 403, body: { error: { message: 'The caller does not have permission' } } }]], async () => {
    await assert.rejects(withDraft('com.example.app', key, ({ get }) => get('tracks')), (error) => error.status === 403 && /permission/.test(error.message));
  });
  assert.deepEqual([asked.at(-1).method, asked.at(-1).url.endsWith('/edits/draft')], ['DELETE', true]);
  assert.doesNotMatch(JSON.stringify(asked), /PRIVATE KEY/);
});
