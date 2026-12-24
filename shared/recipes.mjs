// The ready-made actions: what the panel can do with an app that has no lanes of its own. This is how each one looks
// and what it needs. What it does is in recipes/fastlane/Fastfile, and only the Mac runs it.

/** What each store takes of a text about a version. */
export const NOTES_LIMIT = { android: 500, ios: 4000 };
const NOTES = { id: 'notes', type: 'notes', label: "What's new", help: 'It goes with this version to Google Play.', max: NOTES_LIMIT.android };
const IOS_NOTES = { id: 'notes', type: 'notes', label: "What's new", help: 'Your testers see it in TestFlight. For the App Store, copy it when you send the version to review.', max: NOTES_LIMIT.ios };
// Each answer says what it means to somebody who never did it: that is what the page shows next to it.
const TRACK = {
  id: 'track', type: 'choice', label: 'Where it goes', default: 'internal', options: [
    { value: 'internal', label: 'Internal testing', help: 'Up to 100 people that you invite. They usually get it in minutes, without waiting for Google to review it.' },
    { value: 'alpha', label: 'Closed testing', help: 'As many people as you invite, by email or with a Google group. Google reviews it first: it can take hours, and some days in a new app.' },
  ],
};
const FORMAT = {
  id: 'format', type: 'choice', label: 'File', default: 'apk', options: [
    { value: 'apk', label: 'APK', help: 'It installs straight on a phone.' }, { value: 'aab', label: 'AAB', help: "It is what Google Play takes. It doesn't install on a phone." }, { value: 'both', label: 'APK and AAB', help: 'One of each.' },
  ],
};
const PHONES = {
  id: 'phones', type: 'choice', label: 'For which phones', default: 'all', options: [
    { value: 'all', label: 'Any phone', help: 'Also the old ones, and emulators. It brings the code of every processor, so it weighs more and takes longer.' },
    { value: 'arm64', label: 'Recent phones (arm64)', help: 'Only the processor of the phones of recent years. It builds much faster and weighs less.' },
  ],
};
const METHOD = {
  id: 'method', type: 'choice', label: 'Who can install it', default: 'ad-hoc', options: [
    { value: 'ad-hoc', label: 'Registered devices', help: 'The iPhones and iPads that you registered in your Apple Developer account.' }, { value: 'development', label: 'Development', help: 'The same devices, to debug it from Xcode.' },
    { value: 'app-store', label: 'The App Store', help: 'Nobody by hand: it is the file that App Store Connect takes.' },
  ],
};

const ONLY_YOU = 'Only you. Nothing is uploaded: the file stays here, to download it.';

/**
 * `asks` are the questions that depend on the project: its flavors, its schemes… They only show up when it has more
 * than one answer. `inside: false` is an action that doesn't touch the project, so it has no branch to choose. `verb` is
 * what its button says, when it isn't «Publish», «Build» or «Run».
 *
 * The question before running it says what is about to happen in a sentence (going.mjs), and each one finishes it with its
 * answers: `leaves` is the file that comes out, `goes` is where a version goes, and `who` is who gets it and when.
 */
