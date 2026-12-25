// A domain of yours straight to the server, with a certificate of Let's Encrypt. Caddy asks for it, renews it and keeps the two
// ports. Here is what that takes from a person, which is a record in their DNS and two ports in their router, and finding out
// what is wrong when nobody gets there.
//
// It asks for a certificate of trial first, as many times as it takes to get the router right: of the real ones, Let's
// Encrypt only lets a few go wrong in an hour. The panel isn't open to anybody until the real one is there.

import { X509Certificate } from 'node:crypto';

import { t } from '../shared/i18n.mjs';
import { domainOf, goesTo } from './dns.mjs';
import { hasDocker, hasServices, keepUp, saidBy, takeOut, userOf, whereItSays } from './running.mjs';
import { ask, bold, dim, fail, MARK, say, wait, waitFor, yellow, yes } from './text.mjs';

export const HTTPS = 'fastlane-gui-https';
const IMAGE = 'caddy:2-alpine';
const CADDY = ['caddy', '/opt/homebrew/bin/caddy', '/usr/local/bin/caddy', '/usr/bin/caddy'];
const CHIPS = { x86_64: 'amd64', aarch64: 'arm64', arm64: 'arm64', armv7l: 'arm&arm=7', armv6l: 'arm&arm=6' };

const REAL = 'https://acme-v02.api.letsencrypt.org/directory';
const TRIAL = 'https://acme-staging-v02.api.letsencrypt.org/directory';
/** Another one that gives certificates in the same way, like the one of a company. Of that one there is no trial. */
const OTHER = process.env.FASTLANE_GUI_ACME || null;

const folderOf = (there) => `${there.about().home}/${there.about().mac ? '.fastlane-gui' : '.config/fastlane-gui'}/https`;
/** The folder where the panel has a door for what comes from the street, and nothing else. This is what main.mjs calls it. */
export const doorOf = (there) => `${there.about().home}/${there.about().mac ? '.fastlane-gui/panel' : '.local/share/fastlane-gui'}/outside`;

// ── how that machine is ──────────────────────────────────────────────────────

const ADDRESSES = `
trace=$(curl -4 -fsS -m 10 https://1.1.1.1/cdn-cgi/trace 2>/dev/null || wget -4 -qO- -T 10 https://1.1.1.1/cdn-cgi/trace 2>/dev/null)
echo "outside $(printf '%s\\n' "$trace" | sed -n 's/^ip=//p')"
if [ "$(uname -s)" = Darwin ]; then
  way=$(route -n get default 2>/dev/null)
  echo "inside $(ipconfig getifaddr "$(printf '%s\\n' "$way" | sed -n 's/ *interface: //p')")"
  echo "router $(printf '%s\\n' "$way" | sed -n 's/ *gateway: //p')"
else
  way=$(ip -4 route get 1.1.1.1 2>/dev/null)
  echo "inside $(printf '%s\\n' "$way" | sed -n 's/.* src \\([0-9.]*\\).*/\\1/p')"
  echo "router $(printf '%s\\n' "$way" | sed -n 's/.* via \\([0-9.]*\\).*/\\1/p')"
fi`;
/** { outside, inside, router }: its address for the Internet, the one of its network, and who joins them. Null when it isn't known. */
export function addressesOf(there) {
  const said = Object.fromEntries(there.run(['sh', '-c', ADDRESSES]).out.split('\n').map((line) => line.split(' ')));
  const clean = (one) => (/^\d{1,3}(\.\d{1,3}){3}$/.test(one ?? '') ? one : null);
  return { outside: clean(said.outside), inside: clean(said.inside), router: clean(said.router) };
}

const TAKEN = `
for port in 80 443; do
  if command -v ss >/dev/null 2>&1; then ss -ltnH "( sport = :$port )" 2>/dev/null
  else netstat -an 2>/dev/null | grep -i listen | grep -E "[.:]$port[[:space:]]"
  fi | grep -q . && echo "$port $(docker ps --filter "publish=$port" --format '{{.Names}}' 2>/dev/null | head -1)"
done
exit 0`;
/** The first one of the two ports that somebody has there: { port, by }. */
function takenBy(there) {
  const [port, by] = there.run(['sh', '-c', TAKEN]).out.split('\n')[0].split(' ');
  return port ? { port, by: /^[\w.-]+$/.test(by ?? '') ? by : null } : null;
}

