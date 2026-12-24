// The page of an app in each store: what each one takes, how it is read, and how a change goes from the page to the folders
// that fastlane reads. A real panel and a real agent, with stand-ins for the stores and for fastlane.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { Agent } from '../agent/main.mjs';
import { Listings, readAppStore, readGooglePlay, staying } from '../agent/listing.mjs';
import { createPanel } from '../server/panel.mjs';
import { withoutAlpha } from '../server/picture.mjs';
import { sha256 } from '../server/store.mjs';
import { approvalOf, sentenceOf } from '../shared/going.mjs';
import { written } from '../shared/i18n.mjs';
import { changesOf, kindFor, languagesOf, languagesSaid, linesOf, LISTING, openOf, pictureIn, pictureProblems, picturesSaid, problemsIn, textProblems, tidy, troubleWith } from '../shared/listing.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { jpeg, png } from './pictures.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-listing-')));
const base = path.join(box, 'mac');
const print = (kind, bytes) => createHash(kind).update(bytes).digest('hex');
const write = (file, text, mode = 0o600) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' || Buffer.isBuffer(text) ? text : JSON.stringify(text), { mode });
  return file;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 20_000) {
  for (const ends = Date.now() + ms; Date.now() < ends; await wait(40)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`time ran out waiting for: ${what}`);
}

// ── the stores, in memory ────────────────────────────────────────────────────────────────────────────────────────────

const shot = (n, size = [1290, 2796], more = {}) => png(...size, { background: ['#e8f0e4', '#e3edfb', '#faeed8', '#fbe8e6', '#dff2e7'][n % 5], shapes: [{ x: 40, y: 60 + n * 20, w: 200, h: 120, r: 30, color: '#13703b' }], ...more });
/** What each store has, and the files of its pictures by their key. */
const google = { language: 'en-US', languages: {}, closed: false };
const apple = { language: 'en-US', versions: [], infos: [] };
const pictures = new Map();
const asked = [];
const keep = (bytes, kind) => {
  const key = print(kind, bytes);
  pictures.set(key, bytes);
  return key;
};

const real = globalThis.fetch;
/** What a store answers to an address, as its documentation says it. */
function storeSays(method, url) {
  const { hostname, pathname, searchParams } = new URL(url);
  if (hostname === 'oauth2.googleapis.com') return { access_token: 'pass' };
  if (/googleusercontent\.com$|mzstatic\.com$/.test(hostname)) return pictures.get(/([0-9a-f]{64}|[0-9a-f]{32})/.exec(pathname)?.[1]) ?? null;
  if (hostname === 'androidpublisher.googleapis.com') {
    if (google.closed) return new Response(JSON.stringify({ error: { message: 'The caller does not have permission' } }), { status: 403 });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    const [, rest] = /\/edits(?:\/draft\/?)?(.*)$/.exec(pathname);
    if (!rest) return { id: 'draft' };
    if (rest === 'details') return { defaultLanguage: google.language };
    if (rest === 'listings') return { listings: Object.entries(google.languages).map(([language, one]) => ({ language, title: one.title, shortDescription: one.short, fullDescription: one.full })) };
    const [, language, kind] = rest.split('/');
    const list = google.languages[language].pictures?.[kind] ?? [];
    return list.length ? { images: list.map((key, i) => ({ id: String(i), sha256: key, url: `https://play-lh.googleusercontent.com/${key}` })) } : {};
  }
  const id = pathname.split('/')[3];
  const list = (data, included = []) => ({ data, included });
  if (pathname === '/v1/apps') return list([{ id: '1', attributes: { bundleId: 'com.example.trail', name: 'Trail', primaryLocale: apple.language } }]);
  if (pathname.endsWith('/appStoreVersions')) return list(apple.versions.map((one) => ({ id: one.id, attributes: { versionString: one.name, appVersionState: one.state, createdDate: one.at } })));
  if (pathname.endsWith('/appInfos')) return list(apple.infos.map((one) => ({ id: one.id, attributes: { state: one.state } })));
  if (pathname.endsWith('/appInfoLocalizations')) return list(apple.infos.find((one) => one.id === id).names.map((attributes) => ({ id: `n-${attributes.locale}`, attributes })));
  if (pathname.endsWith('/appStoreVersionLocalizations')) return list(apple.versions.find((one) => one.id === id).texts.map((attributes) => ({ id: `${id}-${attributes.locale}`, attributes })));
  if (pathname.endsWith('/appScreenshotSets')) {
    const [version, ...locale] = id.split('-');
    const kinds = Object.entries(apple.versions.find((one) => one.id === version).pictures?.[locale.join('-')] ?? {});
    assert.equal(searchParams.get('include'), 'appScreenshots');
    return list(
      kinds.map(([kind, keys]) => ({ id: kind, attributes: { screenshotDisplayType: kind }, relationships: { appScreenshots: { data: keys.map((key, i) => ({ type: 'appScreenshots', id: `${kind}-${i}` })) } } })),
      kinds.flatMap(([kind, keys]) => keys.map((key, i) => ({ type: 'appScreenshots', id: `${kind}-${i}`, attributes: { fileName: `${i}.png`, sourceFileChecksum: key, imageAsset: { templateUrl: `https://is1-ssl.mzstatic.com/${key}/{w}x{h}bb.{f}`, width: 1290, height: 2796 } } }))),
    );
  }
  throw new Error(`nobody answers ${method} ${url}`);
}

const STORES = /googleapis\.com|googleusercontent\.com|mzstatic\.com|appstoreconnect\.apple\.com/;
globalThis.fetch = async (url, options = {}) => {
  if (!STORES.test(new URL(url).hostname)) return real(url, options);
  asked.push(`${options.method ?? 'GET'} ${url}`);
  const said = storeSays(options.method ?? 'GET', String(url));
  if (said instanceof Response) return said;
  return Buffer.isBuffer(said) ? new Response(said) : said ? Response.json(said) : new Response(null, { status: 404 });
};

function fill() {
  const [one, two, three] = [0, 1, 2].map((n) => keep(shot(n), 'sha256'));
  Object.assign(google, { closed: false, languages: {
    'en-US': { title: 'Trail', short: 'Maps for walking', full: 'Walk.\r\nFar.', pictures: { phoneScreenshots: [one, two, three], icon: [keep(png(512, 512), 'sha256')], featureGraphic: [keep(png(1024, 500), 'sha256')] } },
    'es-419': { title: 'Trail', short: 'Mapas para caminar', full: 'Camina.' },
  } });
  const [a, b] = [0, 1].map((n) => keep(shot(n), 'md5'));
  const texts = (locale) => ({ locale, description: 'Walk.', keywords: 'map,walk', promotionalText: null, supportUrl: 'https://example.com', marketingUrl: null });
  Object.assign(apple, {
    versions: [
      { id: 'v1', name: '2.3.0', state: 'READY_FOR_DISTRIBUTION', at: '2026-10-01', texts: [texts('en-US')], pictures: {} },
      { id: 'v2', name: '2.4.0', state: 'PREPARE_FOR_SUBMISSION', at: '2026-12-01', texts: [texts('en-US'), texts('es-MX')], pictures: { 'en-US': { APP_IPHONE_67: [a, b] } } },
    ],
    infos: [
      { id: 'i1', state: 'READY_FOR_DISTRIBUTION', names: [{ locale: 'en-US', name: 'Old name', subtitle: null, privacyPolicyUrl: null }] },
      { id: 'i2', state: 'PREPARE_FOR_SUBMISSION', names: ['en-US', 'es-MX'].map((locale) => ({ locale, name: 'Trail', subtitle: 'Maps', privacyPolicyUrl: 'https://example.com/privacy' })) },
    ],
  });
}

// ── the panel and the Mac ────────────────────────────────────────────────────────────────────────────────────────────

