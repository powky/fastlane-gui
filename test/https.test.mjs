// A domain straight to the server with a certificate of Let's Encrypt: what the command asks of a person, how it waits for it,
// and what it says when it doesn't get there. The panel and the DNS are real; Docker, Caddy and the programs of the machine
// are stand-ins that do what the real ones were seen to do.

import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { createPanel } from '../server/panel.mjs';
import { sha256 } from '../server/store.mjs';
import { enter } from './enter.mjs';
import { names } from './names.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const TOKEN = 'mac-token-for-the-tests-0123456789';
const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fg-https-')));
const [base, home, tools, stateFile, callsFile] = ['mac', 'home', 'tools', 'state.json', 'calls.txt'].map((name) => path.join(box, name));
const PROGRAM = [process.execPath, path.join(ROOT, 'bin/fastlane-gui')];
const NAME = 'panel.example.com';
const HERE = '203.0.113.50';
let panel, server, socket, street, port, dns, env;

const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text, null, 2), { mode });
};
const state = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
const be = (changes) => write(stateFile, { docker: true, services: true, outside: HERE, trouble: [], serving: true, ...changes });
const calls = () => {
  const all = fs.existsSync(callsFile) ? fs.readFileSync(callsFile, 'utf8').trim().split('\n') : [];
  fs.rmSync(callsFile, { force: true });
  return all;
};
const config = () => JSON.parse(fs.readFileSync(path.join(base, 'config.json'), 'utf8'));
/** What the panel answers to whoever comes by its door for the street, with that name. */
const byName = (name = NAME) => new Promise((resolve, reject) => http.get({ socketPath: path.join(home, '.local/share/fastlane-gui/outside/panel.sock'), path: '/api/session', headers: { Host: name, 'X-Forwarded-For': '198.51.100.7', 'X-Forwarded-Proto': 'https' } }, (response) => resolve(response.resume().statusCode)).on('error', reject));

const CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIBjTCCATKgAwIBAgIUY7RH/XqG1PmIkzYi1XZMAwX3yJ4wCgYIKoZIzj0EAwIw
HDEaMBgGA1UEAwwRcGFuZWwuZXhhbXBsZS5jb20wIBcNMjYxMjI1MTgzODEyWhgP
MjEyNjEyMDExODM4MTJaMBwxGjAYBgNVBAMMEXBhbmVsLmV4YW1wbGUuY29tMFkw
EwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEqVxhjIGIldwhSPZqxgm42h5UXOUVlj/2
V83ebldFkfvSmFuzA4I89ePfPzl6bzxbdvMWUyTPOycUPukzywqBgqNQME4wHQYD
VR0OBBYEFOtFw6nv0tkB7kuq4kifhogKLqdOMA8GA1UdEwEB/wQFMAMBAf8wHAYD
VR0RBBUwE4IRcGFuZWwuZXhhbXBsZS5jb20wCgYIKoZIzj0EAwIDSQAwRgIhAPNt
UJOw2WozDZOJKdlmAvSJSrGizYVndY73jO2/dAH/AiEAhwZ8ExdpvZVaFSt5WawH
n8yibQ8HzGfNa4jmp2SiXi0=
-----END CERTIFICATE-----
`;

/** On a real Mac the service with that name can be somebody's own way in: no test asks the launchd of the machine. */
const noLaunchd = () => write(path.join(tools, 'launchctl'), '#!/bin/sh\nexit 113\n', 0o755);
function standIns() {
  noLaunchd();
  const head = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
const keep = () => fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(state));
const note = (name) => fs.appendFileSync(${JSON.stringify(callsFile)}, [name, ...args].join(' ') + '\\n');
/** What Caddy does with what it is told: it asks for the certificate, and writes what comes of it. */
function caddy(file, data) {
  const text = fs.readFileSync(file, 'utf8');
  const authority = /acme_ca (\\S+)/.exec(text)[1];
  const name = /^(\\S+) \\{$/m.exec(text)[1];
  const trial = authority.includes('staging');
  const [kind, said] = state.trouble.shift() || [];
  state.asked = [...(state.asked || []), trial ? 'trial' : 'real'];
  state.logs = kind ? [
    { level: 'info', ts: Date.now() / 1000, logger: 'tls.obtain', msg: 'obtaining certificate' },
    { level: 'error', ts: Date.now() / 1000, logger: 'tls.issuance.acme.acme_client', msg: 'challenge failed', identifier: name, challenge_type: 'http-01', problem: { type: 'urn:ietf:params:acme:error:' + kind, title: '', detail: said, instance: '', subproblems: [] } },
    { level: 'error', ts: Date.now() / 1000, logger: 'tls.obtain', msg: 'will retry', error: '[' + name + '] Obtain: [' + name + '] solving challenge: ' + said + ' (order=x) (ca=' + authority + ')' },
  ] : [];
  if (!kind) {
    const shelf = path.join(data, 'certificates', trial ? 'acme-staging-v02.api.letsencrypt.org-directory' : 'acme-v02.api.letsencrypt.org-directory', name);
    fs.mkdirSync(shelf, { recursive: true });
    fs.writeFileSync(path.join(shelf, name + '.crt'), ${JSON.stringify(CERTIFICATE)});
  }
  state.up = true;
}
`;
  write(path.join(tools, 'docker'), `${head}
if (!state.docker) process.exit(1);
note('docker');
const name = args[args.indexOf('--name') + 1];
if (args[0] === 'run') {
  const mounted = (to) => args.find((one) => one.endsWith(':' + to) || one.endsWith(':' + to + ':ro')).split(':')[0];
  if (state.noStart) process.exit(125);
  caddy(mounted('/etc/caddy/Caddyfile'), path.join(mounted('/data'), 'caddy'));
  state.container = name;
  keep();
}
if (args[0] === 'rm') { if (args.includes(state.container)) delete state.container; state.up = false; keep(); }
if (args[0] === 'ps' && args.includes('-q') && state.container) console.log('0123456789ab');
if (args[0] === 'ps' && args.includes('-aq') && state.container) console.log('0123456789ab');
if (args[0] === 'ps' && args.some((one) => one.startsWith('publish=')) && state.taken) console.log(state.taken);
if (args[0] === 'logs') console.error((state.logs || []).map((one) => JSON.stringify(one)).join('\\n'));
`, 0o755);
  write(path.join(tools, 'curl'), `${head}
note('curl');
if (args.join(' ').includes('cdn-cgi/trace')) { console.log('fl=1\\nh=1.1.1.1\\nip=' + state.outside + '\\nts=1'); process.exit(state.outside ? 0 : 1); }
if (args.join(' ').includes('caddyserver.com')) { fs.writeFileSync(args[args.indexOf('-o') + 1], fs.readFileSync(${JSON.stringify(path.join(box, 'caddy'))}), { mode: 0o755 }); process.exit(0); }
if (state.serving && state.up) console.log('{"ok":false,"hasPassword":true}');
`, 0o755);
  write(path.join(tools, 'wget'), '#!/bin/sh\nexit 1\n', 0o755);
  write(path.join(tools, 'ip'), `${head}console.log(state.straight ? '1.1.1.1 via 203.0.113.1 dev eth0 src ' + state.outside + ' uid 1000' : '1.1.1.1 via 192.168.1.1 dev eth0 src 192.168.1.20 uid 1000 \\n    cache');\n`, 0o755);
  write(path.join(tools, 'ss'), `${head}if (state.taken && args.join(' ').includes(':443')) console.log('LISTEN 0 4096 0.0.0.0:443 0.0.0.0:*');\n`, 0o755);
  write(path.join(tools, 'systemctl'), `${head}
note('systemctl');
if (args.includes('--property=ActiveState')) console.log('ActiveState=' + (state.up ? 'active' : 'inactive'));
if (args[1] === 'is-active') process.exit(state.up ? 0 : 3);
if (args[1] === 'restart') { const unit = fs.readFileSync(path.join(process.env.HOME, '.config/systemd/user', args[2] + '.service'), 'utf8'); const file = /--config (\\S+)/.exec(unit)[1]; caddy(file, /storage file_system (\\S+)/.exec(fs.readFileSync(file, 'utf8'))[1]); keep(); }
if (args[1] === 'disable') { state.up = false; keep(); }
process.exit(state.services ? 0 : 1);
`, 0o755);
  write(path.join(tools, 'journalctl'), `${head}console.log((state.logs || []).map((one) => JSON.stringify(one)).join('\\n'));\n`, 0o755);
  write(path.join(tools, 'getcap'), `${head}if (state.allowed) console.log(args[0] + ' cap_net_bind_service=ep');\n`, 0o755);
  write(path.join(tools, 'sudo'), `${head}note('sudo'); if (state.noRoot) { console.error('sudo: a password is required'); process.exit(1); } state.allowed = true; keep();\n`, 0o755);
}