const isUp = (there, docker) => (docker ? Boolean(there.run(['docker', 'ps', '-q', '--filter', `name=^/${HTTPS}$`]).out) : there.about().mac ? there.run(['launchctl', 'print', `gui/${process.getuid()}/fastlane-gui.https`]).ok : there.run(['systemctl', '--user', 'is-active', '-q', HTTPS]).ok);

// ── Caddy ────────────────────────────────────────────────────────────────────

/** Whether it can open the ports under 1024, which on Linux are only for root unless somebody says so. */
const CAN = '[ "$(cat /proc/sys/net/ipv4/ip_unprivileged_port_start 2>/dev/null || echo 1024)" -le 80 ] || getcap "$1" 2>/dev/null | grep -q cap_net_bind_service';

/** Caddy as a program of that machine, for the ones without Docker. */
async function bringCaddy(there) {
  const { home, mac, chip } = there.about();
  if (!hasServices(there)) fail('That server has neither Docker nor services of systemd, and something has to keep the certificate up', 2);
  const own = `${home}/.local/bin/caddy`;
  let program = there.find([own, ...CADDY]);
  if (!program && mac) {
    const brew = there.find(['brew', '/opt/homebrew/bin/brew', '/usr/local/bin/brew']);
    if (!brew) fail('It takes Caddy, which asks for the certificate and renews it. Get it at https://caddyserver.com/download, and run this again', 2);
    if (!(await yes('It takes Caddy, which asks for the certificate and renews it. Install it with Homebrew?'))) fail('It stays closed');
    await there.show([brew, 'install', 'caddy']);
    program = there.find(CADDY);
  } else if (!program) {
    if (!CHIPS[chip]) fail(`There is no Caddy for that processor (${chip})`, 2);
    if (!(await yes(`It takes Caddy, which asks for the certificate and renews it. Download it from its page to ${own}?`))) fail('It stays closed');
    await there.show(['sh', '-c', 'mkdir -p "$(dirname "$1")" && curl -fL# -o "$1.new" "$2" && chmod 755 "$1.new" && mv -f "$1.new" "$1"', 'sh', own, `https://caddyserver.com/api/download?os=linux&arch=${CHIPS[chip]}`]);
    program = there.find([own]);
  }
  if (!program) fail("Caddy couldn't be installed: what it wrote says why");
  if (!mac && !there.run(['sh', '-c', CAN, 'sh', program]).ok) {
    const allow = ['sudo', 'setcap', 'cap_net_bind_service=+ep', program];
    say(`\n${t('On Linux only root can open the ports 80 and 443. This lets that program do it, and asks for your password of that machine:')}\n  ${allow.join(' ')}`);
    if (!(await yes('Do it?'))) fail('It stays closed');
    if (!(await there.show(allow)).ok) fail("It couldn't be allowed: what it wrote says why");
  }
  return program;
}

function configure(there, { name, docker }, authority) {
  const folder = folderOf(there);
  there.write(`${folder}/Caddyfile`, [
    '# Written by «fastlane-gui remote»: run it again instead of changing this.',
    '{', '\tadmin off', '\tpersist_config off', ...(docker ? [] : [`\tstorage file_system ${folder}/data/caddy`]), `\tacme_ca ${authority}`, '\tservers {', '\t\tprotocols h1 h2', '\t}', '}', '',
    `${name} {`, `\treverse_proxy unix/${docker ? '/outside' : doorOf(there)}/panel.sock`, '}', '',
  ].join('\n'));
}

