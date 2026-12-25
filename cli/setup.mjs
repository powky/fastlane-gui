// The store accounts, and who gets into the panel. What it takes to get in from a phone, all together, is in phone.mjs.

import path from 'node:path';

import { when } from '../shared/format.mjs';
import { t } from '../shared/i18n.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { expand, tilde } from '../agent/config.mjs';
import { client, link, loadState } from './panel.mjs';
import { checkApp, showSteps } from './steps.mjs';
import { answer, bold, dim, fail, hidden, isPerson, json, MARK, only, parse, say } from './text.mjs';

/** A password is for people: it isn't written in a command, where the history of the terminal keeps it. */
function needsPage() {
  if (!link()) fail('Without the page there is nobody to sign in. To have it: ./install.sh --page', 2);
}

/** Asks for the password twice, and saves it. With `insist`, one that isn't good is asked again instead of leaving. */
export async function askPassword({ insist = false } = {}) {
  const { hasPassword } = await client.get('/api/session');
  for (;;) {
    const next = await hidden('New password, of at least 10 characters:');
    try {
      if (next !== (await hidden('Again:'))) throw Object.assign(new Error("They aren't the same"), { status: 400 });
      await client.post('/mac/password', { next });
      return say(`${MARK.ok} ${t(hasPassword ? 'Password saved. Whoever was signed in from another device has to sign in again.' : 'Password saved')}`);
    } catch (error) {
      if (!insist || !error.status) throw error;
      say(`${MARK.failed} ${t(error.message)}`);
    }
  }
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
      return say(dim(`${t('To know whether it gets into one of your apps')}: fastlane-gui accounts check my-app --${type} ${id}`));
    }
    if (what === 'remove') {
      const [type, id] = words;
      if (!['google', 'apple'].includes(type) || !id) fail('Which one? fastlane-gui accounts remove google|apple <id>', 2);
      await client.request('DELETE', `/api/accounts/${type}/${encodeURIComponent(id)}`);
      return answer({ removed: id }, t('Account removed. Its file is still on your Mac.'));
    }
    if (what === 'steps') return showSteps(words[0]);
    if (what === 'check') return checkApp(words[0], only(options, ['google', 'apple'], 'accounts'));
    if (what) fail(`“${what}” is unknown: add, remove, check or steps`, 2);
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
    await askPassword();
    const { reach = {} } = await loadState();
    if (!reach.lan && !reach.addresses?.length && (!reach.remote || reach.remote.closed)) say(dim(t('The panel only answers to your Mac for now. To open it from your phone: fastlane-gui phone')));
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
    for (const one of sessions) say(`${bold(String(one.id))}  ${one.device}  ${dim([t(`used ${when(one.seenAt)}`), one.place === 'outside' && t('it came in from outside')].filter(Boolean).join(', '))}`);
  },
};
