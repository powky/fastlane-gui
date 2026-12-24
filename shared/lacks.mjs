// What an action can't run without and isn't there: a key of its store, or a program of this Mac. It is worked out here
// once, for the page, the panel, the command and the agent: nothing starts that is known to fail, and nobody says
// something different about it.

import { RECIPES } from './recipes.mjs';

/** What compiles. An update over the air is only JavaScript, and a check or a test almost never gets that far. */
const COMPILES = ['release', 'build'];
/** The command of an action, as a list or as it is shown. */
const startsWith = (action, program) => new RegExp(`^${program}\\b`).test(String(action.command));

/** Whether an action asks for a program. Of a ready-made one it is known. Of a lane or a script it is only likely. */
function wants(action, tool) {
  const recipe = RECIPES[action.recipe];
  // Asking a store doesn't touch the project: with fastlane there is enough.
  if (recipe?.inside === false) return tool.id === 'fastlane';
  // Ours go with the fastlane of the Mac. The one that a project brings is only for its own lanes.
  if (tool.id === 'fastlane') return Boolean(recipe) || startsWith(action, 'fastlane');
  if (tool.id === 'bundler') return !recipe && startsWith(action, 'bundle');
  if (!tool.platform) return true;
  if (!recipe && !COMPILES.includes(action.group)) return false;
  return !['android', 'ios'].includes(action.platform) || action.platform === tool.platform;
}

/**
 * What is missing for an action, out of an app with its `keys` and its `tools`: the keys and the programs that stop it,
 * and in `maybe`, the ones that it may not need. A lane or a script of the project isn't stopped by a guess.
 */
export function lacksOf(app, action) {
  const keys = (app.keys ?? []).filter((key) => action.keys.includes(key.id) && !key.ok);
  const missing = (app.tools ?? []).filter((tool) => tool.missing);
  // What installs programs on this Mac does it with Homebrew.
  if (app.system) return { keys, tools: action.id.startsWith('install-') ? missing.filter((tool) => tool.id === 'brew') : [], maybe: [] };
  const wanted = missing.filter((tool) => wants(action, tool));
  // A Mac that wasn't updated yet doesn't say which platform needs each one: that isn't enough to stop anything either.
  const sure = Boolean(action.recipe) && wanted.every((tool) => tool.platform !== undefined);
  return sure ? { keys, tools: wanted, maybe: [] } : { keys, tools: [], maybe: wanted };
}

/** Why it can't, in a sentence: «Your Mac is missing Flutter», «Java: the project asks for Java 17». */
export function reasonOf(tools) {
  const [one, ...others] = tools;
  return others.length || one.problem === 'is missing' ? `Your Mac is missing ${tools.map((tool) => tool.label).join(', ')}` : `${one.label}: ${one.problem}`;
}

/** The command that puts them in place, or null when one of them has to be installed by hand, as its `how` says. */
export const installOf = (tools) => (tools.every((tool) => tool.installs) ? `fastlane-gui doctor --fix --only ${tools.map((tool) => tool.id).join(',')}` : null);
