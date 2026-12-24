// What's new in a version: reading it, writing it, or having it written from the commits. And the AI that does it.

import fs from 'node:fs';
import path from 'node:path';

import { t } from '../shared/i18n.mjs';
import { changeCount, countedFrom, pointName, STORE, storeName, storesOf } from '../shared/notes.mjs';
import { NOTES_LIMIT } from '../shared/recipes.mjs';
import { parseCommand } from '../agent/confirm.mjs';
import { client, config, loadState, saveConfig, theApp } from './panel.mjs';
import { answer, bold, dim, fail, json, MARK, only, parse, say, yellow } from './text.mjs';

/** An AI takes its time. */
const WRITING = { timeout: 185_000 };
const limitOf = (platform) => NOTES_LIMIT[platform] ?? NOTES_LIMIT.android;

/** The version that a branch would build, which can be another one. */
export async function versionOfBranch(app, name) {
  const branch = (app.options.branches ?? []).find((one) => [one.value, one.label, one.also].includes(name));
  if (!branch) fail(`“${name}” isn't a branch of this project. See: fastlane-gui branches ${app.id}`, 2);
  const { versions } = await client.get(`/api/apps/${app.id}/branch?ref=${encodeURIComponent(branch.value)}`, WRITING);
  return { ref: branch.value, version: versions?.version ?? '' };
}

/** What is new in a version, by store, and the ones that are being written now: { notes, writing }. */
export const notesOf = (app, version) => client.get(`/api/apps/${app.id}/notes?version=${encodeURIComponent(version ?? '')}`);

/** «2.3.0», a commit, or «start» → what the panel understands. */
async function pointFrom(app, platform, branch, wanted) {
  if (!wanted || wanted === 'start' || /^[0-9a-f]{7,40}$/i.test(wanted)) return wanted || null;
  const { bases } = await client.post(`/api/apps/${app.id}/changes`, { platform, branch }, WRITING);
  const base = bases.find((one) => pointName(one) === wanted) ?? bases.find((one) => one.version === wanted);
  if (!base) fail(`I can't find ${wanted} in this project. It has: ${[...new Set(bases.map((one) => one.version))].join(', ') || t('none')}`, 2);
  return base.commit;
}

const ACTIONS = ['collect', 'list', 'changes', 'undo'];

