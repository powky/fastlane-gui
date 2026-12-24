// The page of an app in each store: which texts and pictures it has, what each store takes of them, and what usually gets
// them turned down. The page, the command, the panel and the Mac check with these same rules.
//
// The names of the texts and of the kinds of pictures are the ones of the files of fastlane: title.txt, promotional_text.txt,
// phoneScreenshots/… A picture goes by its key, which is the print that its store keeps of the file: a SHA-256 in Google
// Play and an MD5 in the App Store. So the same file is the same picture, wherever it comes from.

import { locale, t } from './i18n.mjs';
import { storeName } from './notes.mjs';

const MB = 1024 * 1024;
/** No picture is bigger than this, whatever its store says. */
export const BIGGEST = 15 * MB;
/** What the panel keeps of a text that somebody is still writing, even if its store takes less. */
export const LONGEST = 8000;

const device = (label, like, ...exact) => ({ label, like, most: 10, exact });
const SCALED = 'Without any, the App Store uses the ones of another size.';
/** Each kind of device of the App Store, with its sizes in pixels. They go standing or lying. */
const APPLE = {
  APP_IPHONE_61: { ...device('iPhone 6.3″', '18 Pro, 17, 16, 15, 14 Pro', [1206, 2622], [1179, 2556]), help: 'Apple asks for at least one of this size.' },
  APP_IPHONE_67: { ...device('iPhone 6.9″', '18 Pro Max, Air, 16 Plus', [1320, 2868], [1290, 2796], [1260, 2736]), help: SCALED },
  APP_IPAD_PRO_3GEN_129: { ...device('iPad 13″', 'Pro, Air', [2064, 2752], [2048, 2732]), help: 'Apple asks for them when the app runs on iPad.' },
  // One set for its two screens, as fastlane sends them since 2.241.1: https://github.com/fastlane/fastlane/pull/30444. The
  // ones from before don't know its name, but their client takes it as it comes.
  APP_IPHONE_DUO: { ...device('iPhone Duo', 'closed and open', [1398, 2034], [2007, 2853]), help: 'From April 2027, Apple asks for them when the app is built with iOS 27.1 or later.' },
  APP_IPHONE_65: device('iPhone 6.5″', '14 Plus, 13 Pro Max, 11', [1284, 2778], [1242, 2688]),
  APP_IPHONE_58: device('iPhone 6.1″', '17e, 14, 13, 12, X', [1170, 2532], [1125, 2436], [1080, 2340]),
  APP_IPHONE_55: device('iPhone 5.5″', '8 Plus, 7 Plus', [1242, 2208]),
  APP_IPHONE_47: device('iPhone 4.7″', 'SE, 8, 7', [750, 1334]),
  APP_IPHONE_40: device('iPhone 4″', 'SE (2016), 5s', [640, 1136], [640, 1096], [600, 1136]),
  APP_IPHONE_35: device('iPhone 3.5″', '4s', [640, 960], [640, 920], [600, 960]),
  APP_IPAD_PRO_3GEN_11: device('iPad 11″', 'Pro, Air, mini', [1668, 2420], [1668, 2388], [1640, 2360], [1512, 2316], [1488, 2266]),
  APP_IPAD_PRO_129: device('iPad 12.9″', 'Pro (2017)', [2048, 2732]),
  APP_IPAD_105: device('iPad 10.5″', 'Pro (2017), Air (2019)', [1668, 2224]),
  APP_IPAD_97: device('iPad 9.7″', 'Pro (2016), Air 2', [1536, 2048], [1536, 2008], [1496, 2048], [768, 1024], [768, 1004], [748, 1024]),
  APP_WATCH_ULTRA: device('Apple Watch Ultra', 'Ultra 4, Ultra', [422, 514], [410, 502]),
  APP_WATCH_SERIES_10: device('Apple Watch Series 10', '12, 11, 10', [416, 496]),
  APP_WATCH_SERIES_7: device('Apple Watch Series 7', '9, 8, 7', [396, 484]),
  APP_WATCH_SERIES_4: device('Apple Watch Series 4', 'SE, 6, 5, 4', [368, 448]),
  APP_WATCH_SERIES_3: device('Apple Watch Series 3', '3, 2, 1', [312, 390]),
};
/** The first ones are the ones that Apple asks for, or that almost everybody has. */
const MAIN = 3;

