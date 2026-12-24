// The page of the demo's apps in each store: made-up texts, screenshots drawn with plain shapes, and a few changes that
// nobody has published. It answers in place of the stores, and what the demo publishes stays in it.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { DefinitionError } from '../shared/definition.mjs';
import { png } from './pictures.mjs';

const print = (kind, bytes) => createHash(kind).update(bytes).digest('hex');

// ── the drawings ─────────────────────────────────────────────────────────────────────────────────────────────────────

const box = (x, y, w, h, r, color) => ({ x, y, w, h, r, color });
const ball = (x, y, size, color) => box(x - size / 2, y - size / 2, size, size, size / 2, color);
/** Lines of a text that nobody can read. */
const lines = (x, y, widths, color, high = 34, gap = 66) => widths.map((w, i) => box(x, y + i * gap, w, high, high / 2, color));

/** Each screen, over 1290×2796: what goes behind, and its shapes. The last two are of Harbor. */
const SCREENS = {
  map: ['#e4eedb', [
    ball(260, 620, 900, '#d3e4c6'), ball(1180, 1300, 1100, '#cfe1c2'), ball(180, 1900, 760, '#d8e8cc'), box(760, 0, 120, 1500, 60, '#b5d3ec'), box(760, 1380, 700, 120, 60, '#b5d3ec'),
    ...[[250, 1700], [330, 1590], [430, 1500], [470, 1380], [430, 1260], [400, 1130], [460, 1010], [580, 930], [690, 830], [730, 700], [690, 570], [600, 460]].map(([x, y]) => ball(x, y, 46, '#13703b')), ball(250, 1700, 110, '#ffffff'), ball(250, 1700, 66, '#13703b'), ball(600, 460, 130, '#ffffff'), ball(600, 460, 82, '#d0552b'),
    box(60, 150, 1170, 140, 70, '#ffffff'), ...lines(190, 203, [420], '#aeb6c2'), box(40, 2010, 1210, 730, 90, '#ffffff'), ...lines(120, 2110, [620], '#14171f', 56), ...lines(120, 2220, [820, 540], '#aeb6c2'), box(120, 2430, 1050, 190, 95, '#13703b'), ...lines(500, 2506, [290], '#ffffff', 40),
  ]],
  list: ['#f1f4ee', [
    ...lines(80, 250, [520], '#14171f', 84), box(80, 420, 1130, 130, 65, '#ffffff'), ...lines(190, 468, [360], '#aeb6c2'),
    ...['#7fb08c', '#e0b25c', '#86b3dc', '#c98a6b'].flatMap((color, i) => [box(80, 640 + i * 500, 1130, 450, 60, '#ffffff'), box(120, 680 + i * 500, 370, 370, 44, color), ball(300, 1000 + i * 500, 190, '#ffffff'), ...lines(550, 740 + i * 500, [[520, 440, 560, 400][i]], '#14171f', 48), ...lines(550, 850 + i * 500, [430, 300], '#aeb6c2'), box(550, 980 + i * 500, 190, 62, 31, '#e4eedb')]),
  ]],
  hill: ['#ffffff', [
    box(0, 0, 1290, 1400, 0, '#c4dff3'), ball(960, 420, 250, '#f7d782'), ball(250, 1520, 1300, '#8fbd9b'), ball(1080, 1640, 1500, '#5f9a72'), ball(420, 1980, 1400, '#2f7d4f'), box(0, 1400, 1290, 1396, 0, '#ffffff'),
    ...lines(90, 1510, [760], '#14171f', 76), ...lines(90, 1660, [1080, 1010, 1060, 620], '#aeb6c2'), ...[0, 1, 2].flatMap((i) => [box(90 + i * 380, 1990, 340, 260, 50, '#f1f4ee'), ...lines(150 + i * 380, 2060, [170], '#13703b', 50), ...lines(150 + i * 380, 2160, [210], '#aeb6c2')]), box(90, 2430, 1110, 190, 95, '#13703b'), ...lines(490, 2506, [310], '#ffffff', 40),
  ]],
  saved: ['#12241a', [
    ...lines(80, 260, [660], '#f0f2f6', 84), ...lines(80, 410, [900, 520], '#8ba596'),
    ...[1000, 640, 820].flatMap((done, i) => [box(80, 680 + i * 600, 1130, 530, 64, '#1d3728'), box(130, 730 + i * 600, 1030, 250, 40, ['#5f9a72', '#c98a6b', '#6b97bf'][i]), ...lines(130, 1030 + i * 600, [[460, 560, 380][i]], '#f0f2f6', 44), box(130, 1125 + i * 600, 1030, 26, 13, '#2f5140'), box(130, 1125 + i * 600, done, 26, 13, '#4bcb8d')]),
  ]],
  tides: ['#e8eff7', [
    ...lines(80, 260, [620], '#14171f', 84), ...lines(80, 410, [880, 460], '#8fa0b5'), box(80, 640, 1130, 900, 70, '#ffffff'),
    ...[210, 330, 470, 590, 650, 600, 480, 340, 230, 190].map((high, i) => box(150 + i * 100, 1450 - high, 64, high, 32, i === 4 ? '#1f5fa8' : '#a9c6e6')),
    ...[0, 1, 2].flatMap((i) => [box(80, 1640 + i * 330, 1130, 280, 60, '#ffffff'), ball(220, 1780 + i * 330, 130, ['#1f5fa8', '#7fa9d6', '#c7dbf0'][i]), ...lines(330, 1720 + i * 330, [[420, 520, 380][i]], '#14171f', 44), ...lines(330, 1810 + i * 330, [[700, 610, 660][i]], '#aeb6c2')]),
  ]],
  boats: ['#12305a', [
    ...lines(80, 260, [540], '#f0f5fb', 84), ball(980, 760, 260, '#f7d782'), box(0, 1500, 1290, 1296, 0, '#1f5fa8'), box(260, 1330, 770, 170, 80, '#ffffff'), box(610, 760, 40, 580, 20, '#ffffff'), box(670, 800, 260, 470, 60, '#e8eff7'),
    ...[1620, 1860, 2100].flatMap((y, i) => lines(120 + i * 60, y, [820 - i * 90], '#5f93cc', 40)),
  ]],
  heart: ['#fbf6f2', [
    ...lines(80, 260, [580], '#14171f', 84), ball(645, 1010, 860, '#f3d9cb'), ball(645, 1010, 690, '#fbf6f2'), ball(645, 590, 90, '#d0552b'), ...lines(490, 950, [310], '#14171f', 110), ...lines(540, 1110, [210], '#aeb6c2'),
    box(80, 1660, 1130, 900, 70, '#ffffff'), ...lines(150, 1740, [390], '#14171f', 48), ...[260, 380, 330, 480, 560, 430, 610, 520, 390, 300].map((high, i) => box(160 + i * 98, 2470 - high, 58, high, 29, i === 6 ? '#d0552b' : '#eab59c')),
  ]],
};

