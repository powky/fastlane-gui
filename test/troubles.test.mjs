// Why something failed, from what the tools really print. The names of the apps are made up, and the rest is as it came
// out of Gradle, Xcode, npm, CocoaPods, fastlane, Google and Apple. A wrong explanation is worse than none: each one has
// something that looks like it here too, and isn't.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ES } from '../shared/es.mjs';
import { setLanguage, t } from '../shared/i18n.mjs';
import { relevantPart, troubleIn } from '../shared/phases.mjs';
import { isAsking, troubleOf, TROUBLES, waysOf } from '../shared/troubles.mjs';

const HOME = '/Users/you';
/** How Gradle ends, whatever happened. */
const gradle = (...lines) => ['> Task :app:compileReleaseKotlin', '', 'FAILURE: Build failed with an exception.', '', ...lines, '', '* Try:', '> Run with --stacktrace option to get the stack trace.', '> Run with --scan to get full insights.', '> Get more help at https://help.gradle.org.', '', 'BUILD FAILED in 3m 24s'].join('\n');
const wrong = (...lines) => gradle('* What went wrong:', ...lines);
/** And fastlane, which goes over what Gradle or Xcode said. */
const inLane = (text) => [...text.split('\n').map((line) => `[14:02:26]: ▸ \u001b[35m${line}\u001b[0m`), '[14:02:27]: \u001b[31mfastlane finished with errors\u001b[0m', '', '\u001b[31m[!] Exit status of command \'./gradlew app:bundleRelease\' was 1 instead of 0.\u001b[0m'].join('\n');