/**
 * What each store takes. Of a text: how long it can be, whether it can be empty, whether it has several lines or is an
 * address, and in the App Store whether it is of the app and not of a version, and whether it can always be changed. Of a kind of pictures:
 * how many, which sizes, and how much each one can weigh. A `rare` kind only shows up when there is something in it.
 */
export const LISTING = {
  android: {
    action: 'google-play-listing',
    texts: {
      title: { label: 'Name', max: 30, required: true },
      short_description: { label: 'Short description', max: 80, required: true, help: 'The line that people read under the name before they open the rest.' },
      full_description: { label: 'Full description', max: 4000, required: true, lines: true },
    },
    pictures: {
      phoneScreenshots: { label: 'Phone', most: 8, sides: [320, 3840], ratio: 2.3, weight: 8 * MB, help: 'With four or more from 1080px, Google Play can recommend the app in more places.' },
      sevenInchScreenshots: { label: '7-inch tablet', most: 8, sides: [320, 7680], ratio: 2.3, weight: 8 * MB, tablet: true },
      tenInchScreenshots: { label: '10-inch tablet', most: 8, sides: [320, 7680], ratio: 2.3, weight: 8 * MB, tablet: true },
      featureGraphic: { label: 'Feature graphic', most: 1, exact: [[1024, 500]], fixed: true, required: true, help: 'The cover that Google Play shows when it recommends the app.' },
      icon: { label: 'Icon', most: 1, exact: [[512, 512]], fixed: true, weight: MB, types: ['png'], alpha: true, required: true },
      wearScreenshots: { label: 'Watch', most: 8, sides: [384, 3840], weight: 8 * MB, rare: true },
      tvScreenshots: { label: 'TV', most: 8, sides: [320, 3840], weight: 8 * MB, rare: true },
      tvBanner: { label: 'TV banner', most: 1, exact: [[1280, 720]], fixed: true, rare: true },
    },
    // https://support.google.com/googleplay/android-developer/answer/9844778
    languages: 'en-US/es-419/es-ES/es-US/pt-BR/pt-PT/fr-FR/fr-CA/de-DE/it-IT/en-GB/en-AU/en-CA/en-IN/en-SG/en-ZA/af/am/ar/az-AZ/be/bg/bn-BD/ca/cs-CZ/da-DK/el-GR/et/eu-ES/fa/fa-AE/fa-AF/fa-IR/fi-FI/fil/gl-ES/gu/hi-IN/hr/hu-HU/hy-AM/id/is-IS/iw-IL/ja-JP/ka-GE/kk/km-KH/kn-IN/ko-KR/ky-KG/lo-LA/lt/lv/mk-MK/ml-IN/mn-MN/mr-IN/ms/ms-MY/my-MM/ne-NP/nl-NL/no-NO/pa/pl-PL/rm/ro/ru-RU/si-LK/sk/sl/sq/sr/sv-SE/sw/ta-IN/te-IN/th/tr-TR/uk/ur/vi/zh-CN/zh-HK/zh-TW/zu'.split('/'),
  },
  ios: {
    action: 'app-store-listing',
    texts: {
      name: { label: 'Name', max: 30, min: 2, required: true, of: 'app' },
      subtitle: { label: 'Subtitle', max: 30, of: 'app', help: 'The line that goes under the name.' },
      promotional_text: { label: 'Promotional text', max: 170, lines: true, always: true, help: 'It goes above the description. It is the only text that can change without a new version.' },
      description: { label: 'Description', max: 4000, required: true, lines: true },
      keywords: { label: 'Keywords', max: 100, required: true, help: 'What people search for, separated by commas and without spaces. Nobody sees them.' },
      support_url: { label: 'Support page', required: true, address: true },
      marketing_url: { label: 'Website', address: true },
      privacy_url: { label: 'Privacy policy', address: true, of: 'app', asked: true },
    },
    pictures: {
      ...Object.fromEntries(Object.entries(APPLE).map(([kind, one], i) => [kind, { ...one, rare: i >= MAIN }])),
      ...Object.fromEntries(Object.entries(APPLE).filter(([kind]) => !/WATCH|DUO/.test(kind)).map(([kind, one]) => [`IMESSAGE_${kind}`, { ...one, label: `iMessage, ${one.label}`, rare: true }])),
    },
    languages: 'en-US/es-MX/es-ES/pt-BR/pt-PT/fr-FR/fr-CA/de-DE/it/en-GB/en-AU/en-CA/ar-SA/bn-BD/ca/cs/da/el/fi/gu-IN/he/hi/hr/hu/id/ja/kn-IN/ko/ml-IN/mr-IN/ms/nl-NL/no/or-IN/pa-IN/pl/ro/ru/sk/sl-SI/sv/ta-IN/te-IN/th/tr/uk/ur-PK/vi/zh-Hans/zh-Hant'.split('/'),
  },
};

