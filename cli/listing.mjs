// The store listing of an app from the terminal: what each store has, what isn't published, and changing it one text at a
// time or with files, in the folders of fastlane. Publishing it is an action like the others, and waits for a person.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { when } from '../shared/format.mjs';
import { t } from '../shared/i18n.mjs';
import { BIGGEST, canGo, changesOf, fieldOf, inStore, isLanguage, isNameLocked, isPicture, kindFor, languageName, languagesOf, linesOf, LISTING, pictureIn, picturesSaid, problemsIn } from '../shared/listing.mjs';
import { changeCount, STORE, storeName } from '../shared/notes.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { expand, tilde } from '../agent/config.mjs';
import { apps, client, link, loadState, theApp } from './panel.mjs';
import { answer, bold, dim, fail, json, only, parse, red, say, warn, yellow } from './text.mjs';

/** Reading a store with many languages takes a while. */
const READING = { timeout: 130_000 };
/** What a store said this long ago can be another thing now. */
const OLD = 3600e3;
/** Which picture of a store each exported file is, by its print: what nobody touched isn't uploaded again. */
const LIST = '.fastlane-gui-listing.json';
const TOO_HEAVY = `It weighs too much: here they can be up to ${BIGGEST / 1024 / 1024}MB`;
const OPTIONS = ['platform', 'language', 'set', 'undo', 'keep', 'export', 'import', 'discard', 'reread'];

const print = (kind, bytes) => createHash(kind).update(bytes).digest('hex');
const note = (text) => json || warn(dim(t(text)));

/** Every value of an option that can go more than once: --set title="…" --set subtitle="…". */
function every(args, name) {
  const found = [];
  args.forEach((arg, i) => {
    if (arg.startsWith(`--${name}=`)) found.push(arg.slice(name.length + 3));
    else if (arg === `--${name}` && args[i + 1] !== undefined && !args[i + 1].startsWith('--')) found.push(args[i + 1]);
  });
  return found;
}

// ── the folders of fastlane ──────────────────────────────────────────────────────────────────────────────────────────

/** Where each store has its texts and its pictures, inside of the folder that somebody gives. */
const TEXTS = { android: 'metadata/android', ios: 'metadata' };
const isImage = (name) => /\.(png|jpe?g)$/i.test(name) && !name.startsWith('.');
const inOrder = (folder) => fs.readdirSync(folder).filter(isImage).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((name) => path.join(folder, name));
const isFolder = (folder) => fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() === true;
/** Whether something is inside of a folder also after its links. git keeps them, and the ones of somebody else can go anywhere. */
function isInside(folder, file) {
  const [top, real] = [folder, file].map((one) => fs.realpathSync(one));
  return real === top || real.startsWith(`${top}${path.sep}`);
}
const foldersIn = (folder) => (isFolder(folder) ? fs.readdirSync(folder).filter((name) => isFolder(path.join(folder, name))) : []);

/** The file of a picture, as `supply` and `deliver` call it. */
function pictureFile(platform, language, kind, i, type) {
  const name = `${LISTING.android.pictures[kind]?.fixed ? kind : path.join(kind, `${i + 1}_${language}`)}.${type}`;
  return platform === 'android' ? path.join(TEXTS.android, language, 'images', name) : path.join('screenshots', kind.startsWith('IMESSAGE') ? 'iMessage' : '', language, `${i}_${kind}_${i}.${type}`);
}

/**
 * Leaves the listing in files, as it would be with what isn't published. `bring(platform, key)` gives a picture whole.
 * Returns how many of each there are.
 */
export async function exportTo(folder, stores, bring) {
  const known = {};
  const count = { texts: 0, pictures: 0 };
  fs.mkdirSync(folder, { recursive: true });
  const put = (name, data) => {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!isInside(folder, path.dirname(file))) fail(`${tilde(path.dirname(file))} is a link to another place`, 2);
    // A link that was there goes away, and what it points to stays as it is.
    fs.rmSync(file, { force: true });
    fs.writeFileSync(file, data, { flag: 'wx' });
  };
  for (const [platform, { store, draft }] of Object.entries(stores)) {
    known[platform] = {};
    // Each one is a folder here, and the panel can be on another machine.
    for (const language of languagesOf(store, draft).filter(isLanguage)) {
      const valueOf = (field) => draft[language]?.[field]?.value ?? inStore(platform, store, language, field);
      for (const field of Object.keys(LISTING[platform].texts)) {
        put(path.join(TEXTS[platform], language, `${field}.txt`), `${valueOf(field) ?? ''}\n`);
        count.texts++;
      }
      for (const kind of Object.keys(LISTING[platform].pictures)) {
        for (const [i, key] of (valueOf(kind) ?? []).entries()) {
          const bytes = await bring(platform, key);
          put(pictureFile(platform, language, kind, i, pictureIn(bytes)?.type === 'jpeg' ? 'jpg' : 'png'), bytes);
          known[platform][print('sha256', bytes)] = key;
          count.pictures++;
        }
      }
    }
  }
  put(LIST, `${JSON.stringify(known, null, 1)}\n`);
  return count;
}

