// The texts that people read, taken out of the code: 'Add an app', `Can't find ${file}` as «Can't find {0}»…
// It is how the tests know that every one has its Spanish in shared/es.mjs.
//
//   node test/texts.mjs                   lists what is missing, and what nobody says any more
//   node test/texts.mjs --add new.json    puts the ones of that file ({ "English": "Spanish" }) in their place, and takes
//                                         out the ones that nobody says any more

import fs from 'node:fs';
import path from 'node:path';

import { ES } from '../shared/es.mjs';

const ROOT = path.join(import.meta.dirname, '..');
/** Where the code that speaks is. The help of the command is already in both languages, and the prompt is for an AI. */
const FOLDERS = ['agent', 'cli', 'server', 'shared', 'web/js', 'web/js/views'];
const SKIP = new Set(['shared/es.mjs', 'shared/i18n.mjs', 'cli/help.mjs', 'agent/prompt.mjs']);

const isWord = (c) => c !== undefined && /[\w$]/.test(c);

/** Every string of a piece of JavaScript, with its data as {0}, {1}… */
export function stringsIn(source) {
  const found = [];
  let i = 0;
  // Whether a slash starts a regular expression: it does after anything that isn't a value.
  let value = false;
  // What follows `class:` or `className =` is for the styles.
  let styles = false;

  function quoted(quote) {
    let text = '';
    i++;
    while (i < source.length && source[i] !== quote) text += source[i] === '\\' ? escaped() : source[i++];
    i++;
    return text;
  }

  function escaped() {
    const c = source[i + 1];
    if (c === 'u' && source[i + 2] === '{') {
      const end = source.indexOf('}', i);
      const code = parseInt(source.slice(i + 3, end), 16);
      i = end + 1;
      return String.fromCodePoint(code);
    }
    const size = { u: 4, x: 2 }[c] ?? 0;
    const code = size && parseInt(source.slice(i + 2, i + 2 + size), 16);
    i += 2 + size;
    return size ? String.fromCharCode(code) : { n: '\n', t: '\t', r: '\r', 0: '\0', b: '\b' }[c] ?? c;
  }

  function template() {
    let text = '';
    let n = 0;
    i++;
    while (i < source.length && source[i] !== '`') {
      if (source[i] === '\\') text += escaped();
      else if (source.startsWith('${', i)) {
        text += `{${n++}}`;
        i += 2;
        code('}');
        i++;
      } else text += source[i++];
    }
    i++;
    return text;
  }

  function regex() {
    let inside = false;
    for (i++; i < source.length && (inside || source[i] !== '/'); i++) {
      if (source[i] === '\\') i++;
      else if (source[i] === '[') inside = true;
      else if (source[i] === ']') inside = false;
    }
    i++;
    while (isWord(source[i])) i++;
  }

  function code(end) {
    let depth = 0;
    let until = null;
    value = false;
    while (i < source.length) {
      const c = source[i];
      if (c === end && depth === 0) return;
      if (source.startsWith('//', i)) {
        i = source.indexOf('\n', i);
        if (i < 0) i = source.length;
      } else if (source.startsWith('/*', i)) i = source.includes('*/', i) ? source.indexOf('*/', i) + 2 : source.length;
      else if (c === "'" || c === '"' || c === '`') {
        // The strings inside the data of a template are found on the way; the template itself, at the end.
        const text = c === '`' ? template() : quoted(c);
        if (!styles) found.push(text);
        value = true;
      } else if (c === '/' && !value) {
        regex();
        value = true;
      } else if (isWord(c)) {
        const start = i;
        while (isWord(source[i])) i++;
        const word = source.slice(start, i);
        value = !/^(return|typeof|case|in|of|new|delete|void|throw|await|yield|else|do)$/.test(word);
        if (!styles && ((word === 'class' && source[i] === ':') || (word === 'className' && source.startsWith(' = ', i)))) [styles, until] = [true, depth];
      } else {
        if (c === '{' || c === '(' || c === '[') depth++;
        if (c === '}' || c === ')' || c === ']') depth--;
        if (until !== null && (depth < until || (/[,;]/.test(c) && depth === until))) [styles, until] = [false, null];
        if (!/\s/.test(c)) value = c === ')' || c === ']';
        i++;
      }
    }
  }

  code(null);
  return found;
}

