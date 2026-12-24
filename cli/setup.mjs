// The store accounts, and who gets into the panel.

import path from 'node:path';

import { when } from '../shared/format.mjs';
import { t } from '../shared/i18n.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { expand, tilde } from '../agent/config.mjs';
import { client, link, loadState } from './panel.mjs';
import { answer, bold, dim, fail, hidden, isPerson, json, MARK, only, parse, say } from './text.mjs';

/** A password is for people: it isn't written in a command, where the history of the terminal keeps it. */
function needsPage() {
  if (!link()) fail('Without the page there is nobody to sign in. To have it: ./install.sh --page', 2);
}

export const SETUP = {
  async accounts([what, ...rest]) {
    const { words, options } = parse(rest);
    if (what === 'add') {
      const [type] = words;
      if (!['google', 'apple'].includes(type)) fail('Which store? fastlane-gui accounts add google|apple', 2);
      only(options, type === 'google' ? ['name', 'key'] : ['name', 'key', 'team', 'key-id', 'issuer-id'], 'accounts');
      const { id } = await client.post('/api/accounts', { type, name: options.name, key: options.key && tilde(path.resolve(expand(String(options.key)))), team: options.team, keyId: options['key-id'], issuerId: options['issuer-id'] });
      const { accounts } = await loadState();
      const made = accounts.find((one) => one.type === type && one.id === id);
      if (json) return answer(made);
      say(`${MARK.ok} ${t('Account saved')}: ${id}`);
      if (made?.email) say(t(`Invite it in Play Console → Users and permissions, only with “Release apps to testing tracks”: ${made.email}`));
      return;
    }
    if (what === 'remove') {
      const [type, id] = words;
      if (!['google', 'apple'].includes(type) || !id) fail('Which one? fastlane-gui accounts remove google|apple <id>', 2);
      await client.request('DELETE', `/api/accounts/${type}/${encodeURIComponent(id)}`);
      return answer({ removed: id }, t('Account removed. Its file is still on your Mac.'));
    }
    if (what) fail(`“${what}” is unknown: add or remove`, 2);
    const { accounts } = await loadState();
    if (json) return answer(accounts);
    if (!accounts.length) return say(t('There are no store accounts yet'));
    for (const one of accounts) say(`${one.ok ? MARK.ok : MARK.failed} ${bold(one.id)}  ${one.name}  ${one.type === 'google' ? 'Google Play' : 'App Store Connect'}  ${dim(one.ok ? one.email ?? one.team ?? '' : t(`Can't find ${one.missing.join(', ')}`))}`);
  },

  /** The ones that this Mac knows, with what registering one takes. `devices` are the ones that get into the panel. */
  async iphones() {
    const found = await client.get('/api/devices', { timeout: 40_000 });
    if (json) return answer(found);
    for (const one of found.devices) say(`${one.connected ? MARK.ok : MARK.queued} ${bold(one.name)}  ${one.model}  ${one.udid}${one.connected ? `  ${dim(t('connected now'))}` : ''}`);
    const next = 'fastlane-gui run <app> apple-device --name "…" --udid …';
    if (found.devices.length) return say(dim(`\n${t('To register one')}: ${next}`));
    say(t(found.xcode ? 'Your Mac knows no iPhone yet. Connect one with its cable, unlock it, and tap “Trust” on it.' : "Only Xcode knows which iPhones there are, and your Mac doesn't have it."));
    const { label, help } = RECIPES['apple-device'].inputs.find((input) => input.id === 'udid');
    say(dim(`${t(label)}: ${t(help)}`));
  },

  async password() {
    needsPage();
    if (!isPerson()) fail('A person has to write the password, in a terminal: fastlane-gui password', 2);
    const next = await hidden('New password, of at least 10 characters:');
    if (next !== (await hidden('Again:'))) fail("They aren't the same", 2);
    await client.post('/mac/password', { next });
    say(`${MARK.ok} ${t('Password saved. Whoever was signed in from another device has to sign in again.')}`);
  },

  async 'reset-password'() {
    await client.post('/mac/reset-password');
    answer({ password: false }, t('Password removed and sessions closed. To create another one: fastlane-gui password'));
  },

  async devices([what, id]) {
    needsPage();
    const { sessions } = await client.get('/api/sessions');
    if (what) {
      const closed = what === 'close' ? (id === 'all' ? sessions : sessions.filter((one) => String(one.id) === id)) : [];
      if (!closed.length) fail('fastlane-gui devices close <id>|all', 2);
      for (const one of closed) await client.request('DELETE', `/api/sessions/${one.id}`);
      return answer({ closed: closed.map((one) => one.id) }, `${MARK.ok} ${t(`Closed: ${closed.map((one) => one.device).join(', ')}`)}`);
    }
    if (json) return answer(sessions.map(({ current, ...one }) => one));
    if (!sessions.length) return say(t('Nobody is signed in'));
    for (const one of sessions) say(`${bold(String(one.id))}  ${one.device}  ${dim(t(`used ${when(one.seenAt)}`))}`);
  },
};
