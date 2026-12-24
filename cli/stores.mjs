// Where each version of an app is in its stores, and the command that takes it one step further.

import { t } from '../shared/i18n.mjs';
import { when } from '../shared/format.mjs';
import { STORE } from '../shared/notes.mjs';
import { ACCOUNT, isEmpty, isOfNow, isStep, OTHER_ACCOUNT, pathOf, sinceWhen, stepFacts, versionName, whatIsFirst, whatToDo } from '../shared/stores.mjs';
import { apps, client, loadState, theApp } from './panel.mjs';
import { answer, bold, dim, fail, json, MARK, only, parse, say, warn, yellow } from './text.mjs';

const PLATFORMS = ['android', 'ios'];
/** Both of them are asked step by step, and the Mac may have a slow network. */
export const ASKING = { timeout: 125_000 };
const MARKS = { good: MARK.ok, live: MARK.running, wait: MARK.waiting, bad: MARK.failed, here: '●', quiet: MARK.queued };

const nameOf = ({ name, own, device }) => `${t(name)}${own ? `: ${own}` : ''}${device ? ` (${t(device)})` : ''}`;

/** What can be done from where each version is: { platform, label, action, inputs, added }. `added` says whether the app has it. */
const nextOf = (app, platform, path) => path.flatMap((place) => place.stops).flatMap((stop) => stop.next).filter((one) => one.recipe).map(({ recipe, label, given }) => {
  const action = app.actions.find((one) => one.recipe === recipe);
  return { platform, label: t(label), action: action?.id ?? recipe, inputs: given, added: Boolean(action) };
});

/** Why there is no path, or what comes before it, with what to do as `accounts check` says it. */
function explain(mark, title, { text, steps = [], note, link, more, does }, email) {
  say(`  ${mark} ${t(title)}`);
  for (const line of [text && t(text), ...steps.map((step, i) => `${i + 1}. ${t(step)}`), does === 'email' && email, note && t(note), does === 'first' && 'fastlane-gui accounts steps google', link?.url, more?.url].filter(Boolean)) say(dim(`    ${line}`));
}

/**
 * The «no» of a store before something goes there, with since when it is known and where it is solved. It can be old news, and
 * a lane of the project can go with an account of its own: it stops nobody.
 */
export function sayRefusal({ title, at, platform, does, ofAccount }, action, write = say) {
  const how = does || ofAccount ? `fastlane-gui accounts steps ${ACCOUNT[platform]}` : null;
  write(yellow(`! ${t(title)}${at ? ` (${t(when(at))})` : ''}${how ? `: ${how}` : ''}`));
  if (ofAccount && !action.recipe) write(dim(`  ${t(OTHER_ACCOUNT)}`));
}

function show(app, platform, said, path, email) {
  say(`\n${bold(STORE[platform])}`);
  if (said.error) {
    explain(said.reason === 'missing' ? MARK.queued : MARK.failed, said.error, whatToDo(platform, said), email);
    // What it said before is still worth something, as long as it says from when it is.
    if (isEmpty(platform, said)) return;
    say(dim(`  ${said.whole === false ? t('What it shows to anybody') : `${t('What it said')} ${t(when(said.at))}`}:`));
  } else if (isEmpty(platform, said)) {
    if (said.whole === false) return say(`  ${MARK.queued} ${t("It isn't for sale there. To see TestFlight and its review, it needs an Apple account: fastlane-gui accounts add apple")}`);
    const first = whatIsFirst(platform, said);
    return explain(MARK.queued, first.title, first);
  }
  const rows = path.flatMap((place) => place.stops.map((stop) => ({ place: nameOf(place), version: stop.version || stop.build != null ? t(versionName(stop)) : '', stop })));
  const wide = (key) => Math.max(...rows.map((row) => row[key].length));
  for (const { place, version, stop } of rows) {
    const line = `${place.padEnd(wide('place'))}  ${version.padEnd(wide('version'))}`;
    const says = `${t(stop.says)}${sinceWhen(stop) ? `, ${t(sinceWhen(stop))}` : ''}${stop.why ? `: ${stop.why}` : ''}${stop.note ? `. ${t(stop.note)}` : ''}`;
    say(`  ${MARKS[stop.tone]} ${stop.tone === 'quiet' ? dim(`${line}  ${says}`) : `${line}  ${says}`}`);
  }
}

/**
 * What the stores say of a step, for whoever has to say yes to it: { facts, stores }, with each fact as `stepFacts` gives it.
 * They are asked first, and what they answer stays with the app: the yes is to that.
 */
export async function storeFactsOf(run) {
  const app = apps.get(run.app);
  const action = app?.actions.find((one) => one.id === run.action);
  if (!isStep(action)) return { facts: [], stores: app?.stores ?? null };
  const route = `/api/apps/${app.id}/stores`;
  // When nobody can ask them now, the panel still has what they said last, and why not.
  if (!isOfNow(app.stores)) app.stores = await client.post(route, {}, ASKING).catch(() => client.get(route)).catch(() => app.stores);
  return { facts: stepFacts(app.stores, action.recipe, run.inputs), stores: app.stores };
}

export const STORES = {
  async stores(rest) {
    const { words, options } = parse(rest, ['kept']);
    only(options, ['platform', 'kept'], 'stores');
    if (options.platform !== undefined && !PLATFORMS.includes(options.platform)) fail('Say which store: android or ios', 2);
    const { accounts } = await loadState();
    const app = theApp(words[0]);
    let said = app.stores;
    if (!options.kept) {
      try {
        said = await client.post(`/api/apps/${app.id}/stores`, {}, ASKING);
      } catch (error) {
        // While something of the app runs nobody can ask. What the stores said before is there, with its time.
        if (!said.askedAt || !error.status) throw error;
        if (!json) warn(yellow(t(error.message)));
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
    const ofGoogle = accounts.filter((one) => one.type === 'google');
    const { email } = ofGoogle.find((one) => one.id === app.setup?.google) ?? (ofGoogle.length === 1 ? ofGoogle[0] : {});
    for (const platform of platforms) show(app, platform, said[platform], paths[platform], email);
    if (!next.length) return;
    say(`\n${bold(t('What can be done now'))}`);
    for (const id of new Set(next.filter((one) => !one.added).map((one) => one.action))) say(dim(`  fastlane-gui edit ${app.id} --add ${id}`));
    for (const one of next) say(`  fastlane-gui run ${app.id} ${one.action}${Object.entries(one.inputs).map(([name, value]) => ` --${name} ${value}`).join('')}  ${dim(one.label)}`);
  },
};
