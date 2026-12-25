// The Mac that builds, the AI that writes, what reaches everyone, the store accounts, how people get in, from a phone and from
// anywhere, who is signed in, and how the panel looks.

import { GOT_IN, when } from '../../shared/format.mjs';
import { language, LANGUAGES, locale } from '../../shared/i18n.mjs';
import { api, setSession } from '../api.js';
import { askToRun } from '../ask.js';
import { approvalRow } from '../auto.js';
import { $, button, guide, h, icon, raw, remember, remembered, swap, toast } from '../dom.js';
import { macLine, segmented } from '../parts.js';
import { openDialog } from '../sheet.js';
import { S } from '../state.js';
import { accessSection } from './access.js';
import { accountGuide } from './needs.js';
import { phoneSection } from './phone.js';
import { remoteSection } from './remote.js';

export function applyTheme(theme = remembered('theme', 'system')) {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  // The bar of the browser goes in the color of the page, also when it isn't the theme of its system.
  const [bars, ...others] = document.querySelectorAll('meta[name="theme-color"]');
  others.forEach((one) => one.remove());
  bars.removeAttribute('media');
  bars.content = getComputedStyle(document.body).backgroundColor;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());

/** panel-2026-12-23.db → «23 de diciembre». */
const dayOf = (name) => new Date(`${name.slice(6, 16)}T12:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });

/** Goes to that part of the page, and stays on it while what is above is still arriving, until somebody moves the page. */
function bringUp(part, page) {
  const go = () => part.scrollIntoView({ block: 'start' });
  const grows = new ResizeObserver(go);
  const over = new AbortController();
  over.signal.addEventListener('abort', () => grows.disconnect());
  for (const what of ['pointerdown', 'wheel', 'keydown']) addEventListener(what, () => over.abort(), { signal: over.signal, passive: true });
  setTimeout(() => over.abort(), 3000);
  requestAnimationFrame(() => {
    go();
    if (!over.signal.aborted) grows.observe(page);
  });
}

/** `place` is the section that somebody came for: access, phone, remote, approval or accounts. */
export function settingsView([place] = []) {
  const mac = h('section', { class: 'section' });
  const access = accessSection({ onChange: () => load() });
  const phone = phoneSection();
  const remote = remoteSection();
  const approval = h('section', { class: 'section' });
  const devices = h('section', { class: 'section' });
  const accounts = h('section', { class: 'section' });
  const tools = h('section', { class: 'section' });
  const ai = h('section', { class: 'section' });
  let adding = null;
  const el = h(
    'div',
    { class: 'page narrow' },
    h('header', { class: 'page-head' }, h('h1', {}, 'Settings')),
    mac,
    tools,
    ai,
    approval,
    accounts,
    access.el,
    phone.el,
    remote.el,
    devices,
    h('section', { class: 'section' }, h('h2', {}, 'Appearance'), h('div', { class: 'card form' },
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Theme'), segmented([{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }], remembered('theme', 'system'), (theme) => {
        remember('theme', theme === 'system' ? null : theme);
        applyTheme(theme);
      }, 'Theme')),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Language'), segmented(Object.entries(LANGUAGES).map(([value, label]) => ({ value, label })), language(), (value) => {
        remember('language', value);
        location.reload();
      }, 'Language')))),
    h('section', { class: 'section' }, h('h2', {}, 'Help'), h('div', { class: 'card row' }, h('span', { class: 'main' }, h('span', { class: 'strong' }, 'The guide'), h('span', { class: 'sub' }, 'How to connect each store, what it needs and what to do when something fails.')), h('a', { class: 'btn ghost small', href: guide(), target: '_blank', rel: 'noreferrer' }, 'Open it', icon('link')))),
  );

  function drawMac(backups = null) {
    const { state, text, title } = macLine();
    swap(
      mac,
      h('h2', {}, 'The Mac that builds'),
      h('div', { class: 'card form' }, h('p', { class: `mac ${state}` }, h('i'), h('span', { class: 'strong' }, text), title && h('span', { class: 'sub' }, title)),
        h('p', { class: 'sub' }, "The store keys stay on it: all this knows is whether they are there. If it's off, what you ask for waits in the queue for up to 12h."),
        backups && h('p', { class: 'sub' }, `The database is backed up every day, also to the Mac. ${backups.length ? `Last backup: ${dayOf(backups.at(-1))}.` : 'The first backup is made today.'}`)),
    );
  }

  function drawTools() {
    const all = S.mac?.tools ?? [];
    tools.hidden = !all.length;
    if (!all.length) return;
    // What no app of yours needs doesn't look like something missing.
    const needed = new Set(S.apps.flatMap((app) => [...app.tools.filter((tool) => tool.missing).map((tool) => tool.id), ...app.addons.filter((addon) => addon.on && addon.missing).map((addon) => addon.missing)]));
    const install = (tool) => tool.installs && S.mac.actions.find((action) => action.id === `install-${tool.id}`);
    const row = (tool) => h('div', { class: 'row tool' },
      h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, tool.label), tool.version && h('span', { class: 'num sub' }, raw(tool.version)), !tool.ok && needed.has(tool.id) && h('span', { class: 'tag wait' }, 'missing')), !tool.ok && h('span', { class: 'sub' }, tool.what, tool.how && [' · ', tool.how])),
      tool.ok && h('code', { class: 'mono' }, raw(tool.path)),
      !tool.ok && (install(tool) ? button('Install', { small: true, 'aria-label': `Install ${tool.label}`, onclick: () => askToRun(S.mac, install(tool)) }) : tool.link && h('a', { class: 'btn ghost small', href: tool.link, target: '_blank', rel: 'noreferrer' }, 'Open its page')));
    const [missing, ready, others] = [all.filter((tool) => !tool.ok && needed.has(tool.id)), all.filter((tool) => tool.ok), all.filter((tool) => !tool.ok && !needed.has(tool.id))];
    const more = (label, list) => list.length > 0 && h('details', { class: 'how' }, h('summary', {}, label, icon('down', 'chevron')), h('div', { class: 'card list' }, list.map(row)));
    const look = button('Look again', { kind: 'link', small: true, onclick: async () => {
      look.disabled = true;
      await api.post('/api/tools/check').then(() => toast('Your Mac has been checked again'), (error) => toast(error.message));
      look.disabled = false;
    } });
    swap(
      tools,
      h('div', { class: 'section-head' }, h('h2', {}, 'Programs that build'), look),
      // What is missing is what somebody comes for. The rest is a line, for whoever wants to look at it.
      missing.length ? h('div', { class: 'card list' }, missing.map(row)) : h('p', { class: 'card form ready-line' }, icon('check'), S.apps.length ? 'Your Mac has everything that your apps need.' : 'Here you will see what your apps need.'),
      more(ready.length === 1 ? 'The one that is there' : `The ${ready.length} that are there`, ready),
      more('For other kinds of apps', others),
    );
  }

  function drawAi() {
    const { chosen, there } = S.ai;
    const options = [...there.map(({ id, label }) => ({ value: id, label })), { value: 'none', label: 'None of them' }];
    const choose = (id) => api.post('/api/ai', { id }).then((now) => {
      S.ai = now;
      toast('Saved');
    }, (error) => {
      toast(error.message);
      drawAi();
    });
    const control = options.length > 4
      ? h('select', { 'aria-label': 'Your AI', onchange: (event) => choose(event.target.value) }, options.map(({ value, label }) => h('option', { value, selected: value === chosen }, label)))
      : segmented(options, chosen ?? 'none', choose, 'Your AI');
    swap(
      ai,
      h('h2', {}, 'Your AI'),
      h('div', { class: 'card form' },
        there.length > 0 && control,
        h('p', { class: 'sub' }, there.length
          ? 'It writes what is new in each version when you ask it to. It gets the messages of your commits, with the account that you have open on your Mac, and nothing else of the project.'
          : 'There is none on your Mac. With Claude Code, Codex or Gemini CLI installed, it can write what is new in each version. Meanwhile you get the list of changes.')),
    );
  }

  let approvals = null;
  function drawApproval() {
    approval.hidden = !S.apps.length;
    // Only when it changed: the choice that somebody just made slides to its place.
    const now = JSON.stringify(S.apps.map(({ id, name, icon: image, autoApprove, git }) => [id, name, image, autoApprove, Boolean(git)]));
    if (now === approvals) return;
    approvals = now;
    swap(
      approval,
      h('h2', {}, 'What reaches everyone'),
      h('p', { class: 'sub section-about' }, 'A release to production, an update over the air, or a change in the page of a store. From here, your button is already the yes. When your AI or a terminal asks for one, you choose, app by app:'),
      h('div', { class: 'card list' }, S.apps.map((app) => approvalRow(app, { named: true }))),
    );
  }

  function drawAccounts() {
    const stop = () => {
      adding = null;
      drawAccounts();
    };
    const add = (type, label) => button(label, { icon: 'plus', kind: 'ghost', small: true, onclick: () => {
      adding = type;
      drawAccounts();
    } });
    swap(
      accounts,
      h('h2', {}, 'Store accounts'),
      S.accounts.length > 0 && h('div', { class: 'card list' }, S.accounts.map((account) =>
        h('div', { class: 'row' },
          h('span', { class: 'main' }, h('span', { class: 'line' }, h('span', { class: 'strong' }, raw(account.name)), h('span', { class: 'tag' }, account.type === 'google' ? 'Google Play' : 'App Store')), h('span', { class: account.ok ? 'sub' : 'wait' }, account.ok ? (account.email ? raw(account.email) : `Team ${account.team}`) : `Can't find ${account.missing.join(', ')}`)),
          button('Remove', { kind: 'stop', small: true, 'aria-label': `Remove ${account.name}`, onclick: () => askToForget(account) })))),
      adding ? h('div', { class: 'card form' }, h('h3', {}, adding === 'google' ? 'Google Play' : 'App Store Connect'), accountGuide(adding, stop, stop)) : h('div', { class: 'with-note' }, add('google', 'Google Play'), add('apple', 'App Store Connect'), h('small', {}, 'For the ready-made actions. All your apps can use them.')),
    );
  }

  /** Whoever publishes with it stops being able to: it is said before, and not when the next one fails. */
  function askToForget(account) {
    openDialog(h('div', { class: 'ask' },
      h('header', {}, h('div', {}, h('h2', {}, `Remove ${account.name}?`), h('p', { class: 'sub' }, account.type === 'google' ? 'Google Play' : 'App Store'))),
      h('p', {}, 'The panel forgets it. Its file stays on your Mac, and you can add it again.'),
      h('div', { class: 'buttons' }, button('Cancel', { kind: 'ghost', onclick: () => $('#dialog').close() }), button('Remove', { kind: 'danger', onclick: async () => {
        $('#dialog').close();
        await api.delete(`/api/accounts/${account.type}/${account.id}`).then(() => toast('Account removed. Its file is still on your Mac.'), (error) => toast(error.message));
      } }))));
  }

  async function load() {
    try {
      const { sessions, backups, reach } = await api.get('/api/sessions');
      drawMac(backups);
      // The address of the Mac changes with its network, and nobody tells the page.
      S.reach = reach;
      phone.devices(sessions);
      swap(
        devices,
        h('h2', {}, "Where it's open"),
        h('div', { class: 'card list' }, sessions.map((session) =>
          h('div', { class: 'row' }, h('span', { class: 'main' }, h('span', { class: 'strong' }, raw(session.device.replace(' on ', ' · '))), h('span', { class: 'sub' }, session.current ? 'this device' : `used ${when(session.seenAt)}`, session.how && [' · ', GOT_IN[session.how]], session.place === 'outside' && [' · ', 'it came in from outside'])),
            session.current
              ? button('Sign out', { kind: 'ghost', small: true, onclick: async () => {
                  await api.post('/api/logout').catch(() => {});
                  setSession(null);
                  location.reload();
                } })
              : button('Close', { kind: 'ghost', small: true, onclick: async () => {
                  await api.delete(`/api/sessions/${session.id}`).then(() => access.hasPasskeys() && toast('Closed. If that device has a passkey, it still gets in with it: take it out too, in “How you get in”'), (error) => toast(error.message));
                  load();
                } })),
        )),
      );
    } catch (error) {
      toast(error.message);
    }
  }

  drawMac();
  drawTools();
  drawAi();
  drawApproval();
  drawAccounts();
  load();
  const wanted = { access: access.el, phone: phone.el, remote: remote.el, approval, accounts }[place];
  if (wanted) bringUp(wanted, el);
  return { el, title: 'Settings', update(change) {
    if (change.type === 'agent' || change.type === 'all') drawMac();
    // It was opened to the network, somebody got in, or the password is another one: said here at once.
    if (change.type === 'door' || change.type === 'all') [phone, remote].forEach((one) => one.draw());
    if (change.type === 'door') load();
    if (change.type === 'accounts' && !adding) drawAccounts();
    if (change.type === 'ai' || change.type === 'all') drawAi();
    if (['app', 'apps', 'all'].includes(change.type)) [drawTools, drawApproval].forEach((draw) => draw());
  } };
}