/**
 * What the files of a folder say: { android: [{ language, field, value }…], ios: […] }, where the pictures are files. It is
 * the folder that --export leaves, the `fastlane` one of a project, or the project itself. `left` are the ones that nobody
 * knows what to do with, and `away` the ones that aren't read, because they are links to out of there.
 */
export function readFolder(given, platforms = ['android', 'ios']) {
  const folder = [given, path.join(given, 'fastlane')].find((one) => ['metadata', 'screenshots'].some((name) => isFolder(path.join(one, name))));
  if (!folder) return null;
  const found = { android: [], ios: [] };
  const [left, away] = [[], []];
  /** Whether all of them can be read. The folder can come from somebody else, and what it says goes to the panel. */
  const canRead = (...files) => {
    const out = files.filter((file) => !fs.statSync(file, { throwIfNoEntry: false })?.isFile() || !isInside(given, file));
    away.push(...out.map((file) => path.relative(folder, file)));
    if (out.length) return false;
    const heavy = files.find((file) => fs.statSync(file).size > BIGGEST);
    if (heavy) fail(`${tilde(heavy)}: ${t(TOO_HEAVY)}`, 2);
    return true;
  };
  const list = path.join(folder, LIST);
  const known = fs.existsSync(list) && canRead(list) ? JSON.parse(fs.readFileSync(list, 'utf8')) : {};
  for (const platform of platforms) {
    const root = path.join(folder, TEXTS[platform]);
    // For deliver these are the texts of the languages that don't have their own.
    if (isFolder(path.join(root, 'default'))) left.push(path.join(TEXTS[platform], 'default'));
    for (const language of foldersIn(root).filter(isLanguage)) {
      const own = path.join(root, language);
      for (const name of fs.readdirSync(own)) {
        const file = path.join(own, name);
        const field = path.basename(name, '.txt');
        if (isFolder(file)) {
          if (platform !== 'android' || name !== 'images') left.push(path.relative(folder, file));
        } else if (name.endsWith('.txt') && Object.hasOwn(LISTING[platform].texts, field)) {
          if (canRead(file)) found[platform].push({ language, field, value: fs.readFileSync(file, 'utf8').replace(/\r?\n$/, '') });
        } else if (!name.startsWith('.')) left.push(path.relative(folder, file));
      }
      const images = path.join(own, 'images');
      if (platform !== 'android' || !isFolder(images)) continue;
      for (const [kind, { fixed }] of Object.entries(LISTING.android.pictures)) {
        const files = fixed ? inOrder(images).filter((file) => path.parse(file).name === kind).slice(0, 1) : isFolder(path.join(images, kind)) ? inOrder(path.join(images, kind)) : [];
        // A list goes whole: without one of its pictures, it stays as it is.
        if (files.length && canRead(...files)) found.android.push({ language, field: kind, files });
      }
    }
  }
  if (platforms.includes('ios')) {
    for (const [root, more] of [[path.join(folder, 'screenshots'), ''], [path.join(folder, 'screenshots/iMessage'), 'IMESSAGE_']]) {
      for (const language of foldersIn(root).filter(isLanguage)) {
        const kinds = new Map();
        const files = inOrder(path.join(root, language));
        for (const file of canRead(...files) ? files : []) {
          // The name of the ones that fastlane brings says which device they are of. The rest go by their size.
          const picture = pictureIn(fs.readFileSync(file));
          const said = /_((?:IMESSAGE_)?APP_[A-Z0-9_]+?)_\d+\.\w+$/.exec(file)?.[1];
          const device = picture && kindFor(picture, Object.hasOwn(LISTING.ios.pictures, said ?? '') ? said : null);
          if (!device) {
            left.push(path.relative(folder, file));
            continue;
          }
          const kind = device.startsWith('IMESSAGE') ? device : more + device;
          kinds.set(kind, [...(kinds.get(kind) ?? []), file]);
        }
        for (const [field, list] of kinds) found.ios.push({ language, field, files: list });
      }
    }
  }
  return { folder, found, known, left, away };
}