export const NOTES = {
  async notes(rest) {
    const { words, options } = parse(rest, ACTIONS);
    only(options, [...ACTIONS, 'set', 'platform', 'branch', 'since', 'language'], 'notes');
    const wanted = [...ACTIONS, 'set'].filter((name) => options[name] !== undefined);
    if (wanted.length > 1) fail(`Only one at a time: --${wanted.join(', --')}`, 2);
    for (const name of ['platform', 'branch', 'since', 'language']) if (options[name] === true || options[name] === '') fail(`“--${name}” needs a value`, 2);
    const state = await loadState();
    const app = theApp(words[0]);
    const stores = storesOf(app);
    if (options.platform && !stores.includes(options.platform)) fail(`${app.name} doesn't go there. It goes to: ${stores.join(', ') || t('none')}`, 2);
    const platforms = options.platform ? [options.platform] : stores.length ? stores : ['both'];
    if (options.set !== undefined && platforms.length > 1) fail(`Say of which store: --platform ${platforms.join('|')}`, 2);
    const { ref, version } = options.branch ? await versionOfBranch(app, options.branch) : { ref: null, version: app.versions.version ?? '' };
    const send = (body) => client.request('PUT', `/api/apps/${app.id}/notes`, { json: { version, platform: platforms[0], ...body } });

    if (options.set !== undefined) {
      const text = (options.set === '-' ? fs.readFileSync(0, 'utf8') : options.set === true ? '' : options.set).trim();
      const most = limitOf(platforms[0]);
      if (text.length > most) fail(`${storeName(platforms[0], { first: true })} takes up to ${most} characters, and that one has ${text.length}`, 2);
      await send({ text });
    } else if (options.undo) {
      for (const platform of platforms) await send({ platform, restore: true });
    } else if (options.changes) {
      const changes = {};
      for (const platform of platforms) changes[platform] = await client.post(`/api/apps/${app.id}/changes`, { platform, branch: ref, since: await pointFrom(app, platform, ref, options.since) }, WRITING);
      if (json) return answer({ app: app.id, version, changes });
      for (const [platform, found] of Object.entries(changes)) {
        say(`${bold(`${app.name} ${found.version ?? ''}`.trim())}  ${t(STORE[platform])}`);
        say(`${t(countedFrom(found))} · ${t(changeCount(found.count))}`);
        for (const one of found.commits) say(`  ${dim(one.commit.slice(0, 7))}  ${one.subject}`);
      }
      return;
    } else if (options.collect || options.list) {
      const how = options.list || !state.ai.label ? 'list' : 'ai';
      if (options.collect && how === 'list' && !json) console.error(t('There is no AI on this Mac, so this is the list of the commits'));
      for (const platform of platforms) {
        if (!json && how === 'ai') console.error(dim(t(`${state.ai.label} is reading the commits and writing. It can take a minute.`)));
        await client.post(`/api/apps/${app.id}/notes/write`, { platform, branch: ref, version, since: await pointFrom(app, platform, ref, options.since), how, language: options.language ?? null }, WRITING)
          .catch((error) => {
            const { signIn } = error.body ?? {};
            if (signIn && !json) fail(`${state.ai.label} has no session open on this Mac. Open it with “${signIn}”, or use the list of changes: --list`);
            fail(error.message, 1, signIn ? { signIn } : {});
          });
      }
    }

    const { notes: kept, writing = [] } = await notesOf(app, version);
    const going = (platform) => writing.some((one) => one.platform === platform);
    const notes = Object.fromEntries(platforms.map((platform) => [platform, { text: kept[platform]?.text ?? '', max: limitOf(platform), writer: kept[platform]?.writer ?? null, since: kept[platform]?.since ?? null, ...(going(platform) ? { writing: true } : {}) }]));
    if (json) return answer({ app: app.id, version, notes });
    for (const [platform, { text, max, writer, since }] of Object.entries(notes)) {
      say(`${bold(`${app.name} ${version}`.trim())}  ${t(STORE[platform])}  ${dim(`${text.length}/${max}`)}`);
      if (since) say(dim(`${t(countedFrom(since))} · ${t(changeCount(since.count))}`));
      if (writer && writer !== 'list') say(dim(t(`Written by ${writer}. Read it before you publish.`)));
      if (going(platform)) say(yellow(`! ${t('It is being written again now.')}`));
      say(text ? `\n${text}\n` : dim(t(`Nothing yet. To write it from the commits: fastlane-gui notes ${app.id} --collect`)));
    }
  },

  async ai(rest) {
    const { words, options } = parse(rest);
    only(options, ['command'], 'ai');
    if (options.command !== undefined) {
      if (options.command === true) fail('Write the command between quotes: --command "my-ai --fast"', 2);
      let argv;
      try {
        argv = parseCommand(options.command);
      } catch (error) {
        fail(error.message, 2);
      }
      // It is written here and never comes from the panel, because it runs on this machine.
      saveConfig({ ai: 'own', aiCommand: argv });
      return answer({ chosen: 'own', label: path.basename(argv[0]) }, `${MARK.ok} ${path.basename(argv[0])}`);
    }
    let { ai } = await loadState();
    if (words[0]) {
      if (words[0] !== 'none' && !ai.there.some((one) => one.id === words[0])) fail(`“${words[0]}” is not on this machine. There is: ${[...ai.there.map((one) => one.id), 'none'].join(', ')}`, 2);
      ai = await client.post('/api/ai', { id: words[0] });
    }
    if (json) return answer(ai);
    if (!ai.there.length) return say(t('There is none on your Mac. With Claude Code, Codex or Gemini CLI installed, it can write what is new in each version. Meanwhile you get the list of changes.'));
    for (const one of [...ai.there, { id: 'none', label: t('None of them') }]) say(`${one.id === (ai.chosen ?? 'none') ? MARK.ok : MARK.queued} ${bold(one.id)}  ${one.label}`);
    if (config.aiCommand) say(dim(config.aiCommand.join(' ')));
  },
};