export const isPlatform = (platform) => Object.hasOwn(LISTING, platform);
export const isPicture = (platform, field) => Object.hasOwn(LISTING[platform].pictures, field);
/** What is known of a text or of a kind of pictures, or null. */
export const fieldOf = (platform, field) => (isPicture(platform, field) ? LISTING[platform].pictures[field] : Object.hasOwn(LISTING[platform].texts, field) ? LISTING[platform].texts[field] : null);
/** A language as a store writes it. It ends up as the name of a folder, so it is nothing else. */
export const isLanguage = (code) => typeof code === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(code);

/** «es-419» → «español (Latinoamérica)», as it goes inside of a sentence. */
export const languageWord = (code) => {
  try {
    return new Intl.DisplayNames([locale()], { type: 'language', languageDisplay: 'standard' }).of(code);
  } catch {
    return code;
  }
};

/** «es-419» → «Español (Latinoamérica)». */
export const languageName = (code) => languageWord(code).replace(/^./u, (first) => first.toLocaleUpperCase(locale()));

/** «English and Spanish»: a few languages in a line, without their countries. */
export function languagesSaid(codes) {
  const names = [...new Set(codes.map((code) => languageWord(code.split('-')[0])))];
  return new Intl.ListFormat(locale(), { type: 'conjunction' }).format(names.length > 4 ? [...names.slice(0, 3), t(`${names.length - 3} more languages`)] : names);
}

/**
 * A text as it is kept: with the same line breaks everywhere, without what doesn't show, with each accent in its letter, which is
 * how the App Store takes them, and in one line where the store has only one.
 */
export function tidy(field, text) {
  const clean = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]+/gu, '').normalize('NFC').trim();
  return field.lines ? clean : clean.replace(/\s*[\n\t]\s*/g, ' ');
}

// ── what changed ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a store says of a text or of a kind of pictures: the text, or the keys of its pictures in their order. Null when it doesn't have that language. */
export function inStore(platform, store, language, field) {
  const there = store?.languages?.[language];
  if (!there) return null;
  return isPicture(platform, field) ? (there.pictures?.[field] ?? []).map(({ key }) => key) : there.texts?.[field] ?? '';
}

/** Whether two values are the same one: without a language there is nothing, which is as good as empty. */
export function same(platform, field, one, other) {
  if (isPicture(platform, field)) return (one ?? []).join(' ') === (other ?? []).join(' ');
  const about = fieldOf(platform, field);
  return tidy(about, one) === tidy(about, other);
}

/** What the App Store lets change, by how the version is: everything, everything but the pictures, or nothing of it. */
const OPEN = {
  PREPARE_FOR_SUBMISSION: 'all', DEVELOPER_REJECTED: 'all', REJECTED: 'all', METADATA_REJECTED: 'all', INVALID_BINARY: 'all', ACCEPTED: 'all', WAITING_FOR_EXPORT_COMPLIANCE: 'all',
  READY_FOR_REVIEW: 'texts', WAITING_FOR_REVIEW: 'texts',
};
const LIVE = ['READY_FOR_DISTRIBUTION', 'PROCESSING_FOR_DISTRIBUTION'];
/** `all`, `texts`, `always` (it is for sale: only what can always change) or `none` (it is being reviewed, or on its way out). */
export const openOf = (state) => OPEN[state] ?? (LIVE.includes(state) ? 'always' : 'none');

/**
 * Whether the name of an app of the App Store, and what goes with it, can't change while the rest can: they are one for all of
 * its systems, and another of them is in review.
 */
export const isNameLocked = (store) => store?.version?.named === false && ['all', 'texts'].includes(store.version.open);