// ── what is said ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** What changes, before and after, for whoever has to say yes to it. */
export function showChanges(platform, changes) {
  for (const { language, field, before, after, added } of changes) {
    say(`  ${bold(t(fieldOf(platform, field).label))}  ${languageName(language)}${added ? `  ${dim(t('new language'))}` : ''}`);
    if (isPicture(platform, field)) say(`    ${picturesSaid(before, after)}  ${dim(`${before.length} → ${after.length}`)}`);
    else if (!after) say(`    ${dim(t('It is left empty'))}`);
    else for (const { is, text } of linesOf(before, after)) say(is === 'out' ? dim(`    - ${text}`) : is === 'in' ? `    + ${text}` : dim(is === 'same' ? `      ${text}` : '      …'));
  }
}

/** What a job takes to its store, or null when it doesn't take any of this. */
export async function listingOf(run) {
  const action = apps.get(run.app)?.actions.find((one) => one.id === run.action);
  return RECIPES[action?.recipe]?.listing ? client.get(`/api/runs/${run.id}/listing`) : null;
}

const short = (text, most) => {
  const line = text.replace(/\s*\n+\s*/g, ' ');
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
};

function showStore(app, platform, one, { language: chosen }) {
  const { store, draft, readAt, files } = one;
  const changes = changesOf(platform, store, draft);
  const problems = problemsIn(platform, store, draft, files);
  const { version } = store;
  say(`${bold(`${app.name}  ${t(STORE[platform])}`)}${version ? `  ${version.name}` : ''}  ${dim(t(when(readAt)))}`);
  const wide = Math.max(...Object.keys(LISTING[platform].texts).map((name) => name.length));
  for (const language of languagesOf(store, draft).filter((code) => !chosen || code === chosen)) {
    say(`\n${bold(languageName(language))}  ${dim(language)}${store.languages[language] ? '' : `  ${yellow(t('Not published yet'))}`}`);
    const changed = (field) => changes.some((change) => change.language === language && change.field === field);
    const valueOf = (field) => draft[language]?.[field]?.value ?? inStore(platform, store, language, field);
    for (const [field, { max }] of Object.entries(LISTING[platform].texts)) {
      const text = valueOf(field) ?? '';
      const later = !canGo(platform, store, field, !store.languages[language]);
      // One language is seen whole. Several, with the beginning of each text.
      say(`  ${changed(field) ? yellow('~') : ' '} ${field.padEnd(wide)}  ${max ? dim(`${text.length}/${max}`.padStart(9)) : ' '.repeat(9)}  ${chosen && text.includes('\n') ? `\n${text.split('\n').map((line) => `      ${line}`).join('\n')}` : short(text, chosen ? 400 : 60) || dim('—')}${later && changed(field) ? dim(`  ${t(isNameLocked(store) ? 'after that review' : 'with the next version')}`) : ''}`);
    }
    for (const kind of Object.keys(LISTING[platform].pictures)) {
      const list = valueOf(kind) ?? [];
      if (list.length || changed(kind)) say(`  ${changed(kind) ? yellow('~') : ' '} ${kind}  ${dim(`${list.length}/${LISTING[platform].pictures[kind].most}`)}`);
    }
  }
  const shown = changes.filter((change) => !chosen || change.language === chosen);
  if (!changes.length) return say(`\n${dim(t('There is nothing to publish'))}`);
  say(`\n${bold(t(`${changeCount(changes.length)} to publish`))}`);
  showChanges(platform, shown);
  for (const problem of problems) say(`  ${problem.stops ? red('✗') : yellow('!')} ${problem.language} ${problem.field}: ${t(problem.text)}`);
  if (changes.some((change) => change.stale)) say(dim(t(`Yours stays with --keep <field>, and the one of the store with --undo <field>`)));
  if (changes.some((change) => change.waits)) say(dim(t(isNameLocked(store) ? "This app is in review for another system, like the Mac. Until that ends, its name, its subtitle and its privacy policy can't change, and it takes no new language" : 'What waits goes with the next version of the App Store')));
  const stops = problems.some((problem) => problem.stops && canGo(platform, store, problem.field));
  if (changes.some((change) => !change.waits)) say(`\n${t(stops ? 'What has a ✗ is turned down by the store: change it before you publish' : `To publish it: fastlane-gui run ${app.id} ${LISTING[platform].action}`)}`);
  if (link()) say(dim(link(`/#/app/${app.id}/listing`)));
}

