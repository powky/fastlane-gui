// What the steps before a build share: they are little programs that do their part, say it in the output of the run
// and then hand over to the next command, in the same process group, so cancelling reaches everyone.

import { spawn } from 'node:child_process';
import fs from 'node:fs';

import { setLanguage, t } from '../shared/i18n.mjs';

/** `node step.mjs spec.json -- command…` → { spec, command }. */
export function readStep() {
  const at = process.argv.indexOf('--');
  const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  setLanguage(spec.language);
  return { spec, command: process.argv.slice(at + 1) };
}

/** A heading of the output. The steps of the panel follow them, in any language: see phases.mjs. */
export const heading = (mark, text = '') => console.log(`\n── ${t(mark)}${text ? `: ${text}` : ''}`);
export const say = (text) => console.log(`   ${t(text)}`);

export class StepError extends Error {}

const quoted = (argv) => argv.map((part) => (/^[\w@%+=:,./-]+$/.test(part) ? part : `'${part.replace(/'/g, `'\\''`)}'`)).join(' ');

/** Runs a command in sight, and throws if it fails. */
export function show(argv, { cwd, env = process.env, quiet = false } = {}) {
  if (!quiet) console.log(`   $ ${quoted(argv)}`);
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', (error) => reject(new StepError(error.code === 'ENOENT' ? `${argv[0]} is not installed on this Mac. Install it with: fastlane-gui doctor --fix` : error.message)));
    child.on('close', (code, signal) => (code === 0 ? resolve() : reject(new StepError(signal ? `${argv[0]} was stopped (${signal})` : `${argv[0]} failed with code ${code}`))));
  });
}

/** Runs a command and returns what it says, or null when it fails. `onError` gets what it said then. */
export function ask(argv, { cwd, env = process.env, trim = true, limit = 0, onError = null } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let complaint = '';
    const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ['ignore', 'pipe', onError ? 'pipe' : 'ignore'] });
    // It doesn't wait for the ending either: what the command started can go on holding its output.
    const timer = limit && setTimeout(() => (child.kill(), onError?.(`${quoted(argv.slice(0, 1))}: ${Math.round(limit / 1000)}s`), resolve(null)), limit);
    // By characters: a name with an accent can arrive cut in half.
    child.stdout.setEncoding('utf8').on('data', (data) => (out += data));
    child.stderr?.setEncoding('utf8').on('data', (data) => (complaint = (complaint + data).slice(-4000)));
    child.on('error', () => (clearTimeout(timer), resolve(null)));
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 && complaint.trim()) onError?.(complaint.trim());
      resolve(code === 0 ? (trim ? out.trim() : out) : null);
    });
  });
}

/** Hands over: from here on the output and the ending are of the next command. */
export function handOver(command, { cwd, env = process.env } = {}) {
  // Whoever cancels tells the whole group. This one waits for the rest to close.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {});
  const child = spawn(command[0], command.slice(1), { cwd, env, stdio: ['ignore', 'inherit', 'inherit'] });
  child.on('error', (error) => {
    console.error(`✖ ${t(error.code === 'ENOENT' ? `${command[0]} is not installed on this Mac. Install it with: fastlane-gui doctor --fix` : error.message)}`);
    process.exit(127);
  });
  child.on('close', (code, signal) => process.exit(code ?? (signal === 'SIGINT' ? 130 : 143)));
}

/** Runs the work of a step, and says why when it can't go on. */
export async function step(work) {
  try {
    await work();
  } catch (error) {
    console.error(`✖ ${t(error.message)}`);
    if (!(error instanceof StepError)) console.error(error.stack);
    process.exit(1);
  }
}