/** Whether a store takes a change of that field now. In the App Store most of them, and a new language, wait for a version that can be edited. */
export function canGo(platform, store, field, added = false) {
  if (platform === 'android') return true;
  const open = store?.version?.open ?? 'none';
  if (isNameLocked(store) && (added || LISTING.ios.texts[field]?.of === 'app')) return false;
  if (open === 'texts') return !isPicture(platform, field);
  return open === 'all' || (open === 'always' && !added && LISTING.ios.texts[field]?.always === true);
}

/** The languages of a store with the ones that somebody added here, the usual one first. */
export function languagesOf(store, draft = {}) {
  const there = Object.keys(store?.languages ?? {}).sort((a, b) => (b === store.language) - (a === store.language) || a.localeCompare(b));
  return [...there, ...Object.keys(draft).filter((language) => !there.includes(language)).sort()];
}

/**
 * What is different from the store, in the order of the page: [{ language, field, before, after, added, stale, waits }].
 * `draft` is { language: { field: { value, base } } }, where `base` is what the store said when it was written. `added` is
 * of a language that the store doesn't have, `stale` that somebody changed it there since, and `waits` that the store
 * doesn't take it now.
 */
export function changesOf(platform, store, draft = {}) {
  const order = [...Object.keys(LISTING[platform].texts), ...Object.keys(LISTING[platform].pictures)];
  return languagesOf(store, draft).flatMap((language) =>
    order.filter((field) => draft[language]?.[field]).map((field) => {
      const { value, base } = draft[language][field];
      const now = inStore(platform, store, language, field);
      return { language, field, before: now ?? (isPicture(platform, field) ? [] : ''), after: value, added: now === null, stale: !same(platform, field, base, now), waits: !canGo(platform, store, field, now === null) };
    }),
  ).filter((change) => !same(platform, change.field, change.before, change.after));
}

/**
 * What changes between two texts, by lines: [{ is, text }], where `is` says whether a line goes away (`out`), comes in
 * (`in`) or stays (`same`). Of what stays only the lines next to a change are there: `more` stands for the rest.
 */
export function linesOf(before, after) {
  const [a, b] = [before, after].map((text) => (text ? text.split('\n') : []));
  let [start, end] = [0, 0];
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  // How many lines two endings share. Of texts with too many of them, everything goes away and comes in.
  const shared = Array.from({ length: x.length + 1 }, () => new Uint16Array(y.length + 1));
  if (x.length * y.length < 250_000) for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) shared[i][j] = x[i] === y[j] ? shared[i + 1][j + 1] + 1 : Math.max(shared[i + 1][j], shared[i][j + 1]);
  const lines = a.slice(0, start).map((text) => ({ is: 'same', text }));
  let [i, j] = [0, 0];
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j] && shared[i][j]) {
      lines.push({ is: 'same', text: x[i++] });
      j++;
    } else if (i < x.length && (j === y.length || shared[i + 1][j] >= shared[i][j + 1])) lines.push({ is: 'out', text: x[i++] });
    else lines.push({ is: 'in', text: y[j++] });
  }
  lines.push(...a.slice(a.length - end).map((text) => ({ is: 'same', text })));
  const near = lines.map((line, at) => line.is !== 'same' || (line.text.trim() !== '' && [at - 1, at + 1].some((next) => lines[next] && lines[next].is !== 'same')));
  return lines.flatMap((line, at) => (near[at] ? [line] : near[at - 1] !== false ? [{ is: 'more', text: '' }] : []));
}

/** What changes in a list of pictures, in words: «2 pictures added, 1 picture removed, in another order». */
export function picturesSaid(before, after) {
  const only = (list, other) => list.filter((key) => !other.includes(key)).length;
  const kept = (list, other) => list.filter((key) => other.includes(key)).join(' ');
  const [added, removed] = [only(after, before), only(before, after)];
  return [
    added > 0 && (added === 1 ? '1 picture added' : `${added} pictures added`),
    removed > 0 && (removed === 1 ? '1 picture removed' : `${removed} pictures removed`),
    kept(before, after) !== kept(after, before) && 'in another order',
  ].filter(Boolean).map(t).join(', ');
}

// ── what each store takes ────────────────────────────────────────────────────────────────────────────────────────────

/** Something that is wrong: `stops` when the store would turn it down for sure, and not when it only could. */
const stop = (text) => ({ stops: true, text });
const warn = (text) => ({ stops: false, text });

