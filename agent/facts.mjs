// What the panel shows about each app, read from its folder: versions, git, whether its store keys are in place, icon,
// what can be chosen when building it, and the programs it needs. Of the keys and the .env files it only says what is
// missing. No value ever leaves this Mac.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { RECIPES } from '../shared/recipes.mjs';
import { addonsOf } from './addons.mjs';
import { expand } from './config.mjs';
import { projectIn } from './detect.mjs';
import { readText } from './files.mjs';
import { branchesFromFiles, branchesOf, fileAt, gitOf, headFromFiles } from './git.mjs';
import { needsOf } from './tools.mjs';
import { readVersion } from './versions.mjs';

const MAX_ICON = 16 * 1024 * 1024;

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 8000, maxBuffer: 8 * 1024 * 1024, ...options }, (error, stdout) => resolve(error ? null : stdout));
  });
}

/** `last` is what the recipes left last time: { android: 35, ios: 30 }. */
export function versionsOf(app, last = {}, folder = expand(app.folder)) {
  return Object.fromEntries(Object.entries(app.versions).map(([name, source]) => [name, source?.last ? last[name] ?? null : readVersion(folder, source)]));
}

/** The same, with the files read by `reader`: nothing written in them can stop the agent. */
export async function versionsNow(app, last, reader) {
  const written = Object.fromEntries(Object.entries(app.versions).filter(([, source]) => source && !source.last));
  const found = Object.keys(written).length ? await reader.versions(expand(app.folder), written).catch(() => ({})) : {};
  return Object.fromEntries(Object.entries(app.versions).map(([name, source]) => [name, (source?.last ? last[name] : found[name]) ?? null]));
}