function draw(name, width = 1290, height = 2796) {
  const [background, shapes] = SCREENS[name];
  const by = Math.min(width / 1290, height / 2796);
  const aside = Math.round((width - 1290 * by) / 2);
  const fit = ({ x, y, w, h, r, color }) => {
    // What sticks out of the screen is cut at its edge, and what goes from side to side does it in a wider one too.
    if (x === 0 && w === 1290) return { x: 0, y: Math.round(y * by), w: width, h: Math.min(height, Math.round((y + h) * by)) - Math.round(y * by), r: 0, color };
    const [left, top] = [Math.max(0, Math.round(x * by) + aside), Math.max(0, Math.round(y * by))];
    return { x: left, y: top, w: Math.min(width, Math.round((x + w) * by) + aside) - left, h: Math.min(height, Math.round((y + h) * by)) - top, r: Math.round(r * by), color };
  };
  return png(width, height, { background, shapes: shapes.map(fit).filter(({ w, h }) => w > 0 && h > 0) });
}

const banner = () => png(1024, 500, { background: '#c4dff3', shapes: [ball(800, 130, 110, '#f7d782'), box(0, 330, 1024, 170, 0, '#8fbd9b'), ball(300, 420, 420, '#5f9a72'), ball(720, 470, 380, '#2f7d4f'), box(0, 440, 1024, 60, 0, '#13703b'), ...lines(70, 90, [360], '#14171f', 46), ...lines(70, 160, [280], '#4e5665', 22)].map((one) => ({ ...one, h: Math.min(one.h, 500 - one.y) })) });
const badge = () => png(512, 512, { background: '#13703b', shapes: [ball(256, 330, 260, '#5f9a72'), ball(160, 380, 200, '#8fbd9b'), ball(350, 150, 90, '#f7d782')] });

// ── what each store has ──────────────────────────────────────────────────────────────────────────────────────────────

