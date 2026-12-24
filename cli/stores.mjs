// Where each version of an app is in its stores, and the command that takes it one step further.

import { t } from '../shared/i18n.mjs';
import { when } from '../shared/format.mjs';
import { STORE } from '../shared/notes.mjs';
import { FRESH, isEmpty, pathOf, sinceWhen, STEPS, stepFacts, versionName, whatToDo } from '../shared/stores.mjs';
import { apps, client, loadState, theApp } from './panel.mjs';
import { answer, bold, dim, fail, json, MARK, only, parse, say, yellow } from './text.mjs';

const PLATFORMS = ['android', 'ios'];
/** Both of them are asked step by step, and the Mac may have a slow network. */
const ASKING = { timeout: 125_000 };
const MARKS = { good: MARK.ok, live: MARK.running, wait: MARK.waiting, bad: MARK.failed, here: '●', quiet: MARK.queued };

const nameOf = ({ name, own, device }) => `${t(name)}${own ? `: ${own}` : ''}${device ? ` (${t(device)})` : ''}`;

/** What can be done from where each version is: { platform, label, action, inputs, added }. `added` says whether the app has it. */
const nextOf = (app, platform, path) => path.flatMap((place) => place.stops).flatMap((stop) => stop.next).filter((one) => one.recipe).map(({ recipe, label, given }) => {
  const action = app.actions.find((one) => one.recipe === recipe);
  return { platform, label: t(label), action: action?.id ?? recipe, inputs: given, added: Boolean(action) };
});

function show(app, platform, said, path) {
  say(`\n${bold(STORE[platform])}`);
  if (said.error) {
    const { text } = whatToDo(platform, said);
    say(`  ${said.reason === 'missing' ? MARK.queued : MARK.failed} ${t(said.error)}. ${dim(t(text))}`);
    // What it said before is still worth something, as long as it says from when it is.
    if (isEmpty(platform, said)) return;
    say(dim(`  ${said.whole === false ? t('What it shows to anybody') : `${t('What it said')} ${t(when(said.at))}`}:`));
  } else if (isEmpty(platform, said)) return say(`  ${MARK.queued} ${t(said.whole === false ? "It isn't for sale there. To see TestFlight and its review, it needs an Apple account: fastlane-gui accounts add apple" : 'Nothing there yet: the first version goes to your testers.')}`);
  const rows = path.flatMap((place) => place.stops.map((stop, i) => ({ place: i ? '' : nameOf(place), version: stop.version || stop.build != null ? t(versionName(stop)) : '', stop })));
  const wide = (key) => Math.max(...rows.map((row) => row[key].length));
  for (const { place, version, stop } of rows) {
    const line = `${place.padEnd(wide('place'))}  ${version.padEnd(wide('version'))}`;
    const says = `${t(stop.says)}${sinceWhen(stop) ? `, ${t(sinceWhen(stop))}` : ''}${stop.note ? `. ${t(stop.note)}` : ''}`;
    say(`  ${MARKS[stop.tone]} ${stop.tone === 'quiet' ? dim(`${line}  ${says}`) : `${line}  ${says}`}`);
  }
}

/** Which version a step is of and what people have, for whoever has to say yes to it. What is old is asked again first. */
export async function showFacts(run) {
  const app = apps.get(run.app);
  const recipe = app?.actions.find((one) => one.id === run.action)?.recipe;
  if (!Object.values(STEPS).flat().includes(recipe)) return;
  const old = Date.now() - (app.stores.askedAt ?? 0) > FRESH;
  const stores = old ? await client.post(`/api/apps/${app.id}/stores`, {}, ASKING).catch(() => app.stores) : app.stores;
  for (const [label, text] of stepFacts(stores, recipe, run.inputs)) say(`${dim(`${t(label)}:`)} ${t(text)}`);
}

export const STORES = {
  async stores(rest) {
    const { words, options } = parse(rest, ['kept']);
    only(options, ['platform', 'kept'], 'stores');
    if (options.platform !== undefined && !PLATFORMS.includes(options.platform)) fail('Say which store: android or ios', 2);
    await loadState();
    const app = theApp(words[0]);
    let said = app.stores;
    if (!options.kept) {
      try {
        said = await client.post(`/api/apps/${app.id}/stores`, {}, ASKING);
      } catch (error) {
        // While something of the app runs nobody can ask. What the stores said before is there, with its time.
        if (!said.askedAt || !error.status) throw error;
        if (!json) console.error(yellow(t(error.message)));
      }
    }
    const platforms = (options.platform ? [options.platform] : PLATFORMS).filter((platform) => said[platform]);
    const paths = Object.fromEntries(platforms.map((platform) => [platform, pathOf(platform, said[platform])]));
    const next = platforms.flatMap((platform) => nextOf(app, platform, paths[platform]));
    // A «no» of everything that was asked is a failure. With one that answered, there is something to see.
    if (platforms.length && platforms.every((platform) => said[platform].error)) process.exitCode = 1;
    if (json) return answer({ app: app.id, askedAt: said.askedAt, android: null, ios: null, ...Object.fromEntries(platforms.map((platform) => [platform, said[platform]])), next });

    say(`${bold(app.name)}  ${dim(said.askedAt ? `${t('What the stores said')} ${t(when(said.askedAt))}` : t('Nobody has asked the stores yet'))}`);
    if (!platforms.length) return said.askedAt && say(t('Nobody can ask its stores: it needs an account of them. See: fastlane-gui accounts'));
    for (const platform of platforms) show(app, platform, said[platform], paths[platform]);
    if (!next.length) return;
    say(`\n${bold(t('What can be done now'))}`);
    for (const id of new Set(next.filter((one) => !one.added).map((one) => one.action))) say(dim(`  fastlane-gui edit ${app.id} --add ${id}`));
    for (const one of next) say(`  fastlane-gui run ${app.id} ${one.action}${Object.entries(one.inputs).map(([name, value]) => ` --${name} ${value}`).join('')}  ${dim(one.label)}`);
  },
};
