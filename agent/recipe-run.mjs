// Turns an action made from a recipe into something to run: the lane, and a file with everything it needs to know.

import fs from 'node:fs';
import path from 'node:path';

import { language } from '../shared/i18n.mjs';
import { RECIPES } from '../shared/recipes.mjs';
import { expand, writeFile } from './config.mjs';

export const RECIPES_FOLDER = path.join(import.meta.dirname, '../recipes');
/** What goes to the lane as an option. The rest of the inputs travel in the file. */
const OPTIONS = ['track', 'notes', 'from', 'rollout', 'to', 'release', 'what'];

/**
 * { argv, cwd, output, result, settings } for a run whose folder is `dir`, over the project in `folder`. The lane
 * leaves its files in `output` and its version in `result`. `goes` is the version that a person had in front when they said
 * yes, for the lane not to take another one: { version, build }.
 */
export function recipeCommand({ app, action, inputs, dir, folder, project, accounts, last, env, listing = null, goes = null }) {
  const { setup, packages } = app;
  const output = path.join(dir, 'out');
  const result = path.join(dir, 'result.json');
  const settings = path.join(dir, 'settings.json');
  const google = setup.google && accounts.get('google', setup.google);
  const apple = setup.apple && accounts.get('apple', setup.apple);
  // With only one there was nothing to ask, and it still has to be said.
  const only = (id, from) => inputs[id] || setup[id] || (project?.options[from]?.length === 1 ? project.options[from][0] : null);
  const flavor = only('flavor', 'flavors');
  const buildType = only('buildType', 'buildTypes') ?? 'release';
  const [scheme, configuration] = [only('scheme', 'schemes'), only('configuration', 'configurations')];
  // What tells one build from another in the name of its file: «my-app-staging-1.2.0-35.apk».
  const several = project?.options.schemes?.length > 1;
  const tags = RECIPES[action.recipe].platform === 'android' ? [flavor, inputs.profile, buildType !== 'release' && buildType] : [project?.kind === 'flutter' ? flavor : several && scheme, inputs.profile, configuration !== 'Release' && configuration];
  fs.mkdirSync(output, { recursive: true, mode: 0o700 });
  writeFile(
    settings,
    JSON.stringify({
      app: app.id, folder, kind: setup.kind, language: language(), flavor, buildType, scheme, configuration, tags: tags.filter(Boolean),
      format: inputs.format ?? null, phones: inputs.phones ?? 'all', method: inputs.method ?? null, keepNative: app.addons['keep-native'] === true, signing: setup.signing && expand(setup.signing),
      // Which phone it is stays out of the command: every account of this Mac can see those.
      device: inputs.udid ? { name: inputs.name, udid: inputs.udid } : null,
      // Each flavor can have a package of its own, and then that is the one to publish.
      androidPackage: project?.android?.flavors.find((one) => one.name === flavor)?.id ?? packages.android, iosBundle: packages.ios,
      google: google ? { key: expand(google.key) } : null, apple: apple ? { team: apple.team, keyId: apple.keyId, issuerId: apple.issuerId, key: expand(apple.key) } : null,
      sdk: env.ANDROID_HOME ?? null, lastAndroid: last.android ?? 0, lastIos: last.ios ?? 0, output, result, listing, goes, rescue: path.join(dir, '../../rescued'),
    }),
  );
  const options = Object.entries(inputs).filter(([id, value]) => value && OPTIONS.includes(id)).map(([id, value]) => `${id}:${value}`);
  return { argv: ['fastlane', ...RECIPES[action.recipe].lane, `settings:${settings}`, ...options], cwd: RECIPES_FOLDER, output, result, settings };
}
