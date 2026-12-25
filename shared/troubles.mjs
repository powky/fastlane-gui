// Why a job failed, for the failures that really happen with these tools: how each one is recognized in what they print,
// what happened in plain words, and what solves it. The page and the command say the same.
//
// A wrong explanation is worse than none. So each one looks for the words of its tool, and never for what they could
// mean, and what isn't here is said to be unknown. test/troubles.test.mjs has what each tool prints, and what looks like
// it and isn't.

import { inWords } from './outcome.mjs';

const PLAY = { label: 'Open Play Console', url: 'https://play.google.com/console' };
const CONNECT = { label: 'Open App Store Connect', url: 'https://appstoreconnect.apple.com/apps' };
const DEVELOPER = 'Open Apple Developer';
const XCODE = { label: 'Open Xcode in the App Store', url: 'https://apps.apple.com/app/xcode/id497799835' };

/** What installs the packages of a project, by what each manager says when its lock file is behind. */
const LOCKS = [
  [/can only install packages when your package\.json and package-lock\.json/, 'npm install'],
  [/\bERR_PNPM_OUTDATED_LOCKFILE\b|Cannot install with "frozen-lockfile" because/, 'pnpm install'],
  [/lockfile needs to be updated, but yarn was run with|lockfile would have been \w+ by this install, which is explicitly forbidden/, 'yarn install'],
  [/lockfile had changes, but lockfile is frozen/, 'bun install'],
];

/** How each compiler says which file it is, which line, and what is wrong with it. */
const PLACES = [
  /^e: (?:file:\/\/)?(\/.+?\.kts?):(\d+):\d+:? (.+)$/, // Kotlin
  /^e: (\/.+?\.kts?): \((\d+), \d+\): (.+)$/, // Kotlin, before 1.8
  /^(\/.+?\.java):(\d+): error: (.+)$/,
  /^(?:C\/C\+\+: )?(\/.+?\.(?:swift|m|mm|h|hpp|c|cc|cpp)):(\d+):\d+: (?:fatal )?error: (.+)$/,
  /^(?:❌|\[x\])\s+(\/.+?\.(?:swift|m|mm|h|hpp|c|cc|cpp)):(\d+):\d+: (.+)$/, // the same, once fastlane formats it
  /^(?:ERROR: ?)?(\/.+?\.xml):(\d+):(?:\d+:)? (?:AAPT: )?error: (.+)$/, // the resources of Android
  /^(\S.*?\.dart):(\d+):\d+: Error: (.+)$/,
  /^(\S.*?\.[cm]?[jt]sx?)\((\d+),\d+\): error TS\d+: (.+)$/,
  /^(\S.*?\.[cm]?[jt]sx?):(\d+):\d+ - error TS\d+: (.+)$/,
];
/** Metro says the place at the end: «SyntaxError: src/App.tsx: Unexpected token (12:5)». */
const METRO = /\bSyntaxError: (\S.*?\.[cm]?[jt]sx?): (.+?) \((\d+):\d+\)/;
/** What isn't of the project, but of somebody that it uses. */
const LIBRARY = /(?:^|\/)(?:node_modules|Pods|\.pub-cache|\.gradle|SourcePackages)\//;

