// Who gets into the page and how: opening it, its password, the other ways in, and the devices that are in. The commands
// don't go through any of this: they use the token of this machine. That is why whoever is at it can always start over.

import { spawnSync } from 'node:child_process';

import { dayOf, GOT_IN, when } from '../shared/format.mjs';
import { t } from '../shared/i18n.mjs';
import { client, link, loadState } from './panel.mjs';
import { answer, bold, dim, fail, hidden, isPerson, json, MARK, say, yes } from './text.mjs';

const IDLE = { '1h': '1 hour', '1d': '1 day', '30d': '30 days', '90d': '90 days' };

function needsPage() {
  if (!link()) fail('Without the page there is nobody to sign in. To have it: ./install.sh --page', 2);
}
/** What decides who gets in is for a person: a program doesn't do it by accident. */
function needsPerson(command) {
  if (!isPerson()) fail(`A person has to do this, in a terminal: fastlane-gui ${command}`, 2);
}

/** Opens the page. The first time it is the one that creates the password, with a link that only this machine can make. */
export async function openPage() {
  if (!link()) fail('This was installed without the page. To have it: ./install.sh --page', 2);
  const { code } = await client.post('/mac/code');
  // It goes in a script. The panel can be on another machine, and what this one runs doesn't come from there.
  if (code !== null && !/^[\w-]{1,100}$/.test(code)) fail("What the panel gave isn't a code");
  const address = link(code === null ? '' : `/#/start/${code}`);
  if (process.platform !== 'darwin') {
    if (code === null) return answer({ address, first: false }, `${t('Open this address, from this machine:')}\n${address}`);
    if (!isPerson()) fail('It creates the password of the panel: run it in a terminal of yours', 2);
    return say(`${t('The first thing is your password. Open this address in the next 15 minutes, from this machine, and create it:')}\n${address}`);
  }
  // Not as an argument of `open`: every account of this Mac can see those, and with the code they could create it first.
  const { status } = spawnSync('/usr/bin/osascript', ['-'], { input: `open location "${address}"` });
  if (status !== 0) fail("Couldn't open the browser");
  answer({ opened: link(), first: code !== null }, t(code === null ? `Open: ${link()}` : `Open: ${link()}. The first thing there is to create your password`));
}

/** The code that gets back in without the password is only said once. `another` is when there was one already. */
function sayRecovery(code, another) {
  say(`\n${t(another ? 'Your new recovery code. The one of before no longer works:' : 'Your recovery code:')}\n\n    ${bold(code)}\n`);
  say(t("If you forget the password, it creates another one from any device. It works once, and it isn't shown again: keep it in your password manager."));
}

/**
 * Asks for the password twice, and saves it. It isn't written in a command, where the history of the terminal keeps it. With
 * `insist`, one that isn't good is asked again instead of leaving.
 */
export async function askPassword({ insist = false } = {}) {
  const before = await client.get('/api/access');
  const names = before.passkeys.map(({ name }) => name).join(', ');
  let keepPasskeys = false;
  if (names) {
    say(t(`There are passkeys that get in: ${names}. Whoever knew the password of before could have made one for themselves.`));
    keepPasskeys = !(await yes('Take them out too?'));
  }
  for (;;) {
    const next = await hidden('New password, of at least 10 characters:');
    try {
      if (next !== (await hidden('Again:'))) throw Object.assign(new Error("They aren't the same"), { status: 400 });
      const { recovery } = await client.post('/mac/password', { next, keepPasskeys });
      say(`${MARK.ok} ${t(before.password ? 'Password saved. Every device has to sign in again with it.' : 'Password saved')}`);
      sayRecovery(recovery, before.recovery);
      if (before.second) say(dim(t("After the password it asks for the numbers of your app. If you don't have it any more: fastlane-gui access second-step off")));
      return;
    } catch (error) {
      if (!insist || !error.status) throw error;
      say(`${MARK.failed} ${t(error.message)}`);
    }
  }
}

/** What there is to get in with, as the page says it in Settings. */
async function look() {
  const { password, passkeys, second, recovery, idle } = await client.get('/api/access');
  return { password, passkeys: passkeys.map(({ here, ...one }) => one), secondStep: second, recovery, askAfter: idle };
}

