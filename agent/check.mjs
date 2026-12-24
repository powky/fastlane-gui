// Whether an account gets to an app in its store and, when it doesn't, what is missing. It changes nothing, and it only
// asks when a person saves an account or wants to know: finding it out from a publication that fails takes minutes.
// What is missing goes as one word, that shared/steps.mjs explains. What the store said goes apart, as the data it is.

import fs from 'node:fs';
import path from 'node:path';

import { appStore } from './apple.mjs';
import { expand } from './config.mjs';
import { readText } from './files.mjs';
import { withDraft } from './google.mjs';
import { parseEnv } from './redact.mjs';

/** Nobody answered: the store, or the network. */
const isOffline = (error) => error.name === 'TimeoutError' || (error instanceof TypeError && error.cause !== undefined);

/**
 * A «no» with its reason. An error without a status comes from reading the key, and its message can bring a piece of the
 * file: only what a store said goes out.
 */
function no(why, { status, message } = {}) {
  const project = why === 'api' && /project[ =](\d{6,20})\b/.exec(message)?.[1];
  return { ok: false, why, ...(status ? { said: String(message).slice(0, 300) } : {}), ...(project ? { project } : {}) };
}

function whyGoogle(error) {
  const { status, message } = error;
  if (!status) return isOffline(error) ? 'offline' : 'key';
  if (status === 403 && /has not been used|is disabled|not ?configured/i.test(message)) return 'api';
  // It says 401 too when what it lacks is the permission, and not the key.
  if (status === 403 || (status === 401 && /permission/i.test(message))) return 'invite';
  if (status === 404) return 'first';
  // The pass is asked before anything else, and whoever gives it says 400 to a key that was deleted.
  if (status === 401 || (status === 400 && /jwt|grant|account/i.test(message))) return 'key';
  return 'other';
}

/** `key` is the path of the JSON. Don't call it while something of that app is being published: see google.mjs. */
export async function checkGoogle(id, key) {
  try {
    const { tracks = [] } = await withDraft(id, key, ({ get }) => get('tracks'));
    // An app that has only drafts takes nothing else from here either.
    return tracks.some(({ releases = [] }) => releases.some(({ status, versionCodes = [] }) => status !== 'draft' && versionCodes.length)) ? { ok: true } : no('draft');
  } catch (error) {
    return no(whyGoogle(error), error);
  }
}

function whyApple(error) {
  const { status, message } = error;
  if (!status) return isOffline(error) ? 'offline' : 'key';
  if (status === 403) return /agreement/i.test(message) ? 'agreement' : 'role';
  return status === 401 ? 'key' : 'other';
}

/** `account` is { keyId, issuerId, key }, with the key as a path that is already whole. */
export async function checkApple(id, account) {
  try {
    const app = await appStore(account).app(id);
    return app ? { ok: true, name: app.name } : no('first');
  } catch (error) {
    return no(whyApple(error), error);
  }
}

/** What a key.properties can't go without. The password of the key is the one of its store when it isn't said. */
const FIELDS = ['storeFile', 'storePassword', 'keyAlias'];

/** Whether a key.properties has everything, and its key is where it says. Of what it holds, only names go out. */
export function checkSigning(file, folder = null) {
  const text = readText(file);
  if (text === null) return no('gone');
  const values = parseEnv(text);
  const missing = FIELDS.filter((name) => !values[name]);
  if (missing.length) return { ...no('fields'), missing };
  // The same places where the lanes look for it.
  const places = [path.dirname(file), ...(folder ? ['android/app', 'android', 'app', '.'].map((place) => path.join(folder, place)) : [])];
  return places.some((place) => fs.statSync(path.resolve(place, expand(values.storeFile)), { throwIfNoEntry: false })?.isFile()) ? { ok: true } : no('store');
}
