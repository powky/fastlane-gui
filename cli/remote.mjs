// Getting in from anywhere, with HTTPS: with Tailscale, or with a domain of yours, which gets to the server straight, by a
// tunnel of Cloudflare or by a proxy that is there already.
//
// What brings people is of the machine where the panel lives, and the panel is told by which name they come once it is there.
// It is for a person at the keyboard, who reads who will be able to knock before saying yes. Closing it is for anybody.

import { randomBytes } from 'node:crypto';

import { dayOf, when } from '../shared/format.mjs';
import { t } from '../shared/i18n.mjs';
import { qrText } from '../shared/qr.mjs';
import { askPassword } from './access.mjs';
import { domainOf } from './dns.mjs';
import { addressesOf, byLetsEncrypt, doorOf, healthOf, HTTPS, isServing, recordOf } from './https.mjs';
import { client, config, link, loadState, saveConfig } from './panel.mjs';
import { answers } from './phone.mjs';
import { byHand as handOf, hasServices, keepUp, takeOut, userOf, whereItSays } from './running.mjs';
import { answer, ask, bold, dim, fail, isPerson, json, MARK, only, parse, say, wait, yellow, yes } from './text.mjs';
import { There } from './there.mjs';

/** What stays running for it, as a service or in a container. */
const TUNNEL = 'fastlane-gui-tunnel';
const OWN_TAILSCALE = 'fastlane-gui-tailscale';
const IMAGES = { tailscale: 'tailscale/tailscale:latest', cloudflare: 'cloudflare/cloudflared:latest' };
/** Where what comes by Tailscale goes: the port of the panel, or that door. */
const targetOf = ({ own, to }) => (own ? 'unix:/outside/panel.sock' : `http://127.0.0.1:${to}`);

const TAILSCALE = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale', '/usr/bin/tailscale', '/usr/sbin/tailscale', '/snap/bin/tailscale'];
const CLOUDFLARED = ['cloudflared', '/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', '/usr/bin/cloudflared'];
/** The ones that Tailscale lets out to the Internet. */
const DOORS = [443, 8443, 10000];
const DOWNLOADS = { x86_64: 'amd64', aarch64: 'arm64', arm64: 'arm64', armv7l: 'arm', armv6l: 'arm' };

const WHO = {
  private: 'Only the devices of your Tailscale get in',
  public: 'Anybody who finds the address sees the page where you sign in, and nobody gets further without the password',
};
const readJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

// ── how it is ────────────────────────────────────────────────────────────────

/** { open, way, address, public, closed, password, ready }. `closed` is that somebody closed it from the page. */
async function look() {
  const { hasPassword: password, reach: { remote } } = await loadState();
  const open = Boolean(remote) && !remote.closed;
  return { open, ...(remote ? { way: remote.kind, address: remote.address, public: remote.public, closed: remote.closed, seenAt: remote.seenAt } : {}), password, ready: open && password };
}

const WAYS = [
  ['tailscale', 'Only your devices, with the Tailscale app. It is the safest'],
  ['tailscale --public', 'Any browser, with an address that Tailscale gives you'],
  ['domain panel.example.com', "Any browser, with a domain of yours and a certificate of Let's Encrypt. You open two ports in your router"],
  ['domain panel.example.com --cloudflare', 'Any browser, with a domain of yours that is in Cloudflare. By a tunnel, without opening ports'],
  ['domain panel.example.com --proxy', 'You already have a proxy in front, like Caddy, nginx or Traefik'],
];
const OPTIONS = ['public', 'direct', 'cloudflare', 'proxy'];

/** Asks a person which way they want, and opens it. */
async function choose() {
  for (const [i, [, about]] of WAYS.entries()) say(`  ${i + 1}  ${t(about)}`);
  const chosen = await ask('\nWhich one? Enter leaves it closed:');
  const [command] = WAYS[Number(chosen) - 1] ?? [];
  if (!command) return say(t('It stays closed'));
  const { words: [way], options } = parse(command.split(' '), OPTIONS);
  say();
  return open(way, way === 'domain' ? nameIn(await ask('Which name do you want? Like panel.example.com:')) : null, options);
}

