// The lanes and scripts that a project already has, turned into actions: a first guess of how each one is called, where
// it goes and who gets it, and which ones an app starts with. The person has the last word.

import { RECIPES, recipesFor } from './recipes.mjs';

/** Who gets it, unless somebody says otherwise. An OTA reaches everybody, so it waits for a person's yes. */
export const REACH = { release: 'testers', ota: 'everyone' };

/** Where a lane goes, by its name. */
export function groupOf(name) {
  const text = name.toLowerCase();
  if (/ota/.test(text)) return 'ota';
  if (/beta|testflight|internal|release|publish|deploy|store|play(?!_aab)/.test(text) && !/check|status/.test(text)) return 'release';
  if (/bump|version/.test(text)) return 'versions';
  if (/build|aab|apk|ipa|archive/.test(text)) return 'build';
  if (/test/.test(text)) return 'tests';
  if (/lint|check|typecheck|review|metadata/.test(text)) return 'checks';
  return 'other';
}

function labelOf(name) {
  const words = name.replace(/[_:-]+/g, ' ').trim();
  return words[0].toUpperCase() + words.slice(1);
}

/** What is sent to turn one into an action. */
export function choiceOf(task) {
  const group = groupOf(task.name);
  return { task: task.id, label: labelOf(task.name), group, platform: task.platform, audience: REACH[group] ?? null };
}

/**
 * What an app starts with when nobody says otherwise: the lanes that its project already publishes with or, when it has
 * none, the ready-made actions that work with what there is. `has` is a Set: google, apple, signing.
 */
export function suggested(project, has) {
  const lanes = (project.tasks ?? []).filter((task) => task.kind === 'lane').map(choiceOf).filter(({ group }) => ['release', 'build', 'ota'].includes(group));
  if (lanes.some(({ group }) => group === 'release')) return { recipes: [], tasks: lanes };
  // The simulator is for whoever can't sign an app for a phone yet. And what takes a version to everyone is added when there is one.
  const recipes = recipesFor(project.platforms ?? []).filter((id) => !RECIPES[id].later && RECIPES[id].needs.every((need) => has.has(need)) && (id !== 'ios-simulator' || !has.has('apple')));
  return { recipes, tasks: lanes };
}
