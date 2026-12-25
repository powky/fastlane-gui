// Everything it takes to open the page from a phone, in one go: opening the panel to the network, the password, and the
// address, with a code for its camera. Opening it is for a person at the keyboard, and so is the password.

import { spawnSync } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';

import { t } from '../shared/i18n.mjs';
import { qrText } from '../shared/qr.mjs';
import { expand } from '../agent/config.mjs';
import { askPassword } from './access.mjs';
import { config, link, loadState, reach } from './panel.mjs';
import { answer, bold, dim, fail, isPerson, json, MARK, only, parse, say, yellow, yes } from './text.mjs';

const MAC = process.platform === 'darwin';

/** Runs the install.sh of the folder it came from, which remembers everything else that it was told. */
function install(...options) {
  const source = config.source && expand(config.source);
  const file = source && path.join(source, 'install.sh');
  if (!file || !fs.existsSync(file)) fail("I don't know where the fastlane-gui folder is. Run its install.sh once", 2);
  // It checks the programs of the Mac and says goodbye at the end: here there is still something to say.
  const { status } = spawnSync(file, options, { stdio: json ? ['inherit', 2, 'inherit'] : 'inherit', env: { ...process.env, FASTLANE_GUI_BRIEF: '1' } });
  if (status !== 0) fail('install.sh failed: what it wrote says why', status ?? 1);
}

/**
 * Whether the panel answers there. macOS can keep the programs of Homebrew off the local network, but not its own curl. A
 * `public` name is looked for outside of this Mac: asked too early, it would remember for half an hour that there is none.
 */
export function answers(address, { patience = 4, public: outside = false } = {}) {
  const { stdout } = spawnSync(MAC ? '/usr/bin/curl' : 'curl', ['-s', '-m', String(patience), '--noproxy', '*', ...(outside ? ['--doh-url', 'https://cloudflare-dns.com/dns-query'] : []), `${address}/api/session`], { encoding: 'utf8' });
  return /"hasPassword":(true|false)/.test(stdout ?? '');
}

/**
 * The address of the server that the Mac enters by ssh, for a panel that can't see its own from inside of a container.
 * Only one of a home network, and only if the panel answers there.
 */
async function addressOfServer() {
  const { stdout } = config.server ? spawnSync('ssh', ['-G', config.server], { encoding: 'utf8' }) : {};
  const name = /^hostname (\S+)$/m.exec(stdout ?? '')?.[1];
  const { address } = name ? await lookup(name, { family: 4 }).catch(() => ({})) : {};
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address ?? '') && answers(`http://${address}:${config.port}`) ? address : null;
}

/**
 * How it is now. `open` is that another device finds it: by the network, or by a name with a proxy in front. `anywhere` is the
 * address of the other way in, the one of `fastlane-gui remote`, when it is open.
 */
async function look() {
  const { hasPassword, reach: known = {} } = await loadState();
  const addresses = known.addresses ?? [];
  const open = Boolean(known.lan) || addresses.length > 0;
  const anywhere = known.remote && !known.remote.closed ? known.remote.address : null;
  return { open, password: hasPassword, addresses, container: Boolean(known.container), ...(known.names ? { names: known.names } : {}), ...(anywhere ? { anywhere } : {}), ready: hasPassword && addresses.length > 0 };
}

/** «http://192.168.1.20:4970/», «releases.example.com»… → what the panel is told: only the name, in front of the ones it has. */
function hostsWith(value) {
  const text = String(value === true ? '' : value).trim().toLowerCase();
  if (text === 'none') return text;
  const url = text.includes('://') ? text : `http://${text}`;
  const name = URL.canParse(url) ? new URL(url).hostname : '';
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(name)) fail('Say its address, like --host 192.168.1.20 or --host releases.example.com', 2);
  return [...new Set([name, ...(config.hosts ?? [])])].join(',');
}

const PERSON = 'A person has to do this, in a terminal: fastlane-gui phone';
const NOWHERE = "It's open, but it isn't on any network now. When it is, this says its address";
const IN_CONTAINER = "It's open, but from inside of its container it can't see the address of the server. Say it once: fastlane-gui phone --host <address of the server>";

