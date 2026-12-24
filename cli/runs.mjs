// Running something and everything around it: following it, its output, its files, and the yes it may need.

import fs from 'node:fs';
import path from 'node:path';

import { askedWith, bytes, duration, isActive, notesOf as textOf, STATUS, versionOf, when } from '../shared/format.mjs';
import { t } from '../shared/i18n.mjs';
import { plain } from '../shared/phases.mjs';
import { expand, tilde } from '../agent/config.mjs';
import { listingOf, showChanges } from './listing.mjs';
import { notesOf, versionOfBranch } from './notes.mjs';
import { apps, client, link, loadState, nameOf, theApp, theRun } from './panel.mjs';
import { answer, bold, dim, fail, isPerson, json, MARK, only, parse, say, wait, yes } from './text.mjs';

/** How it ends when it is still going and the time that was given is over. */
const STILL_GOING = 4;
const EXIT = { ok: 0, waiting: 3, cancelled: 130 };

/** What a run was asked with, in words. */
const inputsOf = (run) => askedWith(apps.get(run.app)?.actions.find((a) => a.id === run.action), run.inputs);

export function line(run) {
  const details = [inputsOf(run), versionOf(run)].filter(Boolean).join(', ');
  const took = run.startedAt && run.endedAt ? `, ${duration(run.endedAt - run.startedAt)}` : '';
  return `${MARK[run.status]} ${run.id}  ${nameOf(run.app)}: ${t(run.label)}${details ? ` (${details})` : ''}  ${dim(`${t(STATUS[run.status]).toLowerCase()}, ${t(when(run.startedAt ?? run.requestedAt))}${took}`)}`;
}

/** «--for 90»: how long to follow it. Whoever runs this may not wait for as long as a build takes. */
function limitOf(value) {
  if (value === undefined) return Infinity;
  if (!/^[1-9]\d{0,5}$/.test(value)) fail('Say how many seconds: --for 90', 2);
  return Number(value) * 1000;
}

async function followRun(run, { log = false, limit = Infinity } = {}) {
  const ends = Date.now() + limit;
  let sent = 0;
  let shown = 0;
  let note = null;
  let queued = false;
  const decoder = new TextDecoder();

  const output = async () => {
    if (!log || json) return;
    const response = await client.request('GET', `/api/runs/${run.id}/log?from=${sent}`);
    const data = new Uint8Array(await response.arrayBuffer());
    sent += data.length;
    process.stdout.write(decoder.decode(data, { stream: true }));
  };
  const steps = () => {
    if (log || json) return;
    if (run.status === 'queued' && !queued) {
      queued = true;
      say(dim(`  ${t('in the queue…')}`));
    }
    if (run.note && run.note !== note) say(dim(`  ${t(run.note)}`));
    note = run.note;
    const over = run.phases.filter((p) => !['pending', 'active'].includes(p.state)).length;
    for (const phase of run.phases.slice(shown, over)) if (phase.state !== 'skipped') say(`  ${phase.state === 'done' ? MARK.ok : MARK.failed} ${t(phase.label)}`);
    shown = Math.max(shown, over);
  };

  process.on('SIGINT', () => {
    console.error(`\n${t(`Stopped following it, but it goes on. To see it: fastlane-gui follow ${run.id}. To cancel it: fastlane-gui cancel ${run.id}`)}`);
    process.exit(130);
  });

  let lost = 0;
  while (isActive(run) && run.status !== 'waiting' && Date.now() < ends) {
    steps();
    await output().catch(() => {});
    await wait(Math.min(1500, Math.max(0, ends - Date.now())));
    try {
      ({ run } = await client.get(`/api/runs/${run.id}`));
      lost = 0;
    } catch (error) {
      if (error.status) throw error;
      if (++lost === 1) console.error(t('Lost the connection to the panel; the job goes on and I am reconnecting…'));
      if (lost > 200) fail(`No connection to the panel. It goes on: fastlane-gui follow ${run.id}`, 75);
    }
  }
  steps();
  await output();
  return report(run);
}

