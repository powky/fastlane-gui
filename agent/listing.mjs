// The page of an app in each store: reading it, with the clients of google.mjs and apple.mjs, bringing its pictures in
// small, and leaving on disk what a publication takes, in the folders that supply and deliver read. Nothing here changes a
// store: the lanes of recipes/fastlane/Listing do.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { DefinitionError } from '../shared/definition.mjs';
import { BIGGEST, isPicture, isPlatform, LISTING, openOf, pictureIn, pictureProblems, troubleWith } from '../shared/listing.mjs';
import { t } from '../shared/i18n.mjs';
import { storeName } from '../shared/notes.mjs';
import { accountFor } from '../shared/stores.mjs';
import { appStore } from './apple.mjs';
import { expand, writeFile } from './config.mjs';
import { readText } from './files.mjs';
import { withDraft } from './google.mjs';

/** Where the pictures of the stores are. Nobody goes for one anywhere else. */
const PLACES = /(^|\.)(googleusercontent\.com|ggpht\.com|mzstatic\.com)$/;
/** The long side of a picture, in pixels, for a list and to look at it. Whole, it comes as the store gives it back. */
const SIDES = { small: 480, big: 1800 };

const print = (kind, bytes) => createHash(kind).update(bytes).digest('hex');

/** Does the work of a list a few at a time: a store that is asked for everything at once gets tired of it. */
async function inTurns(list, work, most = 6) {
  const left = [...list];
  await Promise.all(Array.from({ length: most }, async () => {
    while (left.length) await work(left.shift());
  }));
}

/**
 * What Google Play has: { language, version: null, languages: { 'en-US': { texts, pictures } } }. Each picture is
 * { key, url }.
 */
export const readGooglePlay = (id, keyFile) =>
  withDraft(id, keyFile, async ({ get }) => {
    const [details, all] = await Promise.all([get('details'), get('listings')]);
    const languages = Object.fromEntries((all?.listings ?? []).map((one) => [one.language, { texts: { title: one.title ?? '', short_description: one.shortDescription ?? '', full_description: one.fullDescription ?? '' }, pictures: {} }]));
    const asks = Object.keys(languages).flatMap((language) => Object.keys(LISTING.android.pictures).map((kind) => [language, kind]));
    await inTurns(asks, async ([language, kind]) => {
      const images = (await get(`listings/${language}/${kind}`))?.images ?? [];
      if (images.length) languages[language].pictures[kind] = images.map(({ sha256, url }) => ({ key: sha256, url }));
    });
    return { language: details?.defaultLanguage ?? Object.keys(languages)[0] ?? null, version: null, languages };
  });

const newest = (a, b) => (a.attributes.createdDate < b.attributes.createdDate ? 1 : -1);
const stateOf = (one) => one.attributes.appVersionState ?? one.attributes.state;

/**
 * What the App Store has, of the version that can be edited, or of the one for sale when there is none. The same as
 * readGooglePlay, and its `version` is { name, state, live, named }: `named` says whether the name of the app can change now.
 */
export async function readAppStore(id, account) {
  const store = appStore(account);
  const app = await store.app(id);
  if (!app) throw new DefinitionError(`App Store Connect has no app with the bundle ID ${id}. Create it there first`);
  const [versions, infos] = await Promise.all([
    store.all(`/v1/apps/${app.id}/appStoreVersions`, { 'filter[platform]': 'IOS', 'fields[appStoreVersions]': 'versionString,appVersionState,createdDate', limit: '50' }),
    store.all(`/v1/apps/${app.id}/appInfos`, { 'fields[appInfos]': 'state' }),
  ]).then((both) => both.map(({ data }) => data));
  const all = [...versions].sort(newest);
  const [open, live] = [all.find((one) => ['all', 'texts'].includes(openOf(stateOf(one)))), all.find((one) => openOf(stateOf(one)) === 'always')];
  const shown = open ?? live ?? all[0];
  const isLive = (one) => ['READY_FOR_DISTRIBUTION', 'REPLACED_WITH_NEW_INFO'].includes(stateOf(one));
  const info = infos.find((one) => isLive(one) === (shown === live)) ?? infos[0];
  // The same ones as in recipes/fastlane/Listing.
  const named = infos.some((one) => !isLive(one) && !['IN_REVIEW', 'PENDING_RELEASE'].includes(stateOf(one)));

  const [ofVersion, ofApp] = await Promise.all([
    shown ? store.all(`/v1/appStoreVersions/${shown.id}/appStoreVersionLocalizations`, { 'fields[appStoreVersionLocalizations]': 'locale,description,keywords,promotionalText,supportUrl,marketingUrl', limit: '200' }) : { data: [] },
    info ? store.all(`/v1/appInfos/${info.id}/appInfoLocalizations`, { 'fields[appInfoLocalizations]': 'locale,name,subtitle,privacyPolicyUrl', limit: '200' }) : { data: [] },
  ]).then((both) => both.map(({ data }) => data));
  const languages = {};
  const put = (language, texts) => {
    const there = (languages[language] ??= { texts: Object.fromEntries(Object.keys(LISTING.ios.texts).map((field) => [field, ''])), pictures: {} });
    for (const [field, text] of Object.entries(texts)) there.texts[field] = text ?? '';
    return there;
  };
  for (const { attributes: a } of ofApp) put(a.locale, { name: a.name, subtitle: a.subtitle, privacy_url: a.privacyPolicyUrl });
  for (const { attributes: a } of ofVersion) put(a.locale, { promotional_text: a.promotionalText, description: a.description, keywords: a.keywords, support_url: a.supportUrl, marketing_url: a.marketingUrl });
  await inTurns(ofVersion, async ({ id: place, attributes: { locale } }) => {
    const { data: sets, included } = await store.all(`/v1/appStoreVersionLocalizations/${place}/appScreenshotSets`, {
      include: 'appScreenshots', 'fields[appScreenshotSets]': 'screenshotDisplayType,appScreenshots', 'fields[appScreenshots]': 'fileName,sourceFileChecksum,imageAsset', 'limit[appScreenshots]': '50', limit: '50',
    });
    const shots = new Map(included.filter((one) => one.type === 'appScreenshots').map((one) => [one.id, one.attributes]));
    for (const set of sets) {
      const list = (set.relationships?.appScreenshots?.data ?? []).filter(({ id: shot }) => shots.has(shot)).map(({ id: shot }) => {
        const { sourceFileChecksum: sum, imageAsset: image, fileName } = shots.get(shot);
        // One that Apple has no print of goes by the name that it gives it.
        return { key: /^[0-9a-f]{32}$/i.test(sum ?? '') ? sum.toLowerCase() : `id:${shot}`, url: image?.templateUrl ?? null, width: image?.width, height: image?.height, type: /\.jpe?g$/i.test(fileName ?? '') ? 'jpg' : 'png' };
      });
      if (list.length) languages[locale].pictures[set.attributes.screenshotDisplayType] = list;
    }
  });
  return { language: app.language, version: shown ? { name: shown.attributes.versionString, state: stateOf(shown), live: live?.attributes.versionString ?? null, named } : null, languages };
}