/** The same thing for a program to read. */
const told = (platform, one) => {
  const { store, draft, files, account, action, readAt } = one;
  const languages = store && Object.fromEntries(languagesOf(store, draft).map((language) => {
    const valueOf = (field) => draft[language]?.[field]?.value ?? inStore(platform, store, language, field);
    return [language, { texts: Object.fromEntries(Object.keys(LISTING[platform].texts).map((field) => [field, valueOf(field) ?? ''])), pictures: Object.fromEntries(Object.keys(LISTING[platform].pictures).map((kind) => [kind, (valueOf(kind) ?? []).length]).filter(([, count]) => count)) }];
  }));
  return { account: account?.name ?? null, readAt, version: store?.version ?? null, language: store?.language ?? null, languages, changes: store ? changesOf(platform, store, draft) : [], problems: store ? problemsIn(platform, store, draft, files) : [], publish: LISTING[platform].action, ready: Boolean(action) };
};

// ── the command ──────────────────────────────────────────────────────────────────────────────────────────────────────

const pictureType = (file) => {
  const bytes = fs.readFileSync(file);
  if (bytes.length > BIGGEST) fail(`${tilde(file)}: ${t(TOO_HEAVY)}`, 2);
  if (!pictureIn(bytes)) fail(`${tilde(file)}: ${t('It has to be a PNG or a JPEG')}`, 2);
  return bytes;
};