/** It gets the two ports, that door of the panel and a folder of its own, and nothing else of that machine. */
function start(there, { docker, program }) {
  const folder = folderOf(there);
  if (!docker) return keepUp(there, HTTPS, [program, 'run', '--config', `${folder}/Caddyfile`, '--adapter', 'caddyfile']);
  there.run(['docker', 'rm', '-f', HTTPS]);
  there.run(['mkdir', '-p', '-m', '700', `${folder}/data`]);
  return there.run([
    'docker', 'run', '-d', '--name', HTTPS, '--restart', 'unless-stopped', '--user', userOf(there), '-p', '0.0.0.0:80:80', '-p', '0.0.0.0:443:443', '--read-only',
    '--cap-drop', 'ALL', '--cap-add', 'NET_BIND_SERVICE', '--security-opt', 'no-new-privileges', '-v', `${folder}/data:/data`, '-v', `${folder}/Caddyfile:/etc/caddy/Caddyfile:ro`, '-v', `${doorOf(there)}:/outside:ro`, IMAGE,
  ], { timeout: 300_000 }).ok;
}

// ── the certificate ──────────────────────────────────────────────────────────

/** The one that it has for that name: { until }, or null. */
function certificateOf(there, name, authority) {
  const shelf = { [REAL]: 'acme-v02.*', [TRIAL]: 'acme-staging-v02.*' }[authority] ?? '*';
  const { ok, out } = there.run(['sh', '-c', 'cat "$1"/data/caddy/certificates/$3/"$2"/"$2".crt', 'sh', folderOf(there), name, shelf]);
  try {
    const until = ok && Date.parse(new X509Certificate(out).validTo);
    return until > Date.now() ? { until } : null;
  } catch {
    return null;
  }
}

/** What says more goes first: it looks at the two ports, and each one can fail for something else. */
const KINDS = ['rateLimited', 'caa', 'dns', 'connection', 'unauthorized', 'tls'];
/** Why there isn't one, out of what Caddy writes since then: { kind, said, over }. `over` is that it tried every way. */
export function refusalIn(text, since = 0) {
  let last = null;
  const weight = (kind) => (KINDS.indexOf(kind) + 1 || KINDS.length + 1);
  for (const line of text.split('\n')) {
    let one = null;
    try {
      one = JSON.parse(line);
    } catch {
      continue;
    }
    if (!(one?.ts * 1000 >= since)) continue;
    const [, kind, said] = one.problem?.type ? [null, String(one.problem.type).split(':').at(-1), one.problem.detail] : /urn:ietf:params:acme:error:(\w+) - ([\s\S]*)/.exec(one.error ?? '') ?? [];
    if (kind && !(last && weight(last.kind) < weight(kind))) last = { ...last, kind, said: String(said ?? '').slice(0, 400) };
    if (one.logger === 'tls.obtain' && one.level === 'error') last = { ...(last ?? { kind: 'other', said: String(one.error ?? '').slice(0, 400) }), over: true };
  }
  return last;
}

/** The same, for a person, with what they can do about it. */
export function explainRefusal(refusal, { name, zone, inside, server }) {
  const place = server ?? t('this machine');
  return {
    connection: `Let's Encrypt didn't get to ${place}. In your router, the ports 80 and 443 have to go to ${inside ?? place}, and its firewall has to let them in. If all of that is right, your provider may give the same address to several homes (CGNAT). Then nobody can open ports, and the way is Tailscale or --cloudflare`,
    dns: `Let's Encrypt doesn't find ${name} yet. Look at its record in the DNS of ${zone}: it can take some minutes`,
    unauthorized: `Somebody else answers at ${name}. Its record goes to another place, or your router sends those ports to another machine, or keeps them for its own page`,
    tls: `Somebody else answers at ${name}. Its record goes to another place, or your router sends those ports to another machine, or keeps them for its own page`,
    rateLimited: "Let's Encrypt asks to wait: there were too many tries in a short time. Try again in an hour",
    caa: `The DNS of ${zone} says that only others can make its certificates. Add letsencrypt.org to its CAA record, or delete it`,
  }[refusal?.kind] ?? (refusal?.said ? `Let's Encrypt didn't give it: ${refusal.said}` : `Let's Encrypt didn't answer in 2min. Look at what Caddy says there, and at whether that machine gets out to the Internet`);
}

