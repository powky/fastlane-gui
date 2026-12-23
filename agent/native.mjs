// The native sides of a project, read from its files without running anything of it: which Gradle module is the app and
// its flavors, which Xcode project and its schemes. Whatever isn't clear is left out, and the build finds it out.

import fs from 'node:fs/promises';
import path from 'node:path';

import { MAX_TEXT } from './files.mjs';

/** The text of a file of a project, or null. A link to a device, which never ends, or something huge isn't one. */
export async function read(file) {
  try {
    const stat = await fs.stat(file);
    return stat.isFile() && stat.size < MAX_TEXT ? await fs.readFile(file, 'utf8') : null;
  } catch {
    return null;
  }
}

export async function readJson(file) {
  try {
    return JSON.parse(await read(file));
  } catch {
    return null;
  }
}

export const namesIn = (folder) => fs.readdir(folder).catch(() => []);

// ── Android ──────────────────────────────────────────────────────────────────

/** Gradle files without their comments, so a commented flavor isn't one. */
function code(text) {
  let out = '';
  for (let at = 0; at < text.length; ) {
    const start = text.indexOf('/*', at);
    const end = start < 0 ? -1 : text.indexOf('*/', start + 2);
    out += text.slice(at, start < 0 ? undefined : start);
    if (end < 0) break;
    at = end + 2;
  }
  return out.replace(/(^|[^:"'])\/\/.*$/gm, '$1');
}

/** What is between the braces that follow `opening`, or null. */
function blockAfter(text, opening) {
  const found = opening.exec(text);
  if (!found) return null;
  let depth = 0;
  for (let i = text.indexOf('{', found.index + found[0].length - 1), start = i + 1; i >= 0 && i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(start, i);
  }
  return null;
}

/** The named blocks right inside another one: `staging { … }` in Groovy, `create("staging") { … }` in Kotlin. */
function entries(block) {
  const out = [];
  let rest = block;
  const opening = /(?:\b(?:create|register|maybeCreate|getByName|named)\s*\(\s*["'](\w+)["']\s*\)|(?:^|[\s;}])["']?(\w+)["']?)\s*\{/;
  for (let found = opening.exec(rest); found; found = opening.exec(rest)) {
    const from = found.index + found[0].length - 1;
    const body = blockAfter(rest.slice(from), /^\{/);
    if (body === null) break;
    out.push({ name: found[1] ?? found[2], body });
    rest = rest.slice(from + body.length + 2);
  }
  return out;
}

const capital = (name) => name[0].toUpperCase() + name.slice(1);

/** The flavors a build can have, already combined when there are several dimensions: [{ name, id }]. */
function flavorsIn(gradle, baseId) {
  const block = blockAfter(gradle, /\bproductFlavors\s*\{/);
  if (!block) return [];
  const dimensions = [...(/\bflavorDimensions\b([^\n]*)/.exec(gradle)?.[1] ?? '').matchAll(/["'](\w+)["']/g)].map(([, name]) => name);
  const flavors = entries(block).map(({ name, body }) => ({
    name,
    dimension: /\bdimension\s*(?:=|\()?\s*["'](\w+)["']/.exec(body)?.[1] ?? dimensions[0],
    id: /\bapplicationId\s*(?:=|\()?\s*["']([\w.]+)["']/.exec(body)?.[1] ?? null,
    suffix: /\bapplicationIdSuffix\s*(?:=|\()?\s*["']([\w.]+)["']/.exec(body)?.[1] ?? '',
  }));
  const groups = dimensions.map((dimension) => flavors.filter((flavor) => flavor.dimension === dimension)).filter((group) => group.length);
  if (groups.length < 2) return flavors.slice(0, 60).map(({ name, id, suffix }) => ({ name, id: id ?? (baseId ? baseId + suffix : null) }));
  // The first dimension weighs more: its id wins, and the suffixes add up in order. Cut at every step: a few
  // dimensions with a few flavors each already make millions.
  return groups
    .reduce((all, group) => all.flatMap((parts) => group.map((flavor) => [...parts, flavor])).slice(0, 60), [[]])
    .map((parts) => {
      const id = parts.find((part) => part.id)?.id ?? baseId;
      return { name: parts.map(({ name }, i) => (i ? capital(name) : name)).join(''), id: id ? id + parts.map((part) => part.suffix).join('') : null };
    });
}

/** The modules that settings.gradle includes, as folders. */
function modulesIn(settings) {
  const found = [];
  const text = code(settings);
  const name = /[\s(]*(?:,\s*)?["']([:\w.-]+)["']/y;
  for (const { index } of text.matchAll(/\binclude\b/g)) {
    name.lastIndex = index + 'include'.length;
    for (let one = name.exec(text); one; one = name.exec(text)) found.push(one[1].replace(/^:/, '').replaceAll(':', '/'));
  }
  return [...new Set(found)].slice(0, 300);
}

/** Where each project usually has the app. When several modules are apps (a watch, a benchmark), it is the first here. */
const APP_MODULES = ['app', 'composeApp', 'androidApp', 'mobile', 'application'];
const IS_APP = /com\.android\.application|["'(.][\w.-]*android[.\w-]*?application[\w.]*["')]|libs\.plugins\.[\w.]*application/i;
/** Line by line, and none that nobody would write: on a very long one this would take for ever. */
const saysApp = (gradle) => gradle.split('\n').some((line) => line.length < 400 && IS_APP.test(line));

/** The id of the app: as it is, or the usual one of a property that can change it. */
function appIdIn(gradle) {
  const line = gradle.split('\n').find((one) => one.length < 400 && /\bapplicationId\b/.test(one)) ?? '';
  return /\bapplicationId\s*(?:=|\()?\s*["']([\w.]+)["']/.exec(line)?.[1] ?? /["']([a-zA-Z]\w*(?:\.\w+)+)["']/.exec(line)?.[1] ?? null;
}

/** What people read under the icon, when it is written as it is and not made by the build. */
async function androidLabel(folder) {
  const said = /<application\b[^>]*?\bandroid:label\s*=\s*"([^"]{1,80})"/.exec(((await read(path.join(folder, 'src/main/AndroidManifest.xml'))) ?? '').slice(0, 100_000))?.[1];
  const name = said?.startsWith('@string/') ? new RegExp(`<string name="${said.slice('@string/'.length).replace(/\W/g, '')}"[^>]*>([^<@]{1,60})</string>`).exec((await read(path.join(folder, 'src/main/res/values/strings.xml'))) ?? '')?.[1] : said;
  return name && !/[$@{]/.test(name) ? name.trim() || null : null;
}

/** Written so that it can't take for ever, whatever comes after the name: it goes in the file of the app. */
const VERSION_NAME = '\\bversionName(?:\\s*=)?\\s*["\']([^"\'$]+)["\']';

/** { root, module, id, flavors, buildTypes, gradle, version } of the Android side of a folder, or null. */
export async function androidIn(folder, roots = ['android', '.']) {
  for (const root of roots) {
    const base = path.join(folder, root);
    const settings = (await read(path.join(base, 'settings.gradle.kts'))) ?? (await read(path.join(base, 'settings.gradle')));
    // Flutter and React Native always have it in android/app, whatever their settings say.
    if (settings === null && root === '.') continue;
    const listed = modulesIn(settings ?? '');
    const modules = [...APP_MODULES.filter((name) => listed.includes(name)), ...listed.filter((name) => !APP_MODULES.includes(name))];
    for (const module of modules.length ? modules : ['app']) {
      const file = (await read(path.join(base, module, 'build.gradle.kts'))) !== null ? 'build.gradle.kts' : 'build.gradle';
      const text = await read(path.join(base, module, file));
      if (text === null) continue;
      const gradle = code(text);
      if (!saysApp(gradle) && !/\bapplicationId\b/.test(gradle)) continue;
      const id = appIdIn(blockAfter(gradle, /\bdefaultConfig\s*\{/) ?? gradle) ?? /\bnamespace\s*(?:=|\()?\s*["']([\w.]+)["']/.exec(gradle)?.[1] ?? null;
      const types = entries(blockAfter(gradle, /\bbuildTypes\s*\{/) ?? '').map(({ name }) => name).filter((name) => name !== 'debug' && name !== 'all' && name !== 'configureEach');
      const wrapper = await read(path.join(base, 'gradle/wrapper/gradle-wrapper.properties'));
      return {
        root, module, id, label: await androidLabel(path.join(base, module)), flavors: flavorsIn(gradle, id), buildTypes: [...new Set(['release', ...types])],
        gradle: /gradle-(\d+(?:\.\d+)*)/.exec(wrapper ?? '')?.[1] ?? null, java: Number(/jvmToolchain\s*\(\s*(\d+)/.exec(gradle)?.[1]) || null,
        signing: /\bfile\s*\(\s*["']([\w./-]+\.properties)["']\s*\)/.exec(gradle)?.[1] ?? null,
        version: new RegExp(VERSION_NAME).test(gradle) ? { file: path.normalize(path.join(root, module, file)), pattern: VERSION_NAME } : null,
      };
    }
  }
  return null;
}

// ── iOS ──────────────────────────────────────────────────────────────────────

/** The names of the apps that a pbxproj builds, for a project that shares no scheme: Xcode makes one per target. */
function appTargets(pbxproj) {
  return [...pbxproj.matchAll(/isa = PBXNativeTarget;([\s\S]*?)\n\t\t\};/g)]
    .filter(([, body]) => /productType = "com\.apple\.product-type\.application";/.test(body))
    .map(([, body]) => /\bname = "?([^";\n]+)"?;/.exec(body)?.[1])
    .filter(Boolean);
}

function configurationsIn(pbxproj) {
  const section = /\/\* Begin XCBuildConfiguration section \*\/([\s\S]*?)\/\* End XCBuildConfiguration section \*\//.exec(pbxproj)?.[1] ?? '';
  return [...new Set([...section.matchAll(/\n\t\t\tname = "?([^";\n]+)"?;/g)].map(([, name]) => name))];
}

/** The shared schemes of a project or a workspace that build an app: not its tests, its libraries or its extensions. */
async function schemesIn(container) {
  const base = path.join(container, 'xcshareddata/xcschemes');
  const out = [];
  for (const file of (await namesIn(base)).filter((name) => name.endsWith('.xcscheme'))) {
    const text = (await read(path.join(base, file))) ?? '';
    const build = /<BuildAction[\s\S]*?<\/BuildAction>/.exec(text)?.[0] ?? text;
    if (/BuildableName = "[^"]+\.app"/.test(build)) out.push(file.slice(0, -'.xcscheme'.length));
  }
  return out.sort();
}

/** The schemes and targets of a project.yml, which XcodeGen turns into the project. */
function fromXcodegen(text) {
  const section = (name) => [...(new RegExp(`^${name}:[^\\n]*\\n((?:[ \\t]+[^\\n]*\\n|\\s*\\n)*)`, 'm').exec(`${text}\n`)?.[1] ?? '').matchAll(/^ {2}(\w[\w .-]*):/gm)].map(([, key]) => key.trim());
  const name = /^name:\s*["']?([^"'\n]+)/m.exec(text)?.[1]?.trim() ?? null;
  const targets = section('targets').filter((target) => new RegExp(`^ {2}${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:[\\s\\S]*?type:\\s*application\\b`, 'm').test(text));
  return { name, schemes: section('schemes').length ? section('schemes') : targets, configurations: section('configs') };
}

/** The Info.plist of the app that is written by hand, if there is one: { file, text }. */
async function infoOf(base, pbxproj) {
  const files = [...pbxproj.matchAll(/INFOPLIST_FILE = "?([^";\n]{1,200})"?;/g)].map(([, file]) => file.replace(/^\$\((?:SRCROOT|PROJECT_DIR)\)\//, '')).filter((file) => !/[$]|\.\.|test/i.test(file));
  const file = files.sort((a, b) => a.length - b.length)[0];
  const text = file ? await read(path.join(base, file)) : null;
  return text ? { file, text: text.slice(0, 100_000) } : null;
}

/** { root, container, schemes, configurations, id, version, pods, generator } of the iOS side of a folder, or null. */
export async function iosIn(folder, roots = ['ios', 'iosApp', 'ios/App', '.']) {
  for (const root of roots) {
    const base = path.join(folder, root);
    const names = await namesIn(base);
    const project = names.find((name) => name.endsWith('.xcodeproj') && name !== 'Pods.xcodeproj') ?? null;
    const workspace = names.find((name) => name.endsWith('.xcworkspace')) ?? null;
    const recipe = names.includes('project.yml') ? await read(path.join(base, 'project.yml')) : null;
    const generator = recipe && /^targets:/m.test(recipe) ? 'xcodegen' : ['Project.swift', 'Workspace.swift'].some((name) => names.includes(name)) ? 'tuist' : null;
    if (!project && !workspace && !generator) continue;
    const pbxproj = project ? ((await read(path.join(base, project, 'project.pbxproj'))) ?? '') : '';
    const generated = generator === 'xcodegen' && !project ? fromXcodegen(recipe) : null;
    // Where the version and the build number are written: in the project, or in the file that makes it.
    const source = generated ? { file: path.normalize(path.join(root, 'project.yml')), text: recipe, is: ':\\s*["\']?' } : { file: path.normalize(path.join(root, project ?? '', 'project.pbxproj')), text: pbxproj, is: ' = "?' };
    const written = (name, value) => (new RegExp(`${name}${source.is}${value}`).test(source.text) ? { file: source.file, pattern: `${name}${source.is}(${value})` } : null);
    const shared = [...(workspace ? await schemesIn(path.join(base, workspace)) : []), ...(project ? await schemesIn(path.join(base, project)) : [])];
    // A Mac app is an Xcode project too, and there is nothing here for it.
    if (/SDKROOT = macosx/.test(pbxproj) && !/IPHONEOS_DEPLOYMENT_TARGET|SDKROOT = (?:iphoneos|auto)/.test(pbxproj)) continue;
    const info = await infoOf(base, pbxproj);
    const inPlist = (key, value) => new RegExp(`<key>${key}</key>\\s*<string>(${value})</string>`).exec(info?.text ?? '')?.[1] ?? null;
    const fromPlist = (key, value) => (inPlist(key, value) ? { file: path.normalize(path.join(root, info.file)), pattern: `<key>${key}</key>\\s*<string>(${value})</string>` } : null);
    const ids = [...pbxproj.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([\w.-]+)"?;/g)].map(([, id]) => id);
    return {
      root, container: workspace ?? project, project, generator,
      schemes: [...new Set(shared.length ? shared : generated?.schemes ?? appTargets(pbxproj))].slice(0, 60),
      configurations: (generated?.configurations ?? configurationsIn(pbxproj)).filter((name) => name !== 'Debug').slice(0, 30),
      // The app's own is the shortest: tests and extensions hang from it.
      id: ids.sort((a, b) => a.length - b.length)[0] ?? null,
      version: written('MARKETING_VERSION', '[\\d.]+') ?? fromPlist('CFBundleShortVersionString', '[\\d.]+'), number: written('CURRENT_PROJECT_VERSION', '\\d+') ?? fromPlist('CFBundleVersion', '\\d+'),
      label: /INFOPLIST_KEY_CFBundleDisplayName(?: = |:\s*)"?([^";$\n]{1,60})"?;?/.exec(source.text)?.[1]?.trim() ?? inPlist('CFBundleDisplayName', '[^<$]{1,60}'),
      team: /DEVELOPMENT_TEAM(?: = |:\s*)["']?([A-Z0-9]{10})\b/.exec(pbxproj || (recipe ?? ''))?.[1] ?? null,
      pods: names.includes('Podfile'), carthage: names.includes('Cartfile'), name: generated?.name ?? project?.replace(/\.xcodeproj$/, '') ?? workspace?.replace(/\.xcworkspace$/, '') ?? null,
    };
  }
  return null;
}