/**
 * What the App Store doesn't take in any text: «Description can't contain the following character(s): 🥾». With all that goes
 * with an emoji, like the sign that makes one of a letter.
 */
const EMOJI = /[\u{1F000}-\u{1FBFF}\u{E0020}-\u{E007F}\u{FE0F}\u{20E3}]|\p{Emoji_Presentation}/gu;
/** The emojis of a text that is for the App Store, to say which ones, or null when it has none. */
export function emojisIn(text) {
  const found = text.match(EMOJI);
  // What only goes with one of them can't be seen on its own.
  return found && [...new Set(found.filter((one) => !/[\u{FE0F}\u{20E3}\u{E0020}-\u{E007F}]/u.test(one)))].join(' ');
}
/**
 * Signs drawn like them, and two that look like an apostrophe. It has turned down →, ★, ✕, ⌥ and ʻ for somebody, and nobody
 * knows the whole list, so with these it only warns.
 */
const SIGN = /[\u02BB\u02BC\u2190-\u21FF\u2300-\u23FF\u2600-\u27BF\u2B00-\u2BFF]/;

const PRICE = /(?:[$€£¥]|\b(?:usd|eur|us\$|rd\$))\s?\d(?:[\d.,]*\d)?|\d(?:[\d.,]*\d)?\s?(?:[$€£¥]|(?:usd|eur|euros?|dollars?|d[oó]lares|pesos)\b)/i;
const EXAMPLE = /lorem ipsum|\bplaceholder\b|\btext here\b|texto de (?:ejemplo|relleno|prueba)|(?:tu|escribe) (?:texto|descripci[oó]n) aqu[ií]/i;
/** Notes for oneself. In capitals: in Spanish, «Todo:» is a word like any other. */
const PENDING = /\bTODO\b|\bTBD\b|\bFIXME\b/;

/** [expression, the texts where it counts or null for all of them, what to say of it]. */
const RISKS = {
  ios: [
    [/\b(?:android|google play|play store|windows phone|blackberry|huawei|appgallery|galaxy store)\b/i, null, (word) => `“${word}”: the App Store turns down pages that name other platforms`],
    [PRICE, null, (word) => `“${word}”: the App Store shows the price of each country, and asks to leave it out of the texts`],
    [/\b(?:free|gratis|gratuit[oa]s?|sale|discount|descuentos?|ofertas?)\b/i, ['name', 'subtitle', 'keywords'], (word) => `“${word}” talks about the price, and the App Store turns it down here`],
    [/\bbeta\b|\b(?:alpha|test|trial|demo) version\b|\bversi[oó]n (?:alfa|beta|demo|de prueba)\b/i, null, (word) => `“${word}”: the App Store doesn't take versions that are for testing`],
    [/\bcoming (?:soon|shortly)\b|\bin the next release\b|\bpr[oó]ximamente\b|\ben la pr[oó]xima versi[oó]n\b/i, null, (word) => `“${word}”: the App Store turns down what promises something that isn't there yet`],
  ],
  android: [
    [/\p{Extended_Pictographic}/u, ['title'], () => "Google Play doesn't take emojis in the name"],
    [/([!?.*~_-])\1/, ['title'], (word) => `“${word}”: Google Play doesn't take repeated signs in the name`],
    [/^[^\p{Ll}]*\p{Lu}{2,}[^\p{Ll}]*\p{Lu}{2,}[^\p{Ll}]*$|^[^\p{Ll}]*\p{Lu}{6,}[^\p{Ll}]*$/u, ['title'], () => "Google Play doesn't take a name in capitals, unless the brand is written like that"],
    [/#\s?1\b|\b(?:best|top|free|sale|discount|no ads|number one|app of the year|mejor(?:es)?|gratis|descuentos?|ofertas?|sin anuncios|n[uú]mero uno)\b/i, ['title', 'short_description'], (word) => `“${word}”: Google Play doesn't take rankings, prices or offers here`],
  ],
};
const BOTH = [EXAMPLE, PENDING].map((risk) => [risk, null, (word) => `“${word}” looks like an example that nobody changed`]);

function keywordRisks(text, texts) {
  const parts = text.split(/[,，、]/);
  const words = parts.map((part) => part.trim()).filter(Boolean);
  const plain = (word) => word.toLocaleLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const found = [];
  const wasted = parts.reduce((sum, part) => sum + part.length - part.trim().length, 0);
  if (words.length === 1 && /[;\s]/.test(text.trim()) && text.trim().split(/[;\s]+/).length > 3) found.push(warn('They go separated by commas: like this, the App Store takes them as a single one'));
  if (wasted) found.push(warn(wasted === 1 ? 'There is a space next to a comma: it takes room and does nothing' : `There are ${wasted} spaces next to the commas: they take room and do nothing`));
  const twice = words.find((word, i) => words.findIndex((other) => plain(other) === plain(word)) < i);
  if (twice) found.push(warn(`“${twice}” is there twice`));
  const own = new Set(`${texts.name ?? ''} ${texts.subtitle ?? ''}`.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2).map(plain));
  const known = words.find((word) => own.has(plain(word)));
  if (known) found.push(warn(`“${known}” is already in the name or in the subtitle: people find it without it being here`));
  const short = words.find((word) => /^[\p{Script=Latin}\d]{1,2}$/u.test(word));
  if (short) found.push(warn(`“${short}” is too short: the App Store asks for more than two letters`));
  return found;
}