export const LISTINGS = {
  async listing(rest) {
    const { words, options } = parse(rest, ['discard', 'reread']);
    only(options, OPTIONS, 'listing');
    const work = ['set', 'undo', 'keep', 'export', 'import', 'discard'].filter((name) => options[name] !== undefined);
    if (work.length > 1) fail(`Only one at a time: --${work.join(', --')}`, 2);
    for (const name of OPTIONS) if (!['discard', 'reread'].includes(name) && (options[name] === true || options[name] === '')) fail(`“--${name}” needs a value`, 2);
    await loadState();
    const app = theApp(words[0]);
    const all = Object.keys(app.listing);
    if (!all.length) fail(`${app.name} has neither an Android package nor an iOS bundle ID: fastlane-gui edit ${app.id} --android <package>`, 2);
    if (options.platform && !all.includes(options.platform)) fail(`${app.name} doesn't go there. It goes to: ${all.join(', ')}`, 2);
    const root = `/api/apps/${app.id}/listing`;

    /** The fields that somebody names, each with its store: none of them is in both. */
    const fields = [...every(rest, 'set').map((one) => one.split('=')[0]), ...[...every(rest, 'undo'), ...every(rest, 'keep')].flatMap((one) => one.split(','))].map((field) => field.trim());
    const storeOf = (field) => all.find((platform) => fieldOf(platform, field)) ?? fail(`“${field}” is unknown. There are: ${all.flatMap((platform) => Object.keys(LISTING[platform].texts)).join(', ')}`, 2);
    const named = [...new Set(fields.map(storeOf))];
    if (named.length > 1) fail(`Only one store at a time: ${fields.join(', ')}`, 2);
    if (options.platform && named.length && named[0] !== options.platform) fail(`“${fields[0]}” is of ${storeName(named[0])}`, 2);
    const wanted = options.platform ? [options.platform] : named.length ? named : all;

    let { stores } = await client.get(root);
    for (const platform of wanted) {
      const { account, readAt } = stores[platform];
      if (!account?.ok) {
        if (wanted.length === 1 && !readAt) fail(`This app has no account of ${storeName(platform)} connected. To connect it: fastlane-gui edit ${app.id} --${platform === 'android' ? 'google' : 'apple'} <account>`, 2);
        continue;
      }
      if (readAt && Date.now() - readAt < OLD && !options.reread) continue;
      note(`Reading ${storeName(platform)}. With many languages it takes a while.`);
      try {
        ({ stores } = await client.post(`${root}/read`, { platform }, READING));
      } catch (error) {
        // What was known is still good to look at, and to write over it.
        if (!readAt) fail(error.message);
        note(`Couldn't read ${storeName(platform)}, so this is what it had ${when(readAt)}: ${error.message}`);
      }
    }
    const known = wanted.filter((platform) => stores[platform].store);
    if (!known.length) fail(`Nobody has read ${storeName(wanted[0])} yet, and what changes is over what it has`);

    const change = async (platform, changes) => {
      if (!changes.length) return;
      await client.request('PUT', `${root}/${platform}`, { json: { changes } });
      // The action that publishes it can be missing in an app from before this was here.
      if (!stores[platform].action) await client.request('PATCH', `/api/apps/${app.id}`, { json: { recipes: [LISTING[platform].action] }, timeout: 130_000 });
    };
    const upload = async (platform, kind, file) => (await (await client.request('POST', `${root}/${platform}/pictures?kind=${kind}`, { body: pictureType(file), timeout: 120_000 })).json().catch(() => null)).key;
    /** The language of what is changed: the one that it says, or the only one that there is. */
    const languageIn = (platform) => {
      const there = languagesOf(stores[platform].store, stores[platform].draft);
      const language = options.language ?? (there.length === 1 ? there[0] : null);
      if (!language) fail(`Say in which language: --language ${there.join('|')}`, 2);
      return language;
    };

    if (options.set !== undefined) {
      const [platform] = named;
      const language = languageIn(platform);
      const changes = [];
      for (const one of every(rest, 'set')) {
        const [field, ...more] = one.split('=');
        if (!more.length) fail(`Say what goes in it: --set ${field}="…"`, 2);
        const value = more.join('=');
        if (isPicture(platform, field)) {
          const keys = [];
          for (const file of value.split(',').map((name) => path.resolve(expand(name.trim())))) {
            if (!fs.existsSync(file)) fail(`Can't find ${tilde(file)}`, 2);
            keys.push(await upload(platform, field, file));
          }
          changes.push({ language, field, value: keys });
        } else changes.push({ language, field, value: value === '-' ? fs.readFileSync(0, 'utf8') : value });
      }
      await change(platform, changes);
    } else if (options.undo !== undefined || options.keep !== undefined) {
      const [platform] = named;
      const language = languageIn(platform);
      await change(platform, fields.map((field) => (options.keep === undefined ? { language, field, value: null } : { language, field, value: stores[platform].draft[language]?.[field]?.value ?? '', keep: true })));
    } else if (options.discard) {
      for (const platform of known) await client.request('DELETE', `${root}/${platform}${options.language ? `?language=${encodeURIComponent(options.language)}` : ''}`);
    } else if (options.export !== undefined) {
      const folder = path.resolve(expand(options.export));
      // Mixed with other files, what somebody took out would come back.
      if (['metadata', 'screenshots'].some((name) => fs.existsSync(path.join(folder, name)))) fail(`${tilde(folder)} already has a listing in it. Say another folder`, 2);
      note(`Bringing the texts and the pictures to ${tilde(folder)}`);
      const count = await exportTo(folder, Object.fromEntries(known.map((platform) => [platform, stores[platform]])), async (platform, key) => Buffer.from(await (await client.request('GET', `${root}/${platform}/pictures/${encodeURIComponent(key)}?size=full`, { timeout: 120_000 })).arrayBuffer()));
      return answer({ app: app.id, folder, ...count }, t(`${count.texts} texts and ${count.pictures} pictures in ${tilde(folder)}. When you finish: fastlane-gui listing ${app.id} --import ${tilde(folder)}`));
    } else if (options.import !== undefined) {
      const given = path.resolve(expand(options.import));
      const read = readFolder(given, known);
      if (!read) fail(`There is no metadata nor screenshots in ${tilde(given)}`, 2);
      for (const platform of known) {
        const { store } = stores[platform];
        const changes = [];
        for (const { language, field, value, files } of read.found[platform].filter((one) => !options.language || one.language === options.language)) {
          if (!files) {
            changes.push({ language, field, value });
            continue;
          }
          const there = inStore(platform, store, language, field) ?? [];
          const keys = [];
          for (const file of files) {
            const bytes = pictureType(file);
            const key = read.known[platform]?.[print('sha256', bytes)] ?? print(platform === 'ios' ? 'md5' : 'sha256', bytes);
            keys.push(there.includes(key) ? key : await upload(platform, field, file).catch((error) => fail(`${tilde(file)}: ${t(error.message)}`)));
          }
          changes.push({ language, field, value: keys });
        }
        await change(platform, changes);
      }
      if (read.left.length) note(`These aren't of a listing, so they were left out: ${read.left.join(', ')}`);
      if (read.away.length) note(`These are links to out of that folder, so nobody read them: ${read.away.join(', ')}`);
    }

    ({ stores } = await client.get(root));
    if (json) return answer({ app: app.id, stores: Object.fromEntries(wanted.map((platform) => [platform, told(platform, stores[platform])])) });
    const speaks = (platform) => !options.language || languagesOf(stores[platform].store, stores[platform].draft).includes(options.language);
    if (!known.some(speaks)) {
      if (!work.length) fail(`It isn't in “${options.language}”. There are: ${[...new Set(known.flatMap((platform) => languagesOf(stores[platform].store, stores[platform].draft)))].join(', ')}`, 2);
      // It was only here, and it was just taken out.
      delete options.language;
    }
    known.filter(speaks).forEach((platform, i) => {
      if (i) say();
      showStore(app, platform, stores[platform], options);
    });
  },
};
