// Running something and everything around it: following it, its output, its files, and the yes it may need.

import fs from 'node:fs';
import path from 'node:path';

import { askedWith, bytes, duration, isActive, notesOf as textOf, STATUS, versionOf, when } from '../shared/format.mjs';
import { approvalOf, NO_NOTES, sentenceOf } from '../shared/going.mjs';
import { language, t, written } from '../shared/i18n.mjs';
import { installOf, lacksOf, reasonOf } from '../shared/lacks.mjs';
import { writtenElsewhere } from '../shared/notes.mjs';
import { forYourAi, outcomeOf } from '../shared/outcome.mjs';
import { plain, relevantPart } from '../shared/phases.mjs';
import { qrText } from '../shared/qr.mjs';
import { verbWith } from '../shared/recipes.mjs';
import { isStopped, optionsNow, refusalsOf } from '../shared/stores.mjs';
import { failureOf, waysOf } from '../shared/troubles.mjs';
import { expand, tilde } from '../agent/config.mjs';
import { listingOf, showChanges } from './listing.mjs';
import { notesOf, versionOfBranch } from './notes.mjs';
import { apps, client, config, link, loadState, nameOf, theApp, theRun } from './panel.mjs';
import { ASKING, sayRefusal, storeFactsOf } from './stores.mjs';
import { answer, bold, dim, fail, isPerson, json, MARK, only, parse, say, wait, warn, yellow, yes } from './text.mjs';

/** How it ends when it is still going and the time that was given is over. */
const STILL_GOING = 4;
const EXIT = { ok: 0, waiting: 3, cancelled: 130 };
/** An AI takes its time. */
const WRITING = { timeout: 185_000 };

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

/** The command of what comes after a job. A step that the app doesn't have yet is added first. */
const commandOf = (app, { recipe, action, inputs = {}, command }) => command ?? [
  ...(action ? [] : [`fastlane-gui edit ${app.id} --add ${recipe} &&`]), `fastlane-gui run ${app.id} ${action ?? recipe}`, ...Object.entries(inputs).map(([name, value]) => `--${name} ${value}`),
].join(' ');

/** What came out of it, or why it failed and what to do about it, in the language of this machine. The page says the same. */
async function ending(run) {
  // How things are now: it may have installed something.
  const { accounts, recent } = await loadState();
  const [app, mac] = [apps.get(run.app) ?? null, [...apps.values()].find((one) => one.system) ?? null];
  if (run.status === 'failed') {
    const { known, own, id, what, todo, detail, passes, ...failure } = failureOf(run, app, recent);
    const said = own ? String : t;
    const ways = waysOf(failure, { app, mac, accounts }).map(({ label, command, url, copy }) => ({ ...(label ? { label: t(label) } : {}), ...(command ? { command } : url ? { url } : copy ? { copy } : {}) })).filter((way) => way.command || way.url || way.copy);
    return { failure: { known, id, ...(own ? { own } : {}), what: said(what), todo: todo && said(todo), detail, passes, ways } };
  }
  const outcome = outcomeOf(run, { app, mac });
  const command = outcome?.onward && commandOf(app, outcome.onward);
  return outcome ? { outcome: { title: outcome.own ? outcome.title : t(outcome.title), now: outcome.now.map((one) => t(one)), next: outcome.next && t(outcome.next), ...(command ? { command } : {}), problem: outcome.problem && t(outcome.problem), links: outcome.links.map(({ label, url }) => ({ label: t(label), url })) } } : {};
}

/** Why it failed and what to do about it, in lines: the words of the tool, the sentence, and each command or address. */
const linesOf = ({ detail, todo, ways }) => [detail, todo, ...ways.map(({ label, command, url, copy }) => command ?? `${label}: ${url ?? copy}`)].filter(Boolean).map((text) => `  ${text}`);