const isAddress = (text) => {
  if (/\s/.test(text) || !/^https?:\/\//i.test(text) || !URL.canParse(text)) return false;
  const { hostname, username, password } = new URL(text);
  return /^[^.]+(\.[^.]+)+$/.test(hostname) && !username && !password;
};

/** What is wrong with a text: [{ stops, text }]. `texts` are the others of that language, by their field. */
export function textProblems(platform, field, value, texts = {}) {
  const about = LISTING[platform].texts[field];
  const text = tidy(about, value);
  if (!text) return about.required ? [stop(`${storeName(platform, { first: true })} doesn't take it empty`)] : about.asked ? [warn('The App Store asks for it before it reviews a version')] : [];
  if (about.address) return isAddress(text) ? [] : [stop('It has to be a whole address, like https://example.com/help')];
  const found = [];
  if (text.length > about.max) found.push(stop(`${storeName(platform, { first: true })} takes up to ${about.max} characters`));
  if (about.min && text.length < about.min) found.push(stop(`${storeName(platform, { first: true })} asks for at least ${about.min} characters`));
  if (platform === 'ios') {
    const emojis = emojisIn(text);
    if (emojis !== null) found.push(stop(emojis ? `The App Store doesn't take emojis: ${emojis}` : "The App Store doesn't take emojis"));
    else if (SIGN.test(text)) found.push(warn(`“${SIGN.exec(text)[0]}”: the App Store turns down some signs like this one`));
  }
  if (field === 'keywords') found.push(...keywordRisks(text, texts));
  for (const [risk, where, say] of [...RISKS[platform], ...BOTH]) {
    // What is over its limit is already wrong, and some of these take longer and longer with it.
    const [word] = (!where || where.includes(field)) ? risk.exec(text.slice(0, about.max)) ?? [] : [];
    if (word !== undefined) found.push(warn(say(word.trim().slice(0, 40))));
  }
  return found;
}

/** The size of a picture as it is said: 1290×2796px. */
export const sizeOf = ({ width, height }) => `${width}×${height}px`;
const fits = ({ exact, fixed }, { width, height }) => exact.some(([a, b]) => (a === width && b === height) || (!fixed && a === height && b === width));
/** The kind of device of the App Store that a picture is of, by its size, or null. Two of them share one: `wanted` goes first. */
export const kindFor = (picture, wanted = null) => (wanted && fits(LISTING.ios.pictures[wanted], picture) ? wanted : Object.keys(APPLE).find((kind) => fits(APPLE[kind], picture)) ?? null);

/** What is wrong with a picture of a kind: [{ stops, text }]. `picture` is { type, width, height, size, alpha }. */
export function pictureProblems(platform, kind, picture) {
  const about = LISTING[platform].pictures[kind];
  const { type, width, height, size, alpha } = picture;
  const [short, long] = [Math.min(width, height), Math.max(width, height)];
  const found = [];
  if (about.types && !about.types.includes(type)) found.push(stop(`${storeName(platform, { first: true })} asks for a PNG here`));
  if (about.exact && !fits(about, picture)) {
    const other = platform === 'ios' && kindFor(picture);
    found.push(stop(other ? `It is of another device, ${APPLE[other].label}. Here it has to be ${sizesOf(about)}, and it is ${sizeOf(picture)}` : `It has to be ${sizesOf(about)}, and it is ${sizeOf(picture)}`));
  }
  if (about.sides && (short < about.sides[0] || long > about.sides[1])) found.push(stop(`Each side has to be between ${about.sides[0]}px and ${about.sides[1]}px, and it is ${sizeOf(picture)}`));
  else if (about.ratio && long > short * about.ratio) found.push(stop(`The long side can be up to ${about.ratio} times the short one, and it is ${sizeOf(picture)}`));
  else if (about.tablet && (short < 1080 || Math.abs(long / short - 16 / 9) > 0.01)) found.push(warn(`For a tablet Google Play asks for 16:9 or 9:16, from 1080px, and it is ${sizeOf(picture)}`));
  if (size > (about.weight ?? BIGGEST)) found.push(stop(`It weighs too much: ${storeName(platform)} takes up to ${(about.weight ?? BIGGEST) / MB}MB`));
  if (alpha && !about.alpha) found.push(platform === 'ios' ? stop("It has transparency, and the App Store doesn't take it. Save it as a JPEG") : warn('It has transparency, and Google Play asks for pictures without it'));
  return found;
}

/** «1206×2622, 1179×2556», or «From 320px to 3840px on each side». */
export const sizesOf = ({ exact, sides }) => (exact ? exact.map(([a, b]) => `${a}×${b}`).join(', ') : `From ${sides[0]}px to ${sides[1]}px on each side`);

/**
 * What is wrong with a list of pictures, by how many there are. `total` is how many screenshots that language has in all,
 * and `usual` whether it is the language of the store: the others show its pictures when they have none.
 */
function listProblems(platform, kind, count, { total = count, usual = false } = {}) {
  const about = LISTING[platform].pictures[kind];
  if (count > about.most) return [stop(about.most === 1 ? 'Only one goes here' : `Up to ${about.most} go here`)];
  if (about.required && !count && usual) return [stop(`${storeName(platform, { first: true })} doesn't take it empty`)];
  if (platform === 'android' && !about.fixed && usual && total < 2) return [stop('Google Play asks for at least two screenshots')];
  if (about.tablet && count > 0 && count < 4) return [warn('For a tablet Google Play asks for at least four')];
  return [];
}

/** Everything that is wrong with what changed: [{ language, field, stops, text }]. `texts` of a language are the ones it would end up with. */
export function problemsIn(platform, store, draft, files = {}) {
  const changes = changesOf(platform, store, draft);
  const valueOf = (language, field) => draft[language]?.[field]?.value ?? inStore(platform, store, language, field);
  const main = store?.language ?? '';
  const found = [];
  for (const { language, field, after, stale, added } of changes) {
    const add = (problems) => found.push(...problems.map((one) => ({ language, field, ...one })));
    if (stale) add([stop('It changed in the store since you wrote this. Say which one stays')]);
    if (isPicture(platform, field)) {
      const there = new Set(inStore(platform, store, language, field) ?? []);
      const shots = Object.entries(LISTING[platform].pictures).filter(([, one]) => !one.fixed).reduce((sum, [kind]) => sum + (valueOf(language, kind)?.length ?? 0), 0);
      add(listProblems(platform, field, after.length, { total: shots, usual: language === store?.language }));
      if (after.some((key) => !there.has(key) && !files[key])) add([stop('One of these pictures is no longer in the store')]);
      for (const key of after) if (files[key] && !there.has(key)) add(pictureProblems(platform, field, files[key]));
    } else {
      add(textProblems(platform, field, after, Object.fromEntries(Object.keys(LISTING[platform].texts).map((one) => [one, valueOf(language, one)]))));
      // A new language can start with a copy of another one. A name can be the same in both, and an address too.
      const { address, max } = LISTING[platform].texts[field];
      if (added && after && !address && max > 30 && after === valueOf(main, field) && language.split('-')[0] !== main.split('-')[0]) add([warn(`It says the same as in ${languageWord(main)}`)]);
    }
  }
  // A language that the store doesn't have goes with everything that it asks for, or it doesn't go.
  for (const language of new Set(changes.filter((change) => change.added).map((change) => change.language))) {
    for (const [field, { required }] of Object.entries(LISTING[platform].texts)) {
      if (required && !valueOf(language, field) && !found.some((one) => one.language === language && one.field === field)) found.push({ language, field, ...stop(`${storeName(platform, { first: true })} asks for it in a new language`) });
    }
  }
  return found;
}

// ── a publication ────────────────────────────────────────────────────────────────────────────────────────────────────

const HEX = /^[0-9a-f]+$/;
const isKey = (key) => typeof key === 'string' && /^[\w:-]{1,100}$/.test(key);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Why a publication can't be what it says, or null. It is { platform, version, changes: [{ language, field, before, after,
 * added }], files: { key: { sha256, type, size, width, height } } }. The Mac doesn't take the word of the panel for it.
 */