export const PHONE = {
  async phone(rest) {
    if (!link()) fail('This was installed without the page. To have it: ./install.sh --page', 2);
    const { words, options } = parse(rest);
    only(options, ['host'], 'phone');
    if (words.length > 1 || (words[0] && words[0] !== 'off')) fail(`“${words.join(' ')}” is unknown: fastlane-gui phone, or fastlane-gui phone off`, 2);

    if (words[0] === 'off') {
      if ((await look()).open) {
        install('--local');
        await reach();
      }
      const now = await look();
      if (now.anywhere && !now.open) return answer(now, `${yellow('!')} ${t(`Closed to the network. From anywhere it is still open, at ${now.anywhere}. To close that too: fastlane-gui remote off`)}`);
      return answer(now, now.open ? `${yellow('!')} ${t(`Closed to the network. It is still at ${now.addresses.join(', ')}, by the proxy that you put in front`)}` : `${MARK.ok} ${t('Closed: only your Mac gets in. The password stays, for the next time.')}`);
    }

    if (options.host !== undefined) {
      install('--host', hostsWith(options.host));
      await reach();
    }
    let now = await look();
    // What is left takes a person: to open it, to write the password, or to say an address that nobody can find out.
    const next = !now.open || !now.password ? PERSON : now.addresses.length ? null : now.container ? IN_CONTAINER : NOWHERE;
    if (json) return answer({ ...now, next: next && t(next) });
    say(bold(t('To open it from your phone')));
    say(`  ${now.open ? MARK.ok : MARK.queued} ${t(now.open ? 'It answers to other devices' : 'For now it only answers to your Mac')}`);
    say(`  ${now.password ? MARK.ok : MARK.queued} ${t(now.password ? 'It has a password' : "It doesn't have a password yet")}`);
    if (now.anywhere) say(`  ${MARK.ok} ${t(`From anywhere, and at home too, it already gets in at ${now.anywhere}`)}`);
    if (now.names) say(dim(`  ${t(`If a proxy of yours already lets people in by ${now.names.join(', ')}, open it there: from here it can't be seen.`)}`));
    if (!isPerson()) return next ? fail(next, 2) : say(`  ${MARK.ok} ${now.addresses.join(', ')}`);

    if (!now.open) {
      say(`\n${t('Opened, any device of your network can see the page where you sign in, and nobody gets further without the password. It goes without encryption: do it at home, and not on a wifi that you share with strangers.')}`);
      if (!(await yes('Open it to your network?'))) return say(t('It stays closed'));
      say();
      install('--lan');
      await reach();
      now = await look();
    }
    if (now.container && !now.addresses.length) {
      const found = await addressOfServer();
      if (found) {
        say(`\n${t(`From inside of its container the panel can't see the address of the server. It is ${found}, and it answers there: I tell it.`)}`);
        install('--host', hostsWith(found));
        await reach();
        now = await look();
      }
    }
    if (!now.password) {
      say(`\n${t('Now, a password for whoever comes from another device.')}`);
      await askPassword({ insist: true });
      now = await look();
    }

    const [address, ...others] = now.addresses;
    if (!address) return say(`\n${yellow('!')} ${t(now.container ? IN_CONTAINER : NOWHERE)}`);
    say(`\n${t('Point the camera of your phone here:')}\n\n${qrText(address)}\n\n${bold(address)}`);
    if (others.length) say(dim(`${t('Also at')} ${others.join(', ')}`));
    const plain = !address.startsWith('https:');
    say(`\n${t(plain ? "It asks for the password, and it has to be on the same network. Without HTTPS, the browser of a phone doesn't let a page tell you anything with the screen off." : 'It asks for the password.')}`);
    if (plain && !answers(address)) say(`${yellow('!')} ${t(config.server || !MAC ? "I couldn't check that address from here. If your phone doesn't open it either, look at the firewall of that computer" : "I couldn't check that address from here. If your phone doesn't open it either, look at System Settings → Network → Firewall: it has to let node in")}`);
    if (plain) say(dim(`${t('To get in from anywhere, and with HTTPS')}: fastlane-gui remote`));
    say(dim(`${t('To close it')}: fastlane-gui phone off`));
  },
};