/** Waits for it. The answer is the certificate, or why there is none. */
async function comes(there, place, authority) {
  const since = Date.now() - 5000;
  let refusal = null;
  for (const ends = Date.now() + 120_000; Date.now() < ends; await wait(2000)) {
    const certificate = certificateOf(there, place.name, authority);
    if (certificate) return { certificate };
    refusal = refusalIn(saidBy(there, HTTPS, place), since);
    if (refusal?.over) break;
  }
  return { refusal };
}

// ── the record in the DNS ────────────────────────────────────────────────────

/** The addresses that Cloudflare puts in front of a name when its cloud is orange. */
const IN_FRONT = /^(104\.(1[6-9]|2[0-7])|172\.(6[4-9]|7[01])|188\.114|162\.15[89]|198\.41|141\.101|108\.162|190\.93|173\.245|103\.(21|22|31)|197\.234|131\.0)\./;

/** What has to be written in the DNS, as its page asks for it. */
export function recordOf(name, domain, address) {
  const line = (label, value, more = '') => `     ${t(label).padEnd(8)}${bold(value)}${more && dim(`   ${t(more)}`)}`;
  return [line('Type', 'A'), line('Name', domain.host, domain.host === '@' ? 'the domain itself' : `some pages ask for it whole: ${name}`), line('Value', address)].join('\n');
}
const whereIs = ({ zone, place }) => (place ? `You keep it at ${place}. Sign in there, open the DNS of ${zone}, and create this record:` : `Sign in where you bought ${zone}, open its DNS, and create this record:`);

/** What is wrong with where a name goes, or null when it goes to that address. */
export function wrongIn(at, { name, domain, address }) {
  if (!at?.to?.length) return at?.to ? 'It has no record yet' : null;
  if (domain.place === 'Cloudflare' && at.to.every((one) => IN_FRONT.test(one))) return `The cloud of ${name} is orange in Cloudflare. Press it, so that it is gray and says “DNS only”`;
  if (!at.to.includes(address)) return `${name} goes to ${at.to[0]}, and your server is at ${address}. Change that record`;
  if (at.six.length) return `${name} also has a record of type AAAA (${at.six[0]}), and Let's Encrypt looks there first. Delete it`;
  return null;
}

// ── all of it ────────────────────────────────────────────────────────────────