export function troubleWith(plan) {
  if (!isObject(plan) || !isPlatform(plan.platform)) return 'The store is missing';
  const { platform, version, changes, files } = plan;
  if (platform === 'ios' && (!isObject(version) || !/^[\w.-]{1,40}$/.test(version.name ?? '') || !['all', 'texts', 'always'].includes(version.open))) return 'The version of the App Store is missing';
  if (!Array.isArray(changes) || !changes.length || changes.length > 3000 || !isObject(files)) return 'There is nothing to publish';
  const seen = new Set();
  for (const change of changes) {
    if (!isObject(change) || !isLanguage(change.language)) return "One of its languages isn't one";
    const about = typeof change.field === 'string' ? fieldOf(platform, change.field) : null;
    if (!about) return `${platform} doesn't have “${String(change.field).slice(0, 40)}”`;
    const id = `${change.language} ${change.field}`;
    if (seen.has(id)) return `“${id}” is there twice`;
    seen.add(id);
    if (!canGo(platform, { version }, change.field, change.added === true)) return `${about.label}: it waits for another version`;
    if (isPicture(platform, change.field)) {
      const { before, after } = change;
      if (![before, after].every((list) => Array.isArray(list) && list.every(isKey))) return `${about.label}: its pictures can't be read`;
      for (const key of after) if (!before.includes(key) && !Object.hasOwn(files, key)) return `${about.label}: one of its pictures is missing`;
      if (after.length > about.most) return `${about.label}: it has too many pictures`;
    } else {
      if (typeof change.before !== 'string' || typeof change.after !== 'string' || change.after.length > LONGEST || tidy(about, change.after) !== change.after) return `${about.label}: its text can't be read`;
      const problem = textProblems(platform, change.field, change.after).find((one) => one.stops);
      if (problem) return `${about.label}: ${problem.text}`;
    }
  }
  for (const [key, file] of Object.entries(files)) {
    if (!isKey(key) || !isObject(file) || file.sha256?.length !== 64 || !HEX.test(file.sha256) || !['png', 'jpeg'].includes(file.type) || ![file.size, file.width, file.height].every((n) => Number.isSafeInteger(n) && n > 0) || file.size > BIGGEST) return "One of its pictures can't be read";
  }
  return null;
}