/** Straight to the server there are more things that can stop being right: what is read here is how they are now. */
async function healthNow({ open, way }) {
  if (!open || way !== 'letsencrypt' || config.remote?.kind !== 'letsencrypt') return null;
  return healthOf(await whereIs(config.remote), config.remote);
}

async function tell(now) {
  const health = await healthNow(now);
  const next = !now.open || !now.password ? 'A person has to do this, in a terminal: fastlane-gui remote' : null;
  if (json) return answer({ ...now, ...(health ? { health: { ...health, record: undefined, wrong: health.wrong && t(health.wrong) } } : {}), next: next && t(next) });
  say(bold(t('To get in from anywhere')));
  if (now.open) {
    say(`  ${MARK.ok} ${now.address}`);
    say(`  ${now.public ? MARK.waiting : MARK.ok} ${t(WHO[now.public ? 'public' : 'private'])}`);
    say(`  ${now.password ? MARK.ok : MARK.queued} ${t(now.password ? 'It has a password' : "It doesn't have a password yet: fastlane-gui password")}`);
    if (health) {
      say(`  ${health.until ? MARK.ok : MARK.failed} ${t(health.until ? `The certificate of Let's Encrypt is good until ${dayOf(health.until)}, and renews itself` : 'There is no certificate. Open it again to ask for it')}`);
      if (health.wrong) say(`  ${MARK.failed} ${t(health.wrong)}${health.record ? `:\n\n${health.record}\n` : ''}`);
      if (!health.serving) say(`  ${MARK.failed} ${t(`It doesn't answer there. Look at it: ${whereItSays(await whereIs(config.remote), HTTPS, config.remote)}`)}`);
    }
    say(`  ${now.seenAt ? MARK.ok : MARK.queued} ${t(now.seenAt ? `Somebody came by there ${when(now.seenAt)}` : 'Nobody came by there since the panel started')}`);
    if (config.remote?.to && config.remote.to !== config.port) say(`  ${MARK.waiting} ${t(`The tunnel goes to port ${config.remote.to}, and the panel is at ${config.port} now. Open it again to fix it`)}`);
    return say(dim(`\n${t('To close it')}: fastlane-gui remote off`));
  }
  say(`  ${MARK.queued} ${t(now.closed ? 'It was closed from the page. The tunnel is still there, and goes nowhere' : 'It is closed: only your own network gets in, if you opened it')}`);
  if (now.closed) say(dim(`  ${t('To take the tunnel down too')}: fastlane-gui remote off`));
  say(`\n${t('How to open it:')}`);
  if (isPerson()) return choose();
  for (const [way, about] of WAYS) say(`  fastlane-gui remote ${way.padEnd(39)}${dim(t(about))}`);
}

// ── with Tailscale ───────────────────────────────────────────────────────────

/** How Tailscale is called there, and how it is: { argv, own, status }. `own` is the one in a container of ours. */
function findTailscale(there) {
  const ask = (argv) => ({ argv, status: readJson(there.run([...argv, 'status', '--json', '--peers=false']).out) });
  const program = there.find(TAILSCALE);
  if (program) return { ...ask([program]), own: false };
  const inside = ['docker', 'exec', OWN_TAILSCALE, 'tailscale'];
  return there.run([...inside, 'version']).ok ? { ...ask(inside), own: true } : null;
}

/**
 * Without one there, it can have its own in a container, with its own name. That container has its own network too. In the one of
 * the server, Tailscale would take your devices to everything that the server only gives to itself, and not only to the panel.
 */
async function bringTailscale(there) {
  const { mac } = there.about();
  if (mac) fail('Your Mac has no Tailscale. Get it at https://tailscale.com/download, sign in, and run this again', 2);
  if (!there.run(['docker', 'info']).ok) fail(`There is no Tailscale on ${there.server ?? t('this machine')}. Install it there, sign in, and run this again: https://tailscale.com/download/linux`, 2);
  const door = doorOf(there);
  if (!there.run(['test', '-S', `${door}/panel.sock`]).ok) fail(`The panel of ${there.server ?? t('this machine')} has no door for this. Update it with ./install.sh, and run this again`, 2);
  say(`\n${t(`${there.server ?? t('This machine')} has no Tailscale, but it has Docker. The panel can have one of its own in a container, which only you can sign in to, and which sees nothing there but the panel.`)}`);
  if (!(await yes('Put it there?'))) fail('It stays closed');
  if (!(await there.show(['docker', 'pull', IMAGES.tailscale])).ok) fail("The container couldn't be downloaded: what it wrote says why");
  // One that stopped halfway is made again. Who signed in stays in its volume.
  there.run(['docker', 'rm', '-f', OWN_TAILSCALE]);
  const made = there.run(['docker', 'run', '-d', '--name', OWN_TAILSCALE, '--restart', 'unless-stopped', '-v', `${OWN_TAILSCALE}:/var/lib/tailscale`, '-v', `${door}:/outside:ro`, IMAGES.tailscale, 'tailscaled', '--tun=userspace-networking', '--state=/var/lib/tailscale/tailscaled.state']);
  if (!made.ok) fail(`The container didn't start: ${lastOf(made.said)}`);
  for (let i = 0; i < 20; i++) {
    const found = findTailscale(there);
    if (found?.status?.BackendState && !['NoState', 'Starting'].includes(found.status.BackendState)) return found;
    await wait(500);
  }
  fail(`Tailscale doesn't answer in its container. Look there: docker logs ${OWN_TAILSCALE}`);
}

/**
 * The door of that machine that is already ours, by one of its `targets`, or a free one. Its owner can have put more things in
 * ours since then: those would become public with it, or stop being so, and then it isn't the one.
 */
function doorFor(serve, name, targets, open) {
  const mine = (door) => {
    const key = `${name}:${door}`;
    const handlers = serve?.Web?.[key]?.Handlers ?? {};
    return targets.includes(handlers['/']?.Proxy) && (Object.keys(handlers).length === 1 || Boolean(serve.AllowFunnel?.[key]) === open);
  };
  // What somebody has open in a terminal goes apart.
  const all = [serve, ...Object.values(serve?.Foreground ?? {})];
  const isFree = (door) => all.every((one) => !one?.TCP?.[door] && !one?.Web?.[`${name}:${door}`]);
  return DOORS.find(mine) ?? DOORS.find(isFree) ?? null;
}

async function byTailscale(there, open) {
  let found = findTailscale(there) ?? (await bringTailscale(there));
  if (found.own && found.status?.BackendState !== 'Running') {
    say(`\n${t('Open the address that comes next, and sign in with your account of Tailscale.')}`);
    await there.show([...found.argv, 'up', '--hostname=fastlane-gui']);
    // It takes a moment to be in once somebody signed in.
    for (let i = 0; i < 20 && (found = findTailscale(there))?.status?.BackendState !== 'Running'; i++) await wait(500);
  }
  const { BackendState: state, Version: version = '', Self: self } = found?.status ?? {};
  if (!state) fail("Tailscale is there, but it isn't running. Open it, and run this again", 2);
  if (state !== 'Running') fail(state === 'NeedsLogin' ? "Tailscale has no session there. Sign in to it, and run this again" : 'Tailscale is off there. Turn it on, and run this again', 2);
  const [, major, minor] = /^(\d+)\.(\d+)/.exec(version) ?? [];
  if (Number(major) === 1 && Number(minor) < 52) fail(`Tailscale ${version.split('-')[0]} is too old for this. Update it, and run this again`, 2);
  const name = String(self?.DNSName ?? '').replace(/\.$/, '').toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)) fail('Tailscale gives that machine no name. Turn on MagicDNS: https://login.tailscale.com/admin/dns', 2);

  // Without an interface of its own, what your devices ask of that machine arrives as if it came from itself.
  if (found.status.TUN === false && !found.own) say(`\n${yellow('!')} ${t(`Tailscale runs in userspace mode on ${there.server ?? t('this machine')}: your devices already get to all that it only gives to itself, the panel too. Closing the way in from the page doesn't change that.`)}`);

  const target = targetOf({ own: found.own, to: config.port });
  const serving = () => readJson(there.run([...found.argv, 'serve', 'status', '--json']).out);
  // With the panel on another port, the door that it had is still the one: its address doesn't change.
  const before = config.remote?.kind === 'tailscale' ? [targetOf(config.remote)] : [];
  const door = doorFor(serving(), name, [target, ...before], open);
  if (!door) fail(`That machine already gives other things by the three doors that Tailscale has (${DOORS.join(', ')}). Free one: tailscale serve status`, 2);

  const verb = open ? 'funnel' : 'serve';
  const go = () => there.show([...found.argv, verb, '--bg', `--https=${door}`, target]);
  let gone = await go();
  if (!gone.ok && /denied/i.test(gone.said) && !found.own) {
    // On Linux it only obeys root, until somebody says who else.
    const allow = ['sudo', ...found.argv, 'set', `--operator=${there.run(['id', '-un']).out}`];
    say(`\n${t('Tailscale only obeys root there. This lets your user drive it, once and for all, and asks for your password of that machine:')}\n  ${allow.join(' ')}`);
    if (!(await yes('Do it?'))) fail('It stays closed');
    if ((await there.show(allow)).ok) gone = await go();
  }
  const now = serving();
  const isOn = now?.Web?.[`${name}:${door}`]?.Handlers?.['/']?.Proxy === target && Boolean(now?.AllowFunnel?.[`${name}:${door}`]) === open;
  if (!gone.ok || !isOn) {
    // Whatever it left there isn't what somebody said yes to. If there was one that worked, it goes back to that one.
    for (const one of ['funnel', 'serve']) there.run([...found.argv, one, `--https=${door}`, '--set-path=/', 'off']);
    if (config.remote?.kind === 'tailscale' && config.remote.door === door) there.run([...found.argv, config.remote.verb, '--bg', `--https=${door}`, target]);
    fail(`Tailscale didn't open it: what it wrote says why. To try it by hand there: tailscale ${verb} --bg --https=${door} ${target}`);
  }
  const address = `https://${name}${door === 443 ? '' : `:${door}`}`;
  return { door: { kind: 'tailscale', address, public: open }, kept: { kind: 'tailscale', argv: found.argv, own: found.own, verb, door, to: found.own ? null : config.port } };
}

// ── with a domain ────────────────────────────────────────────────────────────

function nameIn(value) {
  const text = String(value ?? '').trim().toLowerCase();
  const url = text.includes('://') ? text : `https://${text}`;
  const name = URL.canParse(url) ? new URL(url).hostname : '';
  if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])$/.test(name)) fail('Say the name that you want, like: fastlane-gui remote domain panel.example.com', 2);
  return name;
}