/** id → [[what it printed, what has to be said, more]…], and what looks like it and has to stay unknown. */
const CASES = {
  disk: {
    is: [
      [wrong("Execution failed for task ':app:mergeReleaseNativeLibs'.", '> A failure occurred while executing com.android.build.gradle.internal.tasks.MergeNativeLibsTask$MergeNativeLibsTaskWorkAction', '   > No space left on device'), /ran out of space/],
      ['npm error code ENOSPC\nnpm error syscall write\nnpm error errno ENOSPC\nnpm error nospc Invalid response body while trying to fetch https://registry.npmjs.org/typescript-eslint: ENOSPC: no space left on device, write\nnpm error nospc There appears to be insufficient space on your system to finish.', /ran out of space/],
      ["❌  error: unable to open output file '/Users/you/Library/Developer/Xcode/DerivedData/Trail/App.pcm': 'No space left on device'", /ran out of space/],
    ],
    not: ['warning: only 12.1GB left on the device\n[!] The app takes more space than the last one', "Error: ENOSPC: System limit for number of file watchers reached, watch '/home/you/dev/trail/src'"],
  },
  'apple-agreement': {
    is: [
      ['[!] The request could not be completed because:\n\tA required agreement is missing or has expired. - This request requires an in-effect agreement that has not been signed or has expired.', /new agreement/],
      // Apple refuses everything, and what comes after it isn't the reason.
      [`error: Unable to process request - PLA Update available: You currently don't have access to this membership resource. To resolve this issue, agree to the latest Program License Agreement in your developer account.\nerror: No profiles for 'com.example.trail' were found: Xcode couldn't find any iOS App Store provisioning profiles matching 'com.example.trail'.\nerror: No signing certificate "iOS Distribution" found: No "iOS Distribution" signing certificate matching team ID "AB12CD34EF" with a private key was found.`, /new agreement/],
    ],
    not: 'error: the agreement of the user could not be loaded from the server',
  },
  'xcode-license': {
    is: [["You have not agreed to the Xcode license agreements. Please run 'sudo xcodebuild -license' from within a Terminal window to review and agree to the Xcode and Apple SDKs license.", /license of Xcode/]],
    not: 'error: LICENSE not found in the package',
  },
  'xcode-missing': {
    is: [["xcode-select: error: tool 'xcodebuild' requires Xcode, but active developer directory '/Library/Developer/CommandLineTools' is a command line tools instance", /whole Xcode/]],
    not: 'xcode-select: note: install requested for command line developer tools',
  },
  'ios-platform': {
    is: [
      ['xcodebuild: error: Unable to find a destination matching the provided destination specifier:\n\t\t{ generic:1, platform:iOS }\n\n\tIneligible destinations for the "Trail" scheme:\n\t\t{ platform:iOS, id:dvtdevice-DVTiPhonePlaceholder-iphoneos:placeholder, name:Any iOS Device, error:iOS 26.1 is not installed. Please download and install the platform from Xcode > Settings > Components. }', /platform of iOS/],
      ['xcodebuild: error: Failed to build project Trail with scheme Trail.: iOS 26.0 must be installed to archive the scheme', /platform of iOS/],
    ],
    not: 'xcodebuild: error: Unable to find a destination matching the provided destination specifier:\n\t\t{ platform:iOS Simulator, name:iPhone 9 }',
  },
  java: {
    is: [
      [gradle('* Where:', `Settings file '${HOME}/dev/trail/android/settings.gradle'`, '', '* What went wrong:', `Could not compile settings file '${HOME}/dev/trail/android/settings.gradle'.`, '> startup failed:', '  General error during semantic analysis: Unsupported class file major version 69', '  ', '  java.lang.IllegalArgumentException: Unsupported class file major version 69'), /doesn't work with Java 25$/],
      [wrong("An exception occurred applying plugin request [id: 'com.android.application', version: '8.13.2']", "> Failed to apply plugin 'com.android.internal.application'.", '   > Android Gradle plugin requires Java 17 to run. You are currently using Java 11.'), /needs Java 17 or newer/],
      [wrong('Gradle requires JVM 17 or later to run. Your build is currently configured to use JVM 8.'), /needs Java 17 or newer/],
      [wrong("Execution failed for task ':app:compileReleaseJavaWithJavac'.", '> error: invalid source release: 21'), /needs Java 21 or newer/],
      [wrong("Execution failed for task ':gradle-plugin:compileKotlin'.", '> Cannot find a Java installation on your machine (Mac OS X 26.1 aarch64) matching: {languageVersion=17, vendor=any vendor, implementation=vendor-specific, nativeImageCapable=false}. Toolchain download repositories have not been configured.'), /asks for Java 17/],
      [wrong("Could not determine the dependencies of task ':app:compileReleaseKotlin'.", '> No matching toolchains found for requested specification: {languageVersion=17, vendor=any, implementation=vendor-specific} for MAC_OS on aarch64.'), /asks for Java 17/, 'brew install openjdk@17'],
      ["ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH.\n\nPlease set the JAVA_HOME variable in your environment to match the\nlocation of your Java installation.", /Java is missing/],
    ],
    not: 'warning: [options] source value 8 is obsolete and will be removed in a future release\nerror: warnings found and -Werror specified',
  },
  'android-licenses': {
    is: [
      [wrong("Could not determine the dependencies of task ':app:compileReleaseJavaWithJavac'.", '> Failed to install the following Android SDK packages as some licences have not been accepted.', '     build-tools;36.0.0 Android SDK Build-Tools 36', '  To build this project, accept the SDK license agreements and install the missing components using the Android Studio SDK Manager.'), /licenses of the Android SDK/],
      ['! Android SDK: A person has to accept the licenses of the Android SDK. Run this in a terminal: fastlane-gui doctor --fix', /licenses of the Android SDK/],
    ],
    not: 'Checking the license for package Android SDK Build-Tools 36 in /Users/you/Library/Android/sdk/licenses\nLicense for package Android SDK Build-Tools 36 accepted.',
  },
  'android-sdk': {
    is: [[wrong("A problem occurred configuring project ':app'.", "> SDK location not found. Define a valid SDK location with an ANDROID_HOME environment variable or by setting the sdk.dir path in your project's local properties file at '/Users/you/dev/trail/android/local.properties'."), /Android SDK is missing/]],
    not: 'error: the SDK of the payments could not be initialized',
  },
  program: {
    is: [
      ['✖ pod is not installed on this Mac. Install it with: fastlane-gui doctor --fix', /^pod isn't installed/],
      ['✖ flutter no está instalado en esta Mac. Instálalo con: fastlane-gui doctor --fix', /^flutter isn't installed/],
    ],
    not: '[!] The app is not installed on the simulator',
  },
  homebrew: { is: [['! Flutter: Install Homebrew first: https://brew.sh', /Homebrew is missing/]], not: 'Error: homebrew/core is shallow clone.' },
  'lock-file': {
    is: [
      ['npm error code EUSAGE\nnpm error\nnpm error `npm ci` can only install packages when your package.json and package-lock.json or npm-shrinkwrap.json are in sync. Please update your lock file with `npm install` before continuing.\nnpm error\nnpm error Missing: @types/node@26.6.12 from lock file', /lock file/, 'npm install'],
      [' ERR_PNPM_OUTDATED_LOCKFILE  Cannot install with "frozen-lockfile" because pnpm-lock.yaml is not up to date with package.json', /lock file/, 'pnpm install'],
      ['error Your lockfile needs to be updated, but yarn was run with `--frozen-lockfile`.\ninfo Visit https://yarnpkg.com/en/docs/cli/install for documentation about this command.', /lock file/, 'yarn install'],
      ['➤ YN0028: │ The lockfile would have been modified by this install, which is explicitly forbidden.\n➤ YN0000: └ Completed\n➤ YN0000: · Failed with errors in 0s 265ms', /lock file/, 'yarn install'],
      ['error: lockfile had changes, but lockfile is frozen\nnote: try re-running without --frozen-lockfile and commit the updated lockfile', /lock file/, 'bun install'],
    ],
    not: 'npm warn old lockfile The package-lock.json file was created with an old version of npm,\nnpm error code 1\nnpm error command failed',
  },
  'package-conflict': {
    is: [['npm error code ERESOLVE\nnpm error ERESOLVE could not resolve\nnpm error\nnpm error While resolving: typescript-eslint@8.72.2\nnpm error Found: typescript@7.0.2', /npm refuses to choose/]],
    not: 'npm warn ERESOLVE overriding peer dependency\nnpm error code 1',
  },
  'pods-behind': {
    is: [["▸ Running script '[CP] Check Pods Manifest.lock'\n\n❌  error: The sandbox is not in sync with the Podfile.lock. Run 'pod install' or update your CocoaPods installation.\n\n** ARCHIVE FAILED **", /iOS libraries that are installed/]],
    not: "▸ Running script '[CP] Check Pods Manifest.lock'\n❌  error: the script ended with 1",
  },
  pods: {
    is: [
      ['[!] CocoaPods could not find compatible versions for pod "JitsiWebRTC":\n  In Podfile:\n    react-native-webrtc (from `../node_modules/react-native-webrtc`) was resolved to 1.106.1, which depends on\n      JitsiWebRTC (~> 106.0.0)\n\nSpecs satisfying the `JitsiWebRTC (~> 106.0.0)` dependency were found, but they required a higher minimum deployment target.', /“JitsiWebRTC”/, null, /newer iOS/],
      ['[!] CocoaPods could not find compatible versions for pod "GTMSessionFetcher/Core":\n  In snapshot (Podfile.lock):\n    GTMSessionFetcher/Core (< 3.0, = 2.3.0, >= 1.1, >= 1.5)\n\n  In Podfile:\n    GTMSessionFetcher/Core (>= 3.1)', /“GTMSessionFetcher\/Core”/, null, /pod update/],
      ['[!] CocoaPods could not find compatible versions for pod "ExampleKit":\n  In Podfile:\n    ExampleKit (= 6.7.1)\n\nNone of your spec sources contain a spec satisfying the dependency: `ExampleKit (= 6.7.1)`.\n\nYou have either:\n * out-of-date source repos which you can update with `pod repo update` or with `pod install --repo-update`.', /“ExampleKit”/, 'pod repo update'],
      ['[!] CocoaPods could not find compatible versions for pod "KakaoSDKCommon":\n  In Podfile:\n    kakao-login (from `../node_modules/kakao-login`) was resolved to 5.4.2, which depends on\n      KakaoSDKCommon (= 2.22.0)\n\n    kakao-share (from `../node_modules/kakao-share`) was resolved to 1.0.12, which depends on\n      KakaoSDKCommon (= 2.11.1)', /“KakaoSDKCommon”/, null, /who asks for which version/],
      ['[!] CocoaPods could not find compatible versions for pod "ExampleKit":\n  In Podfile:\n    ExampleKit (~> 7.0)\n\nThere are only pre-release versions available satisfying the following requirements:\n\n\t\'ExampleKit\', \'~> 7.0\'', /“ExampleKit”/, null, /who asks for which version/],
    ],
    not: '[!] Invalid `Podfile` file: undefined method `foo\' for Pod.\n #  from /Users/you/dev/trail/ios/Podfile:12',
  },
  code: {
    is: [
      [wrong("Execution failed for task ':app:compileReleaseKotlin'.", '> Compilation error. See log for more details').replace('FAILURE', `e: file://${HOME}/dev/trail/app/src/main/java/com/example/Main.kt:62:25 Initializer type mismatch: expected 'Int', actual 'String'.\n\nFAILURE`), /compile: app\/src\/main\/java\/com\/example\/Main\.kt, line 62$/, null, null, "Initializer type mismatch: expected 'Int', actual 'String'."],
      [`e: ${HOME}/dev/trail/app/src/main/java/com/example/Main.kt: (12, 5): Unresolved reference: total`, /Main\.kt, line 12$/, null, null, 'Unresolved reference: total'],
      [`${HOME}/dev/trail/android/app/src/main/java/com/example/MainActivity.java:12: error: cannot find symbol\n    foo();\n    ^`, /android\/app\/src\/main\/java\/com\/example\/MainActivity\.java, line 12$/, null, null, 'cannot find symbol'],
      [`❌  ${HOME}/dev/trail/ios/Trail/Voucher.swift:32:17: cannot find type 'Biller' in scope\n\n    init(model: Biller) {\n                ^\n\n** ARCHIVE FAILED **\n[14:02:27]: Exit status: 65\n\n[!] Error building the application - see the log above`, /ios\/Trail\/Voucher\.swift, line 32$/, null, null, "cannot find type 'Biller' in scope"],
      [`${HOME}/.fastlane-gui/checkouts/trail/ios/Trail/Voucher.swift:32:17: error: cannot find type 'Biller' in scope`, /compile: ios\/Trail\/Voucher\.swift, line 32$/],
      ["lib/views/address/add_address.dart:164:29: Error: Can't find ']' to match '['.\n                  children: [\n                            ^\nTarget kernel_snapshot_program failed: Exception", /lib\/views\/address\/add_address\.dart, line 164$/, null, null, "Can't find ']' to match '['."],
      ["src/budget.test.ts(19,12): error TS2304: Cannot find name 'tierFromFps'.\nsrc/budget.test.ts(20,12): error TS2304: Cannot find name 'tierFromFps'.", /src\/budget\.test\.ts, line 19$/, null, null, "Cannot find name 'tierFromFps'."],
      ["src/App.tsx:23:15 - error TS2304: Cannot find name 'WritableStream'.\n\n23     stream(): WritableStream<AudioData>;\n                 ~~~~~~~~~~~~~~\n\nFound 1 error in src/App.tsx:23", /src\/App\.tsx, line 23$/],
      ['error: SyntaxError: mobile/src/verify.ts: Unexpected token, expected "," (315:7)', /mobile\/src\/verify\.ts, line 315$/, null, null, 'Unexpected token, expected ","'],
      [`ERROR: ${HOME}/dev/trail/android/app/src/main/AndroidManifest.xml:18: AAPT: error: resource mipmap/ic_launcher not found.`, /AndroidManifest\.xml, line 18$/],
      // What isn't theirs is said to be of a library.
      [`❌  ${HOME}/dev/trail/ios/Pods/Kingfisher/Sources/SwiftUI/KFImage.swift:32:11: cannot find type 'Image' in scope`, /^A library that the project uses doesn't compile: Pods\/Kingfisher\/Sources\/SwiftUI\/KFImage\.swift, line 32$/, null, /isn't your code/],
      [`${HOME}/.pub-cache/hosted/pub.dev/payments-0.0.2/lib/methods/card.dart:47:47: Error: Too many positional arguments: 0 allowed, but 6 found.`, /^A library .*\.pub-cache\/hosted\/pub\.dev\/payments-0\.0\.2/],
    ],
    not: [
      `${HOME}/dev/trail/src/App.tsx\n  12:5  error  'total' is assigned a value but never used  no-unused-vars\n\n✖ 1 problem (1 error, 0 warnings)`,
      `w: file://${HOME}/dev/trail/app/src/main/java/com/example/Main.kt:12:5 Variable 'x' is never used\n[!] Something else`,
      `${HOME}/dev/trail/ios/Trail/Voucher.swift:32:17: warning: variable 'x' was never used\nerror: another thing`,
    ],
  },
  module: {
    is: [
      ['error: Unable to resolve module ../../shared/locales/id.json from mobile/src/i18n.ts', /asks for “\.\.\/\.\.\/shared\/locales\/id\.json”/],
      ['error Unable to resolve module `react-native-screens` from `/Users/you/dev/trail/src/tabs.js`: Module `react-native-screens` does not exist in the Haste module map', /asks for “react-native-screens”/],
      ['Unable to resolve "./generated/core" from "src/index.tsx"\n[!] Exit status of command', /asks for “\.\/generated\/core”/],
    ],
    not: "Error: Cannot find module '/Users/you/dev/trail/scripts/release.js'",
  },
  'google-services': {
    is: [
      [wrong("Execution failed for task ':app:processReleaseGoogleServices'.", '> File google-services.json is missing. ', '  The Google Services Plugin cannot function without it. ', '  Searched locations: /Users/you/dev/trail/android/app/src/release/google-services.json'), /^google-services\.json is missing/],
      [wrong("Execution failed for task ':app:processReleaseGoogleServices'.", "> No matching client found for package name 'com.example.trail.staging'"), /knows nothing about com\.example\.trail\.staging$/],
      ["❌  error: Build input file cannot be found: '/Users/you/dev/trail/ios/Trail/GoogleService-Info.plist'. Did you forget to declare this file as an output of a script phase or custom build rule which produces it? (in target 'Trail' from project 'Trail')", /^GoogleService-Info\.plist is missing/],
    ],
    not: "[!] Google Play Services isn't up to date on that device",
  },
  variable: {
    is: [
      ['Fastfile:11:in \'fetch\': [!] key not found: "APP_STORE_CONNECT_KEY_ID" (KeyError)', /variable APP_STORE_CONNECT_KEY_ID is missing/],
      ['[!] Missing required environment variable: SUPPLY_JSON_KEY', /variable SUPPLY_JSON_KEY is missing/],
      ['Error: Environment variable `API_URL` is not set', /variable API_URL is missing/],
      ['❌  error: Auth token is required for this request. Please run `sentry-cli login` and try again!', /variable SENTRY_AUTH_TOKEN is missing/],
    ],
    not: '[!] key not found: "value"',
  },
  'xcode-account': {
    is: [
      [`error: No Accounts: Add a new account in Accounts settings. (in target 'Trail' from project 'Trail')\nerror: No profiles for 'com.example.trail' were found: Xcode couldn't find any iOS App Development provisioning profiles matching 'com.example.trail'. (in target 'Trail' from project 'Trail')\n** ARCHIVE FAILED **`, /account that signs is not open/],
      ['error: exportArchive: No Accounts\n\nerror: exportArchive: No profiles for \'com.example.trail\' were found\n\n** EXPORT FAILED **', /account that signs is not open/],
      ['error: No Account for Team "AB12CD34EF". Add a new account in Accounts settings or verify that your accounts have valid credentials.', /account that signs is not open/],
    ],
    not: 'error: No Accounts were imported from the file of tests',
  },
  'apple-devices': {
    is: [["error: Communication with Apple failed: Your team has no devices from which to generate a provisioning profile. Connect a device to use or manually add device IDs in Certificates, Identifiers & Profiles. https://developer.apple.com/account/ (in target 'Trail' from project 'Trail')\nerror: No profiles for 'com.example.trail' were found: Xcode couldn't find any iOS App Development provisioning profiles matching 'com.example.trail'.", /no registered devices/]],
    not: 'error: There are no devices connected',
  },
  'apple-certificates': {
    is: [['error: Choose a certificate to revoke. Your account has reached the maximum number of certificates. To create a new one, you must choose a certificate to revoke.\nerror: No signing certificate "iOS Development" found: No "iOS Development" signing certificate matching team ID "AB12CD34EF" with a private key was found.', /every certificate that Apple allows/]],
    not: 'error: the certificate of the server has expired',
  },
  'apple-team': {
    is: [['Error (Xcode): Signing for "Runner" requires a development team. Select a development team in the Signing & Capabilities editor.\n/Users/you/dev/roast/ios/Runner.xcodeproj\n\nEncountered error while archiving for device.', /which Apple team/]],
    not: 'error: the team "Runner" has no members',
  },
  keychain: {
    is: [["▸ /usr/bin/codesign --force --sign 4A579B0D5D82 --preserve-metadata=identifier,entitlements 'Frameworks/hermes.framework'\n▸ Frameworks/hermes.framework: errSecInternalComponent\n▸ Command PhaseScriptExecution failed with a nonzero exit code\n** ARCHIVE FAILED **", /keychain/]],
    not: '▸ Command PhaseScriptExecution failed with a nonzero exit code\n** ARCHIVE FAILED **',
  },
  'apple-signing': {
    is: [
      ['error: exportArchive No signing certificate "iOS Distribution" found\n  No "iOS Distribution" signing certificate matching team ID "AB12CD34EF" with a private key was found.\n** EXPORT FAILED **', /no certificate or no profile/],
      ['Error (Xcode): Provisioning profile "Trail App Store" doesn\'t include the aps-environment entitlement. Profile qualification is using entitlement definitions that may be out of date.', /no certificate or no profile/],
      ['error: "Trail" requires a provisioning profile with the Push Notifications feature. Select a provisioning profile in the Signing & Capabilities editor.', /no certificate or no profile/],
    ],
    not: 'error: No profile picture was found for the user of the tests',
  },
  'apple-key': {
    is: [['[!] The request could not be completed because:\n\tAuthentication credentials are missing or invalid. - Provide a properly configured and signed bearer token, and make sure that it has not expired. Learn more about Generating Tokens for API Requests https://developer.apple.com/go/?id=api-generating-tokens', /doesn't take that API key/]],
    not: 'error: the token of the session has expired',
  },
  'apple-app': {
    is: [["[!] Couldn't find app 'com.example.trail' on the account of '' on App Store Connect", /has no app with that bundle ID/]],
    not: "[!] Couldn't find the app of the simulator",
  },
  'other-key': {
    is: [['[14:02:27]: Google Api Error: forbidden: The Android App Bundle was signed with the wrong key. Found: SHA1: 5E:8F:16:06:2E:A3, expected: SHA1: 97:AF:BC:5D:80:9F. - The Android App Bundle was signed with the wrong key.', /signed with another key/]],
    not: '[!] Google Api Error: Invalid request - All uploaded bundles must be signed.',
  },
  'key-password': {
    is: [
      [wrong("Execution failed for task ':app:signReleaseBundle'.", '> A failure occurred while executing com.android.build.gradle.internal.tasks.FinalizeBundleTask$BundleToolRunnable', '   > Failed to read key upload from store "/Users/you/keys/upload.jks": Keystore was tampered with, or password was incorrect'), /doesn't open/],
      [wrong("Execution failed for task ':app:packageRelease'.", '> A failure occurred while executing com.android.build.gradle.tasks.PackageAndroidArtifact$IncrementalSplitterRunnable', '   > com.android.ide.common.signing.KeytoolException: Failed to read key upload from store "/Users/you/keys/upload.p12": keystore password was incorrect'), /doesn't open/],
      [wrong("Execution failed for task ':app:packageRelease'.", '   > com.android.ide.common.signing.KeytoolException: No key with alias \'upload\' found in keystore /Users/you/keys/upload.p12'), /doesn't open/],
    ],
    not: 'error: that password is not correct',
  },
  'number-taken': {
    is: [
      ['[!] Google Api Error: Invalid request - Version code 7 has already been used.', /a build with the number 7$/],
      ['[!] Google Api Error: Invalid request - APK specifies a version code that has already been used.', /or with a higher one$/],
      ["[!] Error uploading ipa file: \n [Application Loader Error Output]: [ContentDelivery.Uploader.600002CD4380] The provided entity includes an attribute with a value that has already been used (-19232) The bundle version must be higher than the previously uploaded version: ‘2’.", /or with a higher one$/],
    ],
    // Apple says it like this of the name of an app too, and there no number helps.
    not: 'The provided entity includes an attribute with a value that has already been used on a different account. - The App Name you entered is already being used.\n[!] It failed',
  },
  'google-first': {
    is: [['[!] Google Api Error: Invalid request - Package not found: com.example.trail.', /doesn't know this app yet/]],
    not: "[!] Package not found: it isn't in the registry",
  },
  'google-draft': { is: [['[!] Google Api Error: Invalid request - Only releases with status draft may be created on draft app.', /still a draft/]], not: '[!] Google Api Error: Invalid request - Release notes are too long.' },
  'google-api': {
    is: [['[!] Google Api Error: accessNotConfigured: Google Play Android Developer API has not been used in project 232570559421 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/androidpublisher.googleapis.com/overview?project=232570559421 then retry.', /API of Google Play is off/]],
    not: '[!] Google Sheets API has not been used in project 1 before or it is disabled.',
  },
  'google-access': { is: [['[!] Google Api Error: Invalid request - The caller does not have permission', /doesn't give that account permission/]], not: 'Error: The caller does not have permission' },
  'old-xcode': {
    is: [['[!] Error uploading ipa file: \n [Application Loader Error Output]: Validation failed (409) SDK version issue. This app was built with the iOS 18.2 SDK. All iOS and iPadOS apps must be built with the iOS 26 SDK or later, included in Xcode 26 or later, in order to be uploaded to App Store Connect or submitted for distribution.', /no longer takes apps built with this version of Xcode/]],
    not: '[!] Error uploading ipa file: Validation failed (409) The app references non-public selectors in Payload/Trail.app/Trail: _isKeyDown',
  },
  'target-api': {
    is: [['[!] Google Api Error: Invalid request - Your app currently targets API level 33 and must target at least API level 35 to ensure it is built on the latest APIs optimized for security and performance.', /API 35 or newer, and this one is for 33$/]],
    not: 'warning: targetSdkVersion 33 is less than the latest one',
  },
  'gradle-memory': {
    is: [
      [wrong('Gradle build daemon has been stopped: since the JVM garbage collector is thrashing'), /ran out of memory/],
      [wrong("Execution failed for task ':app:mergeExtDexRelease'.", '> A failure occurred while executing com.android.build.gradle.internal.tasks.DexMergingTaskDelegate').replace('FAILURE', 'ERROR: D8: java.lang.OutOfMemoryError: Java heap space\n\nFAILURE'), /ran out of memory/],
    ],
    not: ['warning: the memory of the device is low\nerror: another thing', wrong('Gradle build daemon has been stopped: stop command received')],
  },
  'gradle-gone': { is: [[wrong('Gradle build daemon disappeared unexpectedly (it may have been killed or may have crashed)'), /closed in the middle/]], not: wrong('Gradle build daemon has been stopped: stop command received') },
  'gradle-busy': {
    is: [[wrong('Could not create service of type TaskHistoryRepository using TaskExecutionServices.createTaskHistoryRepository().', '> Timeout waiting to lock journal cache (/Users/you/.gradle/caches/journal-1). It is currently in use by another Gradle instance.', '  Owner PID: 10437', '  Our PID: 28659'), /Another Gradle/]],
    not: 'error: the database is locked by another process',
  },
  'store-down': {
    is: [
      ['[!] The request could not be completed because:\n\tServer error got 500', /in the store, and not here/],
      ['[!] Google Api Error: Server error - Internal error encountered.', /in the store, and not here/],
    ],
    not: 'error: the server of the app answered 500',
  },
  network: {
    is: [
      ['npm error code EAI_AGAIN\nnpm error syscall getaddrinfo\nnpm error errno EAI_AGAIN\nnpm error request to https://registry.npmjs.org/react-dom failed, reason: getaddrinfo EAI_AGAIN registry.npmjs.org', /couldn't reach a server/],
      ['npm error code ECONNRESET\nnpm error errno ECONNRESET\nnpm error network Invalid response body while trying to fetch https://registry.npmjs.org/expo: aborted\nnpm error network This is a problem related to network connectivity.', /couldn't reach a server/],
      [wrong("Execution failed for task ':app:checkReleaseAarMetadata'.", "> Could not resolve all files for configuration ':app:releaseRuntimeClasspath'.", '   > Could not resolve com.android.tools:desugar_jdk_libs:2.1.5.', '     Required by:', "         project ':app'", '      > Could not resolve com.android.tools:desugar_jdk_libs:2.1.5.', "         > Could not get resource 'https://dl.google.com/dl/android/maven2/com/android/tools/desugar_jdk_libs/2.1.5/desugar_jdk_libs-2.1.5.pom'.", "            > Could not GET 'https://dl.google.com/dl/android/maven2/com/android/tools/desugar_jdk_libs/2.1.5/desugar_jdk_libs-2.1.5.pom'.", '               > dl.google.com: nodename nor servname provided, or not known'), /couldn't reach a server/],
      ["Running Gradle task 'bundleRelease'...                           47.0s\n[!] Gradle threw an error while downloading artifacts from the network. Retrying to download...\nException in thread \"main\" java.net.UnknownHostException: services.gradle.org", /couldn't reach a server/],
      ['xcodebuild: error: Could not resolve package dependencies:\n  Failed to clone repository https://github.com/example/kit:\n    fatal: unable to access \'https://github.com/example/kit/\': Could not resolve host: github.com', /couldn't reach a server/],
      ["[!] CDN: trunk URL couldn't be downloaded: https://cdn.cocoapods.org/CocoaPods-version.yml Response: Could not resolve hostname", /couldn't reach a server/],
    ],
    // It did get there, and it wasn't let in.
    not: wrong("Could not resolve all files for configuration ':app:releaseRuntimeClasspath'.", "> Could not GET 'https://api.mapbox.com/downloads/v2/releases/maven/com/mapbox/maps/android/11.0.0/android-11.0.0.pom'. Received status code 401 from server: Unauthorized"),
  },
  'gradle-script': {
    is: [[gradle('* Where:', `Build file '${HOME}/dev/trail/android/app/build.gradle' line: 12`, '', '* What went wrong:', "A problem occurred evaluating project ':app'.", "> Could not find method foo() for arguments [1] on project ':app' of type org.gradle.api.Project."), /line 12 of android\/app\/build\.gradle$/, null, null, "Could not find method foo() for arguments [1] on project ':app' of type org.gradle.api.Project."]],
    not: gradle('* Where:', `Build file '${HOME}/dev/trail/android/app/build.gradle'`, '', '* What went wrong:', 'Something else'),
  },
};

const at = { folder: '~/dev/trail' };
/** The way it goes for real: the agent picks some lines of the output, and only from those is it said what happened. */
const said = (output, more = {}) => troubleOf(troubleIn(output), { ...at, ...more });

test('each failure is recognized in what its tool prints, and what looks like it is not', () => {
  assert.deepEqual(Object.keys(CASES).sort(), [...new Set(TROUBLES.map(({ id }) => id))].sort(), 'each one has its cases');
  for (const [id, { is, not }] of Object.entries(CASES)) {
    for (const [output, what, command, todo, detail] of is) {
      for (const [how, text] of [['alone', output], ['in a lane', inLane(output)]]) {
        const found = said(text);
        assert.equal(found?.id, id, `${id}, ${how}: ${troubleIn(text)}`);
        assert.match(found.what, what, `${id}, ${how}`);
        assert.ok(found.todo.length > 20, id);
        if (command) assert.equal(found.ways[0].command, command);
        if (todo) assert.match(found.todo, todo);
        if (detail) assert.equal(found.detail, detail);
      }
    }
    for (const output of [not].flat()) assert.notEqual(said(output)?.id, id, `it is not ${id}: ${output}`);
  }
});

test('what is not known is said to be unknown', () => {
  for (const output of ['', 'Something nobody has seen', wrong("Execution failed for task ':app:uploadNativeSymbolsRelease'.", "> Process 'command 'cli'' finished with non-zero exit value 2"), "error: the argument '--skip-on-conflict' cannot be used multiple times"]) assert.equal(said(output), null, output);
  assert.equal(troubleOf(null), null);
});

test('something that passed by does not explain what came after', () => {
  const cut = 'npm error network read ECONNRESET\n[!] Trying again';
  const rest = Array.from({ length: 300 }, (_, i) => `> Task :library${i}:compileReleaseKotlin`).join('\n');
  // The network came back, and it failed much later for something else.
  assert.equal(said(`${cut}\n${rest}\n${wrong("Execution failed for task ':app:symbols'.", '> It did not like it')}`), null);
  assert.equal(said(`${rest}\n${cut}`).id, 'network');
  // The code that doesn't compile is there however far it is from the end, and is what counts.
  const far = Array.from({ length: 900 }, (_, i) => `▸ Compiling File${i}.swift`).join('\n');
  assert.equal(said(`❌  ${HOME}/dev/trail/ios/Trail/Voucher.swift:32:17: cannot find type 'Biller' in scope\n${far}\nCould not resolve host: example.com\n[!] Error building the application - see the log above`).id, 'code');
  // The tests of an app cut its network on purpose.
  const suite = 'FAIL  src/sync.test.ts\n● saves for later without a network\n  Error: getaddrinfo ENOTFOUND api.example.com';
  assert.equal(said(suite).id, 'network');
  assert.equal(said(suite, { group: 'tests' }), null);
});

test('what our own lanes and programs say is recognized as they say it, in both languages', () => {
  const root = path.join(import.meta.dirname, '..');
  const texts = [...fs.readFileSync(path.join(root, 'recipes/fastlane/Fastfile'), 'utf8').matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, text]) => text.replace(/#\{[^}]*\}/g, 'x'));
  for (const [id, ...starts] of [
    ['google-first', "Google Play doesn't know x yet", 'Google Play todavía no conoce x'],
    ['google-access', "Google Play doesn't let that account into x", 'Google Play no deja entrar a x'],
    ['other-key', 'The file came out signed with another key', 'El archivo salió firmado con otra llave'],
    ['number-taken', 'The bundle came out with code x', 'El bundle salió con el código x', 'The .ipa came out with build x', 'El .ipa salió con el build x'],
    ['apple-app', 'App Store Connect has no app with the bundle ID x', 'App Store Connect no tiene ninguna app con el bundle ID x'],
  ]) {
    for (const start of starts) {
      const text = texts.find((one) => one.startsWith(start));
      assert.ok(text, `the lanes no longer say «${start}»`);
      assert.equal(said(`[!] ${text}`)?.id, id, text);
    }
  }
  for (const [id, text] of [['homebrew', 'Install Homebrew first: https://brew.sh'], ['android-licenses', 'A person has to accept the licenses of the Android SDK. Run this in a terminal: fastlane-gui doctor --fix'], ['program', '{0} is not installed on this Mac. Install it with: fastlane-gui doctor --fix']]) {
    for (const one of [text, ES[text]]) assert.equal(said(`✖ ${one.replace('{0}', 'pod')}`)?.id, id, one);
  }
});

test('each sentence has its Spanish, with its data in place', () => {
  setLanguage('es');
  for (const [id, { is }] of Object.entries(CASES)) {
    for (const [output] of is) {
      const { what, todo } = said(output);
      for (const text of [what, todo]) assert.notEqual(t(text), text, `${id}: ${text}`);
    }
  }
  assert.equal(t(said('[!] Google Api Error: Invalid request - Version code 7 has already been used.').what), 'La tienda ya tiene un build con el número 7');
  setLanguage('en');
});

test('what can be done about it goes by what this app and this Mac have', () => {
  const mac = { actions: ['install-java', 'install-cocoapods', 'free-space'].map((id) => ({ id, label: `Do ${id}` })) };
  const app = { id: 'trail', setup: { google: 'main' }, actions: [{ id: 'check', recipe: 'google-play-status' }, { id: 'apk', recipe: 'android-build' }], addons: [{ id: 'gradle-memory', on: false }] };
  const ways = (output, more = {}) => waysOf(said(output), { app, mac, accounts: [{ type: 'google', id: 'main', email: 'robot@example.com' }], ...more });
  const first = (id) => CASES[id].is[0][0];
  assert.deepEqual(ways(first('java')), [{ label: 'Do install-java', action: 'install-java', mac: true, command: 'fastlane-gui doctor --fix --only java' }]);
  assert.deepEqual(ways(first('program'))[0].command, 'fastlane-gui doctor --fix --only cocoapods', 'by the name that it has here');
  assert.deepEqual(ways(first('disk')), [{ label: 'Do free-space', action: 'free-space', mac: true, command: 'fastlane-gui clean' }]);
  assert.deepEqual(ways(first('gradle-memory')), [{ label: 'Give Gradle more memory', addon: 'gradle-memory', command: 'fastlane-gui addons trail on gradle-memory' }]);
  assert.deepEqual(ways(first('google-access')).map((way) => way.copy ?? way.url ?? way.command), ['robot@example.com', 'https://play.google.com/console/users-and-permissions', 'fastlane-gui run trail check']);
  assert.equal(ways(first('google-first'))[0].command, 'fastlane-gui run trail apk --format aab');
  assert.equal(ways(first('other-key'))[0].page, '#/app/trail/configure');
  // Without any of that, only what is left.
  const bare = { app: { id: 'x', setup: null, actions: [], addons: [{ id: 'gradle-memory', on: true }] }, mac: null, accounts: [] };
  for (const id of ['java', 'disk', 'gradle-memory', 'other-key']) assert.deepEqual(ways(first(id), bare), [], id);
  assert.deepEqual(ways(first('google-access'), bare).map((way) => way.url), ['https://play.google.com/console/users-and-permissions']);
  // Nothing of an output ends up in a command.
  for (const [id, { is }] of Object.entries(CASES)) for (const [output] of is) for (const { command } of said(output).ways) if (command) assert.match(command, /^[\w ./:@-]+$/, id);
});

test('Xcode waiting for somebody at the Mac is told by the last thing that it said', () => {
  for (const line of ['Fetching from https://github.com/example/kit', 'Checking out 2.4.0 of package ‘kit’']) assert.equal(isAsking(line), true, line);
  for (const line of ['', '▸ Compiling Trail', 'Fetching', '[14:02:26]: Fetching from']) assert.equal(isAsking(line), false, line);
});

test('the part that is worth reading goes around what failed, and is never too long', () => {
  const lines = Array.from({ length: 5000 }, (_, i) => (i === 4700 ? "error: the argument '--x' cannot be used" : i % 3 ? `line ${i}` : `> Task :a${i} UP-TO-DATE`));
  const part = relevantPart(lines.join('\n'), "error: the argument '--x' cannot be used");
  assert.match(part, /line 4699\nerror: the argument '--x' cannot be used\nline 4702\n/);
  assert.match(part, /\n…\n[\s\S]*line 4999$/, 'and how it ended');
  assert.doesNotMatch(part, /UP-TO-DATE/);
  assert.ok(part.split('\n').length <= 161);
  assert.ok(relevantPart('x'.repeat(5_000_000)).length <= 16_000);
  assert.ok(relevantPart(Array(4000).fill('y'.repeat(900)).join('\n')).length <= 16_000);
  assert.equal(relevantPart('one\n\u001b[31mtwo\u001b[0m\n\n', 'nowhere'), 'one\ntwo');
});

test('an output made to take for ever does not', () => {
  const started = Date.now();
  for (const line of [`❌  /${'a'.repeat(60_000)}`, `SyntaxError: ${'x.js: '.repeat(20_000)}`, `Provisioning profile ${'a '.repeat(50_000)}`, `Timeout waiting to lock ${'It is currently '.repeat(9000)}`, `npm error ${' '.repeat(80_000)}x`]) said(Array(40).fill(line).join('\n'));
  assert.ok(Date.now() - started < 4000, `${Date.now() - started}ms`);
});