/** Whether a string is something to read, and not a name, a path, a query or a piece of style. */
export function isText(text) {
  const words = text.replace(/\{\d+\}/g, ' ');
  if (!/[A-Za-z]{2}/.test(words)) return false;
  if (/^[\w.:/*{}$@#%&=?+,;|()[\]<>~^"'\\-]+$/.test(text) && !/^[A-Z][a-z]+$/.test(text)) return false;
  // Queries, addresses, headers, pieces of a shell or of another program.
  if (/\b(SELECT|INSERT|UPDATE|DELETE|CREATE|PRAGMA|ALTER|BEGIN|VACUUM|NOT IN|AND)\b| IN \(|_\w+, \w+_|^id, app/.test(text)) return false;
  if (/^(<|\.|#|\/|~\/|\((?:max|min|prefers)-|http|application\/|text\/|Bearer |X-|-|M\d|default-src|: ping|attachment;|bytes |session |private, |on run argv|open location|ProxyCommand|Library\/|print |git |app \{|fastlane-gui [a-z-]+ )/.test(text.trim())) return false;
  if (/\\[sSwWbd]|\$[?@\w]|printf |= YES\n$|\/#\/|\n\n$/.test(text)) return false;
  return / [a-zA-Z{“]/.test(text) || /^[A-Z][a-z]+/.test(text) || /[“”…]/.test(words);
}

/** Every string of the panel, the command and the agent, and the files where it is. */
export function textsOf(root = ROOT) {
  const out = new Map();
  for (const folder of FOLDERS) {
    for (const name of fs.readdirSync(path.join(root, folder))) {
      const file = `${folder}/${name}`;
      if (!/\.m?js$/.test(name) || SKIP.has(file)) continue;
      for (const text of stringsIn(fs.readFileSync(path.join(root, file), 'utf8'))) out.set(text, [...new Set([...(out.get(text) ?? []), file])]);
    }
  }
  return out;
}

/** Names, and words that are the same in both languages. */
const SAME = new Set([
  'Android', 'Android {0}', 'App Store', 'App Store Connect', 'App: {0}', 'Apps', 'Bun', 'Bundler', 'Capacitor', 'Carthage', 'Cartfile', 'Chrome', 'Debug', 'Edge', 'Expo', 'Firefox', 'Flavor', 'Flutter', 'Gemfile',
  'Google Play', 'Homebrew', 'Tailscale', 'Issuer ID', 'Java', 'Key ID', 'Kotlin Multiplatform', 'Linux', 'Mac', 'No', 'Node', 'Podfile', 'Pods', 'React Native', 'Release', 'Safari', 'Scheme', 'Team ID', 'Testers', 'Tuist', 'Windows', 'Xcode', 'Yarn',
  '18 Pro, 17, 16, 15, 14 Pro', '18 Pro Max, Air, 16 Plus', 'Pro, Air', '14 Plus, 13 Pro Max, 11', '8 Plus, 7 Plus', 'Pro, Air, mini', 'Pro (2017)', 'Pro (2017), Air (2019)', 'Pro (2016), Air 2', 'Ultra 4, Ultra',
  'Apple Watch Ultra', 'Apple Watch Series 10', 'Apple Watch Series 7', 'Apple Watch Series 4', 'Apple Watch Series 3', 'iMessage, {0}',
  'Claude Code', 'Codex', 'Gemini CLI', 'claude auth login', 'codex login', 'eas credentials -p android', 'Notification', 'fastlane-gui open', 'fastlane-gui reset-password', 'fastlane ios screenshots', 'iOS {0}', '\nPanel: {0}', 'closed {0}',
  // Commands, to run as they are.
  'npm install', 'pnpm install', 'yarn install', 'bun install', 'pod install', 'pod repo update', 'brew install openjdk@{0}', 'sudo xcodebuild -license', 'sudo xcode-select -s /Applications/Xcode.app', 'xcodebuild -downloadPlatform iOS',
  // What other programs read: a header, a file of theirs, or the name that a machine gives itself.
  'Darwin', 'Starting', 'noindex, nofollow', 'domain panel.example.com', 'domain panel.example.com --proxy', 'tunnel: {0}', 'credentials-file: {0}', '    service: http://127.0.0.1:{0}', '    reverse_proxy 127.0.0.1:{0}', 'journalctl --user -u {0}', 'docker logs {0}', 'docker rm -f {0}', 'systemctl --user disable --now {0}', 'launchctl bootout gui/{0}/{1}', 'Connection',
  'domain panel.example.com --cloudflare', '\tadmin off', '\tpersist_config off', '\tstorage file_system {0}/data/caddy', '\tacme_ca {0}', '\tservers {', '\t\tprotocols h1 h2', '\treverse_proxy unix/{0}/panel.sock', 'launchctl bootout {0}/{1}', 'create {0}', '     {0} TCP  →  {1}',
  'access recovery', 'access second-step off', 'access passkeys remove {0}', 'access ask-after {0}',
  // Who keeps the DNS of a domain.
  'Cloudflare', 'Namecheap', 'Hostinger', 'Amazon Route 53', 'Squarespace', 'Vercel', 'Porkbun', 'Hetzner',
  // The keys of a keyboard.
  'Enter', 'Ctrl ↵', 'Meta+Enter Control+Enter',
]);

/** What is still only in English: [text, files]. */
export const missing = (texts = textsOf()) =>
  [...texts].filter(([text]) => isText(text) && !Object.hasOwn(ES, text) && !SAME.has(text) && /[A-Za-z]{3}/.test(text.replace(/\{\d\}|\.json|fastlane-gui [\w -]+|Android|iOS|min|runtime/g, '')));

/** What is in es.mjs and nobody says any more. */
export const leftOver = (texts = textsOf()) => Object.keys(ES).filter((text) => !texts.has(text));

/** Writes es.mjs again with `added`: each text under the first file that says it, in the order in which it does. */
function add(added) {
  const texts = textsOf();
  const gone = new Set(leftOver(texts).filter((text) => !Object.hasOwn(added, text)));
  const all = Object.entries({ ...ES, ...added }).filter(([text]) => !gone.has(text));
  const order = ['shared/', 'server/', 'agent/', 'cli/', 'web/'];
  const place = new Map([...texts.keys()].map((text, i) => [text, i]));
  const files = Map.groupBy(all, ([text]) => texts.get(text)?.[0] ?? 'nowhere');
  const rank = (file) => order.findIndex((start) => file.startsWith(start));
  const quote = (text) => {
    const clean = text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
    return text.includes("'") && !text.includes('"') ? `"${clean}"` : `'${clean.replace(/'/g, "\\'")}'`;
  };
  const parts = [...files].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b)).map(([file, list]) =>
    `  // ${file}\n${list.sort(([a], [b]) => place.get(a) - place.get(b)).map(([from, to]) => `  ${quote(from)}: ${quote(to)},\n`).join('')}`);
  const file = path.join(ROOT, 'shared/es.mjs');
  const [head] = fs.readFileSync(file, 'utf8').split('export const ES = {\n');
  fs.writeFileSync(file, `${head}export const ES = {\n${parts.join('\n')}};\n`);
  for (const text of files.get('nowhere') ?? []) console.log(`nobody says: ${JSON.stringify(text[0])}`);
  console.log(`${all.length} texts`);
}

if (process.argv[2] === '--add' && process.argv[1] === import.meta.filename) add(JSON.parse(fs.readFileSync(process.argv[3], 'utf8')));
else if (process.argv[1] === import.meta.filename) {
  for (const [text, files] of missing()) console.log(`${JSON.stringify(text)}  ${files.join(' ')}`);
  for (const text of leftOver()) console.log(`left over in es.mjs: ${JSON.stringify(text)}`);
}
