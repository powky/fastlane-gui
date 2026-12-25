// The apps: what a project has, adding it, changing it and taking it out. The same as the page does.

import fs from 'node:fs';
import path from 'node:path';

import { ADDONS } from '../shared/addons.mjs';
import { GROUPS } from '../shared/definition.mjs';
import { duration, PLATFORM, when } from '../shared/format.mjs';
import { t } from '../shared/i18n.mjs';
import { installOf, lacksOf, reasonOf } from '../shared/lacks.mjs';
import { KINDS, NEEDS, RECIPES, recipesFor } from '../shared/recipes.mjs';
import { optionsNow, refusalsOf } from '../shared/stores.mjs';
import { choiceOf, reachOf, suggested } from '../shared/tasks.mjs';
import { expand, tilde } from '../agent/config.mjs';
import { apps, change, client, config, link, listed, loadState, PATIENT, saveConfig, theApp } from './panel.mjs';
import { sayRefusal } from './stores.mjs';
import { answer, bold, dim, fail, isPerson, json, listOf, MARK, only, parse, say, yellow, yes } from './text.mjs';

const pathOf = (value) => tilde(path.resolve(expand(String(value))));
const missingKeys = (app, keys = app.keys) => keys.filter((key) => !key.ok).map((key) => t(key.label));

async function inspect(folder) {
  const { project } = await change(() => client.post('/api/projects/inspect', { folder: pathOf(folder) }, PATIENT));
  // The picture is for the page.
  if (project.preview) delete project.preview.icon;
  return { ...project, platforms: project.platforms ?? [], tasks: project.tasks ?? [], packages: project.packages ?? {}, setup: project.setup ?? {}, options: project.options ?? {} };
}

/** Which of the actions somebody names are ready-made, and which the project already has: a lane, or a script. */
function pick(project, names) {
  const possible = recipesFor(project.platforms);
  const chosen = { recipes: [], tasks: [] };
  for (const name of names) {
    const tasks = project.tasks.filter((task) => task.id === name || task.id.endsWith(`:${name}`));
    if (possible.includes(name)) chosen.recipes.push(name);
    else if (tasks.length === 1) chosen.tasks.push(choiceOf(tasks[0]));
    else fail(`“${name}” doesn't go with this project. It can have: ${[...possible, ...project.tasks.map((task) => task.id)].join(', ') || t('none')}`, 2);
  }
  return chosen;
}

/** Who gets it: `nobody`, `testers` or `everyone`. */
function audienceOf(value) {
  if (!['nobody', 'testers', 'everyone'].includes(value)) fail('Who gets it has to be nobody, testers or everyone', 2);
  return value === 'nobody' ? null : value;
}

function groupIn(value) {
  if (!GROUPS.some((group) => group.id === value)) fail(`The group has to be one of: ${GROUPS.map((group) => group.id).join(', ')}`, 2);
  return value;
}

/** A command written by hand: --command "…" --label "…" --group other --audience nobody. */
function commandsFrom(options) {
  if (options.command === undefined) {
    for (const name of ['label', 'group', 'audience']) if (options[name] !== undefined) fail(`“--${name}” goes with --command, or with the name of an action`, 2);
    return [];
  }
  if (typeof options.command !== 'string' || typeof options.label !== 'string') fail('A command of your own needs --command "…" and --label "…"', 2);
  const group = options.group === undefined ? 'other' : groupIn(options.group);
  return [{ label: options.label, command: options.command, group, audience: options.audience === undefined ? reachOf(group, `${options.label} ${options.command}`) : audienceOf(options.audience) }];
}

/** Where the accounts and the key come from: what was said, and if not, the only account there is. */
async function setupFor(needs, options, { name, packages, found = {}, now = {} }) {
  const { accounts } = await loadState();
  const setup = {};
  for (const type of ['google', 'apple']) {
    if (options[type] !== undefined) setup[type] = options[type];
    else if (needs.has(type) && !now[type]) setup[type] = found[type] ?? accounts.find((one) => one.type === type)?.id;
  }
  if (options.signing === 'new') setup.signing = (await client.post('/api/signing', { name, android: packages.android }, PATIENT)).path;
  else if (options.signing !== undefined) setup.signing = pathOf(options.signing);
  else if (needs.has('signing') && !now.signing) setup.signing = found.signing;
  return Object.fromEntries(Object.entries(setup).filter(([, value]) => value));
}

