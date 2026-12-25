// Whether what reaches everyone waits for the yes of a person when an AI or a terminal asks for it. It is said app by app,
// and it starts waiting. Settings has all of them and Configure the one of its app, with the same control.

import { api } from './api.js';
import { button, h, raw, swap, toast } from './dom.js';
import { appIcon, segmented } from './parts.js';
import { openDialog } from './sheet.js';

/** What it means is read before it is turned on, and not after the first one went out. */
function askToTrust(app, onYes, onNo) {
  let said = false;
  const dialog = openDialog(h('div', { class: 'ask' },
    h('header', {}, appIcon(app, 52), h('div', {}, h('h2', {}, 'Let it publish to everyone without asking you?'), h('p', { class: 'sub' }, raw(app.name)))),
    h('ul', { class: 'plain-list' },
      h('li', {}, 'What your AI or a terminal asks for goes out as soon as it is asked: releases to production, updates over the air, reviews, and changes in the page of the store.'),
      h('li', {}, app.git ? 'Nobody looks at it first. If the code or the version changes before it starts, nothing goes out.' : 'Nobody looks at it first. If its version changes before it starts, nothing goes out. What else changes in its code can’t be seen, as its folder has no git.'),
      h('li', {}, 'What is already waiting for you goes on waiting.')),
    h('div', { class: 'buttons' }, button('Cancel', { kind: 'ghost', onclick: () => dialog.close() }), button('Don’t ask me', { kind: 'yes', class: 'go', onclick: () => {
      said = true;
      dialog.close();
      onYes();
    } }))), () => said || onNo());
}

/** The row of an app: how it is, and the choice. `named` shows which app it is, for a list with several. */
export function approvalRow(app, { named = false } = {}) {
  const row = h('div', { class: 'row approval-row' });

  async function save(autoApprove) {
    row.inert = true;
    try {
      await api.patch(`/api/apps/${app.id}`, { autoApprove });
      toast(autoApprove ? `${app.name} publishes without asking you now` : `${app.name} asks you again`);
      app = { ...app, autoApprove };
    } catch (error) {
      toast(error.message);
    }
    row.inert = false;
    draw();
  }

  function draw() {
    const { autoApprove } = app;
    swap(row,
      named && appIcon(app, 32),
      h('span', { class: 'main' },
        h('span', { class: 'strong' }, named ? raw(app.name) : autoApprove ? 'It goes out by itself' : 'It waits for your yes'),
        // In a list, the choice already says how it is. What it means is only worth a line where nobody is asked.
        autoApprove ? h('span', { class: 'wait' }, named ? 'Nobody looks at it before it goes out' : 'As soon as your AI or a terminal asks for it. Nobody looks at it first.')
          : !named && h('span', { class: 'sub' }, 'It stays there until you say yes, for up to 24h.')),
      segmented([{ value: 'ask', label: 'Ask me' }, { value: 'auto', label: 'By itself' }], autoApprove ? 'auto' : 'ask', (value) => (value === 'auto' ? askToTrust(app, () => save(true), draw) : save(false)), named ? `${app.name}: what reaches everyone` : 'What reaches everyone', `auto-${app.id}`));
  }

  draw();
  return row;
}