const cli = (...args) =>
  new Promise((resolve) => {
    execFile(PROGRAM[0], [PROGRAM[1], ...args], { env }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, out: stdout + stderr, ...(args.includes('--json') ? { answer: JSON.parse(stdout) } : {}) }));
  });
/** With a person at the keyboard: each answer goes once its question is on the screen, and `meanwhile` is what they do elsewhere. */
const HAS_TERMINAL = process.platform === 'linux' && spawnSync('script', ['--version']).status === 0;
const atTerminal = (args, answers, meanwhile = []) =>
  new Promise((resolve) => {
    const child = spawn('script', ['-qec', [...PROGRAM, ...args].map((part) => `'${part}'`).join(' '), '/dev/null'], { env: { ...env, TERM: 'dumb' } });
    let out = '';
    let seen = 0;
    const [left, later] = [[...answers], [...meanwhile]];
    child.stdout.on('data', (data) => {
      out += data;
      while (later.length && later[0][0].test(out)) later.shift()[1](out);
      while (left.length && left[0][0].test(out.slice(seen))) {
        seen = out.length;
        child.stdin.write(`${left.shift()[1]}\n`);
      }
    });
    child.on('close', (code) => resolve({ code, out: out.replaceAll('\r', ''), left }));
  });
const YES = [/Open it to the whole Internet\?/, 'y'];
const PORTS = [/Are they there\?/, 'y'];
const DOMAIN = { NS: ['ns1.somebody.example'] };