function report(run) {
  const going = isActive(run) && run.status !== 'waiting';
  process.exitCode = going ? STILL_GOING : EXIT[run.status] ?? 1;
  if (json) return say(JSON.stringify(run, null, 1));
  if (going) {
    const now = run.phases.find((phase) => phase.state === 'active');
    say(`${MARK[run.status]} ${bold(t(now?.label ?? STATUS[run.status]))}${run.startedAt ? ` ${dim(duration(Date.now() - run.startedAt))}` : ''}`);
    return say(dim(t(`It goes on. To keep following it: fastlane-gui follow ${run.id}`)));
  }
  if (run.status === 'waiting') {
    say(t(`It reaches everyone, so it waits for a person's yes. In a terminal: fastlane-gui approve ${run.id}`));
    if (link()) say(dim(`${t('Or in the panel')}: ${link(`/#/run/${run.id}`)}`));
    return;
  }
  const version = versionOf(run);
  const took = run.startedAt && run.endedAt ? ` ${dim(duration(run.endedAt - run.startedAt))}` : '';
  say(`${MARK[run.status]} ${bold(t(STATUS[run.status]))}${took}${version ? `  ${version}` : ''}`);
  if (run.error) say(run.error.split('\n').map((one) => `  ${t(one)}`).join('\n'));
  if (run.status === 'failed') say(dim(t(`All the output: fastlane-gui logs ${run.id} 300`)));
  for (const file of run.artifacts) say(`  ${file.name}, ${bytes(file.size)}`);
}

/** The text that goes out with it, which nobody may have read yet. */
function showNotes(run) {
  const text = textOf(apps.get(run.app)?.actions.find((a) => a.id === run.action), run.inputs);
  if (text) say(`${dim(`${t("What's new")}:`)}\n${text.split('\n').map((one) => `  ${one}`).join('\n')}`);
}

/** What it changes in the page of a store, when that is what goes out. */
async function showListing(run) {
  const goes = await listingOf(run);
  if (goes) showChanges(goes.platform, goes.changes);
}

/** What reaches everyone needs a person's yes. It is asked at the keyboard, so no program gives it by accident. */
async function permit(run) {
  const about = [inputsOf(run), versionOf(run)].filter(Boolean).join(', ');
  say(`${bold(nameOf(run.app))}: ${t(run.label)}${about ? ` (${about})` : ''}`);
  showNotes(run);
  await showListing(run);
  if (!(await yes('This reaches everyone. Publish it?', false))) return false;
  ({ run } = await client.post(`/api/runs/${run.id}/approve`, { person: true }));
  return run;
}

/** The text that a branch goes out with is the one of its version. The one of the folder, the panel already knows. */
async function withNotes(app, action, inputs) {
  const box = action.inputs.find((input) => input.type === 'notes');
  if (!box || !inputs.branch || inputs[box.id] !== undefined) return inputs;
  const { version } = await versionOfBranch(app, inputs.branch);
  const text = (await notesOf(app, version))[action.platform ?? 'both']?.text;
  return text ? { ...inputs, [box.id]: text } : inputs;
}

async function launch(app, action, given, { detach, log, limit }) {
  const inputs = await withNotes(app, action, given);
  let run;
  try {
    ({ run } = await client.post('/api/runs', { app: app.id, action: action.id, inputs }));
  } catch (error) {
    if (error.body?.run && !json) console.error(t(`To follow it: fastlane-gui follow ${error.body.run}`));
    fail(error.message, error.status === 400 ? 2 : 1, error.body?.run ? { run: error.body.run } : {});
  }
  if (detach) {
    process.exitCode = run.status === 'waiting' ? EXIT.waiting : 0;
    return answer(run, `${run.id}${link() ? `  ${link(`/#/run/${run.id}`)}` : ''}`);
  }
  if (run.status === 'waiting' && isPerson()) {
    const allowed = await permit(run);
    if (!allowed) {
      await client.post(`/api/runs/${run.id}/cancel`);
      process.exitCode = EXIT.cancelled;
      return say(t("It wasn't published"));
    }
    run = allowed;
  } else if (!json) {
    say(`${bold(nameOf(app.id))}: ${t(run.label)}${inputsOf(run) ? ` (${inputsOf(run)})` : ''}  ${dim(run.id)}${link() ? `\n${dim(link(`/#/run/${run.id}`))}` : ''}`);
    showNotes(run);
    await showListing(run);
  }
  return followRun(run, { log, limit });
}

/** The options that are for following it, apart from the inputs of the action. */
function split(options) {
  const { detach = false, log = false, for: seconds, ...inputs } = options;
  return { inputs, how: { detach, log, limit: limitOf(seconds) } };
}

/** The inputs as they are sent. A name on its own is an empty text, and a mistake in anything else. */
function inputsFrom(given, action) {
  // Without its value, or with an empty variable of a script, --branch would build the folder as it is: just what it
  // was there to avoid.
  for (const [name, value] of Object.entries(given)) if ((value === true && !['text', 'notes'].includes(action?.inputs.find((one) => one.id === name)?.type)) || (name === 'branch' && !value)) fail(`“--${name}” needs a value`, 2);
  return Object.fromEntries(Object.entries(given).map(([name, value]) => [name, value === true ? '' : value]));
}

export const RUNS = {
  async run(rest) {
    const { words, options } = parse(rest, ['detach', 'log']);
    const { inputs, how } = split(options);
    await loadState();
    const app = theApp(words[0]);
    const action = app.actions.find((a) => a.id === words[1]);
    const given = inputsFrom(inputs, action);
    if (!action) fail(`${app.name} doesn't have “${words[1] ?? ''}”. It has: ${app.actions.filter((a) => !a.hidden).map((a) => a.id).join(', ')}`, 2);
    if (words.length > 2) fail(`“${words[2]}” is not needed. Inputs go as options: fastlane-gui actions ${app.id}`, 2);
    return launch(app, action, given, how);
  },

  async again(rest) {
    const { words, options } = parse(rest, ['detach', 'log']);
    const { inputs, how } = split(options);
    const before = await theRun(words[0], (state) => state.recent[0]);
    await loadState();
    const app = theApp(before.app);
    const action = app.actions.find((a) => a.id === before.action);
    if (!action) fail(`${app.name} doesn't have “${before.action}”. It has: ${app.actions.filter((a) => !a.hidden).map((a) => a.id).join(', ')}`, 2);
    // What it was asked with, as far as the action still asks for it.
    const same = Object.fromEntries(Object.entries(before.inputs).filter(([name]) => action.inputs.some((one) => one.id === name)));
    return launch(app, action, { ...same, ...inputsFrom(inputs, action) }, how);
  },

  async follow(rest) {
    const { words, options } = parse(rest, ['log']);
    only(options, ['log', 'for'], 'follow');
    const limit = limitOf(options.for);
    await loadState();
    return followRun(await theRun(words[0]), { log: Boolean(options.log), limit });
  },

  async approve([id]) {
    await loadState();
    const run = await theRun(id, (state) => state.active.find((one) => one.status === 'waiting'));
    if (run.status !== 'waiting') fail('It no longer waits for permission');
    if (!isPerson()) fail(`A person has to allow this, in a terminal: fastlane-gui approve ${run.id}`, EXIT.waiting);
    const allowed = await permit(run);
    if (!allowed) return say(t(`It goes on waiting. To take it out: fastlane-gui cancel ${run.id}`));
    return followRun(allowed);
  },

  async logs([id, lines = '80']) {
    const run = await theRun(id);
    const text = await (await client.request('GET', `/api/runs/${run.id}/log`)).text();
    const all = (process.stdout.isTTY ? text : plain(text)).replace(/\n$/, '').split('\n').slice(-Math.max(1, Number(lines) || 80));
    answer({ id: run.id, status: run.status, lines: all }, () => all.join('\n'));
  },

  async history([id]) {
    await loadState();
    const { runs } = await client.get(`/api/runs?limit=20${id ? `&app=${theApp(id).id}` : ''}`);
    answer(runs, () => (runs.length ? runs.map(line).join('\n') : t('Nothing yet')));
  },

  async files([id, folder = '.']) {
    const run = await theRun(id);
    const ready = run.artifacts.filter((file) => file.state === 'ready');
    if (!ready.length) fail(`${run.id} has no files kept`);
    fs.mkdirSync(expand(folder), { recursive: true });
    const saved = [];
    for (const file of ready) {
      // The name comes from the panel and becomes a path here.
      if (!/^[\w()+ -][\w.()+ -]*$/.test(file.name)) fail(`Not downloading “${file.name}”: that name isn't valid`);
      const target = path.resolve(expand(folder), file.name);
      if (fs.existsSync(target)) fail(`${tilde(target)} already exists; I won't overwrite it`);
      const { url } = await client.post(`/api/runs/${run.id}/files/${encodeURIComponent(file.name)}`);
      const response = await client.request('GET', url, { timeout: 30 * 60e3 });
      fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()));
      saved.push({ path: target, kind: file.kind, size: file.size, sha256: file.sha256 });
      if (!json) say(`${tilde(target)}, ${bytes(file.size)}`);
    }
    if (json) answer(saved);
  },

  async cancel([id]) {
    if (!id) fail('Which one? fastlane-gui cancel <id>', 2);
    const { run } = await client.post(`/api/runs/${encodeURIComponent(id)}/cancel`).catch((error) => fail(error.message));
    answer(run, t(run.status === 'cancelled' ? 'Cancelled' : 'Cancelling…'));
  },
};