/** Where a picture is at that size. The address is the one that the store gave, with the way that each one has to ask for less. */
function addressOf({ url, width, height, type }, size) {
  const side = Object.hasOwn(SIDES, size) ? SIDES[size] : 0;
  if (!url?.includes('{w}')) return url && `${url}=s${side}`;
  const scale = side ? Math.min(1, side / Math.max(width, height)) : 1;
  return url.replace('{w}', String(Math.round(width * scale))).replace('{h}', String(Math.round(height * scale))).replace('{f}', side ? 'jpg' : type);
}

async function bring(address) {
  const { protocol, hostname } = new URL(address);
  if (protocol !== 'https:' || !PLACES.test(hostname)) throw new Error("that picture isn't in a store");
  const answer = await fetch(address, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
  if (!answer.ok) throw new Error(`it answered ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  if (!bytes.length || bytes.length > BIGGEST) throw new Error('it is too big');
  return bytes;
}

/**
 * How many of the first ones of `after` can stay where they are. Google Play shows the pictures in the order they were
 * uploaded, so what stays has to be the beginning of the new list, and the rest goes up again behind it.
 */
export function staying(before, after) {
  let count = 0;
  for (const key of before) if (key === after[count]) count++;
  return count;
}

/** Why a store said no, in the words of what there is to do about it. */
function explained(error, platform, id) {
  if (error instanceof DefinitionError) return error;
  if (platform === 'android' && error.status === 404) return new DefinitionError(`Google Play doesn't know ${id} yet. The first version is uploaded by hand in Play Console`);
  if (platform === 'android' && [401, 403].includes(error.status)) return new DefinitionError(`Google Play doesn't let that account into ${id}. Invite its email in Play Console → Users and permissions`);
  if (platform === 'ios' && [401, 403].includes(error.status)) return new DefinitionError('App Store Connect turns down that key. Check that it is still there, with the “App Manager” role');
  return new DefinitionError(`${storeName(platform, { first: true })} didn't answer: ${error.message}`);
}

export class Listings {
  /** `busy` says whether something of an app is going out now, and `look` waits for the turn of a draft of Google Play. */
  constructor({ base, apps, accounts, busy, look = (id, work) => work() }) {
    Object.assign(this, { folder: path.join(base, 'listings'), apps, accounts, busy, look });
  }

  file(id, platform) {
    return path.join(this.folder, `${id}.${platform}.json`);
  }

  /** What was read last, with where its pictures are: only this Mac knows that. */
  known(id, platform) {
    try {
      return JSON.parse(readText(this.file(id, platform)));
    } catch {
      return null;
    }
  }

  forget(id) {
    for (const platform of Object.keys(LISTING)) fs.rmSync(this.file(id, platform), { force: true });
  }

  /** Reads the page of an app in a store, and gives it without the addresses of its pictures. */
  async read(id, platform) {
    const app = this.apps.get(id);
    if (!app) throw new DefinitionError('That app is gone');
    if (!isPlatform(platform)) throw new DefinitionError('Say which store: android or ios');
    const name = app.packages[platform];
    const account = accountFor(this.accounts.all(), app.setup, platform);
    if (!name || !account) throw new DefinitionError(`This app has no account of ${storeName(platform)} connected`);
    // To ask Google Play a draft is opened, and there is one at a time: the one of what is going out comes first. Something can
    // have started while this waited for its turn.
    const inTurn = () => {
      if (this.busy(id)) throw new DefinitionError('Something of this app is going out now. Read it again when it ends');
      return readGooglePlay(name, expand(account.key));
    };
    const there = await (platform === 'android' ? this.look(name, async () => inTurn()) : readAppStore(name, { ...account, key: expand(account.key) })).catch((error) => {
      throw explained(error, platform, name);
    });
    writeFile(this.file(id, platform), JSON.stringify(there));
    const clean = (pictures) => Object.fromEntries(Object.entries(pictures).map(([kind, list]) => [kind, list.map(({ key }) => ({ key }))]));
    return { ...there, languages: Object.fromEntries(Object.entries(there.languages).map(([language, { texts, pictures }]) => [language, { texts, pictures: clean(pictures) }])) };
  }

  /** A picture of a store, by its key. Where it is comes from what was read here, and never from the panel. */
  async picture({ app, platform, key, size }) {
    if (!isPlatform(platform) || !this.apps.get(app)) throw new DefinitionError('That app is gone');
    const found = Object.values(this.known(app, platform)?.languages ?? {}).flatMap(({ pictures }) => Object.values(pictures).flat()).find((one) => one.key === key);
    const address = found && addressOf(found, size);
    if (!address) throw new DefinitionError('That picture is no longer there');
    return bring(address).catch((error) => {
      throw new DefinitionError(`Couldn't bring the picture from the store: ${error.message}`);
    });
  }

  /**
   * What a job takes to a store, as the folders that supply and deliver read: metadata/android/en-US/title.txt,
   * metadata/en-US/name.txt, screenshots/en-US/0_APP_IPHONE_67_0.png… Next to them, changes.json says what was there before
   * and in which order the pictures go. The panel says what it is, and here everything of it is looked at again.
   */
  async take(client, run, app, platform, dir) {
    const plan = await client.get(`/agent/runs/${run}/listing`);
    const trouble = plan.platform === platform ? troubleWith(plan) : 'it is of another store';
    if (trouble) throw new Error(`What the panel sent can't be published: ${trouble}`);
    const folder = path.join(dir, 'listing');
    const texts = path.join(folder, platform === 'android' ? 'metadata/android' : 'metadata');
    const notes = [];
    const languages = new Map();
    for (const { language, field, before, after, added } of plan.changes) {
      if (!languages.has(language)) languages.set(language, { language, added: added === true, texts: {}, pictures: {} });
      const goes = languages.get(language);
      if (!isPicture(platform, field)) {
        writeFile(path.join(texts, language, `${field}.txt`), after);
        goes.texts[field] = before;
        continue;
      }
      const keep = platform === 'android' ? staying(before, after) : 0;
      const files = {};
      for (const [i, key] of after.entries()) {
        const isNew = !before.includes(key);
        // The App Store changes their order without uploading them again.
        if (!isNew && (platform === 'ios' || i < keep)) continue;
        const bytes = isNew ? await this.fromPanel(client, run, platform, field, key, plan.files[key]) : await this.picture({ app: app.id, platform, key, size: 'full' });
        const type = pictureIn(bytes)?.type;
        if (!type) throw new Error("The store didn't give back a picture that has to go up again");
        if (!isNew && print('sha256', bytes) !== key) notes.push(t(`Google Play gives back a copy of picture ${i + 1} of ${language}, and not the same file: it may have lost some quality`));
        const name = platform === 'ios' ? path.join('screenshots', field.startsWith('IMESSAGE') ? 'iMessage' : '', language, `${i}_${field}_${i}`) : path.join('metadata/android', language, 'images', LISTING.android.pictures[field].fixed ? field : path.join(field, `${i + 1}_${language}`));
        files[key] = `${name}.${type === 'png' ? 'png' : 'jpg'}`;
        writeFile(path.join(folder, files[key]), bytes);
      }
      goes.pictures[field] = { before, after, keep, files };
    }
    writeFile(path.join(folder, 'changes.json'), JSON.stringify({ app: app.packages[platform], version: plan.version ?? null, notes, languages: [...languages.values()] }));
    return folder;
  }

  /** A picture that somebody added, which has to be the one that it says. */
  async fromPanel(client, run, platform, kind, key, said) {
    const bytes = Buffer.from(await (await client.request('GET', `/agent/runs/${run}/listing/${encodeURIComponent(key)}`, { timeout: 120_000 })).arrayBuffer());
    const found = pictureIn(bytes);
    const right = found && print('sha256', bytes) === said.sha256 && print(platform === 'ios' ? 'md5' : 'sha256', bytes) === key;
    const wrong = right ? pictureProblems(platform, kind, { ...found, size: bytes.length }).find((one) => one.stops)?.text : 'it is not the one that was asked for';
    if (wrong) throw new Error(`A picture can't be published: ${wrong}`);
    return bytes;
  }
}
