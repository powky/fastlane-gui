// The Mac that builds, the AI that writes, the store accounts, the password for other devices, who is signed in, and how
// the panel looks.

import { when } from '../../shared/format.mjs';
import { language, LANGUAGES, locale } from '../../shared/i18n.mjs';
import { api, setSession } from '../api.js';
import { askToRun } from '../ask.js';
import { $, button, guide, h, icon, raw, remember, remembered, secretInput, swap, toast, write } from '../dom.js';
import { macLine, segmented } from '../parts.js';
import { openDialog } from '../sheet.js';
import { S } from '../state.js';
import { inTabs, showInTabs } from './app-tabs.js';
import { accountForm } from './form.js';

export function applyTheme(theme = remembered('theme', 'system')) {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

/** panel-2026-12-23.db → «23 de diciembre». */
const dayOf = (name) => new Date(`${name.slice(6, 16)}T12:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });

export function settingsView() {
  const mac = h('section', { class: 'section' });
  const password = h('section', { class: 'section' });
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
    accounts,
    password,
    devices,
    h('section', { class: 'section' }, h('h2', {}, 'Appearance'), h('div', { class: 'card form' },
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Theme'), segmented([{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }], remembered('theme', 'system'), (theme) => {
        remember('theme', theme === 'system' ? null : theme);
        applyTheme(theme);
      }, 'Theme')),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'The page of an app'), segmented([{ value: 'tabs', label: 'In tabs' }, { value: 'one', label: 'All in one page' }], inTabs() ? 'tabs' : 'one', (value) => showInTabs(value === 'tabs'), 'The page of an app')),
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
      !tool.ok && (install(tool) ? button('Install', { kind: needed.has(tool.id) ? 'quiet' : 'ghost', small: true, 'aria-label': `Install ${tool.label}`, onclick: () => askToRun(S.mac, install(tool)) }) : tool.link && h('a', { class: 'btn ghost small', href: tool.link, target: '_blank', rel: 'noreferrer' }, 'Open its page')));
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
          button('Remove', { kind: 'ghost', small: true, 'aria-label': `Remove ${account.name}`, onclick: () => askToForget(account) })))),
      adding ? h('div', { class: 'card form' }, accountForm(adding, stop, stop)) : h('div', { class: 'with-note' }, add('google', 'Google Play'), add('apple', 'App Store Connect'), h('small', {}, 'For the ready-made actions. All your apps can use them.')),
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

  function drawPassword() {
    const values = { current: '', next: '' };
    const problem = h('p', { class: 'problem', role: 'alert' });
    const field = (key, label, autocomplete) => h('label', { class: 'field' }, h('span', { class: 'label' }, label), secretInput({ autocomplete, minlength: key === 'next' ? 10 : 1, oninput: (event) => (values[key] = event.target.value) }).el);
    const form = h(
      'form',
      {
        class: 'card form',
        onsubmit: async (event) => {
          event.preventDefault();
          problem.textContent = '';
          try {
            await api.post('/api/password', S.hasPassword ? values : { next: values.next });
            toast(S.hasPassword ? 'Password changed: your other devices have to sign in again' : 'Password created: you can sign in from other devices now');
            S.hasPassword = true;
            drawPassword();
            load();
          } catch (error) {
            write(problem, error.message);
          }
        },
      },
      h('input', { type: 'text', autocomplete: 'username', value: 'fastlane-gui', hidden: true, readonly: true }),
      S.hasPassword ? field('current', 'Current password', 'current-password') : h('p', { class: 'sub' }, 'Your Mac signs in by itself. To sign in from a phone or another computer, create a password.'),
      field('next', S.hasPassword ? 'New password' : 'Password', 'new-password'),
      h('small', {}, 'At least 10 characters. Your password manager can make it and keep it. The panel only keeps a print of it, and nobody can get your password out of that.'),
      problem,
      h('div', { class: 'buttons' }, h('button', { type: 'submit', class: 'btn primary' }, S.hasPassword ? 'Change' : 'Create password')),
    );
    swap(password, h('h2', {}, 'Password'), form);
  }

  async function load() {
    try {
      const { sessions, backups } = await api.get('/api/sessions');
      drawMac(backups);
      swap(
        devices,
        h('h2', {}, "Where it's open"),
        h('div', { class: 'card list' }, sessions.map((session) =>
          h('div', { class: 'row' }, h('span', { class: 'main' }, h('span', { class: 'strong' }, raw(session.device.replace(' on ', ' · '))), h('span', { class: 'sub' }, session.current ? 'this device' : `used ${when(session.seenAt)}`)),
            session.current
              ? button('Sign out', { kind: 'ghost', small: true, onclick: async () => {
                  await api.post('/api/logout').catch(() => {});
                  setSession(null);
                  location.reload();
                } })
              : button('Close', { kind: 'ghost', small: true, onclick: async () => {
                  await api.delete(`/api/sessions/${session.id}`).catch((error) => toast(error.message));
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
  drawAccounts();
  drawPassword();
  load();
  return { el, title: 'Settings', update(change) {
    if (change.type === 'agent' || change.type === 'all') drawMac();
    if (change.type === 'accounts' && !adding) drawAccounts();
    if (change.type === 'ai' || change.type === 'all') drawAi();
    if (['app', 'apps', 'all'].includes(change.type)) drawTools();
  } };
}
