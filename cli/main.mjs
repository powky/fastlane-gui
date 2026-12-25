// fastlane-gui from the terminal. Everything that the page does is here too, for people, for scripts and for agents:
// setting it up, building, publishing and getting the files. It talks to the panel with the token of this machine.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { bytes, when } from '../shared/format.mjs';
import { language, LANGUAGES, setLanguage, t } from '../shared/i18n.mjs';
import { BASE, expand } from '../agent/config.mjs';
import { pendingQuestion } from '../agent/confirm.mjs';
import { APPS } from './apps.mjs';
import { doctor } from './doctor.mjs';
import { HELP } from './help.mjs';
import { LISTINGS } from './listing.mjs';
import { NOTES } from './notes.mjs';
import { broken, client, config, link, listed, loadState, reach, saveConfig } from './panel.mjs';
import { PHONE } from './phone.mjs';
import { REMOTE } from './remote.mjs';
import { line, RUNS } from './runs.mjs';
import * as service from './service.mjs';
import { SETUP } from './setup.mjs';
import { STORES } from './stores.mjs';
import { answer, bold, dim, fail, isPerson, json, MARK, only, parse, say, yellow, yes } from './text.mjs';

const args = process.argv.slice(2).filter((arg) => arg !== '--json');
const command = args.shift() ?? 'status';

if (['help', '--help', '-h'].includes(command) || args.includes('--help')) {
  // The guide for agents, for one that works in the folder of an app and doesn't have this repository in front.
  say(args[0] === 'ai' ? fs.readFileSync(path.join(import.meta.dirname, '../AGENTS.md'), 'utf8') : HELP[language()]);
  process.exit(0);
}

const COMMANDS = {
  async status() {
    const state = await loadState();
    if (json) return answer(state);
    say(state.agent.online ? t(`Mac connected (${state.agent.host})`) : t(state.agent.seenAt ? `Mac offline, last seen ${when(state.agent.seenAt)}` : 'Your Mac has never connected'));
    if (state.active.length) say(`\n${bold(t('Running'))}\n${state.active.map((run) => `  ${line(run)}`).join('\n')}`);
    say(`\n${bold(t('Apps'))}`);
    if (!listed().length) say(`  ${t('None yet. Add the first one with: fastlane-gui add ~/dev/my-app')}`);
    for (const app of listed()) {
      const v = app.versions;
      const codes = [v.android != null && `Android ${v.android}`, v.ios != null && `iOS ${v.ios}`].filter(Boolean).join(', ');
      const missing = [...app.keys.filter((k) => !k.ok).map((k) => t(k.label)), ...app.tools.filter((tool) => tool.missing).map((tool) => tool.label)];
      say(`  ${bold(app.id)}  ${v.version ?? ''}${codes ? ` (${codes})` : ''}${missing.length ? `  ${yellow(t(`Missing ${missing.join(', ')}`))}` : ''}${app.problem ? `  ${t(app.problem)}` : ''}${app.autoApprove ? `  ${yellow(t('goes out to everyone without asking you'))}` : ''}`);
    }
    if (state.recent.length) say(`\n${bold(t('Latest'))}\n${state.recent.slice(0, 5).map((run) => `  ${line(run)}`).join('\n')}`);
    if (link()) say(`\nPanel: ${link()}`);
    if (state.reach.remote && !state.reach.remote.closed) say(`${t('From anywhere')}: ${state.reach.remote.address}`);
  },

  async open() {
    if (!link()) fail('This was installed without the page. To have it: ./install.sh --page', 2);
    const { code } = await client.post('/mac/code');
    // It goes in a script. The panel can be on another machine, and what this one runs doesn't come from there.
    if (!/^[\w-]{1,100}$/.test(code)) fail("What the panel gave isn't a code");
    const address = link(`/#/enter/${code}`);
    if (process.platform !== 'darwin') {
      if (!isPerson()) fail('This opens a session: run it in a terminal of yours', 2);
      return say(`${t('Open this address in the next 2 minutes, from this machine:')}\n${address}`);
    }
    // Not as an argument of `open`: every account of this Mac can see those, and the code opens a session.
    const { status } = spawnSync('/usr/bin/osascript', ['-'], { input: `open location "${address}"` });
    if (status !== 0) fail("Couldn't open the browser");
    answer({ opened: link() }, t(`Open: ${link()}`));
  },

  ...RUNS,
  ...NOTES,
  ...STORES,
  ...LISTINGS,
  ...APPS,
  ...SETUP,
  ...PHONE,
  ...REMOTE,
};

