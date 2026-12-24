// The page of an app in each store, as the panel keeps it: what the store said last, what somebody changed here and isn't
// published, and the pictures that wait for it. The panel never talks to a store. The Mac reads it, and publishing it is
// a job like the others, that takes what there was when it was asked.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  BIGGEST, changesOf, fieldOf, inStore, isLanguage, isNameLocked, isPicture, isPlatform, kindFor, languagesOf, LISTING, LONGEST, openOf, pictureIn, pictureProblems, problemsIn, same, tidy,
} from '../shared/listing.mjs';
import { storeName } from '../shared/notes.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { accountFor } from '../shared/stores.mjs';
import { HttpError, readBytes, readJson, send } from './http.mjs';
import { withoutAlpha } from './picture.mjs';

const PATIENCE = 120_000;
/** What can wait here to be published, among all the apps. */
const MOST_PICTURES = 500;
const MOST_BYTES = 500 * 1024 * 1024;
/** One that somebody just brought isn't in any list yet. */
const GRACE = 3600e3;
/** An app that leaves the panel and comes back the same day finds what it had. */
const REMEMBER = 24 * 3600e3;
/** How many pictures of the stores are kept in small, to see them again without the Mac. */
const MOST_SEEN = 400;
const SIZES = ['small', 'big', 'full'];

const print = (kind, bytes) => createHash(kind).update(bytes).digest('hex');
/** What a browser can show, by its first bytes. A store can answer with any of the three. */
const typeOf = (bytes) => pictureIn(bytes)?.type ?? (bytes.length > 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null);

/** What the Mac says that a store has, with only what is known of it. */
function readStore(platform, said) {
  const languages = {};
  for (const [language, there] of Object.entries(said?.languages ?? {}).slice(0, 120)) {
    if (!isLanguage(language)) continue;
    const pictures = {};
    for (const kind of Object.keys(LISTING[platform].pictures)) {
      const list = (Array.isArray(there?.pictures?.[kind]) ? there.pictures[kind] : []).filter((one) => /^[\w:-]{1,100}$/.test(one?.key ?? '')).slice(0, 40).map(({ key }) => ({ key }));
      if (list.length) pictures[kind] = list;
    }
    languages[language] = { texts: Object.fromEntries(Object.keys(LISTING[platform].texts).map((field) => [field, String(there?.texts?.[field] ?? '').slice(0, 20_000)])), pictures };
  }
  const { name, state, live, named } = said?.version ?? {};
  return {
    language: isLanguage(said?.language) ? said.language : Object.keys(languages)[0] ?? null,
    version: platform === 'ios' && name ? { name: String(name).slice(0, 40), state: String(state).slice(0, 60), open: openOf(state), live: live ? String(live).slice(0, 40) : null, named: named !== false } : null,
    languages,
  };
}