async function report(run) {
  const going = isActive(run) && run.status !== 'waiting';
  process.exitCode = going ? STILL_GOING : EXIT[run.status] ?? 1;
  const { outcome, failure } = isActive(run) ? {} : await ending(run);
  if (json) return say(JSON.stringify({ ...run, ...(outcome ? { outcome } : {}), ...(failure ? { failure } : {}) }, null, 1));
  if (going) {
    const now = run.phases.find((phase) => phase.state === 'active');
    say(`${MARK[run.status]} ${bold(t(now?.label ?? STATUS[run.status]))}${run.startedAt ? ` ${dim(duration(Date.now() - run.startedAt))}` : ''}`);
    return say(dim(t(`It goes on. To keep following it: fastlane-gui follow ${run.id}`)));
  }
  if (run.status === 'waiting') {
    if (run.note) say(yellow(`! ${t(run.note)}`));
    say(t(`It reaches everyone, so it waits for a person's yes. In a terminal: fastlane-gui approve ${run.id}`));
    if (link()) say(dim(`${t('Or in the panel')}: ${link(`/#/run/${run.id}`)}`));
    return;
  }
  const version = versionOf(run);
  const took = run.startedAt && run.endedAt ? ` ${dim(duration(run.endedAt - run.startedAt))}` : '';
  say(`${MARK[run.status]} ${bold(t(STATUS[run.status]))}${took}${version ? `  ${version}` : ''}`);
  if (outcome) for (const text of [outcome.title, ...outcome.now, outcome.next, outcome.command, outcome.problem, ...outcome.links.map(({ label, url }) => `${label}: ${url}`)].filter(Boolean)) say(`  ${text}`);
  for (const file of run.artifacts) say(`  ${file.name}, ${bytes(file.size)}`);
  if (run.artifacts.some((file) => file.kind === 'apk') && !config.headless) say(dim(t(`To get it on a phone: fastlane-gui files ${run.id} --qr`)));
  if (!failure) return;
  say([`  ${bold(failure.what)}`, ...linesOf(failure)].join('\n'));
  // Something that never started already said it all.
  if (!run.logSize) return;
  if (run.error) say(`\n${run.error.split('\n').map((one) => `  ${one}`).join('\n')}\n`);
  if (!failure.known) say(dim(t(`To have an AI explain it: fastlane-gui explain ${run.id}`)));
  say(dim(t(`All the output: fastlane-gui logs ${run.id} 300`)));
}

/** The code that a phone reads to get a file, and its address, which lasts ten minutes. */
async function showCode(run, file) {
  if (config.headless) fail('This was installed without the page. To have it: ./install.sh --page', 2);
  const { lan, container, addresses: [address] = [] } = (await loadState()).reach ?? {};
  if (!address) {
    fail(!lan ? 'Your phone has no way in: the panel only answers to this computer. To open it to your network: fastlane-gui phone'
      : container ? "It's open, but from inside of its container it can't see the address of the server. Say it once: fastlane-gui phone --host <address of the server>"
      : "It's open, but it isn't on any network now. When it is, this says its address");
  }
  const { url, lasts } = await client.post(`/api/runs/${run.id}/files/${encodeURIComponent(file.name)}`);
  const whole = `${address}${url}`;
  if (json) return answer({ name: file.name, url: whole, endsAt: Date.now() + lasts });
  // To a program, a drawing says nothing.
  if (process.stdout.isTTY) say(qrText(whole));
  say(whole);
  say(dim(t(`${file.name}, ${bytes(file.size)}. The link lasts ${duration(lasts)}, and opens it for whoever has it.`)));
}

/** The text that goes out with it, which nobody may have read yet, or that there is none. */
function showNotes(run) {
  const action = apps.get(run.app)?.actions.find((a) => a.id === run.action);
  const text = textOf(action, run.inputs);
  if (text) say(`${dim(`${t("What's new")}:`)}\n${text.split('\n').map((one) => `  ${one}`).join('\n')}`);
  else if (action?.inputs.some((input) => input.type === 'notes')) say(yellow(`${t("What's new")}: ${t(NO_NOTES)}`));
}

const LOOK = { strong: bold, sub: dim, wait: yellow };
/** Facts in two columns, with the words of the page. */
function showFacts(facts) {
  const wide = Math.max(0, ...facts.map(({ label }) => t(label).length));
  for (const { label, lines } of facts) {
    const all = lines.flatMap((line) => written(line).split('\n').map(LOOK[line.kind] ?? String));
    all.forEach((one, i) => say(`  ${(i ? '' : t(label)).padEnd(wide)}  ${one}`));
  }
}

const actionOf = (run) => apps.get(run.app)?.actions.find((one) => one.id === run.action) ?? null;

/**
 * What a person has to know to say yes to a run, as the page shows it: { facts, refusals, moved, ahead, seen, online, verb }.
 * `verb` is what the yes does, when it isn't publishing it.
 */
async function approvalNow(run) {
  // The folder can have changed a moment ago, and what goes out is how it is now.
  await client.post('/api/refresh').catch(() => {});
  const { agent, active } = await loadState();
  const { facts, stores } = await storeFactsOf(run);
  // The yes goes with what they just answered.
  const about = approvalOf(run, apps.get(run.app), { active, nameOf });
  const action = actionOf(run);
  const ofStore = facts.map(([label, text, kind], i) => ({ id: `store-${i}`, label, lines: [{ text, kind }] }));
  return { ...about, facts: [...about.facts, ...ofStore], refusals: action ? refusalsOf(stores, action) : [], online: agent.online, verb: action && verbWith(action, run.inputs, { stopped: isStopped(stores) }) };
}

/** In what the code is no longer the one that was asked for, with the commits that came and the ones that are gone. */
async function showMoved(run, moved) {
  if (!moved.length) return;
  say(yellow(`! ${t('It is no longer as it was when it was asked. What goes out is how it is now.')}`));
  for (const one of moved) say(`  ${written(one)}`);
  const { came = [], gone = [] } = await client.get(`/api/runs/${run.id}/moved`).catch(() => ({}));
  for (const one of came) say(`  ${dim(`+ ${one.commit.slice(0, 7)}`)}  ${one.subject}`);
  for (const one of gone) say(`  ${dim(`- ${one.commit.slice(0, 7)}`)}  ${one.subject}`);
}

/** What it changes in the page of a store, when that is what goes out. */
async function showListing(run) {
  const goes = await listingOf(run);
  if (goes) showChanges(goes.platform, goes.changes);
}

/** What reaches everyone needs a person's yes. It is asked at the keyboard, so no program gives it by accident. */
async function permit(run) {
  for (;;) {
    const { facts, refusals, moved, ahead, seen, online, verb } = await approvalNow(run);
    say(`${bold(nameOf(run.app))}: ${t(run.label)}${inputsOf(run) ? ` (${inputsOf(run)})` : ''}  ${dim(`${run.id}, ${t(when(run.requestedAt))}`)}`);
    if (run.note) say(yellow(`! ${t(run.note)}`));
    showFacts(facts);
    for (const one of refusals) sayRefusal(one, actionOf(run));
    await showListing(run).catch((error) => fail(`What it changes couldn't be brought, so nobody can say yes to it yet: ${t(error.message)}`));
    await showMoved(run, moved);
    if (!online) say(yellow(`! ${t('Your Mac is offline: this is what it said last.')}`));
    else if (ahead) say(dim(written(ahead)));
    if (!(await yes(verb ? `This reaches everyone. ${verb}?` : 'This reaches everyone. Publish it?', false))) return false;
    try {
      return (await client.post(`/api/runs/${run.id}/approve`, { person: true, seen }, ASKING)).run;
    } catch (error) {
      if (!error.body?.changed) throw error;
      say(`\n${yellow(`! ${t(error.message)}`)}`);
    }
  }
}

/** The text that a branch goes out with is the one of its version. The one of the folder, the panel already knows. */
async function withNotes(app, action, inputs) {
  const box = action.inputs.find((input) => input.type === 'notes');
  if (!box || !inputs.branch || inputs[box.id] !== undefined) return inputs;
  const { ref, version } = await versionOfBranch(app, inputs.branch);
  const platform = action.platform ?? 'both';
  const { notes, writing = [] } = await notesOf(app, version);
  if (writing.some((one) => one.platform === platform)) beingWritten(app, box);
  const note = notes[platform];
  if (!note?.text) return inputs;
  const elsewhere = writtenElsewhere(note, { here: app.options.branches.find((one) => one.value === ref)?.label, version, shared: version === (app.versions.version ?? '') });
  if (elsewhere) warn(yellow(`! ${written(elsewhere)}`));
  return { ...inputs, [box.id]: note.text };
}

const beingWritten = (app, box) => fail(`What's new is being written now. Wait and read it with: fastlane-gui notes ${app.id}. To publish without it, add --${box?.id ?? 'notes'} ""`, 1, { writing: true });

/** Why it didn't start, with the way out. */
function explain(error, app, action) {
  const { run, input: id, missing, install, writing } = error.body ?? {};
  if (writing) beingWritten(app, action.inputs.find((input) => input.type === 'notes'));
  if (missing) {
    const [{ how, link: page }] = missing.filter((one) => one.how || one.link).concat({});
    fail(install ? `${error.message}. Install it with: ${install}` : [`${t(error.message)}.`, t(how), page].filter(Boolean).join(' '), 1, { missing: missing.map((one) => one.id), install });
  }
  const input = action.inputs.find((one) => one.id === id);
  if (error.status === 400 && input?.type === 'choice') {
    const options = optionsNow(input).map(({ value, help }) => ({ value: value || 'none', help: help ? t(help) : null }));
    if (json) fail(error.message, 2, { input: id, options });
    warn(t(error.message));
    for (const { value, help } of options) warn(`  --${id} ${value}${help ? `  ${dim(help)}` : ''}`);
    process.exit(2);
  }
  if (run && !json) console.error(t(`To follow it: fastlane-gui follow ${run}`));
  fail(error.message, error.status === 400 ? 2 : 1, { ...(run ? { run } : {}), ...(id ? { input: id } : {}) });
}

async function launch(app, action, given, { detach, log, limit }) {
  const inputs = await withNotes(app, action, given);
  const { maybe } = lacksOf(app, action);
  if (maybe.length && !json) console.error(yellow(`! ${t(`${reasonOf(maybe)}, and this may need it`)}${installOf(maybe) ? `: ${installOf(maybe)}` : ''}`));
  // Whoever says yes to it at the keyboard reads it with everything else.
  if (!json && !(action.audience === 'everyone' && isPerson())) for (const one of refusalsOf(app.stores, action)) sayRefusal(one, action, warn);
  let run;
  try {
    ({ run } = await client.post('/api/runs', { app: app.id, action: action.id, inputs }));
  } catch (error) {
    explain(error, app, action);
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
    say(written(sentenceOf(app, action, run.inputs, { code: run.asked?.git, versions: run.asked?.versions })));
    showNotes(run);
    // It waits all the same, and whoever says yes to it sees it then.
    await showListing(run).catch(() => {});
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
    if (!isPerson()) {
      // Whoever can't say yes can still tell the person what it is about.
      const { facts, refusals, moved } = await approvalNow(run);
      fail(`A person has to allow this, in a terminal: fastlane-gui approve ${run.id}`, EXIT.waiting, { run: run.id, ...(run.note ? { note: t(run.note) } : {}), facts: facts.map(({ id, label, lines }) => ({ id, label: t(label), text: lines.map(written).join('\n') })), moved: moved.map(written), ...(refusals.length ? { refused: refusals.map(({ title }) => t(title)) } : {}) });
    }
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

  async files(rest) {
    const { words: [id, folder = '.'], options } = parse(rest, ['qr']);
    only(options, ['qr'], 'files');
    const run = await theRun(id);
    const ready = run.artifacts.filter((file) => file.state === 'ready');
    if (!ready.length) fail(`${run.id} has no files kept`);
    if (options.qr) return showCode(run, ready.find((file) => file.kind === 'apk') ?? ready[0]);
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

  /** Why one failed, in plain words. What isn't known is asked to the AI of this machine, or given to paste to another. */
  async explain(rest) {
    const { words, options } = parse(rest, ['again', 'prompt']);
    only(options, ['again', 'prompt'], 'explain');
    let run = await theRun(words[0], (state) => state.recent.find((one) => one.status === 'failed'));
    if (run.status !== 'failed') fail("It didn't fail, so there is nothing to explain", 2);
    const { ai } = await loadState();
    if (options.prompt) {
      const output = await (await client.request('GET', `/api/runs/${run.id}/log`)).text();
      const text = forYourAi(run, apps.get(run.app) ?? null, relevantPart(output, run.error));
      return answer({ id: run.id, prompt: text }, text);
    }
    const { failure } = await ending(run);
    // What is known needs no AI, which works with the account of the person.
    if (options.again || (!failure.known && !run.explanation)) {
      if (!ai.label) fail(`There is no AI on this machine to ask. To paste it to yours: fastlane-gui explain ${run.id} --prompt`);
      if (!json) console.error(dim(t(`${ai.label} is reading the end of the output. It can take a minute.`)));
      ({ run } = await client.post(`/api/runs/${run.id}/explain`, { language: language(), again: Boolean(options.again) }, WRITING).catch((error) => {
        const { signIn } = error.body ?? {};
        if (signIn && !json) fail(`${ai.label} has no session open on this Mac. Open it with “${signIn}”`);
        fail(error.message, 1, signIn ? { signIn } : {});
      }));
    }
    const { explanation } = run;
    if (json) return answer({ id: run.id, failure, explanation });
    say([`${MARK.failed} ${bold(failure.what)}`, ...linesOf(failure)].join('\n'));
    if (explanation) say(`\n${dim(t(`What ${explanation.writer} thinks. It only read the end of the output, and it can be wrong:`))}\n\n${explanation.text}`);
  },

  async cancel([id]) {
    if (!id) fail('Which one? fastlane-gui cancel <id>', 2);
    const { run } = await client.post(`/api/runs/${encodeURIComponent(id)}/cancel`).catch((error) => fail(error.message));
    answer(run, t(run.status === 'cancelled' ? 'Cancelled' : 'Cancelling…'));
  },
};
