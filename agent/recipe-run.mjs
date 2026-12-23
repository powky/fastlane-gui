// Turns an action made from a recipe into something to run: the lane, and a file with everything it needs to know.

import fs from 'node:fs';
import path from 'node:path';

import { RECIPES } from '../shared/recipes.mjs';
import { expand, writeFile } from './config.mjs';

export const RECIPES_FOLDER = path.join(import.meta.dirname, '../recipes');

/** { argv, cwd, output, result } for a run whose folder is `dir`. The lane leaves its files in `output` and its version in `result`. */
export function recipeCommand({ app, action, inputs, dir, accounts, last }) {
  const { setup, packages } = app;
  const output = path.join(dir, 'out');
  const result = path.join(dir, 'result.json');
  const file = path.join(dir, 'settings.json');
  const google = setup.google && accounts.get('google', setup.google);
  const apple = setup.apple && accounts.get('apple', setup.apple);
  fs.mkdirSync(output, { recursive: true, mode: 0o700 });
  writeFile(
    file,
    JSON.stringify({
      app: app.id, folder: expand(app.folder), kind: setup.kind, flavor: setup.flavor, scheme: setup.scheme, signing: setup.signing && expand(setup.signing),
      androidPackage: packages.android, iosBundle: packages.ios, google: google ? { key: expand(google.key) } : null,
      apple: apple ? { team: apple.team, keyId: apple.keyId, issuerId: apple.issuerId, key: expand(apple.key) } : null, lastAndroid: last.android ?? 0, lastIos: last.ios ?? 0, output, result,
    }),
  );
  const options = Object.entries(inputs).filter(([, value]) => value).map(([id, value]) => `${id}:${value}`);
  return { argv: ['fastlane', ...RECIPES[action.recipe].lane, `settings:${file}`, ...options], cwd: RECIPES_FOLDER, output, result };
}