/** The ones that don't need the panel. */
const LOCAL = {
  async doctor(rest) {
    const { options } = parse(rest, ['fix', 'yes']);
    await doctor({ options: only(options, ['fix', 'yes', 'only', 'android-licenses'], 'doctor'), json, projects: config?.projects ?? ['~/dev'] });
  },

  async allow() {
    const question = pendingQuestion(BASE);
    if (!question) return answer({ question: null }, t('The panel is not asking anything'));
    // A program could answer what a person has to read.
    if (!isPerson()) fail('A person has to answer this, in a terminal', 2, { question: question.text });
    say(`${question.text}\n`);
    const allowed = await yes('Allow it?', false);
    question.answer(allowed);
    say(t(allowed ? 'Allowed' : "It wasn't allowed"));
  },

  language([wanted]) {
    if (!wanted) return answer({ language: language(), languages: LANGUAGES }, `${language()}  ${dim(Object.entries(LANGUAGES).map(([id, name]) => `${id}: ${name}`).join(', '))}`);
    if (!LANGUAGES[wanted]) fail(`“${wanted}” is unknown: ${Object.keys(LANGUAGES).join(', ')}`, 2);
    if (broken) fail(broken.message, 2);
    saveConfig({ language: wanted });
    setLanguage(wanted);
    answer({ language: wanted }, `${MARK.ok} ${LANGUAGES[wanted]}`);
  },

  update() {
    const source = config?.source && expand(config.source);
    if (!source || !fs.existsSync(path.join(source, 'install.sh'))) fail("I don't know where the fastlane-gui folder is. Run its install.sh once", 2);
    for (const [program, ...rest] of [['git', '-C', source, 'pull', '--ff-only'], [path.join(source, 'install.sh')]]) {
      const { status } = spawnSync(program, rest, { stdio: json ? ['inherit', 2, 'inherit'] : 'inherit' });
      if (status !== 0) fail(`${path.basename(program)} failed: what it wrote says why`, status ?? 1);
    }
    if (json) answer({ version: JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8')).version });
  },

  clean() {
    const folder = path.join(BASE, 'checkouts');
    const runs = path.join(BASE, 'runs');
    // The ones that something is being built in stay.
    const inUse = new Set((fs.existsSync(runs) ? fs.readdirSync(runs) : []).map((id) => {
      try {
        return path.basename(JSON.parse(fs.readFileSync(path.join(runs, id, 'run.json'), 'utf8')).checkout ?? '');
      } catch {
        return '';
      }
    }));
    const names = (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter((name) => !name.endsWith('.json'));
    const free = names.filter((name) => !inUse.has(name));
    const busy = names.filter((name) => inUse.has(name));
    const size = free.reduce((sum, name) => sum + (Number(spawnSync('du', ['-sk', path.join(folder, name)], { encoding: 'utf8' }).stdout?.split('\t')[0]) || 0) * 1024, 0);
    for (const name of free) for (const one of [name, `${name}.json`]) fs.rmSync(path.join(folder, one), { recursive: true, force: true });
    // Launched from the page, its answer goes first there, in the language of whoever looks.
    if (process.env.FASTLANE_GUI_RESULT) {
      const [now, text] = [language(), free.length ? `${bytes(size)} free again: the copies of ${free.join(', ')} are gone` : 'There were no copies of other branches to delete'];
      const summary = Object.fromEntries(Object.keys(LANGUAGES).map((id) => (setLanguage(id), [id, t(text)])));
      setLanguage(now);
      fs.writeFileSync(process.env.FASTLANE_GUI_RESULT, JSON.stringify({ summary }));
    }
    answer({ deleted: free, size, busy }, () => [
      ...busy.map((name) => t(`Something is being built in the one of ${name}: it stays`)),
      ...(free.length ? [t(`Deleted: ${free.join(', ')}, ${bytes(size)}`)] : names.length ? [] : [t('There are no copies of other branches')]),
    ].join('\n'));
  },

  agent([what = 'status']) {
    const work = {
      status() {
        const pid = service.running();
        process.exitCode = pid || config?.headless ? 0 : 1;
        const idle = config?.headless ? 'Not running now: it starts by itself with the next command' : 'Stopped';
        answer({ running: Boolean(pid), pid: pid ? Number(pid) : null, headless: Boolean(config?.headless) }, t(pid ? `Running (process ${pid})` : idle));
      },
      start() {
        if (!service.isInstalled()) fail("The agent isn't installed: run install.sh in the fastlane-gui folder", 2);
        service.start();
        answer({ running: true }, t("It's running now"));
      },
      stop() {
        service.stop();
        answer({ running: false }, t(config?.headless ? 'Stopped. Whatever was building goes on, and this starts by itself with the next command.' : 'Stopped. Whatever was building goes on; bring it back with: fastlane-gui agent start'));
      },
      restart() {
        service.restart();
        answer({ running: true }, t('Restarted. Whatever was building goes on.'));
      },
      logs() {
        const text = service.logs();
        answer({ lines: text?.split('\n') ?? [] }, text ?? t('It has written nothing yet'));
      },
    }[what];
    if (!work) fail(`“agent ${what}” is unknown: status, start, stop, restart or logs`, 2);
    work();
  },
};

if (LOCAL[command]) await LOCAL[command](args);
else {
  const work = COMMANDS[command];
  if (!work) fail(`“${command}” is unknown. See: fastlane-gui help`, 2);
  await reach();
  try {
    await work(args);
  } catch (error) {
    const offline = error.syscall === 'connect' || ['ECONNRESET', 'EPIPE'].includes(error.code) || error.name === 'TimeoutError';
    // Neither the panel nor the connection nor a file: it's a mistake of this program, and it says where.
    if (!offline && !error.status && !error.code) console.error(error.stack);
    fail(error.message, offline ? 75 : 1);
  }
}