/**
 * How cloudflared is called there. It works from a folder of its own, as if it were its home: that way it neither sees nor
 * touches the account and the tunnels that you may already have with it.
 */
async function bringCloudflared(there, folder) {
  const { home, mac, chip } = there.about();
  if (!hasServices(there)) {
    if (!there.run(['docker', 'info']).ok) fail('That server has neither services of systemd nor Docker, and something has to keep the tunnel up', 2);
    if (!(await there.show(['docker', 'pull', IMAGES.cloudflare])).ok) fail("The container couldn't be downloaded: what it wrote says why");
    const user = userOf(there);
    const inside = ['--user', user, '-e', `HOME=${folder}`, '-v', `${folder}:${folder}`];
    return { program: null, call: (...args) => ['docker', 'run', '--rm', '-i', ...inside, IMAGES.cloudflare, ...args], user };
  }
  const own = `${home}/.local/bin/cloudflared`;
  let program = there.find([...CLOUDFLARED, own]);
  if (!program && mac) {
    const brew = there.find(['brew', '/opt/homebrew/bin/brew', '/usr/local/bin/brew']);
    if (!brew) fail('It takes cloudflared, the tunnel of Cloudflare. Get it at https://github.com/cloudflare/cloudflared/releases, and run this again', 2);
    if (!(await yes('It takes cloudflared, the tunnel of Cloudflare. Install it with Homebrew?'))) fail('It stays closed');
    await there.show([brew, 'install', 'cloudflared']);
    program = there.find(CLOUDFLARED);
  } else if (!program) {
    const file = `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${DOWNLOADS[chip]}`;
    if (!DOWNLOADS[chip]) fail(`Cloudflare has no tunnel for that processor (${chip})`, 2);
    if (!(await yes(`It takes cloudflared, the tunnel of Cloudflare. Download it from its page in GitHub to ${own}?`))) fail('It stays closed');
    await there.show(['sh', '-c', 'mkdir -p "$(dirname "$1")" && curl -fL# -o "$1.new" "$2" && chmod 755 "$1.new" && mv -f "$1.new" "$1"', 'sh', own, file]);
    program = there.find([own]);
  }
  if (!program) fail("cloudflared couldn't be installed: what it wrote says why");
  return { program, call: (...args) => ['env', `HOME=${folder}`, program, ...args] };
}