let panel, server, socket, port, agent, web, folder;
/** What the command asks for and doesn't get. */
let cut = null;
async function call(method, route, { token = web, json, body } = {}) {
  const answer = await real(`http://127.0.0.1:${port}${route}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : body, duplex: 'half' });
  const type = answer.headers.get('content-type') ?? '';
  return { status: answer.status, body: type.includes('json') ? await answer.json() : Buffer.from(await answer.arrayBuffer()) };
}
const LISTINGS = '/api/apps/trail/listing';
const good = ({ status, body }) => {
  assert.equal(status, 200, body.error);
  return body;
};
const read = async (platform) => good(await call('POST', `${LISTINGS}/read`, { json: { platform } })).stores[platform];
const put = (platform, ...changes) => call('PUT', `${LISTINGS}/${platform}`, { json: { changes } });
const bring = (platform, body, kind) => call('POST', `${LISTINGS}/${platform}/pictures${kind ? `?kind=${kind}` : ''}`, { body });
const discard = (platform) => call('DELETE', `${LISTINGS}/${platform}`);
const ask = (action, more = {}, token = web) => call('POST', '/api/runs', { token, json: { app: 'trail', action, inputs: {}, ...more } });
const ended = (id) => until(async () => {
  const { run } = (await call('GET', `/api/runs/${id}`)).body;
  return !['waiting', 'queued', 'running'].includes(run.status) && run;
}, `${id} to end`);
const taken = (...parts) => path.join(box, 'taken', ...parts);

before(async () => {
  fill();
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  // It leaves aside the folder that it was given, and takes its time when somebody asks for it.
  write(path.join(box, 'tools/fastlane'), `#!/usr/bin/env node
const fs = require('node:fs');
const [platform, lane, settings] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(settings.slice(9), 'utf8'));
fs.rmSync(${JSON.stringify(path.join(box, 'taken'))}, { recursive: true, force: true });
fs.cpSync(s.listing, ${JSON.stringify(path.join(box, 'taken'))}, { recursive: true });
fs.writeFileSync(${JSON.stringify(path.join(box, 'lane.txt'))}, platform + ' ' + lane);
console.log('── Looking at the store');
if (fs.existsSync(${JSON.stringify(path.join(box, 'fails'))})) { console.error('[!] The store said no'); process.exit(1); }
`, 0o755);
  folder = path.join(box, 'dev/trail');
  write(path.join(folder, 'package.json'), { name: 'trail', dependencies: { expo: '58' } });
  write(path.join(folder, 'app.json'), { expo: { name: 'Trail', version: '2.3.0' } });
  write(path.join(base, 'accounts.json'), { accounts: [
    { type: 'google', id: 'main', name: 'Play', key: write(path.join(box, 'keys/play.json'), { type: 'service_account', client_email: 'robot@example.com', private_key: rsa }) },
    { type: 'apple', id: 'main', name: 'Apple', team: 'AB12CD34EF', keyId: 'ABC123DEFG', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key: write(path.join(box, 'keys/AuthKey.p8'), ec) },
  ] });
  const app = (id, more) => write(path.join(base, `apps/${id}.json`), { id, name: id, folder, packages: { android: 'com.example.trail', ios: 'com.example.trail' }, ...more });
  app('trail', { setup: { kind: 'expo', google: 'main', apple: 'main' }, actions: [{ id: 'google-play-listing', recipe: 'google-play-listing' }, { id: 'app-store-listing', recipe: 'app-store-listing' }] });
  app('alone', { setup: { kind: 'expo', google: 'gone', apple: 'gone' }, actions: [{ id: 'x', label: 'X', group: 'checks', command: ['true'] }] });
  app('own', { actions: [{ id: 'x', label: 'X', group: 'checks', command: ['true'] }] });

  write(path.join(base, 'config.json'), { token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] });
  panel = createPanel({ data: path.join(box, 'server'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
  panel.store.setToken('mac', sha256(TOKEN));
  server = http.createServer(panel.handle);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  // The command goes through a file, as in a real installation.
  socket = http.createServer((req, res) => (cut?.test(req.url) ? res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":"Something failed in the panel"}') : panel.handle(req, res))).on('connection', (connection) => (connection.fromSocket = true));
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
  agent = new Agent({ config: { url: `http://127.0.0.1:${port}`, token: TOKEN, tunnel: false, language: 'en', projects: [path.join(box, 'dev')] }, base, env: { ...process.env, PATH: `${path.join(box, 'tools')}:${process.env.PATH}` }, log: () => {} });
  await agent.start();
  await until(() => agent.connected, 'the agent');
  web = (await call('POST', '/api/enter', { json: { code: (await call('POST', '/mac/code', { token: TOKEN })).body.code } })).body.token;
});

after(async () => {
  globalThis.fetch = real;
  await agent.stop();
  panel.close();
  for (const one of [server, socket]) {
    one.closeAllConnections();
    one.close();
  }
  fs.rmSync(box, { recursive: true, force: true });
});

// ── what each store takes ────────────────────────────────────────────────────────────────────────────────────────────

const says = (problems) => problems.map(({ stops, text }) => `${stops ? 'stops' : 'warns'}: ${text}`).join('\n');

test('a text is measured as its store does, and only what it would turn down stops it', () => {
  assert.equal(textProblems('android', 'title', 'a'.repeat(30)).length, 0);
  assert.match(says(textProblems('android', 'title', 'a'.repeat(31))), /^stops: Google Play takes up to 30 characters$/);
  assert.match(says(textProblems('android', 'short_description', '   ')), /^stops: .*empty/);
  assert.match(says(textProblems('ios', 'name', 'T')), /^stops: .*at least 2/);
  assert.equal(textProblems('ios', 'marketing_url', '').length, 0, 'what can be empty, can');
  assert.match(says(textProblems('ios', 'privacy_url', '')), /^warns: /);
  for (const text of ['example.com', 'http://localhost:3000', 'https://example.com/a b', 'mailto:me@example.com', 'https://me:pass@example.com']) assert.match(says(textProblems('ios', 'support_url', text)), /^stops: .*whole address/, text);
  assert.equal(textProblems('ios', 'support_url', 'https://example.com/ayuda?x=1').length, 0);
  assert.equal(tidy(LISTING.ios.texts.name, ' Trail\r\nmaps\t2 '), 'Trail maps 2');
  assert.equal(tidy(LISTING.ios.texts.description, ' One\r\n\r\ntwo \u0007'), 'One\n\ntwo');
});

test('what usually gets a page turned down is said, with the word that does it', () => {
  const warned = (platform, field, text, expected) => assert.match(says(textProblems(platform, field, text)), expected, text);
  warned('ios', 'description', 'Also on Android', /^warns: “Android”/);
  warned('ios', 'promotional_text', 'Now for 4,99 €', /^warns: “4,99 €”/);
  warned('ios', 'description', 'This beta is great', /^warns: “beta”/);
  warned('ios', 'description', 'Próximamente en más países', /^warns: “Próximamente”/);
  warned('ios', 'subtitle', 'Mapas gratis', /^warns: “gratis”/);
  warned('android', 'full_description', 'Lorem ipsum dolor', /^warns: “Lorem ipsum”/);
  warned('ios', 'description', 'TODO write this', /^warns: “TODO”/);
  warned('android', 'title', 'Trail 🚀', /emojis/);
  warned('android', 'title', 'TRAIL MAPS', /capitals/);
  warned('android', 'short_description', 'The best maps', /“best”/);
  for (const [platform, field, text] of [['ios', 'description', 'Free your weekend: 24 routes, 3 days'], ['ios', 'description', 'The alphabet of the forest'], ['android', 'title', 'Trail GPS'], ['android', 'full_description', 'The best maps, for free!!'], ['ios', 'description', 'Todo: rutas, mapas'], ['ios', 'description', 'De todo un poco']]) assert.deepEqual(textProblems(platform, field, text), [], text);
  const keywords = (text) => says(textProblems('ios', 'keywords', text, { name: 'Trail', subtitle: 'Mapas' }));
  assert.match(keywords('hiking, gps ,walk'), /^warns: There are 2 spaces next to the commas/);
  assert.match(keywords('hiking,Hiking'), /“Hiking” is there twice/);
  assert.match(keywords('hiking,mapas'), /“mapas” is already in the name or in the subtitle/);
  assert.match(keywords('hiking trails mountains routes'), /separated by commas/);
  assert.match(keywords('go,hiking'), /“go” is too short/);
  assert.equal(keywords('hiking,登山,national park'), '');
});