export function createListings({ store, data, agent, accounts, announce, now, log }) {
  const folder = path.join(data, 'pictures');
  const seen = path.join(folder, 'seen');
  fs.mkdirSync(seen, { recursive: true, mode: 0o700 });

  /** It goes up each time that something changes, so a page knows whether it has the latest. */
  let turn = now();
  const stamps = new Map();
  const summaries = new Map();
  const reading = new Map();
  const at = (app, platform) => `${app} ${platform}`;
  function touch(app, platform) {
    stamps.set(at(app, platform), ++turn);
    summaries.delete(at(app, platform));
    announce(app);
  }

  const theApp = (id) => {
    const app = store.app(id);
    if (!app) throw new HttpError(404, `There is no app “${id}”`);
    return app;
  };
  const theStore = (platform) => {
    if (!isPlatform(platform)) throw new HttpError(400, 'Say which store: android or ios');
    return platform;
  };
  const platformsOf = (app) => Object.keys(LISTING).filter((platform) => app.definition.packages[platform]);
  const accountOf = (app, platform) => accountFor(accounts(), app.definition.setup, platform);
  const publisherOf = (app, platform) => app.definition.actions.find((action) => action.recipe === LISTING[platform].action) ?? null;
  const fileOf = ({ sha256, type }) => path.join(folder, `${sha256}.${type}`);
  /** A picture that somebody brought. A database that came back from a copy can name some that aren't here any more. */
  const broughtBy = (platform, key) => {
    const one = store.picture(platform, key);
    return one && fs.existsSync(fileOf(one)) ? one : null;
  };

  /** The pictures of a draft that are here, by their key. */
  function filesIn(platform, draft) {
    const keys = Object.values(draft).flatMap((fields) => Object.entries(fields).filter(([field]) => isPicture(platform, field)).flatMap(([, { value }]) => value));
    return Object.fromEntries([...new Set(keys)].flatMap((key) => {
      const one = broughtBy(platform, key);
      return one ? [[key, { sha256: one.sha256, type: one.type, size: one.size, width: one.width, height: one.height }]] : [];
    }));
  }

  /** What tells a list of changes from another one: whoever says yes to one doesn't say it to the next. */
  const markOf = (platform, there, draft) => print('sha256', JSON.stringify(there ? changesOf(platform, there, draft).map(({ language, field, before, after }) => [language, field, before, after]) : [])).slice(0, 24);

  // ── what is seen of it ────────────────────────────────────────────────────

  /** What the page of an app says of its listing in one line. */
  function summary(app) {
    return Object.fromEntries(platformsOf(app).map((platform) => {
      const id = at(app.id, platform);
      if (!summaries.has(id)) {
        const known = store.listing(app.id, platform);
        const draft = store.draft(app.id, platform);
        summaries.set(id, { readAt: known?.readAt ?? null, open: known?.data.version?.open ?? null, languages: languagesOf(known?.data, draft), changes: known ? changesOf(platform, known.data, draft).length : 0 });
      }
      return [platform, { ...summaries.get(id), stamp: stamps.get(id) ?? 0 }];
    }));
  }

  function view(app) {
    return {
      stores: Object.fromEntries(platformsOf(app).map((platform) => {
        const known = store.listing(app.id, platform);
        const draft = store.draft(app.id, platform);
        const account = accountOf(app, platform);
        return [platform, {
          account: account && { name: account.name, ok: account.ok, email: account.email }, action: publisherOf(app, platform)?.id ?? null,
          readAt: known?.readAt ?? null, store: known?.data ?? null, draft, files: filesIn(platform, draft), mark: markOf(platform, known?.data, draft), stamp: stamps.get(at(app.id, platform)) ?? 0,
        }];
      })),
    };
  }

  // ── what the store has, and what is different here ────────────────────────

  /** What was changed here and the store already says is no longer a change. */
  function settle(app, platform, there) {
    for (const [language, fields] of Object.entries(store.draft(app, platform))) {
      for (const [field, { value }] of Object.entries(fields)) if (!fieldOf(platform, field) || same(platform, field, value, inStore(platform, there, language, field))) store.dropDraft(app, platform, language, field);
    }
  }

  /** Asks the Mac what the store has now. Two that ask at once wait for the same answer. */
  function read(app, platform) {
    const id = at(app.id, platform);
    if (!accountOf(app, platform)?.ok) throw new HttpError(409, `This app has no account of ${storeName(platform)} connected`);
    if (!reading.has(id)) {
      reading.set(id, (async () => {
        const there = readStore(platform, await agent.ask('listing', { app: app.id, platform }, PATIENCE));
        store.saveListing(app.id, platform, there);
        settle(app.id, platform, there);
        touch(app.id, platform);
      })().finally(() => reading.delete(id)));
    }
    return reading.get(id);
  }

  /** One change: a text, a list of pictures by their keys, or null to go back to what the store has. */
  function write(app, platform, there, draft, { language, field, value, keep }) {
    if (!isLanguage(language) || !(there.languages[language] || LISTING[platform].languages.includes(language))) throw new HttpError(400, `${storeName(platform, { first: true })} doesn't have the language “${String(language).slice(0, 20)}”`);
    const about = typeof field === 'string' ? fieldOf(platform, field) : null;
    if (!about) throw new HttpError(400, `${storeName(platform, { first: true })} doesn't have “${String(field).slice(0, 40)}”`);
    const present = inStore(platform, there, language, field);
    const old = draft[language]?.[field] ?? null;
    if (value === null) return store.dropDraft(app.id, platform, language, field);
    let next = value;
    if (keep) {
      // Somebody changed it in the store, and what is here stays: from now on it is over what the store has now.
      if (!old) throw new HttpError(409, 'There is nothing changed there');
      next = isPicture(platform, field) ? old.value.filter((key) => present?.includes(key) || broughtBy(platform, key)) : old.value;
    } else if (isPicture(platform, field)) {
      if (!Array.isArray(next) || !next.every((key) => typeof key === 'string') || next.length > 40) throw new HttpError(400, "The list of pictures can't be read");
      if (next.length > about.most) throw new HttpError(400, about.most === 1 ? 'Only one goes here' : `Up to ${about.most} go here`);
      for (const key of next) {
        if (present?.includes(key)) continue;
        const file = broughtBy(platform, key);
        if (!file) throw new HttpError(404, 'That picture is no longer here: add it again');
        const wrong = pictureProblems(platform, field, file).find((one) => one.stops);
        if (wrong) throw new HttpError(422, wrong.text);
      }
      if (new Set(next).size < next.length) throw new HttpError(400, 'That picture is already there');
    } else {
      if (typeof next !== 'string' || next.length > LONGEST) throw new HttpError(400, `The text can have up to ${LONGEST} characters`);
      next = tidy(about, next);
    }
    if (same(platform, field, next, present)) store.dropDraft(app.id, platform, language, field);
    else store.setDraft(app.id, platform, language, field, next, old && !keep ? old.base : present);
  }

  function change(app, platform, changes) {
    if (!Array.isArray(changes) || !changes.length || changes.length > 3000) throw new HttpError(400, 'Say what to change');
    const known = store.listing(app.id, platform);
    if (!known) throw new HttpError(409, `Nobody has read ${storeName(platform)} yet, and what changes is over what it has`);
    // All of them or none: half a folder would be worse than nothing.
    store.transaction(() => {
      const draft = store.draft(app.id, platform);
      for (const one of changes) write(app, platform, known.data, draft, one ?? {});
    });
    touch(app.id, platform);
    const draft = store.draft(app.id, platform);
    return { draft, files: filesIn(platform, draft), mark: markOf(platform, known.data, draft), stamp: stamps.get(at(app.id, platform)) };
  }

  // ── the pictures ──────────────────────────────────────────────────────────

  /** Takes a picture that somebody brings. Its name is its print, so nothing of the one that it had gets here. */
  async function bring(req, platform, wanted) {
    let bytes = await readBytes(req, BIGGEST);
    let found = pictureIn(bytes);
    if (!found) throw new HttpError(415, 'It has to be a PNG or a JPEG');
    const kind = wanted ?? (platform === 'ios' ? kindFor(found) : null);
    if (!kind && platform === 'ios') throw new HttpError(422, `It isn't of the size of any device of the App Store: it is ${found.width}×${found.height}px`);
    if (!isPicture(platform, kind)) throw new HttpError(400, `${storeName(platform, { first: true })} doesn't have “${String(kind).slice(0, 40)}”`);
    const wrongIn = (picture) => pictureProblems(platform, kind, picture).find((one) => one.stops);
    const early = wrongIn({ ...found, size: bytes.length, alpha: false });
    if (early) throw new HttpError(422, early.text);
    // The ones of a simulator come with room for a transparency that they don't use, and the stores turn them down.
    const flat = found.alpha && !LISTING[platform].pictures[kind].alpha ? await withoutAlpha(bytes).catch(() => null) : null;
    if (flat) [bytes, found] = [flat, pictureIn(flat)];
    const picture = { ...found, size: bytes.length, sha256: print('sha256', bytes), md5: print('md5', bytes) };
    const wrong = wrongIn(picture);
    if (wrong) throw new HttpError(422, wrong.text);
    const here = store.pictures();
    if (!here.some((one) => one.sha256 === picture.sha256) && (here.length >= MOST_PICTURES || here.reduce((sum, one) => sum + one.size, 0) + picture.size > MOST_BYTES)) {
      throw new HttpError(413, 'There are too many pictures waiting to be published: publish some, or discard them');
    }
    const partial = `${fileOf(picture)}.partial`;
    fs.writeFileSync(partial, bytes, { mode: 0o600 });
    fs.renameSync(partial, fileOf(picture));
    store.addPicture(picture);
    const { sha256, md5, alpha, ...facts } = picture;
    return { key: platform === 'ios' ? md5 : sha256, kind, flattened: Boolean(flat), picture: facts };
  }

  const isThere = (known, key) => Object.values(known?.data.languages ?? {}).some(({ pictures }) => Object.values(pictures).some((list) => list.some((one) => one.key === key)));

  /** A picture, from here or from its store. The ones of a store come through the Mac, and in small they stay for a while. */
  async function show(app, platform, key, size) {
    const own = broughtBy(platform, key);
    if (own) return fs.readFileSync(fileOf(own));
    if (!isThere(store.listing(app.id, platform), key)) throw new HttpError(404, 'That picture is no longer there');
    const kept = path.join(seen, print('sha256', at(platform, key)));
    if (size === 'small' && fs.existsSync(kept)) return fs.readFileSync(kept);
    const bytes = await agent.ask('listing-picture', { app: app.id, platform, key, size }, PATIENCE);
    if (!Buffer.isBuffer(bytes) || !typeOf(bytes)) throw new HttpError(502, "The store didn't give back a picture");
    if (size === 'small') {
      fs.writeFileSync(kept, bytes, { mode: 0o600 });
      const all = fs.readdirSync(seen).map((name) => path.join(seen, name));
      if (all.length > MOST_SEEN) for (const old of all.sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs).slice(0, -MOST_SEEN)) fs.rmSync(old, { force: true });
    }
    return bytes;
  }

  /** Deletes what nobody uses any more: the pictures that are in no list, and what was kept of the apps that left. */
  function tidyUp() {
    store.forgetListings(now() - REMEMBER);
    const used = new Set(store.picturesInUse().flatMap(({ platform, keys }) => keys.map((key) => store.picture(platform, key)?.sha256)));
    const here = new Set();
    for (const one of store.pictures()) {
      if (used.has(one.sha256) || now() - one.added_at < GRACE) here.add(path.basename(fileOf(one)));
      else store.dropPicture(one.sha256);
    }
    for (const name of fs.readdirSync(folder)) if (name !== 'seen' && !here.has(name)) fs.rmSync(path.join(folder, name), { force: true });
  }

  // ── publishing it ─────────────────────────────────────────────────────────

  /**
   * What a publication takes with it, or null when the action isn't one of these. What changes after this is for the next
   * one. `seen` is the mark of the list that whoever asks had in front, if they had one.
   */
  function planFor(app, action, seen = null) {
    if (!RECIPES[action.recipe]?.listing) return null;
    const { platform } = action;
    const known = store.listing(app.id, platform);
    const draft = store.draft(app.id, platform);
    if (seen !== null && seen !== markOf(platform, known?.data, draft)) throw new HttpError(409, 'It changed a moment ago. Look at what goes out now before you say yes', { changed: true });
    const files = filesIn(platform, draft);
    const all = known ? changesOf(platform, known.data, draft) : [];
    if (!all.length) throw new HttpError(409, 'There is nothing to publish: change something in the store listing first');
    const changes = all.filter((change) => !change.waits);
    if (!changes.length) throw new HttpError(409, isNameLocked(known.data) ? 'What you changed waits until another system of this app comes out of its review' : 'What you changed waits for the next version of the App Store');
    const goes = new Set(changes.map(({ language, field }) => `${language} ${field}`));
    const wrong = problemsIn(platform, known.data, draft, files).find(({ stops, language, field }) => stops && (goes.has(`${language} ${field}`) || !draft[language]?.[field]));
    if (wrong) throw new HttpError(409, `“${fieldOf(platform, wrong.field).label}” in ${wrong.language}: ${wrong.text}`);
    const needed = new Set(changes.filter(({ field }) => isPicture(platform, field)).flatMap(({ before, after }) => after.filter((key) => !before.includes(key))));
    return {
      platform, version: known.data.version && { name: known.data.version.name, open: known.data.version.open, named: known.data.version.named !== false }, changes: changes.map(({ language, field, before, after, added }) => ({ language, field, before, after, added })),
      files: Object.fromEntries(Object.entries(files).filter(([key]) => needed.has(key))),
    };
  }

  /** What went out is no longer a change, unless somebody went on writing after asking for it. */
  function ended(run) {
    const plan = store.plan(run.id);
    if (!plan) return;
    const { platform } = plan;
    const known = store.listing(run.app, platform);
    if (run.status === 'ok' && known) {
      const draft = store.draft(run.app, platform);
      for (const { language, field, after } of plan.changes) {
        const there = (known.data.languages[language] ??= { texts: {}, pictures: {} });
        if (isPicture(platform, field)) there.pictures[field] = after.map((key) => ({ key }));
        else there.texts[field] = after;
        const later = draft[language]?.[field];
        if (later) store.setDraft(run.app, platform, language, field, later.value, after);
      }
      store.saveListing(run.app, platform, known.data, known.readAt);
      settle(run.app, platform, known.data);
      touch(run.app, platform);
    }
    // One of the App Store can stay half way, so the store has the last word also when it failed.
    const app = store.app(run.app);
    if (!app || !agent.online || !accountOf(app, platform)?.ok) return;
    // Somebody may be reading it since before it ended: that answer can be of how it was.
    Promise.resolve(reading.get(at(app.id, platform))).catch(() => {}).then(() => read(app, platform)).catch((error) => log(`listing of ${run.app}: ${error.message}`));
  }

  const planOf = (id) => {
    const plan = store.plan(id);
    if (!plan) throw new HttpError(404, "That job doesn't publish a store listing");
    return plan;
  };

  // ── routes ────────────────────────────────────────────────────────────────

  const KEY = '([\\w:-]{1,100})';
  const PLATFORM = '(android|ios)';
  /** The ones of the panel, with its ways of saying an app and a job: [method, path, who, handler]. */
  const routes = (APP, RUN) => [
    ['GET', `/api/apps/${APP}/listing`, 'user', ({ params: [id] }) => view(theApp(id))],
    ['POST', `/api/apps/${APP}/listing/read`, 'user', async ({ req, params: [id] }) => {
      const { platform } = await readJson(req, 4096);
      await read(theApp(id), theStore(platform));
      return view(theApp(id));
    }],
    ['PUT', `/api/apps/${APP}/listing/${PLATFORM}`, 'user', async ({ req, params: [id, platform] }) => {
      const { changes } = await readJson(req, 4 * 1024 * 1024);
      return change(theApp(id), platform, changes);
    }],
    ['DELETE', `/api/apps/${APP}/listing/${PLATFORM}`, 'user', ({ url, params: [id, platform] }) => {
      store.dropDraft(theApp(id).id, platform, url.searchParams.get('language'));
      touch(id, platform);
      tidyUp();
      return view(theApp(id));
    }],
    ['POST', `/api/apps/${APP}/listing/${PLATFORM}/pictures`, 'user', ({ req, url, params: [id, platform] }) => {
      theApp(id);
      return bring(req, platform, url.searchParams.get('kind'));
    }],
    ['GET', `/api/apps/${APP}/listing/${PLATFORM}/pictures/${KEY}`, 'user', async ({ res, url, params: [id, platform, key] }) => {
      const size = url.searchParams.get('size') ?? 'small';
      if (!SIZES.includes(size)) throw new HttpError(400, 'The size is small, big or full');
      const bytes = await show(theApp(id), platform, key, size);
      send(res, 200, bytes, { 'Content-Type': `image/${typeOf(bytes)}` });
    }],
    ['GET', `/api/runs/${RUN}/listing`, 'user', ({ params: [id] }) => planOf(id)],

    ['GET', `/agent/runs/${RUN}/listing`, 'mac', ({ params: [id] }) => planOf(id)],
    ['GET', `/agent/runs/${RUN}/listing/${KEY}`, 'mac', ({ res, params: [id, key] }) => {
      const file = Object.hasOwn(planOf(id).files, key) ? planOf(id).files[key] : null;
      if (!file || !fs.existsSync(fileOf(file))) throw new HttpError(404, 'That picture is no longer here: add it again');
      send(res, 200, fs.readFileSync(fileOf(file)), { 'Content-Type': 'application/octet-stream' });
    }],
    // A picture comes as it is: in JSON it would weigh a third more.
    ['PUT', '/agent/replies/([0-9a-f]{16})', 'mac', async ({ req, params: [id] }) => {
      agent.answer(id, { ok: true, result: await readBytes(req, BIGGEST) });
      return { ok: true };
    }],
  ];

  return { summary, routes, planFor, ended, tidyUp };
}