const ENGLISH = `Trail takes you out to walk, and brings you back.

Find a route near you, see how long and how steep it is, and follow it on the map. Save it before you leave: it works the same when there is no signal.

• More than 24,000 routes, walked by people like you.
• Maps that go with you, without a signal.
• Your heart rate from your watch, while you walk.
• Share where you are with whoever waits for you.`;
const SPANISH = `Trail te saca a caminar, y te trae de vuelta.

Encuentra una ruta cerca de ti, mira qué tan larga y empinada es, y síguela en el mapa. Guárdala antes de salir: funciona igual cuando no hay señal.

• Más de 24,000 rutas, caminadas por gente como tú.
• Mapas que van contigo, sin señal.
• Tu pulso desde el reloj, mientras caminas.
• Comparte dónde estás con quien te espera.`;

/**
 * Puts the made-up stores in place of the real ones, for that agent. `published` is the file that the stand-in of fastlane
 * leaves when it ends, and with `sold` the App Store has no version that can be edited. With `named: false`, another system of
 * that app is in review, and its name can't change.
 */
export function demoStores(agent, { published, sold = false, named = !sold }) {
  const files = new Map();
  const keep = (kind) => (bytes) => {
    const key = print(kind, bytes);
    files.set(key, bytes);
    return key;
  };
  const [play, apple] = [keep('sha256'), keep('md5')];
  const address = 'https://trail.example.com';
  const appleTexts = (texts) => ({ support_url: `${address}/help`, marketing_url: address, privacy_url: `${address}/privacy`, ...texts });
  const stores = {
    'trail android': { language: 'en-US', version: null, languages: {
      'en-US': { texts: { title: 'Trail: hiking maps', short_description: 'Find a route, save it, and walk it without a signal.', full_description: ENGLISH }, pictures: { phoneScreenshots: ['map', 'list', 'hill'].map((one) => play(draw(one))), tenInchScreenshots: ['map', 'hill'].map((one) => play(draw(one, 1620, 2880))), featureGraphic: [play(banner())], icon: [play(badge())] } },
      'es-419': { texts: { title: 'Trail: mapas y rutas', short_description: 'Encuentra una ruta y camínala.', full_description: SPANISH }, pictures: { phoneScreenshots: ['hill', 'map', 'saved'].map((one) => play(draw(one))) } },
    } },
    'trail ios': { language: 'en-US', version: { name: sold ? '2.2.0' : '2.3.0', state: sold ? 'READY_FOR_DISTRIBUTION' : 'PREPARE_FOR_SUBMISSION', live: '2.2.0', named }, languages: {
      'en-US': { texts: appleTexts({ name: 'Trail: hiking maps', subtitle: 'Walk without a signal', promotional_text: 'The autumn routes are here: 320 new ones, all of them walked this month.', description: ENGLISH, keywords: 'routes,gps,mountain,outdoors,offline,trekking,walk' }), pictures: { APP_IPHONE_61: ['map', 'list', 'hill', 'heart'].map((one) => apple(draw(one, 1206, 2622))), APP_IPHONE_67: ['map', 'list'].map((one) => apple(draw(one))) } },
      'es-MX': { texts: appleTexts({ name: 'Trail: mapas y rutas', subtitle: 'Camina sin señal', promotional_text: 'Llegaron las rutas de otoño: 320 nuevas.', description: SPANISH, keywords: 'senderismo, gps, montaña, sin conexión, caminata' }), pictures: { APP_IPHONE_61: ['hill', 'map'].map((one) => apple(draw(one, 1206, 2622))) } },
    } },
    'roast android': { language: 'es-419', version: null, languages: { 'es-419': { texts: { title: 'Roast: café para llevar', short_description: 'Pide tu café y pasa a buscarlo.', full_description: 'Pide antes de llegar, y tu café está listo cuando entras.' }, pictures: { phoneScreenshots: ['list', 'heart'].map((one) => play(draw(one, 1080, 2340))) } } } },
  };
  const harbor = (short) => ({ title: 'Harbor: tides and boats', short_description: short, full_description: 'The tides of your port, the wind and the boats that come in, in one place.\n\nIt tells you before the water goes down.' });
  stores['harbor android'] = { language: 'en-US', version: null, languages: { 'en-US': { texts: harbor('The tides of your port, before you go out.'), pictures: { phoneScreenshots: ['tides', 'boats'].map((one) => play(draw(one))), icon: [play(png(512, 512, { background: '#12305a', shapes: [ball(256, 256, 250, '#f7d782')] }))] } } } };
  // This one waits for the review of Apple.
  stores['harbor ios'] = { language: 'en-US', version: { name: '2.4.0', state: 'IN_REVIEW', live: '2.3.1' }, languages: { 'en-US': {
    texts: { name: 'Harbor: tides and boats', subtitle: 'Before you go out', promotional_text: '', description: harbor('').full_description, keywords: 'tides,wind,port,sailing,boats', support_url: 'https://harbor.example.com/help', marketing_url: 'https://harbor.example.com', privacy_url: 'https://harbor.example.com/privacy' },
    pictures: { APP_IPHONE_67: ['tides', 'boats'].map((one) => apple(draw(one))) },
  } } };
  /** What a job took with it, until it ends well. */
  let going = null;

  const { listings } = agent;
  const take = listings.take.bind(listings);
  Object.assign(listings, {
    async read(id, platform) {
      const there = stores[`${id} ${platform}`];
      await new Promise((resolve) => setTimeout(resolve, 900));
      if (!there) throw new DefinitionError(`Google Play doesn't know ${agent.apps.get(id).packages[platform]} yet. The first version is uploaded by hand in Play Console`);
      if (going?.at === `${id} ${platform}` && fs.existsSync(published)) {
        for (const { language, texts, pictures } of going.languages) {
          const one = (there.languages[language] ??= { texts: {}, pictures: {} });
          Object.assign(one.texts, texts);
          Object.assign(one.pictures, pictures);
        }
        going = null;
      }
      const languages = Object.entries(there.languages).map(([language, { texts, pictures }]) => [language, { texts, pictures: Object.fromEntries(Object.entries(pictures).map(([kind, keys]) => [kind, keys.map((key) => ({ key }))])) }]);
      return { ...there, languages: Object.fromEntries(languages) };
    },
    async picture({ key }) {
      if (!files.has(key)) throw new DefinitionError('That picture is no longer there');
      return files.get(key);
    },
    async take(client, run, app, platform, dir) {
      const folder = await take(client, run, app, platform, dir);
      fs.rmSync(published, { force: true });
      const { languages } = JSON.parse(fs.readFileSync(path.join(folder, 'changes.json'), 'utf8'));
      going = { at: `${app.id} ${platform}`, languages: languages.map(({ language, texts, pictures }) => {
        for (const { files: added } of Object.values(pictures)) for (const [key, file] of Object.entries(added)) files.set(key, fs.readFileSync(path.join(folder, file)));
        const text = (field) => fs.readFileSync(path.join(folder, platform === 'android' ? 'metadata/android' : 'metadata', language, `${field}.txt`), 'utf8');
        return { language, texts: Object.fromEntries(Object.keys(texts).map((field) => [field, text(field)])), pictures: Object.fromEntries(Object.entries(pictures).map(([kind, { after }]) => [kind, after])) };
      }) };
      return folder;
    },
  });
}