/** Leaves the tunnel running, now and each time that the machine starts. */
function keepTunnel(there, { program, user }, folder, file) {
  const args = ['tunnel', '--no-autoupdate', '--config', file, 'run'];
  if (program) return keepUp(there, TUNNEL, [program, ...args]);
  there.run(['docker', 'rm', '-f', TUNNEL]);
  return there.run(['docker', 'run', '-d', '--name', TUNNEL, '--restart', 'unless-stopped', '--network', 'host', '--user', user, '-v', `${folder}:${folder}:ro`, IMAGES.cloudflare, ...args], { timeout: 300_000 }).ok;
}

async function byCloudflare(there, name) {
  const { home, mac } = there.about();
  // Each name has its own: its permission of Cloudflare is only for the domain that was chosen.
  const folder = `${home}/${mac ? '.fastlane-gui' : '.config/fastlane-gui'}/cloudflare/${name}`;
  const [secret, file, pass] = [`${folder}/tunnel.json`, `${folder}/config.yml`, `${folder}/.cloudflared/cert.pem`];
  if (!there.run(['mkdir', '-p', '-m', '700', folder]).ok) fail(`Couldn't make ${folder}`);
  const tool = await bringCloudflared(there, folder);
  // Said on each one: a cloudflared that was already there can have the permission of another account written in /etc.
  const withPass = (...args) => tool.call('tunnel', '--origincert', pass, ...args);

  if (!there.has(pass)) {
    say(`\n${t(`Cloudflare has to let it use your domain. Open the address that comes next if it doesn't open by itself, sign in, and choose the domain that ${name} is of. It has to be there already: with the free plan it is enough.`)}`);
    await there.show(tool.call('tunnel', 'login'));
    if (!there.has(pass)) fail("Cloudflare didn't give its permission, so it stays closed. Run this again when you want", 2);
  }
  const idOf = () => /^[0-9a-f-]{36}$/.exec(readJson(there.read(secret) ?? '')?.TunnelID ?? '')?.[0] ?? null;
  if (!idOf()) {
    // Its name in Cloudflare is only for you to know which one it is.
    const made = there.run(withPass('create', '--credentials-file', secret, `fastlane-gui-${name.replaceAll('.', '-')}-${randomBytes(2).toString('hex')}`));
    if (!made.ok || !idOf()) fail(`Cloudflare didn't make the tunnel: ${lastOf(made.said)}`);
  }
  const id = idOf();
  const routed = there.run(withPass('route', 'dns', id, name));
  if (/already exists/i.test(routed.said) && !routed.ok) fail(`There is something at ${name} already, and I don't touch it. Delete that record in the DNS of Cloudflare, or choose another name`, 2);
  if (!routed.ok) fail(`Cloudflare didn't take that name: ${lastOf(routed.said)}`);
  const given = /(?:Added CNAME (\S+) which|(\S+) is already configured)/.exec(routed.said);
  const got = given?.[1] ?? given?.[2] ?? name;
  if (got !== name) {
    // It was the permission of another domain, and Cloudflare hangs the name from it.
    there.run(['rm', '-rf', folder]);
    fail(`You chose another domain in Cloudflare, and it made ${got} there. Delete that record in its DNS, run this again, and choose the domain that ${name} is of`, 2);
  }
  there.write(file, [`# Written by «fastlane-gui remote»: run it again instead of changing this.`, `tunnel: ${id}`, `credentials-file: ${secret}`, 'ingress:', `  - hostname: ${name}`, `    service: http://127.0.0.1:${config.port}`, '  - service: http_status:404', ''].join('\n'));
  if (!keepTunnel(there, tool, folder, file)) fail(`The tunnel didn't start. Look at it there: ${whereItSays(there, TUNNEL, { docker: !tool.program })}`);
  // Nobody has to write it by hand, but it is good to know that it is there.
  say(`\n${MARK.ok} ${t(`I made the record in the DNS of Cloudflare, so there is nothing to write there: CNAME ${name} → ${id}.cfargotunnel.com. The certificate is of Cloudflare too.`)}`);
  return { door: { kind: 'cloudflare', address: `https://${name}` }, kept: { kind: 'cloudflare', name, docker: !tool.program, to: config.port } };
}

/** What a program says last is why it stopped. */
const lastOf = (text) => text.split('\n').filter(Boolean).at(-1)?.slice(0, 300) ?? '';

/** Whoever has a proxy already only needs the panel to answer by that name, and that name to go to the proxy. */
async function byProxy(there, name) {
  const [domain, { outside }] = [await domainOf(name), addressesOf(there)];
  if (domain && outside) say(['', t(`In the DNS of ${domain.zone}, the name has to go to your proxy. If it is in this same place, this is its record:`), '', recordOf(name, domain, outside)].join('\n'));
  say(['', t('With Caddy, this is all that it needs, and it asks for the certificate by itself:'), '', `${name} {`, `    reverse_proxy 127.0.0.1:${config.port}`, '}', '', dim(t('For nginx: docs/homelab.md. It has to say the address of who comes, in X-Forwarded-For.'))].join('\n'));
  return { door: { kind: 'proxy', address: `https://${name}` }, kept: { kind: 'proxy', name, to: config.port } };
}

// ── closing it ───────────────────────────────────────────────────────────────

/**
 * Takes down what was left running for a way in, and says whether it is really gone. `next` is the one that takes its place:
 * what both of them use isn't touched. What it takes to open it again without signing in stays.
 */
function takeDown(there, kept, next = null) {
  const { kind, own, verb, door, docker } = kept;
  if (kind === 'tailscale') {
    if (own && !next?.own) return takeOut(there, OWN_TAILSCALE, { docker: true });
    // It can be in another place since then. One that was uninstalled has nothing any more.
    const program = own ? null : there.find([kept.argv[0], ...TAILSCALE]);
    if (!own && !program) return true;
    const argv = own ? kept.argv : [program];
    // In that door there can be more things by now, and only one of them is ours. Turned off, Tailscale keeps all of it.
    const isGone = () => {
      const { ok, out } = there.run([...argv, 'serve', 'status', '--json']);
      return ok && !Object.entries(readJson(out)?.Web ?? {}).some(([name, one]) => name.endsWith(`:${door}`) && one.Handlers?.['/']?.Proxy === targetOf(kept));
    };
    if (isGone()) return true;
    there.run([...argv, verb, `--https=${door}`, '--set-path=/', 'off']);
    return isGone();
  }
  // The new one already took its place: there is only one with that name.
  const name = { cloudflare: TUNNEL, letsencrypt: HTTPS }[kind];
  if (!name || (next?.kind === kind && next.docker === docker)) return true;
  return takeOut(there, name, { docker });
}

/** What takes it down by hand, on its machine. */
function byHand({ kind, argv, own, verb, door, docker, server }) {
  if (kind === 'tailscale' && !own) return [...argv, verb, `--https=${door}`, '--set-path=/', 'off'].join(' ');
  return handOf(own ? OWN_TAILSCALE : kind === 'letsencrypt' ? HTTPS : TUNNEL, { docker: own || docker, mac: !server && new There().about().mac });
}

/** The machine that has the tunnel, which is the one that had the panel when it was opened. */
const whereIs = (kept) => There.of({ ...config, server: kept.server === undefined ? config.server : kept.server });

async function close() {
  const { remote: kept } = config;
  // First the panel, which is at once and always works. It stays closed there until its tunnel is gone: one that is still up
  // brings whoever comes by it to a panel that doesn't answer them.
  await loadState();
  await client.request('DELETE', '/api/remote');
  if (kept) {
    const there = await whereIs(kept);
    const place = there.server ?? t('this machine');
    if (!takeDown(there, kept)) {
      fail(kept.kind === 'tailscale' && !kept.own
        ? `The panel is closed, and nobody gets in by there. But Tailscale is off or doesn't answer on ${place}, and it keeps the way in for when it comes back. Turn it on, and run this again. By hand, there: ${byHand(kept)}`
        : `The panel is closed, and nobody gets in by there. But its tunnel is still running on ${place}. By hand, there: ${byHand(kept)}`);
    }
    saveConfig({ remote: undefined }, { restart: false });
  }
  // One that was left halfway is written nowhere.
  const there = await There.of(config);
  there.run(['docker', 'rm', '-f', OWN_TAILSCALE, HTTPS]);
  if (hasServices(there)) takeOut(there, HTTPS);
  await client.post('/mac/remote', { kind: null });
  const { reach } = await loadState();
  const left = (reach.addresses ?? []).filter((address) => address.startsWith('https:'));
  const more = {
    cloudflare: `${kept?.name} is still in the DNS of Cloudflare, and goes nowhere: it is there for the next time.`,
    letsencrypt: `The record of ${kept?.name} and the two ports of your router stay as you left them. If you don't open it again, take them out.`,
  }[kept?.kind];
  // A name that was given to the installer is another way in, which this one knows nothing of.
  if (left.length) return answer({ ...(await look()), addresses: left }, `${yellow('!')} ${t(`Closed. But the panel still answers at ${left.join(', ')}, by the proxy that you put in front. To close that too: ./install.sh --host none`)}${more ? ` ${t(more)}` : ''}`);
  answer(await look(), `${MARK.ok} ${t('Closed: nobody gets in from outside, and whoever was in is out.')}${more ? ` ${t(more)}` : ''}`);
}

// ── opening it ───────────────────────────────────────────────────────────────

/** Whether it answers from there, or null when that can't be known from here. The certificate of the first time takes a while. */
async function arrives({ kind, address }, isPublic, there) {
  if (kind === 'letsencrypt') {
    // Whoever gave the certificate came by the street, so it gets there. What is left is that the panel answers behind it: that
    // is asked on that machine, because from inside of a home many routers don't let anybody out and in again.
    for (let i = 0; i < 10; i++, await wait(1000)) if (isServing(there, new URL(address).hostname)) return true;
    return false;
  }
  if (kind === 'tailscale' && !isPublic) {
    // The private one is only seen from inside of Tailscale. The one of a container is of nobody else in its machine.
    const mine = findTailscale(new There());
    if (!mine || mine.own || mine.status?.BackendState !== 'Running') return null;
  }
  say(dim(`\n${t('Looking whether it answers. The first time it can take a minute…')}`));
  for (const ends = Date.now() + 90_000; Date.now() < ends; await wait(3000)) if (answers(address, { patience: 20, public: isPublic && kind !== 'proxy' })) return true;
  return false;
}

const isSame = (a, b) => a && ['kind', 'name', 'door', 'docker', 'server', 'to'].every((one) => a[one] === b[one]) && String(a.argv) === String(b.argv);

async function open(way, name, options) {
  const isPublic = way === 'domain' || options.public === true;
  // Whoever opened it by Cloudflare and says only the name again means the same one.
  const isTunnel = options.cloudflare || (!options.direct && !options.proxy && config.remote?.kind === 'cloudflare' && config.remote.name === name);
  const isStraight = way === 'domain' && !isTunnel && !options.proxy;
  say(`${t(isPublic
    ? 'Anybody on the Internet who finds the address will see the page where you sign in, and your password is all that there is between them and your panel. They do find it: the names with a certificate are in a public list.'
    : 'Your devices will get in from anywhere, with the Tailscale app and your account in them, and nobody else. It goes with HTTPS, and opens no port in your router.')}`);
  if (isStraight) say(t(`It goes with HTTPS, with a certificate of Let's Encrypt that renews itself. Going on, you accept its terms: https://letsencrypt.org/repository. I go with you in what you have to do: a record in your DNS, and two ports in your router.`));
  else if (isPublic) say(t(options.proxy ? 'The certificate and the ports are of your proxy.' : 'It goes with HTTPS, and opens no port in your router.'));
  if (!(await yes(isPublic ? 'Open it to the whole Internet?' : 'Open it to your Tailscale?', !isPublic))) return say(t('It stays closed'));

  // The password goes first: without one, whoever gets there finds nothing to open, and neither do you.
  const { hasPassword } = await client.get('/api/session');
  if (!hasPassword) {
    say(`\n${t('First, the password. Without it nobody gets into the page.')}`);
    await askPassword({ insist: true });
  } else if (isPublic) say(dim(`\n${t("If your password isn't long, or you use it somewhere else, change it before you go on: fastlane-gui password")}`));

  const there = await There.of(config);
  const { door, kept: made } = way === 'tailscale' ? await byTailscale(there, isPublic) : options.proxy ? await byProxy(there, name) : isTunnel ? await byCloudflare(there, name) : await byLetsEncrypt(there, name, config.remote);
  const kept = { ...made, server: config.server ?? null };
  const before = config.remote;
  try {
    await client.post('/mac/remote', { ...door, person: true });
  } catch (error) {
    // Nobody would take it down later.
    if (!before) takeDown(there, kept);
    throw error;
  }
  saveConfig({ remote: kept }, { restart: false });
  // There is one way in at a time: the one of before goes away once the new one is there.
  const isHere = (before?.server ?? null) === kept.server;
  if (before && !isSame(before, kept) && !(isHere && takeDown(there, before, kept))) say(`\n${yellow('!')} ${t(`The way in of before is still on ${before.server ?? t('this machine')}, and the panel doesn't answer by it any more. To take it down, there: ${byHand(before)}`)}`);

  const works = await arrives(door, isPublic, there);
  say(`\n${t(works === false ? 'It is open, but it doesn’t answer from this Mac yet. Point the camera of your phone here:' : 'It is open. Point the camera of your phone here:')}\n\n${qrText(door.address)}\n\n${bold(door.address)}\n`);
  if (door.kind === 'tailscale' && !isPublic) say(t('Your phone needs the Tailscale app, with this same account, and turned on.'));
  else {
    say(t('It asks for the password. Your phone can keep the page on its home screen, like an app.'));
    say(`${yellow('!')} ${t('As anybody can knock, turn on the second step or make a passkey: in the page, Settings → How you get in')}`);
  }
  if (works === null) say(dim(t('From this Mac it can only be checked with its own Tailscale on.')));
  if (works === false) say(`${yellow('!')} ${t(door.kind === 'proxy' ? 'Look at your proxy, and at the DNS of that name.' : door.kind === 'letsencrypt' ? `Look at what it says there: ${whereItSays(there, HTTPS, kept)}` : 'The name can take some minutes to get around the Internet. To look at it again: fastlane-gui remote')}`);
  say(dim(`${t('To close it')}: fastlane-gui remote off`));
}

export const REMOTE = {
  async remote(rest) {
    const { words: [way = null, name, ...more], options } = parse(rest, OPTIONS);
    // Closing one that was left from when there was a page takes none.
    if (!link() && way !== 'off') fail('This was installed without the page. To have it: ./install.sh --page', 2);
    only(options, way === 'tailscale' ? ['public'] : way === 'domain' ? ['direct', 'cloudflare', 'proxy'] : [], 'remote');
    if (Object.keys(options).length > 1) fail('Only one of them: --direct, --cloudflare or --proxy', 2);
    if (![null, 'tailscale', 'domain', 'off'].includes(way) || more.length || (name && way !== 'domain')) fail(`“${[way, name, ...more].filter(Boolean).join(' ')}” is unknown: fastlane-gui remote tailscale, fastlane-gui remote domain <name>, or fastlane-gui remote off`, 2);
    if (way === null) return await tell(await look());
    if (way === 'off') return close();
    const wanted = way === 'domain' ? nameIn(name) : null;
    if (!isPerson()) fail(`A person has to do this, in a terminal: fastlane-gui remote ${[way, wanted, ...Object.keys(options).map((one) => `--${one}`)].filter(Boolean).join(' ')}`, 2);
    return open(way, wanted, options);
  },
};
