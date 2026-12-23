// The thread of reader.mjs: it only reads files, one request at a time.

import { parentPort } from 'node:worker_threads';

import { projectIn } from './detect.mjs';
import { branchesFromFiles, headFromFiles } from './git.mjs';
import { readVersion } from './versions.mjs';

/** What a project says of itself goes to the panel every minute: one that says too much is cut here. */
const MAX_ANSWER = 512 * 1024;
const WORK = {
  project: projectIn, branches: branchesFromFiles, head: headFromFiles,
  versions: (folder, sources) => Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, readVersion(folder, source)])),
};

parentPort.on('message', async ({ kind, folder, more }) => {
  try {
    const result = await WORK[kind](folder, more);
    if (JSON.stringify(result ?? null).length > MAX_ANSWER) throw new Error('it is too big');
    parentPort.postMessage({ result });
  } catch (error) {
    parentPort.postMessage({ error: String(error?.message ?? error).slice(0, 200) });
  }
});
