// What a run needs before it starts: the answers checked against the project, the branch, where everything is, and the
// commands one after another. checkout.mjs leaves the branch ready, your queue gives the turn, prepare.mjs installs
// what is missing, and at the end goes the lane or the command of the action.

import fs from 'node:fs';
import path from 'node:path';

import { buildCommand, checkInputs, inputsFor } from '../shared/definition.mjs';
import { PLATFORM } from '../shared/format.mjs';
import { language } from '../shared/i18n.mjs';
import { lacksOf, reasonOf } from '../shared/lacks.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { addonsEnv } from './addons.mjs';
import { expand, writeFile } from './config.mjs';
import { toolsOf, versionsIn, versionsNow } from './facts.mjs';
import { branchesOf, gitOf, headOf, repositoryOf } from './git.mjs';
import { recipeCommand } from './recipe-run.mjs';

/** The command as you would type it. */
export const shell = (argv) => argv.map((part) => (/^[\w@%+=:,./-]+$/.test(part) ? part : `'${part.replace(/'/g, `'\\''`)}'`)).join(' ');

const program = (name) => [process.execPath, path.join(import.meta.dirname, name)];

export async function planRun({ app, action, given, dir, base, env: terminal, queue, accounts, toolbox, reader, last, freeCheckout, listing = null, goes = null, exact = false }) {
  const folder = expand(app.folder);
  if (!fs.existsSync(folder)) throw new Error(`Can't find the folder ${app.folder}`);
  const recipe = RECIPES[action.recipe] ?? null;
  // Asking Google Play what it has runs nothing of the project, so it doesn't open the door to git either.
  const own = !app.system && recipe?.inside !== false;
  // A lane of ours asks what the project has: without knowing its flavors, it would build whatever came first.
  const project = app.system ? null : await reader.project(folder, { again: Boolean(recipe) }).catch((error) => {
    if (recipe && own) throw new Error(`Couldn't read that project: ${error.message}`);
    return null;
  });
  // The panel already looked at it, with what this Mac said last. Here is where it is known.
  const lacking = lacksOf({ system: app.system, tools: toolsOf(app, project, toolbox) }, action).tools;
  if (lacking.length) throw new Error(reasonOf(lacking));
  const branches = own ? await branchesOf(folder, { server: last.server }) : [];
  const inputs = checkInputs(action, given, inputsFor(app, action, { ...project?.options, branches }));

  const branch = inputs.branch ? branches.find((one) => one.value === inputs.branch) : null;
  const repository = own ? repositoryOf(folder) : null;
  const target = branch ? freeCheckout(app.id) : null;
  const prefix = repository ? path.relative(repository.top, folder) : '';
  const workdir = branch ? path.join(target, prefix) : folder;
  const env = addonsEnv(app, { env: { ...terminal, ...(project ? toolbox.environment(project) : {}) }, base, top: target ?? repository?.top ?? folder, toolbox });

  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const write = (name, spec) => {
    const file = path.join(dir, name);
    writeFile(file, JSON.stringify({ language: language(), ...spec }));
    return file;
  };
  const made = recipe ? recipeCommand({ app, action, inputs, dir, folder: workdir, project, accounts, last, env, listing, goes }) : null;
  const command = made?.argv ?? buildCommand(action, inputs);
  const cwd = made?.cwd ?? workdir;
  const shown = shell(command.filter((part) => !part.startsWith('settings:')));

  // A command of yours in your own folder runs as it always did. In a copy, or for a lane of ours, the project has to
  // be left ready first.
  const prepare =
    own && (made || branch)
      ? [...program('prepare.mjs'), write('prepare.json', {
          folder: workdir, cwd, platform: action.platform, copy: Boolean(branch), marks: path.join(base, 'prepared'), settings: made?.settings ?? null, profile: inputs.profile || null, prepare: app.prepare,
          bundled: command[0] === 'bundle', shown: made ? null : shown,
        }), '--']
      : [];
  const turn = (queue?.[action.where] ?? []).map((part) => part.replaceAll('{folder}', cwd));

  const now = await versionsNow(app, last, reader);
  const before = branch ? await versionsIn(app, branch.value, last) : now;
  // The numbers written in files that this action raises: they can't go back because the branch is behind.
  const numbers = branch ? action.bumps.filter((platform) => app.versions[platform]?.file && Number.isSafeInteger(now[platform])) : [];
  for (const platform of numbers) if (before[platform] < now[platform]) before[platform] = now[platform];
  const ready = branch ? path.join(dir, 'ready') : null;
  const head = branch ? await headOf(folder, branch.value) : null;
  const checkout = branch
    ? [...program('checkout.mjs'), write('checkout.json', {
        top: repository.top, prefix, ref: branch.value, commit: exact ? head?.commit ?? null : null, label: branch.label, target, cwd,
        carry: app.carry, written: Object.values(app.versions).map((source) => source?.file).filter(Boolean), ready, versions: numbers.map((platform) => ({ name: PLATFORM[platform], source: app.versions[platform], value: now[platform] })),
      }), '--']
    : [];

  return {
    inputs, own, before, shown, env, ready, workdir, kind: project?.kind ?? null, argv: [...checkout, ...turn, ...prepare, ...command], cwd: branch ? folder : cwd, checkout: target, bring: numbers, output: made?.output ?? null, result: made?.result ?? null,
    git: head ? { branch: branch.label, commit: head.commit, subject: head.subject, committedAt: head.at, changes: 0 } : own ? await gitOf(folder) : null,
  };
}