/** The path of a file as whoever wrote it knows it: from the folder of the project on, also in the copy of a branch. */
function fileOf(path, folder) {
  let file = path;
  try {
    file = decodeURIComponent(path);
  } catch {
    /* it had a % of its own */
  }
  const library = LIBRARY.exec(file);
  if (library) return file.slice(library.index).replace(/^\//, '');
  const copy = /\/checkouts\/[^/]+\/(.+)$/.exec(file)?.[1];
  if (copy) return copy;
  const top = folder && `/${folder.split('/').filter((part) => part && part !== '~').slice(-2).join('/')}/`;
  const at = top ? file.indexOf(top) : -1;
  if (at >= 0) return file.slice(at + top.length);
  return file.startsWith('/') ? file.split('/').slice(-3).join('/') : file;
}

/** Code that doesn't compile, with its file, its line and what the compiler says of it. */
function codeIn(line) {
  const metro = METRO.exec(line);
  if (metro) return { file: metro[1], line: metro[3], detail: metro[2] };
  for (const place of PLACES) {
    const found = place.exec(line);
    if (found) return { file: found[1], line: found[2], detail: found[3] };
  }
  return null;
}

/** The programs that go by another name in the list of the ones that are installed from here: see agent/tools.mjs. */
const PROGRAMS = { bundle: 'bundler', pod: 'cocoapods' };

/** What CocoaPods can't agree on has several ways out, and the lines after the first one tell which. */
const PODS = [
  [/required a higher minimum deployment target/, { todo: 'It asks for a newer iOS than your app. Raise the lowest one that the app takes, in the Podfile, or in app.json if it is Expo.' }],
  [/None of your spec sources contain a spec|Unable to find a specification/, { todo: 'The list of libraries of your Mac may be an old one. This brings the latest:', ways: [{ command: 'pod repo update' }] }],
  [/^In snapshot \(Podfile\.lock\)/, { todo: 'Podfile.lock keeps an older one. In the folder of the Podfile, run “pod update” with the name of that library.' }],
  [/(?:)/, { todo: 'Its output says who asks for which version. Look for ones that go together, and update them.' }],
];

/**
 * In the order in which they are looked for: what stops everything else goes first, and what may have only passed by,
 * last. `when` is looked for line by line, and `say` gets what it found and all the lines. `also` are the lines that tell
 * one case from another. `passes` is for what goes away on its own: only then does it help to simply run it again. And
 * `except` is the group of actions where it means nothing. `inProject` is what has to be changed in the code of the project.
 */
export const TROUBLES = [
  {
    // Linux says ENOSPC too when it can't watch any more files, and then there is room to spare.
    id: 'disk', when: /No space left on device|\bENOSPC\b(?!: System limit)/, what: 'Your Mac ran out of space',
    todo: 'A build takes several gigabytes. The copies of other branches can go: the panel makes them again when it needs them.', ways: [{ mac: 'free-space', command: 'fastlane-gui clean' }],
  },
  // Without it Apple refuses everything, and then Xcode also says that it finds no profiles and no certificates.
  {
    id: 'apple-agreement', when: /REQUIRED_AGREEMENTS_MISSING_OR_EXPIRED|required agreement is missing or has expired|in-effect agreement that has not been signed|PLA Update available|latest Program License Agreement/i,
    what: 'Apple has a new agreement, and nobody has accepted it in your account', todo: 'The holder of the account has to do it, in App Store Connect or in Apple Developer. Until then, Apple refuses everything.',
    ways: [{ label: 'Open App Store Connect', url: 'https://appstoreconnect.apple.com/business' }, { label: DEVELOPER, url: 'https://developer.apple.com/account' }],
  },
  { id: 'xcode-license', when: /xcodebuild -license\b/, what: 'The license of Xcode is not accepted on your Mac', todo: 'It also changes with some updates. A person has to read it: open Xcode once, or run this in a terminal of your Mac:', ways: [{ command: 'sudo xcodebuild -license' }] },
  {
    id: 'xcode-missing', when: /tool 'xcodebuild' requires Xcode, but active developer directory|Unable to locate Xcode\. Please make sure/, what: 'Building for iOS takes the whole Xcode, and your Mac is using only its command-line tools',
    todo: 'Install it from the App Store and open it once. If it is already there, run this in a terminal of your Mac:', ways: [{ command: 'sudo xcode-select -s /Applications/Xcode.app' }, XCODE],
  },
  {
    id: 'ios-platform', when: /\biOS [\d.]+ is not installed\. (?:Please|To use)|\biOS [\d.]+ must be installed to\b/, what: 'Xcode is missing the platform of iOS, which is downloaded apart after some updates',
    todo: 'Get it in Xcode → Settings → Components, or with this in a terminal of your Mac. It weighs several gigabytes.', ways: [{ command: 'xcodebuild -downloadPlatform iOS' }],
  },

  { id: 'java', when: /Unsupported class file major version (\d+)/, say: ([, version]) => ({ what: `The Gradle of this project doesn't work with Java ${Number(version) - 44}` }), todo: 'It needs an older one. The one that you have stays: each project is built with its own.', ways: [{ install: 'java' }] },
  {
    id: 'java', when: /(?:Cannot find a Java installation|No matching toolchains found).*\blanguageVersion=(\d+)/, say: ([, version]) => ({ what: `This project asks for Java ${version}, and it isn't on your Mac`, ways: [{ command: `brew install openjdk@${version}` }] }),
    todo: 'Install it with this in a terminal of your Mac. The one that you have stays:',
  },
  { id: 'java', when: /(?:Gradle|Gradle plugin|Dependency) requires (?:at least )?(?:Java|JVM)(?: runtime version)? (\d+)|\binvalid source release: ?(\d+)/, say: ([, one, other]) => ({ what: `This project needs Java ${one ?? other} or newer` }), todo: 'The one that you have stays: each project is built with its own.', ways: [{ install: 'java' }] },
  { id: 'java', when: /JAVA_HOME is not set and no 'java' command|Unable to locate a Java Runtime/, what: 'Java is missing on your Mac', todo: 'It is what Gradle runs on, which builds Android.', ways: [{ install: 'java' }] },
  {
    id: 'android-licenses', when: /licen[cs]es have not been accepted|not accepted the license agreements of the following SDK components|as the license is not accepted|accept the licenses of the Android SDK|licencias del SDK de Android las acepta|^Android SDK: its licenses are not accepted/,
    what: 'The licenses of the Android SDK are not accepted on your Mac', todo: 'A person has to read them and accept them, in a terminal of your Mac:', ways: [{ command: 'fastlane-gui doctor --fix' }],
  },
  { id: 'android-sdk', when: /\bSDK location not found\b/, what: 'The Android SDK is missing on your Mac', todo: 'It is what builds Android apps, and it is big: it can take several minutes.', ways: [{ install: 'android-sdk' }] },
  {
    id: 'program', when: /(?:^|\s)([\w.-]+) (?:is not installed on this|no está instalado en esta) /, say: ([, name]) => ({ what: `${name} isn't installed on your Mac`, ways: [{ install: PROGRAMS[name] ?? name }] }),
    todo: 'Once it is there, run this again.',
  },
  { id: 'homebrew', when: /Install Homebrew first|Instala Homebrew primero/, what: 'Homebrew is missing on your Mac, and it is what installs everything else', todo: 'Paste the command of its page in a terminal of your Mac. Then run this again.', ways: [{ label: 'Open its page', url: 'https://brew.sh' }] },

  {
    id: 'lock-file', when: new RegExp(LOCKS.map(([when]) => when.source).join('|')), say: ([text]) => ({ ways: [{ command: LOCKS.find(([when]) => when.test(text))[1] }] }),
    what: "The lock file of the packages doesn't match package.json", todo: 'One of them changed without the other. Run this in the folder of the project, and save the lock file in git:',
  },
  {
    id: 'package-conflict', inProject: true, when: /^npm (?:ERR!|error) (?:code )?ERESOLVE\b/, what: 'Two packages ask for different versions of another one, and npm refuses to choose',
    todo: 'Update them so that they go together. To install them all the same, put legacy-peer-deps=true in the .npmrc of the project.',
  },
  { id: 'pods-behind', when: /The sandbox is not in sync with the Podfile\.lock/, what: 'The iOS libraries that are installed are not the ones that the project asks for', todo: 'Install them again with this, in the folder of the Podfile:', ways: [{ command: 'pod install' }] },
  {
    id: 'pods', inProject: true, when: /CocoaPods could not find compatible versions for pod "([^"]{1,100})"|Unable to find a specification for [`'‘"]([\w./+-]{1,100})/, also: PODS.slice(0, -1).map(([when]) => when),
    say: ([, one, other], lines) => ({ what: `CocoaPods finds no version of “${one ?? other}” that works for this project`, ...PODS.find(([when]) => lines.some((line) => when.test(line)))[1] }),
  },

  {
    id: 'code', inProject: true, find: codeIn,
    say({ file, line, detail }, lines, folder) {
      const name = fileOf(file, folder);
      return LIBRARY.test(file)
        ? { detail, what: `A library that the project uses doesn't compile: ${name}, line ${line}`, todo: "It isn't your code. Look for another version of it, one that goes with the rest of the project." }
        : { detail, what: `The code doesn't compile: ${name}, line ${line}`, todo: 'Fix it in your project and run this again.' };
    },
  },
  {
    id: 'module', inProject: true, when: /Unable to resolve (?:module )?[`'"]?([^\s`'"]{1,160})[`'"]? from\b/, say: ([, name]) => ({ what: `The JavaScript of the app asks for “${name}”, and it isn't there` }),
    todo: 'If it is a package, install it in the project. If it is a file, look at how its name is written: capital letters count.',
  },
  {
    id: 'google-services', when: /File google-services\.json is missing|Build input file cannot be found: '[^']*GoogleService-Info\.plist'/, say: ([text]) => ({ what: `${/plist/.test(text) ? 'GoogleService-Info.plist' : 'google-services.json'} is missing, the file that ties the app to Firebase` }),
    todo: 'Download it from Firebase and put it where the project looks for it. If git ignores it, it has to be in your folder: the other branches take it from there.', ways: [{ label: 'Open Firebase', url: 'https://console.firebase.google.com' }],
  },
  {
    id: 'google-services', when: /No matching client found for package name '([\w.]{1,150})/, say: ([, name]) => ({ what: `google-services.json knows nothing about ${name}` }),
    todo: 'Add that package to the project in Firebase, and download the file again.', ways: [{ label: 'Open Firebase', url: 'https://console.firebase.google.com' }],
  },
  {
    id: 'variable',
    when: /\bkey not found: "([A-Z][A-Z0-9_]+)" \(KeyError\)|[Ee]nvironment variables? [`'"“]?([A-Z][A-Z0-9_]+)[`'"”]?,? (?:is|was) (?:not (?:set|defined|found)|missing|required|undefined|empty)|[Mm]issing (?:required )?(?:env|environment) variables?:? [`'"“]?([A-Z][A-Z0-9_]+)|\b([A-Z][A-Z0-9_]+) (?:env|environment) variable (?:is )?(?:not set|missing|required|not defined)|\bAuth token is required for this request/,
    // The last one is what the program of Sentry says, without naming it.
    say: ([, ...names]) => ({ what: `The variable ${names.find(Boolean) ?? 'SENTRY_AUTH_TOKEN'} is missing` }),
    todo: 'Write it in the .env that the project reads, on your Mac and never in a chat. If it comes from your terminal, run this after writing it there:', ways: [{ command: 'fastlane-gui agent restart' }],
  },

  { id: 'xcode-account', when: /\bNo Accounts?(?:: Add a new account| for Team\b| with App Store Connect Access|$)/, what: 'The Apple account that signs is not open in Xcode', todo: 'On your Mac, open Xcode → Settings → Accounts and sign in with the account of your team. Then run this again.' },
  {
    id: 'apple-devices', when: /has no devices from which to generate a provisioning profile/, what: 'Your Apple team has no registered devices, and Apple asks for one to sign like this',
    todo: 'Connect an iPhone to your Mac with Xcode open, or write its identifier in Apple Developer.', ways: [{ label: DEVELOPER, url: 'https://developer.apple.com/account/resources/devices/list' }],
  },
  { id: 'apple-certificates', when: /reached the maximum number of certificates/i, what: 'Your Apple account already has every certificate that Apple allows', todo: 'Revoke one that nobody uses any more, and run this again.', ways: [{ label: DEVELOPER, url: 'https://developer.apple.com/account/resources/certificates/list' }] },
  { id: 'apple-team', when: /\brequires a development team\. Select a development team/, what: "The project doesn't say which Apple team signs it", todo: 'In Xcode, choose it in “Signing & Capabilities”, for each target of the project.' },
  { id: 'keychain', when: /\berrSecInternalComponent\b|User interaction is not allowed/, what: "The keychain of your Mac didn't let the key be used to sign", todo: 'Sign in on your Mac and run this again. If a window asks whether codesign can use a key, answer it there with “Always Allow”.' },
  {
    id: 'apple-signing', when: /No profiles for .+ were found|No signing certificate ".+" found|\brequires a provisioning profile\b|[Pp]rovisioning profile .+ (?:doesn't (?:include|support|match)|has expired)|Code signing is required for product/,
    what: 'Xcode has no certificate or no profile to sign this app with', todo: 'Open the project in Xcode on your Mac: “Signing & Capabilities” says what is missing in each target. With the account of the team open, Xcode makes it.',
  },
  {
    id: 'apple-key', when: /Authentication credentials are missing or invalid|properly configured and signed bearer token/, what: "App Store Connect doesn't take that API key",
    todo: "It may be revoked, or its Key ID or its Issuer ID are of another one. If it isn't there any more, make a new one and add the account again.", ways: [{ label: 'Open App Store Connect', url: 'https://appstoreconnect.apple.com/access/integrations/api' }, { page: 'settings' }],
  },
  { id: 'apple-app', when: /App Store Connect (?:has no app|no tiene ninguna app) |Couldn't find app '.*' on the account of/, what: 'App Store Connect has no app with that bundle ID yet', todo: 'Create it there, only this once. From then on it goes out from here.', ways: [CONNECT] },

  {
    id: 'other-key', when: /signed with the wrong key|signed with another key, not with yours|firmado con otra llave, no con la tuya/, what: 'It came out signed with another key, and the store only takes the one of always',
    todo: 'If the project has a signingConfig of its own, that one wins: look at its build.gradle. If the key is another one, choose its key.properties in “Configure”.', ways: [{ page: 'configure' }],
  },
  { id: 'key-password', when: /keystore password was incorrect|Keystore was tampered with|No key with alias '.*' found in keystore/, what: "The Android key doesn't open with what its key.properties says", todo: 'Look at storePassword, keyAlias and keyPassword in that file, on your Mac. Never write them in a chat.' },
  {
    id: 'number-taken', inProject: true, when: /[Vv]ersion code (\d+) has already been used|version code that has already been used|bundle version must be higher than the previously uploaded version|Redundant Binary Upload|the project sets its own number|el proyecto le pone su propio número/,
    say: ([, number]) => ({ what: number ? `The store already has a build with the number ${number}` : 'The store already has a build with that number, or with a higher one' }),
    todo: 'Each one that goes up needs a higher number. Raise it in the project: versionCode on Android, and the build number on iOS.',
  },
  { id: 'google-first', when: /Google Play (?:doesn't know|todavía no conoce) |Google Api Error: .*[Pp]ackage not found/, what: "Google Play doesn't know this app yet", todo: 'The first version is uploaded by hand in Play Console. From the second one on, it goes out from here.', ways: [{ recipe: 'android-build', inputs: { format: 'aab' }, label: 'Build the AAB to upload' }, PLAY] },
  { id: 'google-draft', when: /Only releases with status draft may be created on draft app/, what: 'In Play Console the app is still a draft, and so it takes no releases from here', todo: 'Finish what Play Console asks for, and send the first version from there. The next ones go out from here.', ways: [PLAY] },
  {
    id: 'google-api', when: /Google Play Android Developer API has not been used in project \d+ before or it is disabled/, what: 'The API of Google Play is off in the Google Cloud project of that account',
    todo: 'Turn it on there, wait a few minutes and run this again.', ways: [{ label: 'Open Google Cloud', url: 'https://console.cloud.google.com/apis/library/androidpublisher.googleapis.com' }],
  },
  {
    id: 'google-access', when: /Google Play (?:doesn't let that account into|no deja entrar a) |Google Api Error: .*(?:does not have permission|insufficient permissions)/, what: "Google Play doesn't give that account permission for this",
    todo: 'In Play Console → Users and permissions, invite its email to this app with “Release apps to testing tracks”, or with the permission of production if it goes there. Then check it from here.', ways: [{ email: 'google' }, { label: 'Open Play Console', url: 'https://play.google.com/console/users-and-permissions' }, { recipe: 'google-play-status', label: 'Check it' }],
  },
  { id: 'old-xcode', when: /SDK version issue\. This app was built with the /i, what: 'Apple no longer takes apps built with this version of Xcode', todo: 'Update it, open it once and run this again.', ways: [XCODE] },
  {
    id: 'target-api', inProject: true, when: /currently targets API level (\d+) and must target at least API level (\d+)/, say: ([, now, wanted]) => ({ what: `Google Play asks for apps made for Android API ${wanted} or newer, and this one is for ${now}` }),
    todo: 'Raise targetSdkVersion in the project, and try the app before you publish it: some things work another way.',
  },

  {
    id: 'gradle-memory', passes: true, when: /JVM garbage collector is thrashing|\bjava\.lang\.OutOfMemoryError\b|GC overhead limit exceeded|JVM heap space is exhausted/, what: 'Gradle ran out of memory',
    todo: 'The next time it starts from zero, and it usually goes well. If this comes back, give it more.', ways: [{ addon: 'gradle-memory' }],
  },
  // It doesn't say why. Being short of memory is the usual reason, and not the only one.
  {
    id: 'gradle-gone', passes: true, when: /Gradle build daemon disappeared unexpectedly/, what: 'Gradle closed in the middle of the job',
    todo: 'It is usually because there was little memory left. The next time it starts from zero, and it usually goes well. If this comes back, give it more.', ways: [{ addon: 'gradle-memory' }],
  },
  { id: 'gradle-busy', passes: true, when: /Timeout waiting to lock .+ It is currently in use by another/, what: 'Another Gradle was using the same files', todo: 'Let the other one end, or close Android Studio, and run this again.' },
  { id: 'store-down', passes: true, except: 'tests', when: /\bServer error got 5\d\d\b|Google Api Error: .*(?:Internal error encountered|service is currently unavailable)/, what: 'Something failed in the store, and not here', todo: 'Give it a few minutes and run this again.' },
  {
    id: 'network', passes: true, except: 'tests',
    when: /getaddrinfo (?:ENOTFOUND|EAI_AGAIN)|\bUnknownHostException\b|Could(?:n't| not) resolve host|^npm (?:ERR!|error) network\b|Internet connection appears to be offline|specified hostname could not be found|network connection was lost|nodename nor servname provided|Name or service not known|Temporary failure in name resolution|Network is unreachable|Failed to open TCP connection|\bERR_SOCKET_TIMEOUT\b|\b(?:Connect|Read|Connection) timed out\b/i,
    what: "Your Mac couldn't reach a server in the middle of the job", todo: 'Look at its connection and run this again.',
  },
  // Gradle says where it was, whatever went wrong there. It is the last one: any of the others says more.
  {
    id: 'gradle-script', inProject: true, when: /^(?:Build|Settings|Script|Initialization script) file '(.+?)' line: (\d+)$/,
    say([, file, line], lines, folder) {
      const at = lines.findIndex((one) => /What went wrong/.test(one));
      return { what: `Gradle doesn't get past line ${line} of ${fileOf(file, folder)}`, detail: lines.slice(at + 1).find((one) => one.startsWith('> ') && !/^> (?:Run with|Get more)/.test(one))?.slice(2) ?? null };
    },
    todo: 'What it says of that line is below.',
  },
];

/** A line longer than this explains nothing, and looking through it takes its time. */
const LONGEST = 1000;

/** The first of them that is in those lines: { trouble, found, at }. What goes away on its own only where `ended` says. */
function search(lines, ended = () => true, group = null) {
  const short = lines.map((line) => line.slice(0, LONGEST));
  for (const trouble of TROUBLES) {
    // The tests of an app cut its network on purpose, to see what it does.
    if (trouble.except === group && group) continue;
    for (const [at, line] of short.entries()) {
      if (trouble.passes && !ended(at)) continue;
      const found = trouble.find ? trouble.find(line) : trouble.when.exec(line);
      if (found) return { trouble, found, at, short };
    }
  }
  return null;
}

/**
 * What happened, out of the lines that say why something failed, or null when it isn't known: { id, what, todo, detail,
 * ways, passes, inProject }. `what` and `todo` are sentences to translate, and `detail` are the words of the tool. `folder` is the
 * one of the app, to say its files as they are known, and `group` the one of the action.
 */
export function troubleOf(text, { folder = null, group = null } = {}) {
  const result = text && search(String(text).split('\n'), undefined, group);
  if (!result) return null;
  const { trouble: { id, what, todo, ways = [], passes = false, inProject = false, say }, found, short } = result;
  return { id, what, todo, ways, passes, inProject, detail: null, ...say?.(found, short, folder) };
}

const NOTHING = { id: null, todo: null, ways: [], passes: false, inProject: false, detail: null };

/** Of one that goes out without waiting for the yes of a person: there is nobody to look at what goes out instead. */
export const MOVED = 'What goes out changed after it was asked, so nothing was done';

/**
 * Something that never got to start says why in our own words. A program that went away while it was in the queue is
 * called by its name, as shared/lacks.mjs says it, and a key takes to the page where it is chosen.
 */
function notStarted({ error }, app) {
  if (error === MOVED) return { ...NOTHING, what: MOVED, todo: 'Look at how it is now, and ask for it again.', passes: true };
  const [, several, one] = /^Your Mac is missing (.+)$|^([^:“]+): (?:the project asks for |it has to be |are missing from )/.exec(error ?? '') ?? [];
  const absent = (several ?? one ?? '').split(', ').map((label) => app?.tools?.find((tool) => tool.label === label)?.id).filter(Boolean);
  const ways = absent.length ? [{ install: absent.length > 1 ? 'missing' : absent[0] }] : /^“.+” is missing/.test(error ?? '') ? [{ page: 'configure' }] : [];
  return { ...NOTHING, what: error ?? "It didn't start, and it left nothing written", todo: absent.length ? 'Once it is there, run this again.' : null, ways };
}

/**
 * What to say of a job that failed: the same as `troubleOf`, and `known`. When it isn't known, that is what it says, and
 * where it stopped. When `own`, they are the words of its lane, already in the language of whoever looks. `recent` are the
 * last jobs: what this one was missing may have been installed after it.
 */
export function failureOf(run, app = null, recent = []) {
  // When its lane says why it stopped, that is the reason, whatever else passed by in the output.
  const reason = run.summary && `[!] ${run.summary.en ?? inWords(run.summary)}`;
  const known = troubleOf(reason ?? run.error, { folder: app?.folder, group: run.group }) ?? (run.logSize ? null : notStarted(run, app));
  if (reason) {
    const words = inWords(run.summary);
    const [, first = words.replace(/\.$/, ''), rest = null] = /^(.+?)\.\s+(?=[\p{Lu}“«'])(.+)$/u.exec(words) ?? [];
    // They say more than what is known here in general, which has the buttons. Ours name the page of the app where some of
    // them are solved.
    return { ...NOTHING, id: known?.id ?? null, passes: known?.passes ?? false, inProject: known?.inProject ?? false, known: true, own: true, what: first, todo: rest, ways: known?.ways ?? (/in 'Configure'/.test(reason) ? [{ page: 'configure' }] : []) };
  }
  const [missing] = known?.ways.flatMap(({ install }) => install ?? []) ?? [];
  if (missing && recent.some((one) => [`install-${missing}`, 'install-missing'].includes(one.action) && one.status === 'ok' && one.endedAt > run.endedAt)) {
    return { ...known, known: true, what: 'What it was missing is on your Mac now', todo: 'Run this again.', ways: [], passes: true, detail: null };
  }
  if (known) return { ...known, known: true };
  const step = run.phases.find((phase) => phase.state === 'failed')?.label;
  return { ...NOTHING, known: false, what: step ? `It stopped at “${step}”, and I don't know why` : "It failed, and I don't know why" };
}

/** Which of those lines tell what happened, so that whoever shortens an output doesn't leave them out. */
export function tellingLines(lines, ended) {
  const result = search(lines, ended);
  if (!result) return [];
  const { trouble, at, short } = result;
  const more = (trouble.also ?? []).map((when) => short.findIndex((line, i) => i > at && when.test(line))).filter((i) => i >= 0);
  return [at, ...more];
}

/** Whether a line is of something that goes away on its own. */
export const goesAway = (line) => TROUBLES.some(({ passes, when }) => passes && when.test(line.slice(0, LONGEST)));

/**
 * What can be done about it from here, with what this app and this Mac have: [{ label, … }]. Each one has what the page
 * needs to do it (`url`, `page`, `addon`, or `action` with its `inputs`, which is of this Mac when `mac`), and the
 * `command` that does the same. One with only a command is for a terminal of the Mac, and one with `copy` is to be pasted.
 */
export function waysOf(trouble, { app = null, mac = null, accounts = [] } = {}) {
  return trouble.ways.flatMap((way) => {
    if (way.install || way.mac) {
      const action = mac?.actions.find((one) => one.id === (way.mac ?? `install-${way.install}`));
      return action ? [{ label: action.label, action: action.id, mac: true, command: way.command ?? `fastlane-gui doctor --fix${way.install === 'missing' ? '' : ` --only ${way.install}`}` }] : [];
    }
    if (way.recipe) {
      const action = app?.actions.find((one) => one.recipe === way.recipe);
      const inputs = Object.entries(way.inputs ?? {});
      return action ? [{ label: way.label, action: action.id, inputs: way.inputs ?? {}, command: ['fastlane-gui run', app.id, action.id, ...inputs.flatMap(([id, value]) => [`--${id}`, value])].join(' ') }] : [];
    }
    if (way.addon) {
      const addon = app?.addons.find((one) => one.id === way.addon && !one.on);
      return addon ? [{ label: 'Give Gradle more memory', addon: way.addon, command: `fastlane-gui addons ${app.id} on ${way.addon}` }] : [];
    }
    if (way.email) {
      const email = accounts.find((one) => one.type === way.email && one.id === app?.setup?.[way.email])?.email;
      return email ? [{ label: 'Its email', copy: email }] : [];
    }
    if (way.page) return way.page === 'settings' ? [{ label: 'Store accounts', page: '#/settings' }] : app?.setup ? [{ label: 'Configure', page: `#/app/${app.id}/configure` }] : [];
    return [way];
  });
}

/** What Xcode says last when it is waiting for somebody to answer on the screen of the Mac. */
const ASKING = /^(?:Fetching from|Checking out|Updating from) \S/;

/** Whether an output stopped where Xcode asks for the keychain: it says nothing about it, and stays there. */
export const isAsking = (lastLine) => ASKING.test(lastLine);