test('what the App Store turns down in any text is said before anything goes out', () => {
  // «Description can’t contain the following character(s): 🥾» stops it half way: the languages before that one are already there.
  for (const field of ['description', 'promotional_text']) assert.match(says(textProblems('ios', field, 'Walk far 🥾')), /emoji/i, field);
  const stops = (text) => textProblems('ios', 'description', text).filter((one) => one.stops).map((one) => one.text);
  assert.deepEqual(stops('Walk 🥾 and 🥾 rest 🏕️'), ["The App Store doesn't take emojis: 🥾 🏕"]);
  // A flag, a number in its box, and a sign that only what goes after it makes an emoji.
  for (const text of ['🇩🇴', 'Step 1️⃣', 'Trail ©️']) assert.equal(stops(text).length, 1, text);
  // Some signs go well and others don't, and nobody knows which: that is said, and it isn't stopped.
  for (const sign of ['→', '★', '✕', '⌥', 'ʻ']) assert.match(says(textProblems('ios', 'description', `Map ${sign} walk`)), new RegExp(`^warns: “${sign}”: the App Store turns down some signs`));
  for (const text of ['• Maps — «far», 100% yours™ ©2026', 'Senderos: ¿cuál? ¡Todos!', '登山の地図', 'خرائط']) assert.deepEqual(textProblems('ios', 'description', text), [], text);
  assert.deepEqual(textProblems('android', 'full_description', 'Walk far 🥾 → home'), [], 'Google takes them');
  // The same with an accent that came apart from its letter: https://github.com/fastlane/fastlane/pull/30904
  assert.equal(tidy(LISTING.ios.texts.description, 'Cami\u0301na'), 'Cam\u00edna');
});

test('a text that is too long is only too long, and nobody waits for it', () => {
  // Apart: if it didn't end, nothing else here could.
  const look = `import { textProblems } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'shared/listing.mjs')).href)}; console.log(textProblems('android', 'title', process.argv[1]).map((one) => one.text).join());`;
  const { stdout, signal } = spawnSync(process.execPath, ['--input-type=module', '-e', look, `${'A'.repeat(7999)}a`], { encoding: 'utf8', timeout: 10_000 });
  assert.deepEqual([signal, /^Google Play takes up to 30 characters/.test(stdout)], [null, true], stdout);
  assert.match(says(textProblems('android', 'title', 'TRAIL MAPS')), /in capitals/);
});

test('a picture is known by what it has inside, and goes to the device of its size', () => {
  assert.deepEqual(pictureIn(shot(0)), { type: 'png', width: 1290, height: 2796, alpha: false });
  assert.deepEqual(pictureIn(png(600, 900, { alpha: true })).alpha, true);
  assert.deepEqual(pictureIn(jpeg(1080, 1920)), { type: 'jpeg', width: 1080, height: 1920, alpha: false });
  for (const bytes of [Buffer.from(''), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from('GIF89a' + 'x'.repeat(60)), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(80, 0xff)]), Buffer.concat([shot(0).subarray(0, 8), Buffer.alloc(80)])]) assert.equal(pictureIn(bytes), null);
  assert.deepEqual([kindFor({ width: 1206, height: 2622 }), kindFor({ width: 2796, height: 1290 }), kindFor({ width: 2048, height: 2732 }), kindFor({ width: 1000, height: 2000 })], ['APP_IPHONE_61', 'APP_IPHONE_67', 'APP_IPAD_PRO_3GEN_129', null]);
  const problem = (platform, kind, picture) => says(pictureProblems(platform, kind, { type: 'png', size: 9000, alpha: false, ...picture }));
  assert.equal(problem('ios', 'APP_IPHONE_67', { width: 2796, height: 1290 }), '', 'lying down is fine too');
  assert.match(problem('ios', 'APP_IPHONE_61', { width: 1290, height: 2796 }), /^stops: It is of another device, iPhone 6\.9″\./);
  assert.match(problem('ios', 'APP_IPHONE_67', { width: 1290, height: 2796, alpha: true }), /^stops: It has transparency/);
  assert.match(problem('android', 'phoneScreenshots', { width: 300, height: 600 }), /^stops: Each side/);
  assert.match(problem('android', 'phoneScreenshots', { width: 1000, height: 2400 }), /^stops: The long side can be up to 2\.3 times/);
  assert.match(problem('android', 'phoneScreenshots', { width: 1080, height: 2340, size: 9 * 1024 * 1024 }), /^stops: It weighs too much: Google Play takes up to 8MB$/);
  assert.match(problem('android', 'featureGraphic', { width: 500, height: 1024 }), /^stops: It has to be 1024×500, and it is 500×1024px$/);
  assert.match(problem('android', 'icon', { width: 512, height: 512, type: 'jpeg' }), /^stops: Google Play asks for a PNG/);
  assert.equal(problem('android', 'icon', { width: 512, height: 512, alpha: true }), '');
});

test('a listing can be in every language that Google Play has', () => {
  // https://support.google.com/googleplay/android-developer/answer/9844778
  assert.deepEqual(['sq', 'gu', 'kk', 'fa-AE', 'fa-AF', 'fa-IR', 'pa', 'ur'].filter((code) => !LISTING.android.languages.includes(code)), []);
});

test('the iPhone Duo is a device of the App Store too', () => {
  // «Starting in April 2027, screenshots will be required for any app using the iOS 27.1 SDK or later»:
  // https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications
  for (const [width, height] of [[1398, 2034], [2034, 1398], [2007, 2853], [2853, 2007]]) assert.equal(kindFor({ width, height }), 'APP_IPHONE_DUO', `${width}×${height}`);
});

test('taking out the transparency leaves the same picture', async () => {
  const [see, solid] = [shot(1, [120, 200], { alpha: true }), shot(1, [120, 200])];
  const flat = await withoutAlpha(see);
  assert.deepEqual(pictureIn(flat), { type: 'png', width: 120, height: 200, alpha: false });
  // The one without room for it, drawn from the start like that, has the same dots.
  assert.ok(flat.equals(await withoutAlpha(flat)) || pictureIn(await withoutAlpha(flat)).alpha === false);
  assert.ok(Math.abs(flat.length - solid.length) < 400);
});

const STORE = { language: 'en-US', version: { name: '2.4.0', open: 'all' }, languages: { 'en-US': { texts: { name: 'Trail', description: 'Walk.', keywords: 'map', support_url: 'https://example.com' }, pictures: { APP_IPHONE_67: [{ key: 'a' }, { key: 'b' }] } } } };
const change = (value, base) => ({ value, base });

test('only what is different is a change, and it says when the store changed meanwhile', () => {
  const draft = { 'en-US': { name: change('Trail', 'Old'), description: change('Run.', 'Walk.'), APP_IPHONE_67: change(['b', 'a'], ['a']) }, 'es-MX': { name: change('Sendero', null) } };
  const changes = changesOf('ios', STORE, draft);
  assert.deepEqual(changes.map(({ language, field, stale, added }) => [language, field, stale, added]), [['en-US', 'description', false, false], ['en-US', 'APP_IPHONE_67', true, false], ['es-MX', 'name', false, true]]);
  assert.deepEqual(languagesOf(STORE, draft), ['en-US', 'es-MX']);
  const problems = problemsIn('ios', STORE, draft);
  assert.ok(problems.some((one) => one.field === 'APP_IPHONE_67' && one.stops && /changed in the store/.test(one.text)));
  for (const field of ['description', 'keywords', 'support_url']) assert.ok(problems.some((one) => one.language === 'es-MX' && one.field === field && one.stops), `a new language needs its ${field}`);
});

test('in the App Store almost everything waits for a version that can be edited', () => {
  assert.deepEqual(['PREPARE_FOR_SUBMISSION', 'REJECTED', 'WAITING_FOR_REVIEW', 'READY_FOR_DISTRIBUTION', 'IN_REVIEW', 'PENDING_DEVELOPER_RELEASE', 'SOMETHING_NEW'].map(openOf), ['all', 'all', 'texts', 'always', 'none', 'none', 'none']);
  const draft = { 'en-US': { description: change('Run.', 'Walk.'), promotional_text: change('New!', undefined), APP_IPHONE_67: change(['a'], ['a', 'b']) }, 'es-MX': { promotional_text: change('¡Nuevo!', null) } };
  const waits = (open) => changesOf('ios', { ...STORE, version: { name: '2.3.0', open } }, draft).filter((one) => one.waits).map(({ language, field }) => `${language} ${field}`);
  assert.deepEqual(waits('all'), []);
  assert.deepEqual(waits('texts'), ['en-US APP_IPHONE_67']);
  assert.deepEqual(waits('always'), ['en-US description', 'en-US APP_IPHONE_67', 'es-MX promotional_text'], 'and a new language waits too');
  assert.equal(waits('none').length, 4);
});

