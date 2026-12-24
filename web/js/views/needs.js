// What an app publishes with: the key that signs it, its first version, and the account of each store. Each thing is a line
// that says what there is or what is missing, and opens to the steps to get it. Adding an app and configuring it share it.

import { t } from '../../shared/i18n.mjs';
import { NEEDS, RECIPES } from '../../shared/recipes.mjs';
import { ACCOUNT_STEPS, explain, FIRST_STEPS, OLD_KEYS, signingWay, TESTFLIGHT_TESTERS } from '../../shared/steps.mjs';
import { refusalOf } from '../../shared/stores.mjs';
import { api } from '../api.js';
import { askToRun } from '../ask.js';
import { button, copyButton, h, icon, raw, remember, remembered, swap, toast, write } from '../dom.js';
import { hasWindow, isMac } from '../here.js';
import { appOf, arrives, S } from '../state.js';
import { copyLine, forget, linkTo, placeOf as walkPlace, stepList, walk } from '../walk.js';
import { busy, field, input, select } from './form.js';

let fields = 0;
/** A path that doesn't fit goes on after one of its slashes, and copies as it is. */
const pathText = (file) => file.split(/(?<=\/)/).flatMap((part) => [raw(part), h('wbr')]);

/** Where a file of the Mac is: written, or chosen in the window of macOS when this browser is there to see it. */
function pathField(label, { what, app = null, value, placeholder, help = null, onInput, onPick = () => {} }) {
  const id = `path-${fields++}`;
  const loose = h('small', { class: 'wait', hidden: true }, "It's in Downloads: the day that you clean that folder, the panel can't read it. Move it to one where it stays, like ~/keys, and choose it there.");
  const look = (file) => (loose.hidden = !/^(~|\/Users\/[^/]+)\/Downloads\//.test(file ?? ''));
  const box = input(value, (file) => {
    look(file);
    onInput(file);
  }, { id, placeholder });
  const choose = hasWindow() && button('Choose…', { icon: 'finder', data: { key: `choose-${what}` }, onclick: async () => {
    try {
      const { file, keyId } = await busy(choose, 'Choose it in its window', () => api.post('/api/files/choose', { what, app }));
      if (!file) return;
      box.value = file;
      look(file);
      onInput(file);
      await onPick(file, keyId);
    } catch (error) {
      toast(error.message);
    }
  } });
  look(value);
  return h('div', { class: 'field wide' }, h('label', { class: 'label', for: id }, label), h('div', { class: 'path' }, box, choose), help && h('small', {}, help), isMac() && !choose && h('small', {}, 'If you open this page on your Mac, you can choose it in a window there.'), loose);
}

// ── the account of a store ───────────────────────────────────────────────────────────────────────────────────────────

const USUAL = { google: 'My Play Console', apple: 'My Apple account' };

/** Telling the panel about an account. The file stays on the Mac: here it only gets to know where it is. */
function accountForm(type, onSaved, onCancel, { team = '', keys = [] } = {}) {
  // What the project and the Mac already say doesn't have to be written again.
  const [key] = keys.length === 1 ? keys : [];
  const usual = t(USUAL[type]);
  const values = { type, name: S.accounts.some((one) => one.type === type && one.name === usual) ? '' : usual, ...(type === 'apple' ? { team, keyId: key?.keyId ?? '', key: key?.path ?? '' } : { key: '' }) };
  const problem = h('p', { class: 'problem', role: 'alert' });
  const set = (name) => (value) => (values[name] = value);
  const keyId = input(values.keyId, set('keyId'), { placeholder: '2X9R4HXF34', maxlength: 14 });
  const save = button('Save account', { kind: 'primary', small: true, onclick: async () => {
    problem.textContent = '';
    try {
      const { id } = await busy(save, 'Saving', () => api.post('/api/accounts', values));
      await arrives(() => S.accounts.some((one) => one.type === type && one.id === id));
      forget(type);
      toast('Account saved');
      onSaved(id);
    } catch (error) {
      write(problem, error.message);
    }
  } });
  return h('div', { class: 'inline-form' },
    pathField(type === 'google' ? 'The JSON key, on your Mac' : 'The .p8 key, on your Mac', {
      what: type, value: values.key, placeholder: type === 'google' ? '~/keys/play.json' : '~/keys/AuthKey_2X9R4HXF34.p8', onInput: set('key'),
      onPick: (file, found) => {
        // Apple writes it in the name of the file.
        if (found) keyId.value = values.keyId = found;
      },
    }),
    type === 'apple' && [
      field('Key ID', keyId),
      field('Team ID', input(values.team, set('team'), { placeholder: 'AB12CD34EF', maxlength: 10 })),
      field('Issuer ID', input('', set('issuerId'), { placeholder: '57246542-96fe-…', maxlength: 36 }), { wide: true }),
    ],
    field('Name', input(values.name, set('name'), { maxlength: 40 }), { wide: true, help: 'So you can tell it apart: several apps can use it.' }),
    problem,
    h('div', { class: 'buttons wide' }, onCancel && button('Cancel', { kind: 'ghost', small: true, onclick: onCancel }), save));
}

/** How to get an account, step by step, up to the form that tells the panel about it. */
export function accountGuide(type, onSaved, onCancel = null, about = {}) {
  const steps = walk(type, ACCOUNT_STEPS[type], { end: accountForm(type, onSaved, onCancel, about), onMove: (at) => (have.hidden = at === ACCOUNT_STEPS[type].length - 1) });
  const have = button('I already have it', { kind: 'link', small: true, hidden: steps.at === ACCOUNT_STEPS[type].length - 1, onclick: () => steps.skip() });
  return h('div', { class: 'guide' }, h('p', { class: 'sub' }, 'It is done once, and all your apps use it. You can leave it half way: this browser remembers which step you were at. ', have), steps.el);
}

// ── whether it gets in ───────────────────────────────────────────────────────────────────────────────────────────────

/** What each check said last, while the page is open, and who is showing it. */
const answers = new Map();
const showing = new Map();
const ASKING = { google: 'Asking Google Play', apple: 'Asking App Store Connect', signing: 'Looking at the file' };
const BEFORE = {
  google: 'Google Play only lets in the accounts that you invite, and only to apps that it knows. This asks it whether yours gets in, and changes nothing.',
  apple: 'App Store Connect has to have the app before its first version goes up. This asks it whether it does, and changes nothing.',
  signing: 'This looks at whether it has everything. It never says what is inside.',
};

/**
 * Whether what somebody chose works with this app, and what to do when it doesn't. `asked` is what goes to the panel:
 * { type, id, app } for an account, { type, file, folder } for a key. It is only asked when a person wants to, or with
 * `now`, which is when they have just saved it. `steps` is what takes to the first version, where it goes by hand.
 */
export function gate(asked, { email = null, now = false, onAnswer = () => {}, steps = null } = {}) {
  const { type, app } = asked;
  const key = JSON.stringify(asked);
  const el = h('div', { class: 'gate' });

  async function ask() {
    const pressed = el.contains(document.activeElement);
    answers.set(key, { asking: true });
    showing.get(key).draw();
    const answer = await api.post('/api/accounts/check', asked).catch((error) => ({ ok: false, failed: error.message }));
    answers.set(key, answer);
    const shown = showing.get(key);
    shown.draw();
    // Its button was gone meanwhile, and the focus with it.
    if (pressed && document.activeElement === document.body) shown.el.querySelector('[data-key^="gate-"]')?.focus({ preventScroll: true });
    onAnswer(answer);
  }
  // There can be one for each store, and one for the signature: read aloud, each one says which it is of.
  const again = (label) => button(label, { kind: 'ghost', small: true, 'aria-label': `${t(label)}: ${t(NEEDS[type].label)}`, onclick: ask, data: { key: `gate-${key}` } });

  function draw() {
    const answer = answers.get(key);
    el.className = `gate ${!answer || answer.asking ? '' : answer.ok ? 'in' : 'out'}`;
    if (!answer) return swap(el, h('p', { class: 'sub' }, BEFORE[type]), h('div', { class: 'buttons' }, again('Check it')));
    if (answer.asking) return swap(el, h('p', { class: 'said', role: 'status' }, icon('spinner', 'spin'), h('span', {}, ASKING[type])));
    const said = answer.failed ? { title: answer.failed } : explain(type, answer, app);
    // What it takes to somewhere else as it is, right under what says to take it.
    const carry = { email, package: app, bundle: app }[said.does];
    const taken = carry && copyLine(carry, said.does === 'email' ? 'Email copied' : 'Copied');
    swap(el,
      h('p', { class: 'said', role: 'status' }, icon(said.ok ? 'check' : 'hand'), h('span', { class: 'strong' }, said.title)),
      said.steps ? stepList(said.steps, taken) : [said.text && h('p', {}, said.text), said.said && h('p', { class: 'mono' }, raw(said.said)), taken],
      said.note && h('p', { class: 'sub' }, said.note),
      said.ok && type === 'apple' && h('details', { class: 'how' }, h('summary', {}, TESTFLIGHT_TESTERS.title, icon('down', 'chevron')), h('p', {}, TESTFLIGHT_TESTERS.text), linkTo(TESTFLIGHT_TESTERS.link, 'ghost')),
      h('div', { class: 'buttons' }, said.does === 'first' && steps ? steps() : !said.ok && said.link && linkTo(said.link), !said.ok && said.more && linkTo(said.more, 'ghost'), again('Check it again')));
  }

  showing.set(key, { el, draw });
  draw();
  if (now && !answers.get(key)) ask();
  return el;
}

/** Until something of the app went well in its store, what is still missing there, or how to know. */
export function gateOf(app, { known = () => false } = {}) {
  const asks = [['google', 'android'], ['apple', 'ios']].flatMap(([type, platform]) => {
    if (known(platform)) return [];
    const account = S.accounts.find((one) => one.type === type && one.id === app.setup?.[type]);
    // The ones that get to its store. Signing a file for a phone also takes an Apple account, and never gets there.
    const there = app.actions.filter((one) => RECIPES[one.recipe]?.needs.includes(type) && (one.group === 'release' || one.recipe === 'google-play-status'));
    if (!account?.ok || !app.packages[platform] || !there.length || there.some((one) => one.last?.status === 'ok' || one.estimateMs)) return [];
    return [gate({ type, id: account.id, app: app.packages[platform] }, { email: account.email, steps: () => h('a', { class: 'btn small', href: `#/app/${app.id}/configure/first` }, 'See the steps') })];
  });
  return asks.length > 0 && [h('h3', {}, 'Before the first time'), ...asks];
}

// ── everything it needs ──────────────────────────────────────────────────────────────────────────────────────────────

/** One answer out of two, each one with why it matters. */
export function twoWays(name, legend, options, value, onChange) {
  return h('fieldset', { class: 'ways' }, h('legend', { class: 'strong' }, legend), options.map((option) =>
    h('label', { class: 'pick' }, h('input', { type: 'radio', name, value: option.value, checked: option.value === value, onchange: () => onChange(option.value), data: { key: `${name}-${option.value}` } }), h('span', { class: 'main' }, h('span', { class: 'strong' }, option.label), h('span', { class: 'sub' }, option.about)))));
}

/**
 * What the chosen recipes need: a line for each thing, that says which one it uses or that it is missing. `app` is
 * { id, name, folder, kind, packages, setup, options, found, edited, out } and changes here: it has an `id` when it is
 * already in the panel, and it is `out` when something of it went to Google Play from here.
 *
 * `keep` saves what is solved with a press, so nobody comes back the next day to find out that it wasn't. `onDraw` runs
 * when something in it changed, also when there is nothing to save. `asks` says whether the only account that there is still
 * waits for a person to say that it is the one: where something else saves it all, it doesn't. The line that is open is the
 * first one with something missing, until somebody touches them.
 */
export function needRows(app, onChange = () => {}, { later = null, keep = async () => {}, onDraw = () => {}, asks = () => false } = {}) {
  const el = h('div', { class: 'card list needs' });
  /** The lines that somebody opened or closed. */
  const open = new Map();
  let needs = [];
  let publishes = false;
  /** The account that is being added, the one that was just saved, and whether another key is being looked for. */
  let adding = null;
  let fresh = null;
  let replacing = false;
  /** The accounts that nobody chose: they are the only ones there are. */
  const guessed = new Set();
  /** What somebody came to solve, from an action that lacks it. */
  let sent = null;
  /** A path that is being written: until it is saved, the question stays where it is. */
  let written = null;
  const android = () => app.packages.android;
  /** Under which name this browser remembers what somebody said of the app. */
  const mine = app.packages.android ?? app.folder;
  const onPlay = () => (app.out ? true : { yes: true, no: false }[remembered(`on-play:${mine}`, '')] ?? null);
  const byHand = `first:${mine}`;
  const isUp = () => app.out || remembered(`up:${mine}`, null) === 'yes';
  const accountOf = (need) => S.accounts.find((one) => one.type === need && one.id === app.setup[need]);
  const lacks = (need) => (need === 'signing' ? !app.setup.signing : need === 'first' ? !isUp() : !accountOf(need)?.ok);
  /** In the order in which they are done. The first version only goes by hand in an app that Google doesn't know. */
  const lines = () => ['signing', app.id && publishes && needs.includes('google') && onPlay() === false && 'first', 'google', 'apple'].filter((one) => one === 'first' || needs.includes(one));
  /** The line that is open when nobody touched it: what somebody came to solve, or the first one with something missing. */
  const inTurn = () => (sent && lacks(sent) && lines().includes(sent) ? sent : lines().find(lacks));

  const changed = () => {
    draw();
    onChange();
  };
  /** A field of the setup that is only written: it waits for somebody to save it. */
  const setupField = (name, label, placeholder) => h('div', { class: 'fields' }, field(label, input(app.setup[name], (value) => {
    app.setup[name] = value || null;
    onChange();
  }, { placeholder, maxlength: 80 }), { optional: true }));
  /** Something that a press solved: it is saved on its own, and if it can't be, it waits with the rest. */
  const solve = async (setup) => {
    Object.assign(app.setup, setup);
    for (const need of Object.keys(setup)) guessed.delete(need);
    if (setup.signing) [replacing, written] = [false, null];
    draw();
    await keep(setup).then(draw, (error) => {
      toast(error.message);
      changed();
    });
  };

  function row(need, { label = NEEDS[need]?.label, ready, tag = 'missing', text }, ...content) {
    return h(
      'details',
      { class: 'row task', open: open.get(need) ?? need === inTurn(), data: { need } },
      h('summary', { data: { key: `need-${need}` }, onclick: (event) => open.set(need, !event.currentTarget.parentElement.open) },
        h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, label), !ready && h('span', { class: `tag ${tag === 'missing' ? 'wait' : ''}` }, tag)), h('span', { class: 'sub' }, text)), icon('down', 'chevron')),
      h('div', { class: 'need' }, ...content),
    );
  }

  // ── the key that signs it ──

  function signing() {
    const { signing: path } = app.setup;
    const way = signingWay({ path: replacing ? null : path, onPlay: onPlay() });
    const ours = path?.endsWith(`/keys/${android()}/key.properties`);
    // The flavors that it finds are chosen when building. This is for a project that makes them in a way of its own.
    const flavor = app.edited && path && !app.options.flavors?.length && setupField('flavor', 'Flavor', 'production');
    if (way === 'chosen') {
      return row('signing', { ready: true, text: pathText(path) },
        h('p', {}, ours ? 'It was made here. Keep a copy of that folder in your password manager: every version has to be signed with this same key.' : app.found?.signing === path ? 'It was in the project.' : 'It is the one that you chose.'),
        !ours && gate({ type: 'signing', file: path, folder: app.folder }, { now: fresh === 'signing' }),
        flavor,
        button('Use another one', { kind: 'link', small: true, data: { key: 'another-key' }, onclick: () => {
          replacing = true;
          open.set('signing', true);
          draw();
        } }));
    }
    const ask = !app.out && twoWays('on-play', 'Is it on Google Play already?', [
      { value: 'no', label: 'Not yet', about: 'A new key is made for it here.' },
      { value: 'yes', label: 'Yes, it is there', about: 'It has to be the same key as always: Google turns down any other one.' },
    ], { ask: null, new: 'no', same: 'yes' }[way], (value) => {
      remember(`on-play:${mine}`, value);
      open.set('signing', true);
      draw();
    });
    // While an app is being added, its key is made with it: there is nothing to press, and nothing missing.
    const withApp = way === 'new' && !app.id;
    const text = { ask: 'Android only installs what is signed. Which key signs it depends on one thing.', new: withApp ? 'A new one is made with the app, and it stays on your Mac.' : 'A new one is made here, and it stays on your Mac.', same: 'The one that it was always signed with.' }[way];
    return row('signing', { ready: Boolean(path) || withApp, text: path ? pathText(path) : text }, ask, way === 'new' && newKey(), way === 'same' && sameKey(), path && button('Leave the one that it has', { kind: 'link', small: true, onclick: () => {
      replacing = false;
      draw();
    } }));
  }

  function newKey() {
    const java = S.mac?.tools.find((tool) => tool.id === 'java');
    if (!app.id) return java && !java.ok && h('p', { class: 'sub' }, "It is made with Java, which your Mac doesn't have yet. Its page will say so, with the button that installs it.");
    const install = java && !java.ok && S.mac.actions.find((action) => action.id === 'install-java');
    if (install) return h('div', { class: 'with-note' }, button('Install Java', { onclick: () => askToRun(S.mac, install) }), h('small', {}, 'The key is made with Java, and your Mac needs it to build Android too.'));
    const make = button('Create a new key', { icon: 'plus', kind: 'primary', data: { key: 'new-key' }, onclick: async () => {
      try {
        const { path, created } = await busy(make, 'Creating', () => api.post('/api/signing', { name: app.name, android: android() }));
        toast(created ? 'Key created. Keep a copy in your password manager.' : 'You already had a key for this package: using that one.');
        open.delete('signing');
        await solve({ signing: path });
      } catch (error) {
        toast(error.message);
      }
    } });
    return make;
  }

  const sameKey = () => [
    pathField('Its key.properties, on your Mac', {
      what: 'signing', app: app.id, value: '', placeholder: '~/dev/my-app/android/key.properties', help: 'It is the file that says which key it is, and its passwords. It is usually in the project.',
      onInput: (value) => {
        written = value || null;
        onChange();
      },
      onPick: async (file) => {
        fresh = 'signing';
        open.set('signing', true);
        await solve({ signing: file });
        fresh = null;
      },
    }),
    h('div', { class: 'olds' }, OLD_KEYS.filter(({ only }) => !only || only === app.kind).map(({ title, text, lines: list, link }) =>
      h('details', { class: 'how' }, h('summary', {}, title, icon('down', 'chevron')), h('p', {}, text),
        list && h('div', { class: 'lines' }, h('pre', { class: 'mono' }, raw(list.join('\n'))), copyButton(list.join('\n'), { of: t(title) })), link && linkTo(link, 'ghost')))),
  ];
  // ── the first version, which Google only takes by hand ──

  function first() {
    const up = isUp();
    const steps = walk(byHand, FIRST_STEPS, {
      inside: ({ does }) => (does === 'package' ? copyLine(android()) : does === 'aab' || does === 'drop' ? bundleFile() : null),
      press: ({ does }) => does === 'aab' && buildBundle(),
      onMove: (at) => {
        if (at < FIRST_STEPS.length) return;
        remember(`up:${mine}`, 'yes');
        open.delete('first');
        draw();
      },
    });
    return row('first', { label: 'The first version', ready: up, tag: 'by hand', text: up ? 'It is up. From the next one on, they go out from here.' : 'Google Play lets the panel in after one that you upload yourself. Your testers can already use that one.' }, steps.el);
  }

  /** Google says that it doesn't know the app: then its first version is what is missing, whatever was said before. */
  function goByHand() {
    remember(`on-play:${mine}`, 'no');
    remember(`up:${mine}`, null);
    if (walkPlace(byHand) >= FIRST_STEPS.length) forget(byHand);
    publishes = true;
    open.set('first', true);
    draw();
    return lineOf('first');
  }

  const isBundle = (file) => file.kind === 'aab' && file.state === 'ready';
  const lastBundle = () => S.recent.find((run) => run.app === app.id && run.status === 'ok' && run.artifacts?.some(isBundle));

  /** The file itself, for the hand that takes it to Play Console: in Finder on the Mac, or in the page of its job. */
  function bundleFile() {
    const run = lastBundle();
    if (!run) return null;
    const { name } = run.artifacts.find(isBundle);
    const show = hasWindow() && button('Open in Finder', { icon: 'finder', small: true, onclick: () => busy(show, 'Opening it', () => api.post(`/api/runs/${run.id}/files/${encodeURIComponent(name)}/reveal`)).catch((error) => toast(error.message)) });
    return h('div', { class: 'copy-line' }, h('a', { class: 'mono', href: `#/run/${run.id}` }, raw(name)), show);
  }

  function buildBundle() {
    if (!app.id || !app.setup.signing) return h('span', { class: 'sub' }, 'First, its key.');
    const made = lastBundle();
    const build = button(made ? 'Build another one' : 'Build the AAB', { icon: 'play', kind: made ? 'ghost' : 'primary', small: true, data: { key: 'build-aab' }, onclick: async () => {
      const action = () => appOf(app.id).actions.find((one) => one.recipe === 'android-build');
      try {
        if (!action()) await busy(build, 'Adding it', () => keep({}, ['android-build']));
        askToRun(appOf(app.id), action(), { format: 'aab' });
      } catch (error) {
        toast(error.message);
      }
    } });
    return build;
  }

  // ── its account in each store ──

  function account(need) {
    const options = S.accounts.filter((one) => one.type === need);
    if (!options.some((one) => one.id === app.setup[need])) {
      app.setup[need] = options.find((one) => one.id === app.found?.[need])?.id ?? (options.length === 1 ? options[0].id : null);
      if (app.setup[need]) guessed.add(need);
    }
    const chosen = accountOf(need);
    /** Nothing changed yet: it is here to say yes to it, with a press that saves it. */
    const offered = guessed.has(need) && chosen?.ok && asks();
    const id = app.packages[need === 'google' ? 'android' : 'ios'];
    const text = chosen ? raw([chosen.name, chosen.email ?? chosen.team].filter(Boolean).join(' · ')) : options.length ? 'Choose one of your accounts.' : later ?? (need === 'google' ? 'With it, each version goes out from here.' : 'With it, each version goes up to TestFlight from here.');
    if (adding === need || (!options.length && !later)) {
      return row(need, { ready: chosen?.ok, text }, accountGuide(need, async (made) => {
        [adding, fresh] = [null, need];
        open.set(need, true);
        await solve({ [need]: made });
        fresh = null;
      }, options.length ? () => {
        adding = null;
        draw();
      } : null, need === 'google' ? {} : { team: app.found?.team ?? '', keys: app.found?.appleKeys ?? [] }));
    }
    if (!options.length) return row(need, { ready: false, tag: 'later', text }, h('p', {}, 'After adding the app come the steps to connect it, one by one.'));
    return row(need, { ready: chosen?.ok && !offered, text },
      h('div', { class: 'fields' },
        field('Account', select([...(chosen ? [] : [['', 'Choose one']]), ...options.map((one) => [one.id, one.name]), ['+', 'Another account…']], app.setup[need] ?? '', (value) => {
          guessed.delete(need);
          if (value === '+') adding = need;
          else app.setup[need] = value || null;
          open.set(need, true);
          if (value === '+') draw();
          else changed();
        })),
        chosen && !chosen.ok && h('p', { class: 'wait wide' }, `Can't find its file: ${chosen.missing.join(', ')}`)),
      offered && button('Use this account', { kind: 'primary', small: true, data: { key: `use-${need}` }, onclick: async () => {
        fresh = need;
        open.set(need, true);
        await solve({ [need]: chosen.id });
        fresh = null;
      } }),
      chosen?.ok && !offered && id && gate({ type: need, id: chosen.id, app: id }, {
        email: chosen.email, now: fresh === need,
        steps: need === 'google' && (() => button('See the steps', { small: true, onclick: () => goByHand().querySelector('summary').focus() })),
        onAnswer: ({ ok }) => {
          // It is newer than what the store said of this app the last time, which is what its page goes by.
          const platform = need === 'google' ? 'android' : 'ios';
          if (app.id && Boolean(refusalOf(appOf(app.id)?.stores, platform)) === Boolean(ok)) api.post(`/api/apps/${app.id}/stores`).catch(() => {});
          // What Google already knows doesn't need its first version by hand any more.
          if (need !== 'google' || !ok || isUp()) return;
          remember(`up:${mine}`, 'yes');
          draw();
        },
      }),
      need === 'apple' && app.edited && !app.options.schemes?.length && setupField('scheme', 'Xcode scheme', app.name));
  }

  const ROW = { signing, first, google: () => account('google'), apple: () => account('apple') };
  function draw() {
    const from = el.contains(document.activeElement) && document.activeElement.closest('[data-need]')?.dataset.need;
    // Which accounts there are is known on the way: a line can change the one before.
    swap(el, lines().map((one) => ROW[one]()));
    // What was pressed may be gone with what it solved: whoever goes with the keyboard goes on from its line.
    if (from && document.activeElement === document.body) focus(from);
    onDraw();
  }
  const lineOf = (need) => [...el.children].find((line) => line.dataset.need === need) ?? null;
  const focus = (need) => lineOf(need)?.querySelector('summary').focus({ preventScroll: true });

  return {
    el,
    /** Shows what these recipes need. */
    update(recipes) {
      const all = [...recipes];
      needs = Object.keys(NEEDS).filter((need) => all.some((id) => RECIPES[id]?.needs.includes(need)));
      publishes = all.includes('google-play');
      draw();
    },
    draw,
    /** The keyboard goes on from the line that is next. */
    focus: () => focus(inTurn() ?? lines()[0]),
    /** Opens one of the lines, which is where somebody was sent. With its account there, what they want is to know why it doesn't get in. */
    show(need) {
      if (need === 'first') return goByHand();
      sent = need;
      if (accountOf(need)?.ok) fresh = need;
      open.set(need, true);
      draw();
      fresh = null;
      return lineOf(need);
    },
    get empty() {
      return !needs.length;
    },
    /** Whether something is still missing. The first version doesn't count: nobody can tell from here. */
    get lacking() {
      return needs.some(lacks);
    },
    /** What the key depends on, when nobody said it yet: 'ask', 'new', 'same' or 'chosen'. */
    get way() {
      return needs.includes('signing') ? signingWay({ path: app.setup.signing ?? written, onPlay: onPlay() }) : 'chosen';
    },
    /** The setup to send: only what applies. What was left empty goes as null, or the old one would stay. */
    get value() {
      const setup = { ...app.setup, ...(written && !app.setup.signing ? { signing: written } : {}) };
      return Object.fromEntries(Object.entries(setup).filter(([name, value]) => value !== undefined && (!NEEDS[name] || needs.includes(name))));
    },
  };
}