/** The same, as they are in a branch that isn't in the folder now. */
export async function versionsIn(app, ref, last = {}) {
  const folder = expand(app.folder);
  return Object.fromEntries(await Promise.all(Object.entries(app.versions).map(async ([name, source]) => [name, source?.last ? last[name] ?? null : source && readVersion(folder, source, await fileAt(folder, ref, source.file))])));
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const isFile = (file) => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

/** The variables a .env gives a value to, and which of `paths` point to a file that is there. */
function envMissing(folder, env) {
  const text = readText(path.join(folder, env.file));
  if (text === null) return [env.file];
  const valueOf = (name) => {
    const found = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*?)\\s*$`, 'm').exec(text)?.[1] ?? '';
    return /^(["']).*\1$/.test(found) ? found.slice(1, -1) : found.replace(/\s+#.*$/, '');
  };
  return [
    ...env.names.filter((name) => !valueOf(name)),
    ...env.paths.filter((name) => !valueOf(name) || !isFile(path.resolve(folder, expand(valueOf(name))))),
  ];
}

export function keysOf(app, accounts) {
  const folder = expand(app.folder);
  return app.keys.map((key) => {
    if (key.need && key.need !== 'signing') {
      const account = accounts.find((a) => a.type === key.need && a.id === key.account);
      return { id: key.id, ok: account?.ok ?? false, missing: account ? account.missing : ['not chosen'], ...(account ? { name: account.name, email: account.email } : {}) };
    }
    if (key.need === 'signing' && !key.files.length) return { id: key.id, ok: false, missing: ['not chosen'] };
    const missing = [...key.files.filter((file) => !isFile(expand(file))), ...(key.env ? envMissing(folder, key.env) : [])];
    return { id: key.id, ok: missing.length === 0, missing };
  });
}

/**
 * The icon travels to the panel, so it has to be an image, and of this project: a link that comes out of its folder could
 * point to any file of this Mac. Returns the file, or null.
 */
function iconFile(app) {
  if (!app.icon) return null;
  try {
    const folder = fs.realpathSync(expand(app.folder));
    const file = fs.realpathSync(path.join(folder, app.icon));
    if (!file.startsWith(`${folder}${path.sep}`) || !isFile(file) || fs.statSync(file).size > MAX_ICON) return null;
    fs.accessSync(file, fs.constants.R_OK);
    return file;
  } catch {
    return null;
  }
}

/** What says whether the icon of a project is still the same one, without reading it. */
export function iconStamp(app) {
  const file = iconFile(app);
  const about = file && fs.statSync(file);
  return file ? `${file} ${about.mtimeMs} ${about.size}` : null;
}

export function iconHash(app) {
  const file = iconFile(app);
  return file ? createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 24) : null;
}

const ifPng = (data) => (data.subarray(0, PNG.length).equals(PNG) ? data : null);

/** The app's icon as a PNG of that size. */
export async function iconImage(app, size = 256) {
  const file = iconFile(app);
  if (!file) return null;
  if (process.platform !== 'darwin') return ifPng(fs.readFileSync(file));
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fastlane-gui-')), 'icon.png');
  try {
    await run('/usr/bin/sips', ['-s', 'format', 'png', '-Z', String(size), file, '--out', out]);
    return ifPng(fs.readFileSync(isFile(out) ? out : file));
  } finally {
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
  }
}

/** The platforms that an app builds, by what its actions say. When none says it, the ones of the project. */
function platformsOf(app, project) {
  const said = new Set(app.actions.flatMap((action) => (action.platform === 'both' ? ['android', 'ios'] : action.platform ?? [])));
  const used = project.platforms.filter((platform) => said.has(platform));
  return used.length ? used : project.platforms;
}

/** The programs that an app needs, each one with whether it is there and which platform asks for it. */
export function toolsOf(app, project, toolbox) {
  if (!project || !toolbox?.known) return [];
  const bundled = app.actions.some((action) => action.command[0] === 'bundle');
  // The ready-made actions go with the fastlane of this Mac, also in a project that brings its own.
  const own = bundled && app.actions.some((action) => action.recipe) ? { fastlane: {} } : {};
  return toolbox.report({ ...own, ...needsOf({ ...project, bundled }, platformsOf(app, project)) }, project.kind);
}

/** How a project is read when nobody says otherwise. The agent does it in a thread apart: see reader.mjs. */
const HERE = {
  project: projectIn, branches: async (folder) => branchesFromFiles(folder), head: async (folder) => headFromFiles(folder),
  versions: async (folder, sources) => Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, readVersion(folder, source)])),
};

/** Whether what an app does depends on what its project says. A command of its own runs all the same. */
const depends = (app) => app.actions.some((action) => action.recipe && RECIPES[action.recipe].inside !== false);

/** `last.ran` says whether something of the app was ever launched from here: before that, nobody asks git. */
export async function factsOf(app, { accounts = [], last = {}, toolbox = null, reader = HERE } = {}) {
  const folder = expand(app.folder);
  if (!fs.existsSync(folder)) return { problem: `Can't find the folder ${app.folder}`, versions: {}, git: null, keys: [], iconHash: null };
  if (app.system) return { versions: {}, git: null, keys: [], iconHash: null, tools: toolbox?.report(Object.fromEntries(toolbox.names().map((id) => [id, {}]))) ?? [], options: {}, addons: [] };
  const ask = Boolean(last.ran);
  const branchesNow = ask ? branchesOf(folder, { server: last.server }) : reader.branches(folder).then((all) => all.filter((one) => !one.remote), () => []);
  let problem = null;
  const [project, git, branches, versions] = await Promise.all([
    reader.project(folder).catch((error) => ((problem = `Couldn't read that project: ${error.message}`), null)), ask ? gitOf(folder) : reader.head?.(folder).catch(() => null), branchesNow, versionsNow(app, last, reader),
  ]);
  return {
    // A lane of ours that doesn't know the flavors would build whatever came first.
    ...(problem && depends(app) ? { problem } : {}), versions, git: git ?? null, keys: keysOf(app, accounts), iconHash: iconHash(app), kind: project?.kind ?? null, options: { ...project?.options, branches },
    tools: toolsOf(app, project, toolbox), addons: addonsOf(app, project, toolbox?.known),
  };
}