test('the question says when people get it, which in the App Store depends on its version', () => {
  const say = (id, open) => written(sentenceOf({ listing: { ios: { open } } }, { ...RECIPES[id], recipe: id }, {}));
  assert.match(say('google-play-listing'), /Google Play listing go out for everyone/);
  assert.match(say('app-store-listing', 'always'), /promotional text goes out on the App Store for everyone/);
  for (const open of ['all', 'texts', null]) assert.match(say('app-store-listing', open), /saved in the version that isn't out yet/);
});

test('and that Google reviews it first, which can take longer than a few hours', () => {
  // «All app changes need to be processed before they can be published. Processing can take a few hours or up to seven days»:
  // https://support.google.com/googleplay/android-developer/answer/9859654
  assert.match(written(sentenceOf({}, { ...RECIPES['google-play-listing'], recipe: 'google-play-listing' }, {})), /review/i);
});

test('a language that starts with a copy says what nobody has translated yet', () => {
  const copy = { name: change('Trail', null), description: change('Walk.', null), keywords: change('mapa', null), support_url: change('https://example.com', null) };
  const warned = (language, more) => problemsIn('ios', STORE, { [language]: { ...copy, ...more } }).map(({ field, text }) => `${field}: ${text}`);
  assert.deepEqual(warned('es-MX', {}), ['description: It says the same as in English (United States)'], 'a name and an address can be the same');
  assert.deepEqual(warned('en-GB', {}), [], 'in the same language there is nothing to translate');
  assert.deepEqual(warned('es-MX', { description: change('Camina.', null) }), []);
});

test('what changes is said by its lines and by its pictures', () => {
  const drawn = (before, after) => linesOf(before, after).map(({ is, text }) => ({ out: '-', in: '+', same: ' ', more: '…' })[is] + text);
  assert.deepEqual(drawn('One\n\ntwo\nthree\nfour\nfive', 'One\n\ntwo!\nthree\nfour\nfive\nsix'), ['…', '-two', '+two!', ' three', '…', ' five', '+six']);
  assert.deepEqual([drawn('', 'New'), drawn('Old', ''), drawn('a\nb\nc', 'b')], [['+New'], ['-Old'], ['-a', ' b', '-c']]);
  const long = Array.from({ length: 900 }, (_, i) => `line ${i}`).join('\n');
  assert.equal(drawn(long, long.replaceAll('line', 'row')).length, 1800, 'a whole other text is not compared line by line');
  assert.equal(picturesSaid(['a', 'b', 'c'], ['c', 'a', 'x', 'y']), '2 pictures added, 1 picture removed, in another order');
  assert.equal(picturesSaid(['a', 'b'], ['x', 'a', 'b']), '1 picture added');
  assert.equal(languagesSaid(['en-US', 'en-GB', 'es-419']), 'English and Spanish');
  assert.equal(languagesSaid(['en-US', 'es-419', 'fr-FR', 'de-DE', 'it-IT', 'pt-BR']), 'English, Spanish, French, and 3 more languages');
});

// ── reading the stores ───────────────────────────────────────────────────────────────────────────────────────────────

test('Google Play is read whole, in a draft that is thrown away', async () => {
  asked.length = 0;
  const there = await readGooglePlay('com.example.trail', path.join(box, 'keys/play.json'));
  assert.equal(there.language, 'en-US');
  assert.deepEqual(there.languages['en-US'].texts, { title: 'Trail', short_description: 'Maps for walking', full_description: 'Walk.\r\nFar.' });
  assert.deepEqual(there.languages['en-US'].pictures.phoneScreenshots.map(({ key }) => key), google.languages['en-US'].pictures.phoneScreenshots);
  assert.deepEqual(there.languages['es-419'].pictures, {});
  assert.match(asked.at(-1), /^DELETE .*\/edits\/draft$/);
  assert.equal(asked.some((one) => /commit|PUT|PATCH/.test(one)), false);
});

test('the App Store is read from the version that can be edited, or from the one for sale', async () => {
  const account = { keyId: 'ABC123DEFG', issuerId: '57246542-96fe-1a63-e053-0824d011072a', key: path.join(box, 'keys/AuthKey.p8') };
  const next = await readAppStore('com.example.trail', account);
  assert.deepEqual(next.version, { name: '2.4.0', state: 'PREPARE_FOR_SUBMISSION', live: '2.3.0', named: true });
  assert.deepEqual(next.languages['es-MX'].texts, { name: 'Trail', subtitle: 'Maps', promotional_text: '', description: 'Walk.', keywords: 'map,walk', support_url: 'https://example.com', marketing_url: '', privacy_url: 'https://example.com/privacy' });
  assert.deepEqual(next.languages['en-US'].pictures.APP_IPHONE_67.map(({ key, width }) => [key, width]), apple.versions[1].pictures['en-US'].APP_IPHONE_67.map((key) => [key, 1290]));
  // The one of the Mac is in review, and the name is one for both.
  apple.infos[1].state = 'IN_REVIEW';
  assert.equal((await readAppStore('com.example.trail', account)).version.named, false);
  apple.versions[1].state = 'IN_REVIEW';
  const live = await readAppStore('com.example.trail', account);
  assert.deepEqual([live.version.name, live.languages['en-US'].texts.name, Object.keys(live.languages)], ['2.3.0', 'Old name', ['en-US']]);
  fill();
});

// ── a change, from the page to fastlane ──────────────────────────────────────────────────────────────────────────────

test('nothing of this can be reached without a session, and the Mac has its own way', async () => {
  const id = '20260101000000-abcd';
  const user = [['GET', LISTINGS], ['POST', `${LISTINGS}/read`], ['PUT', `${LISTINGS}/android`], ['DELETE', `${LISTINGS}/android`], ['POST', `${LISTINGS}/android/pictures`], ['GET', `${LISTINGS}/android/pictures/abc`], ['GET', `/api/runs/${id}/listing`]];
  const mac = [['GET', `/agent/runs/${id}/listing`], ['GET', `/agent/runs/${id}/listing/abc`], ['PUT', '/agent/replies/0123456789abcdef']];
  for (const [method, route] of [...user, ...mac]) assert.equal((await call(method, route, { token: null })).status, 401, `${method} ${route}`);
  for (const [method, route] of mac) assert.equal((await call(method, route)).status, 403, `${method} ${route}`);
});

test('what is written is kept only while it is different from the store', async () => {
  assert.equal((await put('android', { language: 'en-US', field: 'title', value: 'x' })).status, 409, 'nobody has read it yet');
  const there = await read('android');
  assert.deepEqual([Object.keys(there.store.languages), there.account.name, there.action, there.draft], [['en-US', 'es-419'], 'Play', 'google-play-listing', {}]);
  assert.equal(JSON.stringify(there).includes('googleusercontent'), false, 'where the pictures are stays on the Mac');

  const { draft } = good(await put('android', { language: 'en-US', field: 'title', value: ' Trail:\nmaps ' }, { language: 'es-419', field: 'full_description', value: 'Camina.\r\nLejos.' }));
  assert.deepEqual([draft['en-US'].title.value, draft['en-US'].title.base, draft['es-419'].full_description.value], ['Trail: maps', 'Trail', 'Camina.\nLejos.']);
  const app = (await call('GET', '/api/state')).body.apps.find((one) => one.id === 'trail');
  assert.deepEqual([app.listing.android.changes, app.listing.android.languages, app.listing.ios.readAt], [2, ['en-US', 'es-419'], null]);

  assert.deepEqual(good(await put('android', { language: 'en-US', field: 'title', value: 'Trail' })).draft['en-US'], undefined, 'going back to what the store has is not a change');
  assert.deepEqual(good(await put('android', { language: 'es-419', field: 'full_description', value: null })).draft, {});

  for (const [json, status] of [[{ language: 'xx-YY', field: 'title', value: 'x' }, 400], [{ language: '../../x', field: 'title', value: 'x' }, 400], [{ language: 'en-US', field: 'name', value: 'x' }, 400], [{ language: 'en-US', field: '__proto__', value: 'x' }, 400], [{ language: 'en-US', field: 'title', value: 'x'.repeat(9000) }, 400], [{ language: 'en-US', field: 'title', value: ['x'] }, 400], [{ language: 'en-US', field: 'phoneScreenshots', value: ['0'.repeat(64)] }, 404]]) {
    assert.equal((await put('android', { language: 'en-US', field: 'title', value: 'Half' }, json)).status, status, JSON.stringify(json).slice(0, 80));
  }
  assert.deepEqual(good(await call('GET', LISTINGS)).stores.android.draft, {}, 'all of them go in, or none');
  assert.equal((await put('windows', {})).status, 404);
});

test('when somebody changes it in the store meanwhile, a person says which one stays', async () => {
  await read('android');
  good(await put('android', { language: 'en-US', field: 'title', value: 'Trail: maps' }, { language: 'en-US', field: 'short_description', value: 'Maps' }));
  Object.assign(google.languages['en-US'], { title: 'Trail GPS', short: 'Maps' });
  const now = await read('android');
  assert.deepEqual([Object.keys(now.draft['en-US']), now.draft['en-US'].title.base, now.store.languages['en-US'].texts.title], [['title'], 'Trail', 'Trail GPS'], 'what the store already says is no longer a change');
  const no = await ask('google-play-listing');
  assert.deepEqual([no.status, /changed in the store since/.test(no.body.error)], [409, true]);
  assert.equal(good(await put('android', { language: 'en-US', field: 'title', keep: true })).draft['en-US'].title.base, 'Trail GPS');
  assert.equal(good(await ask('google-play-listing', {}, TOKEN)).run.status, 'waiting', 'now it can go');
  await call('POST', `/api/runs/${(await call('GET', '/api/state')).body.active[0].id}/cancel`);
  await discard('android');
  fill();
  await read('android');
});

test('a picture is taken for what it has inside, with a name that the panel gives', async () => {
  await read('android');
  const no = async (platform, bytes, kind, status, text) => {
    const { status: got, body } = await bring(platform, bytes, kind);
    assert.deepEqual([got, text.test(body.error)], [status, true], `${kind}: ${got} ${body.error}`);
  };
  await no('android', Buffer.from('#!/bin/sh\necho hi\n'.repeat(9)), 'phoneScreenshots', 415, /PNG or a JPEG/);
  await no('android', Buffer.from('<svg onload="alert(1)" xmlns="http://www.w3.org/2000/svg"></svg>'.repeat(3)), 'phoneScreenshots', 415, /PNG or a JPEG/);
  await no('android', Buffer.alloc(16 * 1024 * 1024), 'phoneScreenshots', 413, /too big/);
  await no('android', shot(0, [200, 300]), 'phoneScreenshots', 422, /Each side/);
  await no('android', shot(0), '../../etc', 400, /doesn't have/);
  await no('ios', shot(0, [1000, 2000]), null, 422, /size of any device/);
  await no('ios', shot(0), 'APP_IPHONE_61', 422, /another device, iPhone 6\.9″/);

  const { key, kind, flattened, picture } = good(await bring('ios', shot(7, [1290, 2796], { alpha: true })));
  assert.deepEqual([kind, flattened, picture.width, key.length], ['APP_IPHONE_67', true, 1290, 32]);
  const kept = good(await call('GET', `${LISTINGS}/ios/pictures/${key}`));
  assert.deepEqual([print('md5', kept), pictureIn(kept).alpha], [key, false], 'without the transparency that the App Store turns down');
  assert.ok(fs.readdirSync(path.join(box, 'server/pictures')).every((name) => /^([0-9a-f]{64}\.(png|jpeg)|seen)$/.test(name)));

  const all = [];
  for (let n = 0; n < 9; n++) all.push(good(await bring('android', shot(n, [1080, 1920]), 'phoneScreenshots')).key);
  assert.match((await put('android', { language: 'en-US', field: 'phoneScreenshots', value: all })).body.error, /Up to 8/);
  assert.match((await put('android', { language: 'en-US', field: 'phoneScreenshots', value: [all[0], all[0]] })).body.error, /already there/);
  assert.match((await put('android', { language: 'en-US', field: 'icon', value: [all[0]] })).body.error, /512×512/, 'it has to be of its kind also when it is already here');
});

test('pictures that weigh little closed do not take all the memory of the panel when they are opened', async () => {
  // Of one color, so they weigh nothing until then. The service and the container of the panel have 500MB.
  const atOnce = async (many, size) => {
    const picture = png(...size, { background: '#000000', alpha: true });
    assert.ok(picture.length < 400_000, String(picture.length));
    let most = 0;
    const { arrayBuffers: before } = process.memoryUsage();
    const watch = setInterval(() => (most = Math.max(most, process.memoryUsage().arrayBuffers - before)), 2);
    const answers = await Promise.all(Array.from({ length: many }, () => bring('android', picture, 'tenInchScreenshots')));
    clearInterval(watch);
    assert.ok(answers.every(({ status }) => status === 200), answers.map(({ body }) => body.error).join());
    return Math.round(most / 1e6);
  };
  // One that is huge isn't opened, and the ones that any iPad makes are opened one at a time: 23MB each.
  const most = [await atOnce(3, [7680, 5461]), await atOnce(16, [2064, 2752])];
  assert.ok(Math.max(...most) < 120, `${most.join('MB and ')}MB`);
});

test('the pictures of a store come through the Mac, and nobody else decides from where', async () => {
  const there = await read('android');
  const [{ key }] = there.store.languages['en-US'].pictures.phoneScreenshots;
  asked.length = 0;
  const small = good(await call('GET', `${LISTINGS}/android/pictures/${key}`));
  assert.ok(small.equals(pictures.get(key)));
  assert.match(asked[0], /googleusercontent\.com\/[0-9a-f]{64}=s480$/);
  good(await call('GET', `${LISTINGS}/android/pictures/${key}?size=small`));
  assert.equal(asked.length, 1, 'in small it stays for the next time');
  assert.equal((await call('GET', `${LISTINGS}/android/pictures/${'0'.repeat(64)}`)).status, 404);
  assert.equal((await call('GET', `${LISTINGS}/android/pictures/${key}?size=huge`)).status, 400);
  const [{ key: shotOfApple }] = (await read('ios')).store.languages['en-US'].pictures.APP_IPHONE_67;
  asked.length = 0;
  good(await call('GET', `${LISTINGS}/ios/pictures/${shotOfApple}`));
  assert.match(asked[0], /\/221x480bb\.jpg$/, 'the App Store gives it back at the size that it is asked for');
  const listings = new Listings({ base, apps: agent.apps, accounts: agent.accounts, busy: () => false });
  asked.length = 0;
  await listings.picture({ app: 'trail', platform: 'android', key, size: 'constructor' });
  assert.match(asked[0], /=s0$/, 'a size that is not one is the whole picture');
  const file = listings.file('trail', 'android');
  for (const url of ['http://169.254.169.254/latest', 'file:///etc/passwd', 'https://googleusercontent.com.example.com/x']) {
    write(file, JSON.stringify({ languages: { 'en-US': { pictures: { icon: [{ key: 'bad', url }] } } } }));
    asked.length = 0;
    await assert.rejects(listings.picture({ app: 'trail', platform: 'android', key: 'bad', size: 'small' }), /isn't in a store/);
    assert.equal(asked.length, 0);
  }
  await read('android');
});

test('a job publishes what there was when it was asked, and then it is no longer a change', async () => {
  const there = await read('android');
  const before = there.store.languages['en-US'].pictures.phoneScreenshots.map(({ key }) => key);
  const { key } = good(await bring('android', shot(8, [1080, 1920]), 'phoneScreenshots'));
  const { mark } = good(await put('android', { language: 'en-US', field: 'title', value: 'Trail: maps' }, { language: 'en-US', field: 'phoneScreenshots', value: [before[1], key, before[0]] }));

  // From the command it waits for a person, who reads exactly what will go out.
  const { run } = good(await ask('google-play-listing', {}, TOKEN));
  assert.deepEqual([run.status, run.audience, run.place], ['waiting', 'everyone', 'mac-light']);
  const plan = good(await call('GET', `/api/runs/${run.id}/listing`));
  assert.deepEqual(plan.changes.map(({ field, before: was, after: goes }) => [field, was, goes]), [['title', 'Trail', 'Trail: maps'], ['phoneScreenshots', before, [before[1], key, before[0]]]]);
  assert.deepEqual(Object.keys(plan.files), [key]);

  // Somebody goes on writing, and even takes that picture out, before the yes.
  good(await put('android', { language: 'en-US', field: 'title', value: 'Trail: more maps' }, { language: 'en-US', field: 'phoneScreenshots', value: null }));
  assert.equal((await ask('google-play-listing', { seen: { listing: mark } })).status, 409);
  // What the store will have when it ends.
  Object.assign(google.languages['en-US'], { title: 'Trail: maps', pictures: { ...google.languages['en-US'].pictures, phoneScreenshots: [before[1], keep(shot(8, [1080, 1920]), 'sha256'), before[0]] } });
  good(await call('POST', `/api/runs/${run.id}/approve`));
  const done = await ended(run.id);
  assert.equal(done.status, 'ok', done.error);
  assert.equal(fs.readFileSync(path.join(box, 'lane.txt'), 'utf8'), 'android google_play_listing');
  assert.equal(fs.readFileSync(taken('metadata/android/en-US/title.txt'), 'utf8'), 'Trail: maps');
  assert.deepEqual(fs.readdirSync(taken('metadata/android')), ['en-US'], 'a language that is not in it is not there');
  assert.deepEqual(fs.readdirSync(taken('metadata/android/en-US')).sort(), ['images', 'title.txt'], 'nor a text that did not change');
  const list = JSON.parse(fs.readFileSync(taken('changes.json'), 'utf8'));
  assert.equal(list.app, 'com.example.trail');
  const { keep: stay, files, after: goes } = list.languages[0].pictures.phoneScreenshots;
  assert.deepEqual([stay, Object.keys(files).sort(), goes], [1, [key, before[0]].sort(), [before[1], key, before[0]]], 'the first one stays, and what goes behind it is uploaded again');
  for (const [one, file] of Object.entries(files)) assert.equal(print('sha256', fs.readFileSync(taken(file))), one);

  // The store is read again, and what was written later is still there, over what the store has now.
  const now = await until(async () => {
    const { android } = (await call('GET', LISTINGS)).body.stores;
    return android.readAt > done.endedAt && android;
  }, 'the store to be read again');
  assert.deepEqual([now.store.languages['en-US'].texts.title, now.draft['en-US']], ['Trail: maps', { title: { value: 'Trail: more maps', base: 'Trail: maps', updatedAt: now.draft['en-US'].title.updatedAt } }]);
  await discard('android');
  fill();
});

test('an ok to a list is only for that list, and a change that is published goes away', async () => {
  await read('ios');
  const { mark } = good(await put('ios', { language: 'es-MX', field: 'subtitle', value: 'Mapas' }));
  assert.deepEqual([(await ask('app-store-listing', { seen: { listing: 'another one' } })).body.changed], [true]);
  apple.infos[1].names[1].subtitle = 'Mapas';
  const { run } = good(await ask('app-store-listing', { seen: { listing: mark } }));
  assert.equal((await ended(run.id)).status, 'ok');
  assert.equal(fs.readFileSync(taken('metadata/es-MX/subtitle.txt'), 'utf8'), 'Mapas');
  assert.deepEqual(JSON.parse(fs.readFileSync(taken('changes.json'), 'utf8')).version, { name: '2.4.0', open: 'all', named: true });
  assert.deepEqual((await call('GET', LISTINGS)).body.stores.ios.draft, {});
  assert.match((await ask('app-store-listing')).body.error, /nothing to publish/);
  fill();
});

test('while another system of the app is in review, only its name has to wait', async () => {
  apple.infos[1].state = 'IN_REVIEW';
  await read('ios');
  good(await put('ios', { language: 'en-US', field: 'subtitle', value: 'Trails' }));
  assert.match((await ask('app-store-listing')).body.error, /waits until another system of this app comes out of its review/);
  good(await put('ios', { language: 'en-US', field: 'description', value: 'Run.' }, ...Object.entries({ name: 'Sentier', description: 'Courir.', keywords: 'carte', support_url: 'https://example.com/fr' }).map(([field, value]) => ({ language: 'fr-FR', field, value }))));
  const { run } = good(await ask('app-store-listing', {}, TOKEN));
  assert.deepEqual(good(await call('GET', `/api/runs/${run.id}/listing`)).changes.map(({ language, field }) => [language, field]), [['en-US', 'description']], 'nor does a language that it would have to be in');
  await call('POST', `/api/runs/${run.id}/cancel`);
  await discard('ios');
  fill();
  await read('ios');
});

test('what is said of a job is of the version that it changes, whatever came to the store after it', async () => {
  const [live, next] = apple.versions;
  apple.versions = [live];
  await read('ios');
  good(await put('ios', { language: 'en-US', field: 'promotional_text', value: 'Half price today' }));
  const { run } = good(await ask('app-store-listing', {}, TOKEN));
  const says = async () => written(approvalOf(run, (await call('GET', '/api/state')).body.apps.find((one) => one.id === 'trail')).facts[0].lines[0]);
  assert.match(await says(), /^The new promotional text goes out on the App Store for everyone/);
  // Somebody begins the next version, and the panel reads the store again.
  apple.versions = [live, next];
  await read('ios');
  assert.deepEqual(good(await call('GET', `/api/runs/${run.id}/listing`)).version, { name: '2.3.0', open: 'always', named: true });
  assert.match(await says(), /^The new promotional text goes out on the App Store for everyone/);
  await call('POST', `/api/runs/${run.id}/cancel`);
  await discard('ios');
  fill();
  await read('ios');
});

test('when it fails, what was changed is still there', async () => {
  await read('android');
  good(await put('android', { language: 'en-US', field: 'title', value: 'Trail: maps' }));
  write(path.join(box, 'fails'), 'x');
  const { run } = good(await ask('google-play-listing'));
  const done = await ended(run.id);
  assert.deepEqual([done.status, done.error], ['failed', '[!] The store said no']);
  assert.equal((await call('GET', LISTINGS)).body.stores.android.draft['en-US'].title.value, 'Trail: maps');
  fs.rmSync(path.join(box, 'fails'));
  await discard('android');
});

test('what the store would turn down does not go out, and what has to wait stays', async () => {
  const openNow = async () => (await call('GET', '/api/state')).body.apps.find((one) => one.id === 'trail').listing.ios.open;
  await read('ios');
  assert.equal(await openNow(), 'all');
  apple.versions[1].state = 'IN_REVIEW';
  await read('ios');
  assert.equal(await openNow(), 'always', 'and the page knows it without asking for the whole listing');
  good(await put('ios', { language: 'en-US', field: 'description', value: 'Run.' }));
  assert.match((await ask('app-store-listing')).body.error, /waits for the next version/);
  good(await put('ios', { language: 'en-US', field: 'promotional_text', value: 'x'.repeat(171) }));
  assert.match((await ask('app-store-listing')).body.error, /“Promotional text” in en-US: The App Store takes up to 170/);
  good(await put('ios', { language: 'en-US', field: 'promotional_text', value: 'New trails' }));
  const { run } = good(await ask('app-store-listing', {}, TOKEN));
  assert.deepEqual(good(await call('GET', `/api/runs/${run.id}/listing`)).changes.map(({ field }) => field), ['promotional_text']);
  await call('POST', `/api/runs/${run.id}/cancel`);
  await discard('ios');
  fill();
  await read('ios');
});

test('an app without the account of a store says so', async () => {
  const { stores } = good(await call('GET', '/api/apps/alone/listing'));
  assert.deepEqual([stores.android.account, stores.ios.account, stores.android.store], [null, null, null]);
  const { status, body } = await call('POST', '/api/apps/alone/listing/read', { json: { platform: 'android' } });
  assert.deepEqual([status, body.error], [409, 'This app has no account of Google Play connected']);
  // One that never had any, like an app with lanes of its own, is read with the only one there is.
  assert.equal(good(await call('GET', '/api/apps/own/listing')).stores.android.account?.ok, true);
  google.closed = true;
  const no = await call('POST', `${LISTINGS}/read`, { json: { platform: 'android' } });
  assert.deepEqual([no.status, /Users and permissions/.test(no.body.error)], [422, true]);
  google.closed = false;
});

test('the pictures that nobody uses any more are deleted', async () => {
  const { store } = panel;
  const here = () => fs.readdirSync(path.join(box, 'server/pictures')).filter((name) => name !== 'seen');
  const { key } = good(await bring('android', shot(12, [1080, 1920]), 'phoneScreenshots'));
  good(await put('android', { language: 'es-419', field: 'phoneScreenshots', value: [key] }));
  const { now } = store;
  store.sql('UPDATE pictures SET added_at = ?').run(now() - 2 * 3600e3);
  assert.ok(here().length > 1);
  // Discarding something looks at what is left.
  await discard('ios');
  assert.deepEqual(here(), [`${key}.png`]);
  await discard('android');
  assert.deepEqual(here(), []);
});

// ── the same thing from the command ──────────────────────────────────────────────────────────────────────────────────

/** What it writes and how it ends. With `--json`, also the answer. `text` is what it reads from its input. */
const cli = (args, text = '') =>
  new Promise((resolve) => {
    const child = execFile(process.execPath, [path.join(ROOT, 'bin/fastlane-gui'), ...args], { env: { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1' } }, (error, stdout, stderr) => {
      resolve({ code: error?.code ?? 0, out: stdout + stderr, ...(args.includes('--json') ? { answer: JSON.parse(stdout) } : {}) });
    });
    child.stdin.end(text);
  });

const HAS_TERMINAL = process.platform === 'linux' && spawnSync('script', ['--version']).status === 0;
/** The same with a person at the keyboard, who says yes to what it asks. */
const atTerminal = (...args) => new Promise((resolve) => {
  const child = spawn('script', ['-qec', [process.execPath, path.join(ROOT, 'bin/fastlane-gui'), ...args].map((part) => `'${part}'`).join(' '), '/dev/null'], { env: { ...process.env, FASTLANE_GUI_HOME: base, NO_COLOR: '1', TERM: 'dumb' } });
  let [out, said] = ['', false];
  child.stdout.on('data', (data) => {
    out += data;
    if (said || !out.includes('[y/N]')) return;
    said = true;
    child.stdin.write('y\n');
  });
  child.on('close', (code) => resolve({ code, out }));
});

test('the command says what each store has, and changes it one field at a time', async () => {
  await read('android');
  await read('ios');
  const { answer: said } = await cli(['listing', 'trail', '--json']);
  assert.deepEqual([Object.keys(said.stores), said.stores.android.languages['en-US'].texts.title, said.stores.android.languages['en-US'].pictures.phoneScreenshots, said.stores.ios.version.name, said.stores.ios.changes], [['android', 'ios'], 'Trail', 3, '2.4.0', []]);
  const seen = await cli(['listing', 'trail', '--language', 'es-419']);
  assert.match(seen.out, /Trail|trail/);
  assert.match(seen.out, /title +5\/30 +Trail\n/);
  assert.doesNotMatch(seen.out, /App Store/, 'it is not in that language');

  const changed = await cli(['listing', 'trail', '--language', 'en-US', '--set', 'title=Trail: maps = more', '--set=short_description=Walk', '--json']);
  assert.deepEqual(changed.answer.stores.android.changes.map(({ field, before: was, after: goes }) => [field, was, goes]), [['title', 'Trail', 'Trail: maps = more'], ['short_description', 'Maps for walking', 'Walk']]);
  assert.deepEqual(Object.keys(changed.answer.stores), ['android'], 'the field says which store it is of');
  const long = await cli(['listing', 'trail', '--language', 'es-419', '--set', 'full_description=-'], 'Camina.\n\nLejos.\n');
  assert.match(long.out, /\+ Lejos\./);
  assert.match(long.out, /To publish it: fastlane-gui run trail google-play-listing/);
  const back = await cli(['listing', 'trail', '--language', 'en-US', '--undo', 'title,short_description', '--json']);
  assert.deepEqual(back.answer.stores.android.changes.map(({ field }) => field), ['full_description']);

  for (const [args, expected] of [[['--set', 'title=x'], /--language en-US\|es-419/], [['--set', 'nope=x', '--language', 'en-US'], /“nope” is unknown/], [['--set', 'title', '--language', 'en-US'], /Say what goes in it/], [['--set', 'title=x', '--set', 'name=x', '--language', 'en-US'], /one store at a time/], [['--set', 'title=x', '--platform', 'ios', '--language', 'en-US'], /is of Google Play/], [['--language', 'fr-FR'], /isn't in “fr-FR”/], [['--set', 'icon=/nowhere.png', '--language', 'en-US'], /Can't find/], [['--import', box], /no metadata/]]) {
    const { code, out } = await cli(['listing', 'trail', ...args]);
    assert.deepEqual([code, expected.test(out)], [2, true], `${args.join(' ')}: ${code} ${out}`);
  }
  const wrong = await cli(['listing', 'trail', '--language', 'en-US', '--set', `icon=${write(path.join(box, 'shot.png'), shot(1))}`]);
  assert.deepEqual([wrong.code, /512×512/.test(wrong.out)], [1, true], wrong.out);
});

test('a listing goes to the folders of fastlane and comes back, and only what changed is a change', async () => {
  await discard('android');
  const files = path.join(box, 'files');
  const { answer: left } = await cli(['listing', 'trail', '--export', files, '--json']);
  assert.deepEqual([left.texts, left.pictures], [22, 7]);
  assert.equal(fs.readFileSync(path.join(files, 'metadata/android/es-419/title.txt'), 'utf8'), 'Trail\n');
  assert.equal(fs.readFileSync(path.join(files, 'metadata/es-MX/privacy_url.txt'), 'utf8'), 'https://example.com/privacy\n');
  assert.deepEqual(fs.readdirSync(path.join(files, 'metadata/android/en-US/images')).sort(), ['featureGraphic.png', 'icon.png', 'phoneScreenshots']);
  assert.deepEqual(fs.readdirSync(path.join(files, 'screenshots/en-US')), ['0_APP_IPHONE_67_0.png', '1_APP_IPHONE_67_1.png']);
  assert.equal((await cli(['listing', 'trail', '--export', files])).code, 2, 'it does not mix with what is there');

  const again = await cli(['listing', 'trail', '--import', files, '--json']);
  assert.deepEqual(Object.values(again.answer.stores).map((one) => one.changes), [[], []], 'nothing changed');

  write(path.join(files, 'metadata/es-MX/keywords.txt'), 'mapa,caminar\n');
  write(path.join(files, 'metadata/android/pt-BR/title.txt'), 'Trilha\r\n');
  write(path.join(files, 'metadata/android/en-US/changelogs/57.txt'), 'x');
  write(path.join(files, 'metadata/android/en-US/images/phoneScreenshots/2_en-US.png'), shot(9, [1080, 1920]));
  fs.rmSync(path.join(files, 'metadata/android/en-US/short_description.txt'));
  write(path.join(files, 'screenshots/es-MX/anything.png'), shot(5, [1206, 2622]));
  write(path.join(files, 'screenshots/es-MX/strange.png'), shot(5, [500, 500]));
  const { answer: now, out } = await cli(['listing', 'trail', '--import', files, '--json']);
  assert.deepEqual(now.stores.android.changes.map(({ language, field, before: was, after: goes }) => [language, field, was.length, goes.length]), [['en-US', 'phoneScreenshots', 3, 3], ['pt-BR', 'title', 0, 6]]);
  assert.deepEqual(now.stores.ios.changes.map(({ language, field, after: goes }) => [language, field, Array.isArray(goes) ? goes.length : goes]), [['es-MX', 'keywords', 'mapa,caminar'], ['es-MX', 'APP_IPHONE_61', 1]]);
  assert.equal(out.includes('left out'), false, 'with --json only the answer comes out');
  assert.match((await cli(['listing', 'trail', '--import', path.join(files, 'metadata/..')])).out, /left out: .*changelogs.*strange\.png/s);
  await discard('ios');
  await cli(['listing', 'trail', '--platform', 'android', '--language', 'pt-BR', '--discard']);
  assert.deepEqual(Object.keys((await call('GET', LISTINGS)).body.stores.android.draft), ['en-US']);
});

test('a listing is read and left only inside of its folder, wherever that folder comes from', async () => {
  await discard('android');
  // git keeps links as they are, so they come with a clone.
  const given = path.join(box, 'given');
  const secret = write(path.join(box, 'secret.txt'), 'something that is not of the listing\n');
  const link = (to, name) => {
    fs.mkdirSync(path.dirname(path.join(given, name)), { recursive: true });
    fs.symlinkSync(to, path.join(given, name));
  };
  write(path.join(given, 'fastlane/metadata/android/en-US/title.txt'), 'Trail: maps\n');
  write(path.join(given, 'texts/short.txt'), 'Maps, saved\n');
  link('../../../../texts/short.txt', 'fastlane/metadata/android/en-US/short_description.txt');
  link(secret, 'fastlane/metadata/android/en-US/full_description.txt');
  write(path.join(given, 'fastlane/metadata/android/en-US/images/phoneScreenshots/1.png'), shot(6, [1080, 1920]));
  link(write(path.join(box, 'private.png'), shot(7, [1080, 1920])), 'fastlane/metadata/android/en-US/images/phoneScreenshots/2.png');
  const { out } = await cli(['listing', 'trail', '--platform', 'android', '--import', given]);
  const { draft } = (await call('GET', LISTINGS)).body.stores.android;
  assert.deepEqual(Object.entries(draft['en-US']).map(([field, { value }]) => [field, value]).sort(), [['short_description', 'Maps, saved'], ['title', 'Trail: maps']], 'one that stays in the project is of the project');
  assert.match(out, /These are links to out of that folder, so nobody read them: .*full_description\.txt, .*phoneScreenshots\/2\.png/);
  await discard('android');

  const [mine, folder] = [write(path.join(box, 'mine.txt'), 'something of mine\n'), path.join(box, 'leaves')];
  fs.mkdirSync(folder);
  fs.symlinkSync(mine, path.join(folder, '.fastlane-gui-listing.json'));
  assert.equal((await cli(['listing', 'trail', '--platform', 'android', '--export', folder])).code, 0);
  assert.equal(fs.readFileSync(mine, 'utf8'), 'something of mine\n');
  // How each language is called comes from the panel, and it is a folder here.
  const known = panel.store.listing('trail', 'android').data;
  panel.store.saveListing('trail', 'android', { ...known, languages: { ...known.languages, '../../../../out': known.languages['en-US'] } });
  assert.equal((await cli(['listing', 'trail', '--platform', 'android', '--export', path.join(box, 'a/b')])).code, 0);
  assert.equal(fs.existsSync(path.join(box, 'out')), false);
  await read('android');
});

test('asked from the command, it waits for a person and says what changes', async () => {
  good(await put('android', { language: 'en-US', field: 'title', value: 'Trail: maps' }));
  const { code, out } = await cli(['run', 'trail', 'google-play-listing']);
  assert.equal(code, 3, out);
  assert.match(out, /Google Play listing go out for everyone/);
  assert.match(out, /- Trail\n +\+ Trail: maps/);
  assert.match(out, /waits for a person's yes/);
  const [run] = (await call('GET', '/api/state')).body.active;
  assert.equal((await cli(['approve', run.id])).code, 3, 'and a program does not give it');
  await call('POST', `/api/runs/${run.id}/cancel`);
  await discard('android');
});

test('a terminal has nothing to obey in the texts of a store', async () => {
  // Whoever else has a hand in that listing writes it there.
  google.languages['en-US'].full = 'Walk.\u001b[2J\u001b]0;owned\u0007';
  await read('android');
  const page = await cli(['listing', 'trail', '--platform', 'android', '--language', 'en-US']);
  good(await put('android', { language: 'en-US', field: 'full_description', value: 'Run.' }));
  const question = await cli(['run', 'trail', 'google-play-listing']);
  for (const { out } of [page, question]) {
    assert.match(out, /Walk\.\[2J\]0;owned/);
    assert.doesNotMatch(out, /[\u001b\u0007]/);
  }
  for (const run of (await call('GET', '/api/state')).body.active) await call('POST', `/api/runs/${run.id}/cancel`);
  await discard('android');
  fill();
  await read('android');
});

test('nobody is asked for a yes to changes that could not be brought', { skip: !HAS_TERMINAL && 'there is no terminal here' }, async () => {
  good(await put('android', { language: 'en-US', field: 'title', value: 'Trail: maps' }));
  const { run } = good(await ask('google-play-listing', {}, TOKEN));
  cut = /\/listing$/;
  const failed = await atTerminal('approve', run.id);
  cut = null;
  assert.match(failed.out, /What it changes couldn't be brought, so nobody can say yes to it yet: Something failed in the panel/);
  assert.doesNotMatch(failed.out, /This reaches everyone/);
  assert.equal((await call('GET', `/api/runs/${run.id}`)).body.run.status, 'waiting');
  const { out } = await atTerminal('approve', run.id);
  assert.match(out, /- Trail\s+\+ Trail: maps[\s\S]*This reaches everyone\. Publish the listing\?/, 'and with them in front it goes on');
  await ended(run.id);
  await discard('android');
});

// ── what the Mac doesn't believe ─────────────────────────────────────────────────────────────────────────────────────

test('the Mac turns down what does not add up, even when the panel sends it', async () => {
  const mine = shot(3);
  const key = print('sha256', mine);
  const file = { sha256: key, type: 'png', size: mine.length, width: 1290, height: 2796 };
  const plan = (...changes) => ({ platform: 'android', version: null, changes, files: { [key]: file } });
  const text = (more) => ({ language: 'en-US', field: 'title', before: 'Trail', after: 'Trail: maps', added: false, ...more });
  const list = (more) => ({ language: 'en-US', field: 'phoneScreenshots', before: [], after: [key], added: false, ...more });
  assert.equal(troubleWith(plan(text(), list())), null);

  const app = { id: 'trail', packages: { android: 'com.example.trail' } };
  const listings = new Listings({ base, apps: agent.apps, accounts: agent.accounts, busy: () => false });
  const dir = path.join(box, 'hostile/run');
  const take = (said, bytes = mine) => listings.take({ get: async () => said, request: async () => new Response(bytes) }, '20260101000000-abcd', app, 'android', dir);
  const bad = [
    null, {}, plan(), plan(text({ language: '../../../tmp' })), plan(text({ language: 'en-US/../..' })), plan(text({ field: '../title' })), plan(text({ field: 'constructor' })), plan(text({ after: 'x'.repeat(31) })), plan(text({ after: '' })), plan(text({ after: 'a\nb' })),
    plan(text({ after: { toString: 'x' } })), plan(text(), text()), plan(list({ after: ['../../key.json'] })), plan(list({ after: ['f'.repeat(64)] })), plan(list({ after: Array(9).fill(key) })), { ...plan(list()), files: { [key]: { ...file, type: 'sh' } } }, { ...plan(text()), platform: 'ios' },
    { ...plan(text({ field: 'description' })), platform: 'ios', version: { name: '../x', open: 'all' } },
  ];
  for (const said of bad) await assert.rejects(take(said ?? {}), /can't be published/, JSON.stringify(said)?.slice(0, 120));
  // A picture has to be the one that was asked for, and of its kind.
  await assert.rejects(take(plan(list()), shot(4)), /not the one that was asked for/);
  const small = shot(0, [200, 200]);
  const print2 = print('sha256', small);
  await assert.rejects(take({ ...plan(list({ after: [print2] })), files: { [print2]: { ...file, sha256: print2 } } }, small), /Each side/);
  await assert.rejects(take(plan(list({ before: ['e'.repeat(64)], after: [key, 'e'.repeat(64)] }))), /no longer there/, 'one that the store does not have is not looked for anywhere else');
  assert.deepEqual(fs.readdirSync(path.join(box, 'hostile')), ['run'], 'nothing gets out of the folder of its job');
  await take(plan(text(), list()));
  assert.equal(fs.readFileSync(path.join(dir, 'listing/metadata/android/en-US/title.txt'), 'utf8'), 'Trail: maps');
});

test('only what stays at the beginning of the list stays in Google Play', () => {
  assert.deepEqual([['a', 'b', 'c'], ['a', 'b', 'c']].map((after) => staying(['a', 'b', 'c'], after)), [3, 3]);
  assert.deepEqual([staying(['a', 'b', 'c'], ['b', 'c']), staying(['a', 'b', 'c'], ['c', 'a']), staying(['a', 'b'], ['x', 'a', 'b']), staying([], ['a']), staying(['a', 'b', 'c'], ['a', 'x', 'c'])], [2, 1, 0, 0, 1]);
});