before(async () => {
  panel = createPanel({ data: path.join(home, '.local/share/fastlane-gui'), web: path.join(ROOT, 'web'), shared: path.join(ROOT, 'shared') });
  panel.store.setToken('mac', sha256(TOKEN));
  const outside = path.join(home, '.local/share/fastlane-gui/outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.mkdirSync(base, { recursive: true });
  [server, socket, street] = [null, 'fromSocket', 'fromStreet'].map((mark) => http.createServer(panel.handle).on('connection', (one) => mark && (one[mark] = true)));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ({ port } = server.address());
  await new Promise((resolve) => socket.listen(path.join(base, 'panel.sock'), resolve));
  await new Promise((resolve) => street.listen(path.join(outside, 'panel.sock'), resolve));
  await enter(`http://127.0.0.1:${port}`, TOKEN);
  write(path.join(base, 'config.json'), { token: TOKEN, tunnel: false, language: 'en', port });
  dns = await names({});
  // For the pieces that are tried here too: no test asks the real one.
  process.env.FASTLANE_GUI_DNS = dns.address;
  env = { ...process.env, FASTLANE_GUI_HOME: base, HOME: home, PATH: `${tools}:${process.env.PATH}`, NO_COLOR: '1', FASTLANE_GUI_DNS: dns.address };
  delete env.FASTLANE_GUI_ACME;
  standIns();
});
after(() => {
  panel.close();
  dns.close();
  for (const one of [server, socket, street]) {
    one.closeAllConnections();
    one.close();
  }
  fs.rmSync(box, { recursive: true, force: true });
});
beforeEach(() => {
  for (const name of Object.keys(dns.table)) delete dns.table[name];
  Object.assign(dns.table, { 'example.com': DOMAIN, 'somebody.example': DOMAIN });
  dns.asked.length = 0;
  fs.rmSync(path.join(home, '.config'), { recursive: true, force: true });
  be({});
  calls();
});

test('it says which record and which ports, waits for them, and opens the panel only when the certificate is there', { skip: !HAS_TERMINAL }, async () => {
  be({ trouble: [['connection', `${HERE}: Fetching http://${NAME}/.well-known/acme-challenge/x: Timeout during connect (likely firewall problem)`]] });
  let whileClosed;
  const { code, out, left } = await atTerminal(['remote', 'domain', NAME], [YES, [/Try again\?/, 'y']], [
    // They write it wrong first, and then right.
    [/I look at the DNS/, () => (dns.table[NAME] = { A: ['198.51.100.9'] })],
    [/goes to 198\.51\.100\.9/, () => (dns.table[NAME] = { A: [HERE] })],
    [/Try again\?/, () => (whileClosed = byName())],
  ]);
  assert.deepEqual([code, left], [0, []], out);
  // What a person has to copy, as the page of a DNS asks for it.
  assert.match(out, /a certificate of Let's Encrypt that renews itself[\s\S]*https:\/\/letsencrypt\.org\/repository/);
  assert.match(out, new RegExp(`1\\. A record in the DNS of example\\.com\\n[\\s\\S]*Type +A\\n +Name +panel +some pages ask for it whole: panel\\.example\\.com\\n +Value +${HERE.replaceAll('.', '\\.')}\\n`));
  assert.match(out, /2\. Two ports in your router\n.*http:\/\/192\.168\.1\.1,[\s\S]*80 +TCP +→ +192\.168\.1\.20:80\n +443 +TCP +→ +192\.168\.1\.20:443/);
  assert.match(out, /! panel\.example\.com goes to 198\.51\.100\.9, and your server is at 203\.0\.113\.50\. Change that record[\s\S]*✓ panel\.example\.com goes to 203\.0\.113\.50/);
  // The first one is of trial, so that getting the router right costs nothing.
  assert.match(out, /certificate of trial[\s\S]*✗ Let's Encrypt didn't get to this machine\. In your router, the ports 80 and 443 have to go to 192\.168\.1\.20[\s\S]*CGNAT[\s\S]*✓ Let's Encrypt gets here[\s\S]*✓ The certificate is here, and renews itself[\s\S]*It is open\. Point the camera[\s\S]*https:\/\/panel\.example\.com\n/);
  assert.match(out, /turn on the second step or make a passkey/);
  assert.deepEqual(state().asked, ['trial', 'trial', 'real']);
  assert.equal(await whileClosed, 421, 'and meanwhile nobody gets to it');
  assert.equal(await byName(), 200);
  assert.equal(await byName('other.example.com'), 421);

  const folder = path.join(home, '.config/fastlane-gui/https');
  assert.equal(fs.readFileSync(path.join(folder, 'Caddyfile'), 'utf8'), `# Written by «fastlane-gui remote»: run it again instead of changing this.\n{\n\tadmin off\n\tpersist_config off\n\tacme_ca https://acme-v02.api.letsencrypt.org/directory\n\tservers {\n\t\tprotocols h1 h2\n\t}\n}\n\n${NAME} {\n\treverse_proxy unix//outside/panel.sock\n}\n`);
  const made = calls().findLast((one) => one.startsWith('docker run'));
  assert.equal(made, `docker run -d --name fastlane-gui-https --restart unless-stopped --user ${process.getuid()}:${process.getgid()} -p 0.0.0.0:80:80 -p 0.0.0.0:443:443 --read-only --cap-drop ALL --cap-add NET_BIND_SERVICE --security-opt no-new-privileges -v ${folder}/data:/data -v ${folder}/Caddyfile:/etc/caddy/Caddyfile:ro -v ${home}/.local/share/fastlane-gui/outside:/outside:ro caddy:2-alpine`);
  assert.deepEqual(config().remote, { kind: 'letsencrypt', name: NAME, docker: true, to: null, server: null });
  // The ones that everybody asks would remember for an hour that there was none.
  assert.ok(dns.asked.indexOf('NS example.com') < dns.asked.indexOf(`A ${NAME}`));

  // How it is, and what breaks it at a home: an address that the provider changed.
  const { answer } = await cli('remote', '--json');
  assert.deepEqual([answer.open, answer.way, answer.public, answer.health.goes, answer.health.address, answer.health.wrong, answer.health.serving, answer.health.until > Date.now()], [true, 'letsencrypt', true, HERE, HERE, null, true, true]);
  assert.match((await cli('remote')).out, /✓ The certificate of Let's Encrypt is good until December 1, 2126, and renews itself/);
  be({ ...state(), outside: '203.0.113.99', serving: false });
  const moved = await cli('remote');
  assert.match(moved.out, /✗ panel\.example\.com goes to 203\.0\.113\.50, and your server is at 203\.0\.113\.99\. Change that record:\n\n +Type +A\n +Name +panel[^\n]*\n +Value +203\.0\.113\.99\n[\s\S]*✗ It doesn't answer there\. Look at it: docker logs fastlane-gui-https/);
  assert.match((await cli('remote', '--json')).answer.health.wrong, /goes to 203\.0\.113\.50/);

  // Opened again with everything there: nothing is asked of the person, nor of Let's Encrypt.
  be({ ...state(), outside: HERE, serving: true, asked: [] });
  const again = await atTerminal(['remote', 'domain', NAME], [YES]);
  assert.equal(again.code, 0, again.out);
  assert.doesNotMatch(again.out, /router\n|I look at the DNS|of trial/);
  assert.deepEqual(state().asked, ['real'], 'the one that it has is still good');

  const off = await cli('remote', 'off');
  assert.match(off.out, /Closed: nobody gets in from outside[\s\S]*The record of panel\.example\.com and the two ports of your router stay as you left them/);
  assert.deepEqual([state().container, config().remote, await byName()], [undefined, undefined, 421]);
  assert.ok(fs.existsSync(path.join(folder, 'data/caddy/certificates')), 'the certificate stays for the next time');
});

test('what is wrong in a DNS is said by its name', { skip: !HAS_TERMINAL }, async () => {
  const go = (meanwhile, answers = []) => atTerminal(['remote', 'domain', NAME], [YES, ...answers], meanwhile);
  dns.table['example.com'] = { NS: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'] };
  dns.table[NAME] = { A: ['104.21.7.8', '172.67.1.2'] };
  const orange = await go([[/The cloud of/, () => (dns.table[NAME] = { A: [HERE], AAAA: ['2001:db8:0:0:0:0:0:1'] })], [/type AAAA/, () => (dns.table[NAME] = { A: [HERE] })]]);
  assert.equal(orange.code, 0, orange.out);
  assert.match(orange.out, /You keep it at Cloudflare\. Sign in there[\s\S]*With its cloud gray[\s\S]*--cloudflare[\s\S]*! The cloud of panel\.example\.com is orange in Cloudflare[\s\S]*! panel\.example\.com also has a record of type AAAA \(2001:db8:[0:]*1\)[\s\S]*Delete it[\s\S]*✓ panel\.example\.com goes to/);
  await cli('remote', 'off');

  // One that is another name for one that follows its address, as with a dynamic DNS.
  fs.rmSync(path.join(home, '.config'), { recursive: true, force: true });
  be({});
  dns.table[NAME] = { CNAME: ['my-home.somebody.example'] };
  dns.table['my-home.somebody.example'] = { A: [HERE] };
  const other = await go([], [PORTS]);
  assert.equal(other.code, 0, other.out);
  assert.match(other.out, /✓ panel\.example\.com already goes to 203\.0\.113\.50[\s\S]*\nTwo ports in your router\n/);
  await cli('remote', 'off');

  // Whoever doesn't want to wait goes on, and Let's Encrypt says it.
  fs.rmSync(path.join(home, '.config'), { recursive: true, force: true });
  be({ trouble: [['dns', `DNS problem: NXDOMAIN looking up A for ${NAME}`]] });
  delete dns.table[NAME];
  const hurry = await go([], [[/Enter goes on without waiting/, ''], [/Try again\?/, 'n']]);
  assert.equal(hurry.code, 1, hurry.out);
  assert.match(hurry.out, /✗ Let's Encrypt doesn't find panel\.example\.com yet[\s\S]*It stays closed\. What you did in your DNS and in your router stays there/);
  assert.deepEqual([state().container, config().remote, await byName()], [undefined, undefined, 421]);

  delete dns.table['example.com'];
  const nobody = await go([]);
  assert.deepEqual([nobody.code, /Nobody has the domain of panel\.example\.com/.test(nobody.out)], [2, true], nobody.out);
});

test('from one domain to another, the one that worked goes on until the new one is there', { skip: !HAS_TERMINAL }, async () => {
  const other = 'xn--panel-pta.example.com';
  dns.table[NAME] = { A: [HERE] };
  dns.table[other] = { A: [HERE] };
  assert.equal((await atTerminal(['remote', 'domain', NAME], [YES, PORTS])).code, 0);
  const file = path.join(home, '.config/fastlane-gui/https/Caddyfile');
  be({ ...state(), trouble: [['caa', 'CAA record for example.com prevents issuance']] });
  const { code, out } = await atTerminal(['remote', 'domain', other], [YES, PORTS, [/Try again\?/, 'n']]);
  assert.equal(code, 1, out);
  assert.match(out, /only others can make its certificates[\s\S]*It goes on with panel\.example\.com, as it was/);
  assert.match(fs.readFileSync(file, 'utf8'), /acme-v02[\s\S]*\npanel\.example\.com \{/);
  assert.deepEqual([state().container, config().remote.name, await byName(), await byName(other)], ['fastlane-gui-https', NAME, 200, 421]);
  assert.equal((await atTerminal(['remote', 'domain', other], [YES, PORTS])).code, 0);
  assert.deepEqual([config().remote.name, await byName(), await byName(other)], [other, 421, 200]);
  // One that was cut halfway is written nowhere, and closing takes it out too.
  assert.equal((await cli('remote', 'off')).code, 0);
  be({ container: 'fastlane-gui-https', up: true });
  assert.equal((await cli('remote', 'off')).code, 0);
  assert.equal(state().container, undefined);
});

test('it touches nothing of what is there already', { skip: !HAS_TERMINAL }, async () => {
  be({ taken: 'traefik' });
  const { code, out } = await atTerminal(['remote', 'domain', NAME], [YES]);
  assert.equal(code, 2);
  assert.match(out, /Something already has the port 443 of this machine: traefik\. If it is a proxy of yours, it can take the panel too: fastlane-gui remote domain panel\.example\.com --proxy/);
  assert.ok(!calls().some((one) => /docker (run|rm|pull)/.test(one)));
  // A panel of before has no door for this.
  const door = path.join(home, '.local/share/fastlane-gui/outside/panel.sock');
  fs.renameSync(door, `${door}.away`);
  be({});
  assert.match((await atTerminal(['remote', 'domain', NAME], [YES])).out, /has no door for this\. Update it with \.\/install\.sh/);
  fs.renameSync(`${door}.away`, door);
  dns.table[NAME] = { A: [HERE] };
  be({ noStart: true });
  assert.match((await atTerminal(['remote', 'domain', NAME], [YES, PORTS])).out, /Caddy didn't start\. Look at it there: docker logs fastlane-gui-https/);
  // On the Internet itself there is no router, and an address that can't be found out is asked.
  be({ straight: true });
  const vps = await atTerminal(['remote', 'domain', NAME], [YES]);
  assert.equal(vps.code, 0, vps.out);
  assert.match(vps.out, /its own address on the Internet, so there is no router\. If it has a firewall/);
  assert.doesNotMatch(vps.out, /in your router\n/);
  await cli('remote', 'off');
  be({ outside: '' });
  assert.match((await atTerminal(['remote', 'domain', NAME], [YES, [/What is the address of this machine/, 'here']])).out, /It has to be like 203\.0\.113\.7/);
  assert.equal((await cli('remote', 'domain', NAME, '--cloudflare', '--proxy', '--json')).code, 2);
  assert.match((await cli('remote', 'domain', NAME, '--json')).answer.error, /^A person has to do this, in a terminal: fastlane-gui remote domain panel\.example\.com$/);
});

test('on a server without Docker it is a service, and root is asked once for its ports', { skip: !HAS_TERMINAL || process.getuid() === 0 }, async () => {
  // The kernel of who runs this can let anybody have those ports: then nobody has to be asked.
  const free = Number(fs.readFileSync('/proc/sys/net/ipv4/ip_unprivileged_port_start', 'utf8')) <= 80;
  write(path.join(box, 'caddy'), '#!/bin/sh\nexit 0\n', 0o755);
  be({ docker: false });
  dns.table[NAME] = { A: [HERE] };
  const own = path.join(home, '.local/bin/caddy');
  const answers = [YES, PORTS, [/Download it from its page to/, 'y'], ...(free ? [] : [[/Do it\?/, 'y']])];
  const { code, out, left } = await atTerminal(['remote', 'domain', NAME], answers);
  assert.deepEqual([code, left], [0, []], out);
  const folder = path.join(home, '.config/fastlane-gui/https');
  const unit = fs.readFileSync(path.join(home, '.config/systemd/user/fastlane-gui-https.service'), 'utf8');
  assert.match(unit, new RegExp(`^ExecStart=${own} run --config ${folder}/Caddyfile --adapter caddyfile$`, 'm'));
  assert.doesNotMatch(unit, /__[A-Z]+__/);
  const text = fs.readFileSync(path.join(folder, 'Caddyfile'), 'utf8');
  assert.ok(text.includes(`\tstorage file_system ${folder}/data/caddy\n`) && text.includes(`\treverse_proxy unix/${home}/.local/share/fastlane-gui/outside/panel.sock\n`), text);
  const done = calls();
  if (!free) assert.ok(done.includes(`sudo setcap cap_net_bind_service=+ep ${own}`), done.join('\n'));
  assert.ok(done.some((one) => one.includes('https://caddyserver.com/api/download?os=linux&arch=')));
  assert.equal(await byName(), 200);
  be({ ...state(), trouble: [] });
  assert.equal((await cli('remote', 'off')).code, 0);
  assert.equal(fs.existsSync(path.join(home, '.config/systemd/user/fastlane-gui-https.service')), false);
  be({ docker: false, services: false });
  assert.match((await atTerminal(['remote', 'domain', NAME], [YES, PORTS])).out, /neither Docker nor services of systemd/);
});

test('on a Mac it is launchd that keeps it up, and Homebrew that brings Caddy', { skip: !HAS_TERMINAL }, async () => {
  const [plist, folder] = [path.join(home, 'Library/LaunchAgents/fastlane-gui.https.plist'), path.join(home, '.fastlane-gui/https')];
  const door = path.join(home, '.fastlane-gui/panel/outside');
  const stand = (name, text) => write(path.join(tools, name), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
const keep = () => fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(state));
fs.appendFileSync(${JSON.stringify(callsFile)}, [${JSON.stringify(name)}, ...args].join(' ') + '\\n');
${text}`, 0o755);
  // Only what the command looks at of a Mac.
  stand('uname', "console.log(args[0] === '-s' ? 'Darwin' : 'arm64');");
  stand('route', "console.log('   route to: default\\n    gateway: 192.168.1.1\\n  interface: en0');");
  stand('ipconfig', "console.log(args[1] === 'en0' ? '192.168.1.30' : '');");
  stand('brew', `fs.writeFileSync(${JSON.stringify(path.join(tools, 'caddy'))}, '#!/bin/sh\\nexit 0\\n', { mode: 0o755 });`);
  stand('launchctl', `
if (args[0] === 'bootstrap') {
  const text = fs.readFileSync(args[2], 'utf8');
  const file = /<string>--config<\\/string>\\s*<string>([^<]+)<\\/string>/.exec(text)[1];
  const shelf = path.join(/storage file_system (\\S+)/.exec(fs.readFileSync(file, 'utf8'))[1], 'certificates', /acme_ca https:\\/\\/(\\S+)/.exec(fs.readFileSync(file, 'utf8'))[1].replace('/', '-'), '${NAME}');
  fs.mkdirSync(shelf, { recursive: true });
  fs.writeFileSync(path.join(shelf, '${NAME}.crt'), ${JSON.stringify(CERTIFICATE)});
  state.up = true; keep();
}
if (args[0] === 'bootout') { const was = state.up; state.up = false; keep(); process.exit(was ? 0 : 3); }
if (args[0] === 'print') process.exit(state.up ? 0 : 113);
`);
  dns.table[NAME] = { A: [HERE] };
  fs.rmSync(path.join(home, '.local/bin'), { recursive: true, force: true });
  fs.mkdirSync(door, { recursive: true });
  const other = http.createServer(panel.handle).on('connection', (one) => (one.fromStreet = true));
  await new Promise((resolve) => other.listen(path.join(door, 'panel.sock'), resolve));
  try {
    be({ docker: true });
    const { code, out, left } = await atTerminal(['remote', 'domain', NAME], [YES, PORTS, [/Install it with Homebrew\?/, 'y']]);
    assert.deepEqual([code, left], [0, []], out);
    assert.match(out, /443 +TCP +→ +192\.168\.1\.30:443[\s\S]*✓ Let's Encrypt gets here[\s\S]*✓ The certificate is here/);
    const text = fs.readFileSync(plist, 'utf8');
    assert.match(text, new RegExp(`<string>fastlane-gui\\.https</string>[\\s\\S]*<string>${tools}/caddy</string>\\s*<string>run</string>\\s*<string>--config</string>\\s*<string>${folder}/Caddyfile</string>[\\s\\S]*<string>${home}/\\.fastlane-gui/https\\.log</string>`));
    assert.doesNotMatch(text, /__[A-Z]+__/);
    const caddyfile = fs.readFileSync(path.join(folder, 'Caddyfile'), 'utf8');
    assert.ok(caddyfile.includes(`\treverse_proxy unix/${door}/panel.sock\n`) && caddyfile.includes(`\tstorage file_system ${folder}/data/caddy\n`), caddyfile);
    assert.ok(calls().every((one) => !/^(docker|systemctl|sudo)/.test(one)), 'the Docker of a Mac is in a machine of its own, that sees no file of this kind');
    assert.equal((await cli('remote', 'off')).code, 0);
    assert.deepEqual([state().up, fs.existsSync(plist)], [false, false]);
  } finally {
    other.close();
    for (const name of ['uname', 'route', 'ipconfig', 'brew', 'caddy']) fs.rmSync(path.join(tools, name), { force: true });
    noLaunchd();
  }
});

test('what Let’s Encrypt says is read out of what Caddy writes', async () => {
  const { explainRefusal, refusalIn } = await import('../cli/https.mjs');
  const at = 1_798_223_848;
  const line = (more) => JSON.stringify({ level: 'error', ts: at, ...more });
  const problem = (kind, detail) => line({ logger: 'tls.issuance.acme.acme_client', msg: 'challenge failed', problem: { type: `urn:ietf:params:acme:error:${kind}`, title: '', detail } });
  const over = line({ logger: 'tls.obtain', msg: 'will retry', error: '[panel.example.com] Obtain: it failed' });
  assert.equal(refusalIn('not JSON\n{"level":"info"}\nnull\n'), null);
  assert.deepEqual(refusalIn(problem('tls', 'remote error')), { kind: 'tls', said: 'remote error' }, 'it still has the other port to try');
  // Each port fails for something else, and what somebody can do about it goes first.
  assert.deepEqual(refusalIn([problem('unauthorized', 'a page of the router'), problem('connection', 'Timeout'), problem('tls', 'x'), over].join('\n')), { kind: 'connection', said: 'Timeout', over: true });
  assert.deepEqual(refusalIn(line({ logger: 'tls.obtain', msg: 'could not get certificate from issuer', error: 'HTTP 429 urn:ietf:params:acme:error:rateLimited - too many failed authorizations (5)' })), { kind: 'rateLimited', said: 'too many failed authorizations (5)', over: true });
  assert.deepEqual(refusalIn(over), { kind: 'other', said: '[panel.example.com] Obtain: it failed', over: true });
  assert.equal(refusalIn([problem('connection', 'of before'), over].join('\n'), (at + 60) * 1000), null, 'what was said before is of before');
  const place = { name: NAME, zone: 'example.com', inside: '192.168.1.20', server: 'me@server' };
  for (const [kind, says] of [['connection', /didn't get to me@server\. In your router, the ports 80 and 443 have to go to 192\.168\.1\.20/], ['dns', /doesn't find panel\.example\.com yet/], ['unauthorized', /Somebody else answers at panel/], ['tls', /Somebody else answers/], ['rateLimited', /asks to wait/], ['caa', /letsencrypt\.org to its CAA record/]]) assert.match(explainRefusal({ kind }, place), says);
  assert.match(explainRefusal({ kind: 'other', said: 'something new' }, place), /didn't give it: something new/);
  assert.match(explainRefusal(null, place), /didn't answer in 2min/);
});

test('the domain of a name is found without asking for that name', async () => {
  const { domainOf, goesTo } = await import('../cli/dns.mjs');
  Object.assign(dns.table, { 'example.com.do': { NS: ['ns01.domaincontrol.com'] }, 'example.co.uk': DOMAIN, 'com.do': DOMAIN, com: DOMAIN });
  const of = async (name) => {
    dns.asked.length = 0;
    const found = await domainOf(name);
    return found && [found.zone, found.host, found.place];
  };
  assert.deepEqual(await of('panel.example.com'), ['example.com', 'panel', null]);
  assert.ok(!dns.asked.some((one) => one.endsWith(' panel.example.com')), dns.asked.join(', '));
  assert.deepEqual(await of('panel.apps.example.com'), ['example.com', 'panel.apps', null]);
  assert.deepEqual(await of('example.com'), ['example.com', '@', null], 'the domain itself, and not the one of everybody');
  assert.deepEqual(await of('panel.example.com.do'), ['example.com.do', 'panel', 'GoDaddy']);
  assert.deepEqual(await of('example.com.do'), ['example.com.do', '@', 'GoDaddy']);
  assert.deepEqual(await of('panel.example.co.uk'), ['example.co.uk', 'panel', null]);
  for (const nobody of ['panel.nobody.com', 'nobody.com', 'nobody.com.do']) assert.equal(await of(nobody), null, nobody);
  const domain = await domainOf(NAME);
  assert.deepEqual(await goesTo(NAME, domain), { to: [], six: [] });
  assert.deepEqual(await goesTo(NAME, { ask: async () => null }), { to: null, six: [] }, 'nobody answers, which is not that there is none');
});