/** `before` is the way in that there is now: when this one stays halfway, it goes back to it. */
export async function byLetsEncrypt(there, name, before = null) {
  const { mac } = there.about();
  const machine = there.server ?? t('this machine');
  if (!there.run(['test', '-S', `${doorOf(there)}/panel.sock`]).ok) fail(`The panel of ${machine} has no door for this. Update it with ./install.sh, and run this again`, 2);
  const docker = !mac && hasDocker(there);
  const taken = isUp(there, docker) ? null : takenBy(there);
  if (taken) fail(`Something already has the port ${taken.port} of ${machine}${taken.by ? `: ${taken.by}` : ''}. If it is a proxy of yours, it can take the panel too: fastlane-gui remote domain ${name} --proxy`, 2);

  const domain = await domainOf(name);
  if (!domain) fail(`Nobody has the domain of ${name}, or the DNS can't be asked from here. Look at how it is written`, 2);
  const known = addressesOf(there);
  const address = known.outside ?? (await ask(`What is the address of ${machine} for the Internet? A page like whatismyip.com says it, opened there:`));
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) fail('It has to be like 203.0.113.7', 2);

  const about = { name, domain, address };
  let at = await goesTo(name, domain);
  let wrong = wrongIn(at, about);
  const isThere = Boolean(at.to?.length) && !wrong;
  /** With one from before, all of this was already right. */
  const isKnown = isThere && certificateOf(there, name, OTHER ?? REAL) !== null;
  if (isThere) say(`\n${MARK.ok} ${t(`${name} already goes to ${address}, which is ${machine}`)}`);
  else {
    say(`\n${bold(t(`1. A record in the DNS of ${domain.zone}`))}\n${t(whereIs(domain))}\n\n${recordOf(name, domain, address)}\n`);
    if (domain.place === 'Cloudflare') say(dim(t('With its cloud gray, which says “DNS only”. And as your domain is there, --cloudflare does it all without opening ports.')));
  }
  if (isKnown) say(dim(t('And it has its certificate from before.')));
  else if (known.inside && known.inside !== address) {
    say(`\n${bold(t(isThere ? 'Two ports in your router' : '2. Two ports in your router'))}\n${t(`Get into your router${known.router ? `, which is at http://${known.router},` : ''} and send these two to ${machine}. It is usually called “Port forwarding” or “Virtual server”:`)}\n`);
    for (const port of [80, 443]) say(`     ${bold(String(port).padEnd(4))} TCP  →  ${bold(`${known.inside}:${port}`)}`);
    say();
  } else say(dim(`\n${t('That machine has its own address on the Internet, so there is no router. If it has a firewall, open its ports 80 and 443.')}`));
  if (!isThere) {
    say(t('I look at the DNS every few seconds, and go on when it is there. Enter goes on without waiting.'));
    let told = 'It has no record yet';
    await waitFor(async () => {
      at = await goesTo(name, domain);
      wrong = wrongIn(at, about);
      if (wrong && wrong !== told) say(`  ${yellow('!')} ${t(wrong)}`);
      told = wrong;
      return Boolean(at.to?.length) && !wrong;
    });
    if (at.to?.length && !wrong) say(`${MARK.ok} ${t(`${name} goes to ${address}`)}`);
  } else if (!isKnown && known.inside !== address && !(await yes('Are they there?'))) fail('It stays closed. Run this again when they are');

  if (docker && !(await there.show(['docker', 'pull', IMAGE])).ok) fail("The container couldn't be downloaded: what it wrote says why");
  const place = { name, docker, program: docker ? null : await bringCaddy(there) };
  for (const authority of OTHER ? [OTHER] : isKnown ? [REAL] : [TRIAL, REAL]) {
    say(dim(`\n${t(authority === TRIAL ? "Asking Let's Encrypt for a certificate of trial, to know whether it gets here…" : 'Asking for the certificate…')}`));
    for (;;) {
      configure(there, place, authority);
      if (!start(there, place)) fail(`Caddy didn't start. Look at it there: ${whereItSays(there, HTTPS, place)}`);
      const { certificate, refusal } = await comes(there, place, authority);
      if (certificate) break;
      say(`${MARK.failed} ${t(explainRefusal(refusal, { name, zone: domain.zone, inside: known.inside, server: there.server }))}`);
      if (!(await yes('Try again?'))) {
        const old = before?.kind === 'letsencrypt' && before.name !== name && before.docker === docker && (before.server ?? null) === there.server;
        if (old) {
          configure(there, { ...place, name: before.name }, OTHER ?? REAL);
          start(there, place);
        } else takeOut(there, HTTPS, place);
        if (old) fail(`It goes on with ${before.name}, as it was. What you did in your DNS and in your router stays there: run this again when you want`);
        fail('It stays closed. What you did in your DNS and in your router stays there: run this again when you want');
      }
    }
    say(`${MARK.ok} ${t(authority === TRIAL ? "Let's Encrypt gets here" : 'The certificate is here, and renews itself')}`);
  }
  return { door: { kind: 'letsencrypt', address: `https://${name}` }, kept: { kind: 'letsencrypt', name, docker, to: null } };
}

/** Whether the panel answers there by that name, with a certificate that anybody trusts. */
export const isServing = (there, name) => /"hasPassword":/.test(there.run(['curl', '-fsS', '-m', '10', '--noproxy', '*', '--resolve', `${name}:443:127.0.0.1`, `https://${name}/api/session`]).out);

/** How it goes: { until, goes, address, wrong, serving }. An address that changed is what breaks it at a home. */
export async function healthOf(there, { name }) {
  const [certificate, domain, { outside: address }] = [certificateOf(there, name, OTHER ?? REAL), await domainOf(name), addressesOf(there)];
  const at = domain && (await goesTo(name, domain));
  return { until: certificate?.until ?? null, goes: at?.to?.[0] ?? null, address, wrong: at && address ? wrongIn(at, { name, domain, address }) : null, record: domain && address ? recordOf(name, domain, address) : null, serving: isServing(there, name) };
}