const needsOf = (recipes) => new Set(recipes.flatMap((id) => RECIPES[id].needs));

/** What is left to do with an app, after adding or changing it. */
function pending(app) {
  for (const label of missingKeys(app)) say(`${yellow('!')} ${t(`Missing: ${label}`)}`);
  const tools = app.tools.filter((tool) => tool.missing).map((tool) => tool.label);
  if (tools.length) say(`${yellow('!')} ${t(`Missing: ${tools.join(', ')}`)}. fastlane-gui doctor --fix`);
  say(dim(`${t('What it can do')}: fastlane-gui actions ${app.id}`));
}

const REACHES = { testers: 'reaches testers', everyone: "reaches everyone: it waits for a person's yes" };

/** Who gets what the lanes and commands that were just added publish. It can be a guess by their name, and only the person knows. */
function sayReach(app, added) {
  const own = added.filter((action) => !action.recipe && action.audience);
  for (const action of own) say(`  ${bold(action.id)}  ${t(REACHES[action.audience])}`);
  if (own.length) say(dim(t(`If it isn't so, say who gets it: fastlane-gui edit ${app.id} ${own[0].id} --audience nobody|testers|everyone`)));
}

/** The ones that reached everyone and still do, although they were added again: only a person says that they no longer do. */
const sayKept = (id, kept = []) => kept.forEach((action) => say(yellow(`! ${t(`“${action}” still reaches everyone, as it did before. If it no longer does, say it in a terminal: fastlane-gui edit ${id} ${action} --audience testers`)}`)));

/** The folders where projects are looked for. */
function searchIn(what, folder) {
  if (!['add', 'remove'].includes(what) || !folder) fail('fastlane-gui projects add|remove <folder>', 2);
  const place = pathOf(folder);
  if (what === 'add' && !fs.statSync(expand(place), { throwIfNoEntry: false })?.isDirectory()) fail(`Can't find ${place}`, 2);
  const projects = config.projects.filter((one) => pathOf(one) !== place);
  saveConfig({ projects: what === 'add' ? [...projects, place] : projects });
  answer({ projects: config.projects }, `${MARK.ok} ${t('Now it looks for projects in')}: ${config.projects.join(', ')}`);
}