async function tell() {
  const now = await look();
  if (json) return answer(now);
  const line = (mark, text) => say(`  ${mark} ${t(text)}`);
  say(bold(t('To get into the page')));
  if (!now.password) return line(MARK.queued, "It doesn't have a password yet: fastlane-gui open");
  line(MARK.ok, now.password.at ? `The password, created on ${dayOf(now.password.at)}` : 'The password');
  for (const [i, one] of now.passkeys.entries()) line(MARK.ok, `Passkey ${i + 1}: ${one.name}, at ${one.place}${one.usedAt ? `, last used ${when(one.usedAt)}` : ''}`);
  line(now.secondStep ? MARK.ok : MARK.queued, now.secondStep ? 'After the password it asks for the numbers of your app' : 'Without a second step. It is turned on in Settings, in the page');
  line(now.recovery ? MARK.ok : MARK.waiting, now.recovery ? `A recovery code, made on ${dayOf(now.recovery.at)}` : 'Without a recovery code. To make one: fastlane-gui access recovery');
  line(MARK.queued, `A device that goes ${IDLE[now.askAfter]} without using it signs in again`);
}

export const ACCESS = {
  async access([what, ...rest]) {
    needsPage();
    if (what === undefined) return tell();
    if (what === 'recovery') {
      needsPerson('access recovery');
      const before = await client.get('/api/access');
      return sayRecovery((await client.post('/api/recovery')).recovery, before.recovery);
    }
    if (what === 'second-step' && rest[0] === 'off') {
      needsPerson('access second-step off');
      await client.request('DELETE', '/api/second-step');
      return say(`${MARK.ok} ${t('The password is enough again')}`);
    }
    if (what === 'passkeys' && rest[0] === 'remove' && rest[1]) {
      const { passkeys } = await look();
      const chosen = rest[1] === 'all' ? passkeys : passkeys.filter((one, i) => one.id === rest[1] || String(i + 1) === rest[1]);
      if (!chosen.length) fail(`There is no passkey “${rest[1]}”`, 2);
      needsPerson(`access passkeys remove ${rest[1]}`);
      for (const { id } of chosen) await client.request('DELETE', `/api/passkeys/${id}`);
      return say(`${MARK.ok} ${t(`Taken out: ${chosen.map((one) => one.name).join(', ')}`)}`);
    }
    if (what === 'ask-after' && Object.hasOwn(IDLE, rest[0] ?? '')) {
      needsPerson(`access ask-after ${rest[0]}`);
      await client.request('PUT', '/api/idle', { json: { idle: rest[0] } });
      return say(`${MARK.ok} ${t(`A device that goes ${IDLE[rest[0]]} without using it signs in again`)}`);
    }
    fail('fastlane-gui access, access recovery, access second-step off, access passkeys remove <n>|all, or access ask-after 1h|1d|30d|90d', 2);
  },

  async password() {
    needsPage();
    needsPerson('password');
    await askPassword();
    const { reach = {} } = await loadState();
    if (!reach.lan && !reach.addresses?.length && (!reach.remote || reach.remote.closed)) say(dim(t('The panel only answers to your Mac for now. To open it from your phone: fastlane-gui phone')));
  },

  /** As on the first day. For whoever only forgot it, `password` is enough. */
  async 'reset-password'() {
    needsPage();
    needsPerson('reset-password');
    say(t('This takes out the password, the passkeys, the second step and the recovery code, and every device is out. Your apps and your history stay. If you only forgot the password, this is enough: fastlane-gui password'));
    if (!(await yes('Start over?', false))) return say(t('Nothing changed'));
    await client.post('/mac/reset-password', { person: true });
    say(`${MARK.ok} ${t('Nobody gets in with what there was. Now, the new password.')}`);
    await openPage();
  },

  async devices([what, id]) {
    needsPage();
    const { sessions } = await client.get('/api/sessions');
    if (what) {
      const closed = what === 'close' ? (id === 'all' ? sessions : sessions.filter((one) => String(one.id) === id)) : [];
      if (!closed.length) fail('fastlane-gui devices close <id>|all', 2);
      for (const one of closed) await client.request('DELETE', `/api/sessions/${one.id}`);
      const { passkeys } = await look();
      const more = passkeys.length ? `\n${dim(t('If it has a passkey, it still gets in with it. To see them, and take them out: fastlane-gui access'))}` : '';
      return answer({ closed: closed.map((one) => one.id), passkeys: passkeys.length }, `${MARK.ok} ${t(`Closed: ${closed.map((one) => one.device).join(', ')}`)}${more}`);
    }
    if (json) return answer(sessions.map(({ current, ...one }) => one));
    if (!sessions.length) return say(t('Nobody is signed in'));
    for (const one of sessions) say(`${bold(String(one.id))}  ${one.device}  ${dim([t(`used ${when(one.seenAt)}`), one.how && t(GOT_IN[one.how]), one.place === 'outside' && t('it came in from outside')].filter(Boolean).join(', '))}`);
  },
};