export const RECIPES = {
  'google-play': {
    lane: ['android', 'google_play'], platform: 'android', group: 'release', where: 'mac', audience: 'testers', label: 'Google Play testing',
    description: 'Builds the bundle, signs it and publishes it to internal or closed testing.', needs: ['google', 'signing'], bumps: ['android'], phases: 'android-release', files: ['aab'], inputs: [TRACK, NOTES],
    asks: ['flavor', 'buildType', 'profile'],
    goes: ({ track }) => (track === 'alpha' ? 'closed testing on Google Play' : 'internal testing on Google Play'), who: ({ track }) => TRACK.options.find(({ value }) => value === track)?.help,
  },
  testflight: {
    lane: ['ios', 'testflight_beta'], platform: 'ios', group: 'release', where: 'mac', audience: 'testers', label: 'TestFlight',
    description: 'Archives the app, signs it and uploads it to TestFlight.', needs: ['apple'], bumps: ['ios'], phases: 'ios-release', files: ['ipa'], inputs: [IOS_NOTES], asks: ['scheme', 'configuration', 'profile'],
    goes: () => 'TestFlight', who: () => 'Your team in App Store Connect first, once Apple finishes processing it: a few minutes. You send it to the rest from TestFlight.',
  },
  'android-build': {
    lane: ['android', 'signed_build'], platform: 'android', group: 'build', where: 'mac', audience: null, label: 'Signed Android app',
    description: 'An APK to install by hand, the AAB of Google Play, or both. Signed with your key and without uploading anything.', needs: ['signing'], bumps: [], phases: 'android-build', files: ['apk', 'aab'], inputs: [FORMAT, PHONES],
    asks: ['flavor', 'buildType', 'profile'],
    leaves: ({ format, phones }) => (phones === 'arm64'
      ? { apk: 'An APK for recent phones', aab: 'An AAB for Google Play, only for recent phones,', both: 'An APK and an AAB for recent phones' }
      : { apk: 'An APK for any phone', aab: 'An AAB for Google Play', both: 'An APK for any phone and an AAB for Google Play' })[format],
    who: () => ONLY_YOU,
  },
  'ios-build': {
    lane: ['ios', 'signed_build'], platform: 'ios', group: 'build', where: 'mac', audience: null, label: 'Signed iOS app',
    description: 'An IPA signed with your team, without uploading anything.', needs: ['apple'], bumps: [], phases: 'ios-build', files: ['ipa'], inputs: [METHOD], asks: ['scheme', 'configuration', 'profile'],
    leaves: ({ method }) => ({ 'ad-hoc': 'An IPA for your registered devices', development: 'An IPA for development', 'app-store': 'An IPA for the App Store' })[method], who: () => ONLY_YOU,
  },
  'ios-simulator': {
    lane: ['ios', 'simulator_build'], platform: 'ios', group: 'build', where: 'mac', audience: null, label: 'App for the simulator',
    description: 'A .app to drag onto the iOS Simulator. It needs no Apple account.', needs: [], bumps: [], phases: 'ios-simulator', files: ['zip'], inputs: [], asks: ['scheme', 'configuration', 'profile'],
    leaves: () => 'An app for the simulator', who: () => ONLY_YOU,
  },
  'google-play-status': {
    lane: ['android', 'google_play_status'], platform: 'android', group: 'checks', where: 'mac-light', audience: null, label: "What's on Google Play",
    description: 'What there is in production and in each kind of testing. It changes nothing, and tells whether the account has access.', needs: ['google'], bumps: [], phases: [], files: [], inputs: [], asks: [], inside: false,
  },
};

/** What a recipe needs, by name, and how to get it. */
export const NEEDS = {
  google: {
    label: 'Google Play',
    steps: [
      'In Google Cloud, enable the “Google Play Android Developer API” in a project.',
      'Create a service account there (IAM & Admin → Service Accounts) and download a JSON key for it. Keep it on your Mac, outside any repository.',
      "In Play Console → Users and permissions, invite that account's email, only to this app and only with “Release apps to testing tracks”.",
      'The first version of a new app is uploaded by hand in Play Console: until then the API does not know it.',
    ],
    link: { label: 'Open Google Cloud', url: 'https://console.cloud.google.com/iam-admin/serviceaccounts' },
  },
  signing: {
    label: 'Android signing',
    steps: [
      "It's the upload key: Google uses it to check that the bundle is yours. If you already published the app, use the same one.",
      'You point to it with a key.properties, which has storeFile, storePassword, keyAlias and keyPassword.',
      'Keep a copy of the key and of that file in your password manager.',
    ],
  },
  apple: {
    label: 'App Store Connect',
    steps: [
      'In App Store Connect → Users and Access → Integrations, create a team API key with the “App Manager” role.',
      'Download the .p8 file: Apple only lets you do it once. Write down the Key ID and the Issuer ID.',
      'The Team ID is at developer.apple.com → Membership.',
      'The app has to exist in App Store Connect, and Xcode needs to be signed in to your Apple account, which is the one that signs.',
    ],
    link: { label: 'Open App Store Connect', url: 'https://appstoreconnect.apple.com/access/integrations/api' },
  },
};

export const KINDS = { expo: 'Expo', 'react-native': 'React Native', flutter: 'Flutter', capacitor: 'Capacitor', multiplatform: 'Kotlin Multiplatform', android: 'Android', xcode: 'iOS', native: 'Android and iOS' };

/** The recipes for a project, by the platforms it has: ['android', 'ios']. */
export const recipesFor = (platforms) => Object.entries(RECIPES).filter(([, recipe]) => platforms.includes(recipe.platform)).map(([id]) => id);
