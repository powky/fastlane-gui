// The notes of a version, written by the AI that this Mac already has: Claude Code, Codex, Gemini, or a command of yours.
// It only gets the messages of the commits and gives back a text. What other people write in a commit can be made to
// give orders, so it works without tools, in an empty folder, and the text waits for a person to read it.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PATIENCE = 150_000;
/** More than any store takes. The rest of an answer isn't even looked at. */
const MOST_ANSWER = 20_000;

/**
 * How to ask each one for a text and nothing else. `safe` can't be missing: without it, it isn't asked at all. `nice` is
 * left out in the versions that don't know it. `rules` is where the instructions go when they have a place of their own,
 * and `policy` a file that takes its tools away.
 */
export const WRITERS = {
  claude: {
    // Without its attachments, a file that a commit names stays unread even if the name gets through.
    label: 'Claude Code', program: 'claude', signIn: 'claude auth login', rules: '--system-prompt', env: { CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' },
    safe: [['-p'], ['--tools', ''], ['--strict-mcp-config']], nice: [['--restricted'], ['--safe-mode'], ['--no-session-persistence'], ['--output-format', 'text']],
  },
  codex: {
    label: 'Codex', program: 'codex', signIn: 'codex login', answer: '--output-last-message', help: ['exec'],
    // Its sandbox stops it from writing, but not from reading: what does that is having no shell. With --disable, a
    // version that calls it another way ends there instead of going on with it.
    safe: [['exec'], ['--sandbox', 'read-only'], ['--skip-git-repo-check'], ['--disable', 'shell_tool'], ['--disable', 'unified_exec']],
    nice: [['--ephemeral'], ['--ignore-user-config'], ['--ignore-rules'], ['--color', 'never'], ['-c', 'web_search="disabled"'], ['-c', 'agents.enabled=false'], ['-c', 'features.view_image=false']],
    last: ['-'],
  },
  // Its mode to only plan isn't enough: without a person in front, it leaves that mode on its own and runs what it is told.
  gemini: {
    label: 'Gemini CLI', program: 'gemini', signIn: 'gemini', policy: { option: '--policy', text: '[[rule]]\ntoolName = "*"\ndecision = "deny"\npriority = 999\n' },
    safe: [['--approval-mode', 'default'], ['--prompt', ' ']], nice: [['--skip-trust'], ['--extensions', 'none'], ['--allowed-mcp-server-names', 'none'], ['--output-format', 'text']],
  },
};

/** The ones that are on this Mac: [{ id, label }]. */
export function writersIn(env) {
  const folders = (env.PATH ?? '').split(':').filter(Boolean);
  const isThere = (program) => folders.some((folder) => {
    try {
      fs.accessSync(path.join(folder, program), fs.constants.X_OK);
      return fs.statSync(path.join(folder, program)).isFile();
    } catch {
      return false;
    }
  });
  return Object.entries(WRITERS).filter(([, one]) => isThere(one.program)).map(([id, { label }]) => ({ id, label }));
}

/** The text as it goes in the box: without fences, quotes around it or characters that can't be seen, and never too long. */
export function tidy(text, max) {
  const clean = text.slice(0, MOST_ANSWER).replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\u200d]+/gu, '').split('\n').map((line) => line.trimEnd()).join('\n').trim().replace(/^```[^\n]*\n([\s\S]*?)\n?```$/, '$1').replace(/^["“«]([\s\S]*)["”»]$/, '$1').replace(/\n{3,}/g, '\n\n').trim();
  if (clean.length <= max) return clean;
  const lines = clean.slice(0, max + 1).split('\n');
  // Whole lines, and if there is only one, whole words.
  return (lines.length > 1 ? lines.slice(0, -1).join('\n') : clean.slice(0, max).replace(/\s+\S*$/, '')).trim();
}

