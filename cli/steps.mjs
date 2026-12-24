// The way to each store from the terminal: the steps that a person has to do there, and whether an account already gets
// into an app. The same that the page shows in Configure, for people and for an AI that goes with them.

import { t } from '../shared/i18n.mjs';
import { ACCOUNT_STEPS, explain, FIRST_STEPS, OLD_KEYS, TESTFLIGHT_TESTERS } from '../shared/steps.mjs';
import { client, loadState, PATIENT, theApp } from './panel.mjs';
import { answer, bold, dim, fail, json, MARK, say } from './text.mjs';

/** What each step says here, where the page would have a button. */
const DOES = { aab: 'fastlane-gui run <app> android-build --format aab', package: 'fastlane-gui inspect <folder>', first: 'fastlane-gui accounts steps google' };
const ADD = {
  google: 'fastlane-gui accounts add google --name "…" --key <file.json>',
  apple: 'fastlane-gui accounts add apple --name "…" --team <id> --key-id <id> --issuer-id <id> --key <file.p8>',
};

/** What there is to read of one. When it is more than one thing, they go one under the other, with their numbers. */
const textOf = ({ text, steps }) => (steps ? steps.map((step, i) => `${i + 1}. ${t(step)}`).join('\n') : t(text));
const words = ({ title, text, steps, note, link, more, lines, does }, command = DOES[does]) => ({
  title: t(title), text: textOf({ text, steps }), ...(note ? { note: t(note) } : {}), ...(command || lines ? { run: command ?? lines.join('\n') } : {}), ...(link ? { link: link.url } : {}), ...(more ? { more: more.url } : {}),
});

/** The steps of a store by parts: [{ title, steps }]. */
function partsOf(type) {
  const account = { title: 'An account for the panel, which all your apps use', steps: ACCOUNT_STEPS[type]?.map((step, i, all) => words(step, i === all.length - 1 ? ADD[type] : undefined)) };
  // The same that is read when an account doesn't get in, said before it happens.
  const invite = { ...words(explain(type, { why: type === 'google' ? 'invite' : 'first' }, ''), 'fastlane-gui accounts check <app>'), title: t(type === 'google' ? 'Let that account into the app' : 'Create the app in App Store Connect') };
  return {
    google: () => [{ title: "If the app isn't on Google Play yet, its first version goes up by hand", steps: FIRST_STEPS.map((step) => words(step)) }, account, { title: 'For each app', steps: [invite] }],
    apple: () => [account, { title: 'For each app', steps: [invite, words(TESTFLIGHT_TESTERS)] }],
    signing: () => [
      { title: "If the app isn't on Google Play yet, a new key is made for it", steps: [{ title: t('Create a new key'), text: t('Keep a copy of it in your password manager: every version has to be signed with this same key.'), run: 'fastlane-gui edit <app> --signing new' }] },
      { title: 'If it is there already, it has to be the same key as always', steps: [{ title: t('Say where its key.properties is'), text: t('It is the file that says which key it is, and its passwords.'), run: 'fastlane-gui edit <app> --signing <key.properties>' }, ...OLD_KEYS.map((one) => words(one))] },
    ],
  }[type]();
}

export function showSteps(type) {
  if (!['google', 'apple', 'signing'].includes(type)) fail('Which ones? fastlane-gui accounts steps google|apple|signing', 2);
  const parts = partsOf(type).map(({ title, steps }) => ({ title: t(title), steps }));
  if (json) return answer(parts);
  for (const { title, steps } of parts) {
    say(`${bold(title)}\n`);
    for (const [i, { title: name, text, note, run, link, more }] of steps.entries()) {
      say(`  ${i + 1}. ${bold(name)}`);
      for (const line of [text, note].filter(Boolean)) say(`     ${line.replaceAll('\n', '\n     ')}`);
      for (const line of [run, link, more].filter(Boolean)) say(dim(`     ${line.replaceAll('\n', '\n     ')}`));
      say();
    }
  }
}

/** Whether what an app publishes with gets into its stores. `options` says other accounts than the ones it has. */
export async function checkApp(id, options) {
  const { accounts } = await loadState();
  const app = theApp(id);
  const setup = { ...app.setup, ...options };
  const asked = [
    setup.signing && { type: 'signing', file: setup.signing, folder: app.folder },
    ...[['google', 'android'], ['apple', 'ios']].map(([type, platform]) => setup[type] && { type, id: setup[type], app: app.packages[platform] }),
  ].filter(Boolean);
  if (!asked.length) fail(`${app.name} has nothing to check yet. To know what each store takes: fastlane-gui accounts steps google|apple`, 2);
  const found = [];
  for (const one of asked) {
    const result = await client.post('/api/accounts/check', one, PATIENT);
    const said = explain(one.type, result, one.app);
    const email = said.does === 'email' ? accounts.find((account) => account.type === one.type && account.id === one.id)?.email : null;
    found.push({ type: one.type, account: one.id ?? null, ok: result.ok, why: result.why ?? null, ...(said.ok ? { title: t(said.title) } : words(said)), ...(email ? { email } : {}), ...(said.said ? { said: said.said } : {}) });
  }
  process.exitCode = found.every((one) => one.ok) ? 0 : 1;
  if (json) return answer(found);
  for (const one of found) {
    say(`${one.ok ? MARK.ok : MARK.failed} ${bold(one.title)}`);
    for (const line of [one.text, one.email, one.note, one.said, one.run, one.link, one.more].filter(Boolean)) say(`    ${line.replaceAll('\n', '\n    ')}`);
  }
}