export const APPS = {
  async projects([what, folder]) {
    if (what) return searchIn(what, folder);
    const { projects } = await client.get('/api/projects', { timeout: 40_000 });
    if (json) return answer(projects);
    for (const project of projects) say(`${bold(project.name)}  ${project.kind}  ${project.folder}  ${dim(project.added ? t(`already there (${project.added})`) : project.platforms.join(' + '))}`);
    say(dim(`\n${t('To see what one has: fastlane-gui inspect <folder>. To add it: fastlane-gui add <folder>')}`));
  },

  async inspect([folder]) {
    if (!folder) fail('Which folder? fastlane-gui inspect ~/dev/my-app', 2);
    const project = await inspect(folder);
    const recipes = recipesFor(project.platforms);
    if (json) return answer({ ...project, recipes: recipes.map((id) => ({ id, label: t(RECIPES[id].label), needs: RECIPES[id].needs })) });
    say(`${bold(project.name)}  ${t(KINDS[project.kind] ?? 'Unknown kind')}  ${project.folder}${project.added ? `  ${dim(t(`already there (${project.added})`))}` : ''}`);
    for (const [platform, id] of Object.entries(project.packages)) if (id) say(`  ${PLATFORM[platform]}  ${id}`);
    if (project.preview?.version) say(`  ${t('Version')}  ${project.preview.version}`);
    if (project.preview?.git) say(`  ${t('Code')}  ${project.preview.git.branch}  ${dim(project.preview.git.commit?.slice(0, 7) ?? '')}`);
    if (project.setup.signing) say(`  ${t('Android signing')}  ${project.setup.signing}`);
    for (const [name, values] of Object.entries(project.options)) if (values?.length > 1) say(`  ${name}  ${values.join(', ')}`);
    if (recipes.length) say(`\n${bold(t('Ready-made actions'))}`);
    for (const id of recipes) say(`  ${id}  ${dim([t(RECIPES[id].label), RECIPES[id].needs.length && `${t('it needs')}: ${RECIPES[id].needs.map((need) => t(NEEDS[need].label)).join(', ')}`].filter(Boolean).join('; '))}`);
    if (project.tasks.length) say(`\n${bold(t('What the project already has'))}`);
    for (const task of project.tasks) say(`  ${task.id}  ${dim(task.description ?? '')}`);
    if (!project.added) say(dim(`\n${t('To add it')}: fastlane-gui add ${project.folder}`));
  },

  async add(rest) {
    const { words, options } = parse(rest);
    only(options, ['name', 'actions', 'command', 'label', 'group', 'audience', 'android', 'ios', 'google', 'apple', 'signing'], 'add');
    if (!words[0]) fail('Which folder? fastlane-gui add ~/dev/my-app', 2);
    const commands = commandsFrom(options);
    const project = await inspect(words[0]);
    if (project.added) fail(`That app is already in the panel: ${project.added}`, 1, { app: project.added });
    // Without saying which, the ones that work with what there is: the app is there from the start, and the rest can wait.
    const has = new Set(['google', 'apple', 'signing'].filter((need) => options[need] || (need === 'signing' ? project.setup.signing : project.preview?.[need])));
    const { recipes, tasks } = options.actions !== undefined ? pick(project, listOf(options.actions)) : commands.length ? { recipes: [], tasks: [] } : suggested(project, has);
    if (!recipes.length && !tasks.length && !commands.length && !recipesFor(project.platforms).length) {
      fail(`I don't recognize this kind of project. Say what it can do, with --actions ${project.tasks[0]?.id ?? 'script:build'} or with --command "…" --label "…"`, 2);
    }
    const name = options.name ?? project.name;
    const packages = { ...project.packages, ...(options.android ? { android: options.android } : {}), ...(options.ios ? { ios: options.ios } : {}) };
    const setup = await setupFor(needsOf(recipes), options, { name, packages, found: { ...project.setup, google: project.preview?.google, apple: project.preview?.apple } });
    const { id, kept = [] } = await change(() => client.post('/api/apps', { folder: project.folder, name, packages, recipes, tasks, commands, setup, person: isPerson() }, PATIENT));
    await loadState();
    const app = apps.get(id);
    if (json) return answer({ ...app, ...(kept.length ? { kept } : {}) });
    say(`${MARK.ok} ${t(`${app.name} is in the panel now`)}: ${link(`/#/app/${id}`) ?? id}`);
    sayReach(app, app.actions);
    sayKept(app.id, kept);
    pending(app);
  },

  async edit(rest) {
    const { words, options } = parse(rest, ['reread']);
    await loadState();
    const app = theApp(words[0]);
    const changes = {};
    if (words[1]) {
      const action = app.actions.find((one) => one.id === words[1]);
      if (!action) fail(`${app.name} doesn't have “${words[1]}”. It has: ${app.actions.map((one) => one.id).join(', ')}`, 2);
      only(options, ['label', 'description', 'group', 'audience'], 'edit');
      const next = { id: action.id };
      if (options.label !== undefined) next.label = String(options.label);
      if (options.description !== undefined) next.description = options.description === true ? null : options.description || null;
      if (options.group !== undefined) next.group = groupIn(options.group);
      if (options.audience !== undefined) {
        next.audience = audienceOf(options.audience);
        // It is what makes it wait for a yes, so whoever takes that away has to be a person too.
        if (action.audience === 'everyone' && next.audience !== 'everyone' && !isPerson()) fail('It reaches everyone. A person has to say that it no longer does, in a terminal', 2);
      }
      if (Object.keys(next).length > 1) changes.actions = [next];
    } else {
      only(options, ['name', 'android', 'ios', 'google', 'apple', 'signing', 'flavor', 'build-type', 'scheme', 'configuration', 'add', 'remove', 'hide', 'show', 'command', 'label', 'group', 'audience', 'reread'], 'edit');
      if (options.reread) changes.reread = true;
      if (options.name !== undefined) changes.name = String(options.name);
      const packages = Object.fromEntries(['android', 'ios'].filter((platform) => options[platform] !== undefined).map((platform) => [platform, options[platform] === true ? '' : options[platform]]));
      if (Object.keys(packages).length) changes.packages = packages;
      const mine = (names) => listOf(names).map((id) => (app.actions.some((one) => one.id === id) ? id : fail(`${app.name} doesn't have “${id}”. It has: ${app.actions.map((one) => one.id).join(', ')}`, 2)));
      if (options.remove !== undefined) changes.remove = mine(options.remove);
      const hidden = [...(options.hide === undefined ? [] : mine(options.hide).map((id) => ({ id, hidden: true }))), ...(options.show === undefined ? [] : mine(options.show).map((id) => ({ id, hidden: false })))];
      if (hidden.length) changes.actions = hidden;
      const commands = commandsFrom(options);
      if (commands.length) changes.commands = commands;
      const added = options.add === undefined ? null : pick(await inspect(app.folder), listOf(options.add));
      const recipes = (added?.recipes ?? []).filter((id) => !app.actions.some((one) => one.recipe === id));
      if (recipes.length) changes.recipes = recipes;
      if (added?.tasks.length) changes.tasks = added.tasks;
      const setup = await setupFor(needsOf(recipes), options, { name: app.name, packages: { ...app.packages, ...packages }, now: app.setup ?? {} });
      for (const [option, field] of Object.entries({ flavor: 'flavor', 'build-type': 'buildType', scheme: 'scheme', configuration: 'configuration' })) if (options[option] !== undefined) setup[field] = options[option] === true ? null : options[option] || null;
      if (Object.keys(setup).length) {
        if (!recipes.length && !app.actions.some((one) => one.recipe)) fail('Only the ready-made actions use that. Add one: --add android-build', 2);
        changes.setup = setup;
      }
    }
    if (!Object.keys(changes).length) fail('Say what to change. See: fastlane-gui help', 2);
    const { kept = [] } = await change(async () => (await client.request('PATCH', `/api/apps/${app.id}`, { json: { ...changes, person: isPerson() }, ...PATIENT })).json());
    await loadState();
    const now = apps.get(app.id);
    if (json) return answer({ ...now, ...(kept.length ? { kept } : {}) });
    say(`${MARK.ok} ${t('Saved')}`);
    sayReach(now, now.actions.filter(({ id }) => !app.actions.some((one) => one.id === id)));
    sayKept(now.id, kept);
    pending(now);
  },

  async remove([id]) {
    await loadState();
    const app = theApp(id);
    await client.request('DELETE', `/api/apps/${app.id}`);
    answer({ removed: app.id }, `${MARK.ok} ${t(`${app.name} is no longer in the panel. Its folder wasn't touched, and its history stays.`)}`);
  },

  async actions([id]) {
    await loadState();
    const app = theApp(id);
    /** What stops an action, and what it may lack: { keys, tools, maybe }, by their ids. */
    const lacking = (action) => Object.fromEntries(Object.entries(lacksOf(app, action)).map(([name, list]) => [name, list.map(({ id: one }) => one)]));
    /** What can be answered now: to stop a release that is stopped, nobody has to be told that there is a way. */
    const inputsOf = (action) => action.inputs.map(({ why, ...input }) => (input.type === 'choice' ? { ...input, options: optionsNow(input) } : input));
    if (json) return answer(app.actions.map((action) => ({ ...action, inputs: inputsOf(action), missing: lacking(action), refused: refusalsOf(app.stores, action).map(({ title }) => t(title)), ...(action.audience === 'everyone' ? { approval: app.autoApprove ? 'auto' : 'person' } : {}) })));
    for (const action of app.actions) {
      if (action.hidden) continue;
      const { keys, tools, maybe } = lacksOf(app, action);
      const tags = [
        action.platform && t(PLATFORM[action.platform]), action.audience && t(REACHES[action.audience]), action.estimateMs && `~${duration(action.estimateMs)}`,
        keys.length && t(`Missing ${missingKeys(app, keys).join(', ')}`),
      ].filter(Boolean);
      say(`${bold(action.id)}  ${t(action.label)}${tags.length ? dim(`  (${tags.join('; ')})`) : ''}`);
      if (action.description) say(`    ${t(action.description)}`);
      if (tools.length) say(`    ${yellow('!')} ${t(reasonOf(tools))}${installOf(tools) ? `: ${installOf(tools)}` : ''}`);
      if (maybe.length) say(`    ${dim(t(`${reasonOf(maybe)}, and this may need it`))}`);
      for (const one of refusalsOf(app.stores, action)) sayRefusal(one, action, (line) => say(`    ${line}`));
      for (const input of inputsOf(action)) {
        if (input.type === 'branch') say(`    --branch ${dim(t(`one of ${input.options.length}: fastlane-gui branches ${app.id}`))}`);
        else if (input.type === 'choice') {
          const start = input.default || 'none';
          say(`    --${input.id} ${input.options.map((o) => o.value || 'none').join('|')} ${dim(t(input.default === null ? '(say one: nobody has chosen it yet)' : input.default === input.usual ? `(default ${start})` : `(the last time, ${start})`))}`);
        } else say(`    --${input.id} "${t(input.label)}"${input.required ? '' : dim(` (${t('optional')})`)}`);
      }
    }
  },

  /** Whether what reaches everyone goes out as soon as an AI or a terminal asks for it. Turning it on is for a person. */
  async 'auto-approve'([id, value, ...more]) {
    await loadState();
    const chosen = !id || id === 'all' ? listed() : [theApp(id)];
    const usage = 'fastlane-gui auto-approve <app>|all on|off';
    if (more.length || (value !== undefined && !['on', 'off'].includes(value))) fail(usage, 2);
    const on = value === 'on';
    const others = value === undefined ? [] : chosen.filter((app) => app.autoApprove !== on);
    if (on && others.length) {
      if (!isPerson()) fail(`A person has to turn this on, in a terminal: fastlane-gui auto-approve ${id} on`, 2);
      say(t(`From now on, what your AI or a terminal asks for in ${others.map((app) => app.name).join(', ')} goes out to everyone without waiting for you: releases to production, updates over the air, reviews, and changes in the page of the store.`));
      say(dim(t('What was waiting for you goes on waiting. If the code or the version changes before it starts, nothing goes out, and it has to be asked for again.')));
      const loose = others.filter((app) => !app.git).map((app) => app.name);
      if (loose.length) say(yellow(`! ${t(`Of ${loose.join(', ')} only the version is looked at: without git, what else changes in the code can't be seen.`)}`));
      if (!(await yes('Turn it on?', false))) return say(t('It goes on asking you'));
    }
    for (const app of others) await client.request('PATCH', `/api/apps/${app.id}`, { json: { autoApprove: on, person: isPerson() }, ...PATIENT });
    if (others.length) await loadState();
    const now = chosen.map(({ id: one }) => apps.get(one)).filter(Boolean);
    if (json) return answer(now.map((app) => ({ app: app.id, autoApprove: app.autoApprove })));
    if (!now.length) return say(t('None yet. Add the first one with: fastlane-gui add ~/dev/my-app'));
    for (const app of now) say(`${app.autoApprove ? MARK.waiting : MARK.ok} ${bold(app.id)}  ${t(app.autoApprove ? 'goes out to everyone without asking you' : 'waits for your yes')}`);
    if (value === undefined) say(dim(`\n${t('To change it')}: ${usage}`));
  },

  async addons([id, what, addon]) {
    await loadState();
    const app = theApp(id);
    if (what) {
      if (!['on', 'off'].includes(what) || !app.addons.some((one) => one.id === addon)) fail(`fastlane-gui addons ${app.id} on|off ${app.addons.map((one) => one.id).join('|')}`, 2);
      await client.request('PATCH', `/api/apps/${app.id}`, { json: { addons: { [addon]: what === 'on' } }, ...PATIENT });
      const needs = what === 'on' ? app.addons.find((one) => one.id === addon).missing : null;
      return answer({ id: addon, on: what === 'on', missing: needs }, `${MARK.ok} ${t(ADDONS[addon].label)}: ${t(what)}${needs ? `. ${t('It still has to be installed')}: fastlane-gui doctor --fix --only ${needs}` : ''}`);
    }
    if (json) return answer(app.addons.map((one) => ({ ...one, label: t(ADDONS[one.id].label), description: t(ADDONS[one.id].description), gain: t(ADDONS[one.id].gain) })));
    for (const one of app.addons) say(`${one.on ? MARK.ok : MARK.queued} ${bold(one.id)}  ${t(ADDONS[one.id].description)}\n    ${dim(t(ADDONS[one.id].gain))}`);
  },

  async branches(rest) {
    const { words, options } = parse(rest, ['fetch']);
    only(options, ['fetch'], 'branches');
    await loadState();
    const app = theApp(words[0]);
    const branches = options.fetch ? (await change(() => client.post(`/api/apps/${app.id}/branches`, {}, PATIENT))).branches : app.options.branches ?? [];
    if (json) return answer(branches);
    if (!branches.length) return say(t('This project has no branches to choose'));
    for (const one of branches) say(`${bold(one.label)}  ${dim([one.commit?.slice(0, 9), one.at && t(when(one.at)), one.subject].filter(Boolean).join('  '))}`);
  },
};
