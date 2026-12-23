// `fastlane-gui doctor`: what your apps need to build, what is missing on this machine, and installing it. It works
// without the panel, so it can also say why the panel doesn't answer.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { t } from '../shared/i18n.mjs';
import { Apps } from '../agent/apps.mjs';
import { BASE, expand, tilde } from '../agent/config.mjs';
import { scan } from '../agent/detect.mjs';
import { shell } from '../agent/plan.mjs';
import { Reader } from '../agent/reader.mjs';
import { byHand, EXTRAS, installSteps, needsOf, Toolbox, TOOLS } from '../agent/tools.mjs';
import { bold, dim, fail, isPerson, MARK, red, say, yellow, yes } from './text.mjs';

/** One comes before the other: Java is what the installer of the Android SDK runs on. */
const ORDER = ['brew', 'xcode', 'git', 'java', 'android-sdk', 'android-tools', 'node', 'npm'];
const place = (id) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);

/** Puts together what several projects ask of the same program, and for whom. */
function join(all) {
  const needs = new Map();
  for (const { name, needs: own } of all) {
    for (const [id, need] of Object.entries(own)) {
      const now = needs.get(id) ?? { need: {}, apps: [] };
      if (id === 'java') {
        // Each project gets its own Java: what counts here is that there is one for this one.
        needs.set(`${id} ${need.wanted ?? `${need.min}-${need.max}`}`, { id, need, apps: [...(needs.get(`${id} ${need.wanted ?? `${need.min}-${need.max}`}`)?.apps ?? []), name] });
        continue;
      }
      needs.set(id, { id, need: { ...now.need, ...need }, apps: [...now.apps, name] });
    }
  }
  return [...needs.values()].sort((a, b) => place(a.id) - place(b.id));
}

export async function diagnose({ only = null, projects = null } = {}) {
  const box = new Toolbox(path.join(BASE, 'tools.json'), process.env);
  await box.look();
  const apps = new Apps(path.join(BASE, 'apps'), () => {}).load();
  const found = [];
  // Apart, as the agent does: a folder with something odd inside doesn't stop this.
  const reader = new Reader();
  for (const app of apps) {
    const folder = expand(app.folder);
    const project = fs.existsSync(folder) ? await reader.project(folder).catch(() => null) : null;
    if (project) found.push({ name: app.name, needs: needsOf({ ...project, bundled: app.actions.some((action) => action.command[0] === 'bundle') }) });
  }
  // With an empty panel, the projects of the Mac say what will be needed.
  if (!apps.length && projects) for (const project of (await scan(projects, new Map(), (folder) => reader.project(folder))).filter((one) => one.kind !== 'fastlane')) found.push({ name: project.name, needs: needsOf(project) });
  reader.close();
  const base = [{ id: 'brew', need: {}, apps: [] }, { id: 'git', need: {}, apps: [] }, { id: 'fastlane', need: {}, apps: [] }];
  const list = join(found);
  const wanted = only ? only.map((id) => list.find((one) => one.id === id) ?? { id, need: {}, apps: [] }) : [...base.filter(({ id }) => !list.some((one) => one.id === id)), ...list].sort((a, b) => place(a.id) - place(b.id));
  const tools = wanted.map(({ id, need, apps: names }) => ({ id, label: TOOLS[id].label, what: TOOLS[id].what, need, apps: names, ...byHand(id), ...box.check(id, need) }));
  // Asked for by its name, what is handy counts as missing too.
  for (const tool of tools) tool.missing = !tool.ok && (Boolean(only) || !EXTRAS.has(tool.id));
  // Homebrew is only for installing the rest: with everything in place, nobody misses it.
  const brew = tools.find((tool) => tool.id === 'brew');
  if (brew && !only) brew.missing = !brew.ok && tools.some((tool) => tool.id !== 'brew' && tool.missing);
  // Several projects can end up with the same Java.
  const seen = new Map();
  for (const tool of tools) {
    const key = tool.id === 'java' && tool.ok ? tool.path : `${tool.id} ${JSON.stringify(tool.need)}`;
    const same = seen.get(key);
    if (same) same.apps = [...new Set([...same.apps, ...tool.apps])];
    else seen.set(key, tool);
  }
  return { box, tools: [...seen.values()] };
}