// ── a picture, by its first bytes ────────────────────────────────────────────────────────────────────────────────────

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** What a file is, by what it has inside and not by its name: { type, width, height, alpha }, or null when it isn't a PNG or a JPEG. */
export function pictureIn(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const name = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length > 45 && PNG.every((byte, i) => bytes[i] === byte)) {
    if (name(12) !== 'IHDR') return null;
    const [width, height, color] = [view.getUint32(16), view.getUint32(20), bytes[25]];
    let alpha = color === 4 || color === 6;
    // It can also come in a piece of its own, before the image.
    for (let at = 33; !alpha && at + 12 <= bytes.length && name(at + 4) !== 'IDAT'; at += view.getUint32(at) + 12) alpha = name(at + 4) === 'tRNS';
    return width && height ? { type: 'png', width, height, alpha } : null;
  }
  if (bytes.length < 20 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < bytes.length; ) {
    if (bytes[at] !== 0xff) return null;
    const mark = bytes[at + 1];
    if (mark === 0xff) at++;
    else if (mark === 0x01 || (mark >= 0xd0 && mark <= 0xd9)) at += 2;
    else if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
      const [height, width] = [view.getUint16(at + 5), view.getUint16(at + 7)];
      return width && height ? { type: 'jpeg', width, height, alpha: false } : null;
    } else {
      const length = view.getUint16(at + 2);
      if (length < 2) return null;
      at += 2 + length;
    }
  }
  return null;
}