/** What somebody changed and didn't publish. `call(method, route, body)` asks the panel. */
export async function demoChanges(call, store) {
  if (!store.app('trail')) return;
  // This one was written before somebody changed it in Play Console.
  store.setDraft('roast', 'android', 'es-419', 'title', 'Roast: pide tu café', 'Roast');
  for (const [app, platform] of [['trail', 'android'], ['trail', 'ios'], ['roast', 'android']]) await call('POST', `/api/apps/${app}/listing/read`, JSON.stringify({ platform }));
  const { key } = await call('POST', '/api/apps/trail/listing/android/pictures?kind=phoneScreenshots', draw('saved'));
  const { languages } = store.listing('trail', 'android').data;
  const [first, ...rest] = languages['en-US'].pictures.phoneScreenshots.map((one) => one.key);
  const change = (app, platform, changes) => call('PUT', `/api/apps/${app}/listing/${platform}`, JSON.stringify({ changes }));
  await change('trail', 'android', [{ language: 'en-US', field: 'phoneScreenshots', value: [first, key, ...rest] }, { language: 'es-419', field: 'short_description', value: 'Encuentra una ruta, guárdala y camínala aunque no haya señal.' }]);
  await change('trail', 'ios', [{ language: 'es-MX', field: 'promotional_text', value: 'Llegaron las rutas de otoño: 320 nuevas, todas caminadas este mes.' }]);
}