function show(tools) {
  for (const tool of tools) {
    const version = tool.version ? ` ${tool.version}` : '';
    const detail = tool.ok ? [tool.path && tilde(tool.path), tool.note && t(tool.note)].filter(Boolean).join(', ') : t(tool.problem);
    say(`  ${tool.ok ? MARK.ok : tool.missing ? MARK.failed : MARK.queued} ${bold(tool.label)}${version}  ${tool.ok ? dim(detail) : tool.missing ? red(detail) : dim(t('optional'))}`);
    if (!tool.ok) say(`      ${t(tool.what)}${tool.apps.length ? `. ${t(`For ${tool.apps.join(', ')}`)}` : ''}`);
    if (!tool.ok && tool.how) say(`      ${t(tool.how)} ${tool.link ?? ''}`);
  }
}

/** `tell` is where what happens goes: with --json, what comes out is only the answer. */
function run({ argv, input = null, env }, tell) {
  tell(`\n${bold('$')} ${shell(argv)}`);
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), { stdio: [input === null ? 'inherit' : 'pipe', tell === say ? 'inherit' : 2, 'inherit'], env: { ...process.env, ...env, HOMEBREW_NO_AUTO_UPDATE: '1', HOMEBREW_NO_ENV_HINTS: '1' } });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
    if (input !== null) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
  });
}

/** Installs what is missing, one by one, and returns what couldn't be. */
async function fix({ box, tools }, { accepted, tell }) {
  const left = [];
  for (const tool of tools.filter((one) => one.missing)) {
    const steps = installSteps(tool.id, { needs: tool.need, known: box.known, accept: accepted });
    if (!steps) {
      left.push({ ...tool, reason: tool.how ?? (box.known.tools.brew ? 'It has to be installed by hand.' : 'Install Homebrew first: https://brew.sh') });
      continue;
    }
    const env = box.environment({ platforms: ['android'], android: null });
    let good = true;
    for (const step of steps) {
      if (step.licenses && !step.input && !isPerson()) {
        good = false;
        left.push({ ...tool, reason: 'A person has to accept the licenses of the Android SDK. Run this in a terminal: fastlane-gui doctor --fix' });
        break;
      }
      good = await run({ ...step, env }, tell);
      if (!good) {
        left.push({ ...tool, reason: 'The installation failed: its output says why' });
        break;
      }
    }
    if (good) await box.look();
  }
  return left;
}

export async function doctor({ options, json, projects }) {
  const only = options.only ? String(options.only).split(',') : null;
  for (const id of only ?? []) if (!TOOLS[id]) fail(`“${id}” is unknown. There are: ${Object.keys(TOOLS).join(', ')}`, 2);
  let state = await diagnose({ only, projects });
  if (!options.fix) {
    process.exitCode = state.tools.some((tool) => tool.missing) ? 1 : 0;
    if (json) return say(JSON.stringify({ ok: state.tools.every((tool) => !tool.missing), tools: state.tools }, null, 1));
    say(bold(t('What your apps need to build')));
    show(state.tools);
    const missing = state.tools.filter((tool) => tool.missing);
    say(missing.length ? `\n${t('To install what is missing: fastlane-gui doctor --fix')}` : `\n${t('Nothing is missing.')}`);
    return;
  }
  const tell = json ? (text) => console.error(text) : say;

  const missing = state.tools.filter((tool) => tool.missing);
  if (!missing.length) return say(json ? JSON.stringify({ ok: true, tools: state.tools, left: [] }) : t('Nothing is missing.'));
  tell(`${t('Missing')}: ${missing.map((tool) => tool.label).join(', ')}`);
  if (!options.yes) {
    if (!isPerson()) fail('Add --yes to install without asking', 2);
    if (!(await yes('Install it with Homebrew?'))) return;
  }
  const left = await fix(state, { accepted: options['android-licenses'] === 'accepted', tell });
  state = await diagnose({ only, projects });
  if (json) say(JSON.stringify({ ok: state.tools.every((tool) => !tool.missing), tools: state.tools, left: left.map(({ id, reason }) => ({ id, reason })) }, null, 1));
  else {
    say(`\n${bold(t('How it is now'))}`);
    show(state.tools);
    for (const tool of left) say(`\n${yellow('!')} ${tool.label}: ${t(tool.reason)}${tool.link ? ` ${tool.link}` : ''}`);
  }
  process.exitCode = state.tools.every((tool) => !tool.missing) ? 0 : 1;
}