function run(argv, input, { env, cwd, signal }) {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    const out = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', (data) => (out[name] = (out[name] + data).slice(0, 200_000)));
    const stop = () => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* it already ended */
      }
    };
    const timer = setTimeout(() => (stop(), reject(new Error("it didn't answer in time"))), PATIENCE);
    signal?.addEventListener('abort', () => (stop(), reject(new Error('it was cancelled'))), { once: true });
    child.on('error', (error) => (clearTimeout(timer), reject(new Error(error.code === 'ENOENT' ? `${argv[0]} is not on this Mac` : error.message))));
    child.on('close', (code) => (clearTimeout(timer), resolve({ code, ...out })));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const SIGNED_OUT = /log ?in|logged|auth|credential|session expired|api key|unauthorized|401/i;

/** The last thing it said, which is where they say what went wrong. */
const complaint = (text) => text.replace(/\u001b\[[\d;]*m/g, '').split('\n').map((line) => line.trim()).filter(Boolean).at(-1)?.slice(0, 300) ?? '';

/** What to tell when it ends badly. Without a session, also the command that opens one. */
function failure(one, { code, stdout, stderr }) {
  const why = complaint(stderr) || complaint(stdout) || `it ended with ${code}`;
  return Object.assign(new Error(`${one.label}: ${why}`), one.signIn && SIGNED_OUT.test(why) ? { signIn: one.signIn } : {});
}

/**
 * The options that this version takes, out of its own help. Not out of what it says when it fails: what it was given can
 * be in there, and with it a commit that asks for less care.
 */
async function optionsOf(one, settings) {
  const answer = await run([one.program, ...(one.help ?? []), '--help'], '', settings);
  if (answer.code !== 0) throw failure(one, answer);
  const help = `${answer.stdout}\n${answer.stderr}`;
  const knows = ([option]) => !option.startsWith('--') || new RegExp(`(?:^|[\\s,])${option}(?![\\w-])`, 'm').test(help);
  const lacks = [...one.safe, ...(one.policy ? [[one.policy.option]] : [])].find((option) => !knows(option));
  if (lacks) throw new Error(`${one.label}: this version doesn't know ${lacks[0]}, and without it, it would have its tools at hand. Update it`);
  return [...one.safe, ...one.nice.filter(knows)];
}

/**
 * Asks for the text. `writer` is the id of one of the above, or the command of yours as a list, which reads the request
 * from its input and writes the text. It works in an empty folder inside of `folder`, which has to be only yours: these
 * programs take their settings from the folders above.
 */
export async function writeNotes(writer, request, { env, max, signal, folder }) {
  const own = Array.isArray(writer);
  const one = own ? { label: writer[0] } : WRITERS[writer];
  if (!one) throw new Error('There is no AI chosen to write them');
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const place = fs.mkdtempSync(path.join(folder, 'notes-'));
  const [cwd, answer, policy] = ['empty', 'answer.txt', 'policy.toml'].map((name) => path.join(place, name));
  fs.mkdirSync(cwd);
  if (one.policy) fs.writeFileSync(policy, one.policy.text);
  // It runs as if it had been started from a terminal of its own, and not from inside of another one.
  const clean = Object.fromEntries(Object.entries(env).filter(([name]) => !/^(CLAUDECODE|CLAUDE_CODE_|CODEX_|GEMINI_CLI)/.test(name)));
  const settings = { env: { ...clean, ...one.env, NO_COLOR: '1' }, cwd, signal };
  try {
    const options = own ? [] : await optionsOf(one, settings);
    const ask = (chosen) => run(
      own ? writer : [one.program, ...chosen.flat(), ...(one.policy ? [one.policy.option, policy] : []), ...(one.rules ? [one.rules, request.rules] : []), ...(one.answer ? [one.answer, answer] : []), ...(one.last ?? [])],
      one.rules ? request.data : `${request.rules}\n\n${request.data}\n`, settings);
    let answered = await ask(options);
    // Its settings change of name from one version to another. It says so before reading anything, so it is what comes first.
    if (answered.code !== 0 && /^error: unknown configuration field/i.test(answered.stderr.trimStart())) answered = await ask(options.filter(([option]) => option !== '-c'));
    if (answered.code !== 0) throw failure(one, answered);
    const text = tidy(fs.existsSync(answer) ? fs.readFileSync(answer, 'utf8') : answered.stdout, max);
    if (!text) throw new Error(`${one.label}: it wrote nothing`);
    return text;
  } finally {
    fs.rmSync(place, { recursive: true, force: true });
  }
}
