// The store accounts, and the iPhones that this machine knows.

import path from 'node:path';

import { t } from '../shared/i18n.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { expand, tilde } from '../agent/config.mjs';
import { client, loadState } from './panel.mjs';
import { checkApp, showSteps } from './steps.mjs';
import { answer, bold, dim, fail, json, MARK, only, parse, say } from './text.mjs';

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
};
