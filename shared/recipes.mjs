// The ready-made actions: what the panel can do with an app that has no lanes of its own. This is how each one looks
// and what it needs. What it does is in recipes/fastlane/Fastfile, and only the Mac runs it.

/** What each store takes of a text about a version. */
export const NOTES_LIMIT = { android: 500, ios: 4000 };
const NOTES = { id: 'notes', type: 'notes', label: "What's new", help: 'It goes with this version to Google Play.', max: NOTES_LIMIT.android };
const IOS_NOTES = { id: 'notes', type: 'notes', label: "What's new", help: 'Your testers see it in TestFlight. For the App Store, copy it when you send the version to review.', max: NOTES_LIMIT.ios };
const TRACK = { id: 'track', type: 'choice', label: 'Track', options: [{ value: 'internal', label: 'Internal' }, { value: 'alpha', label: 'Closed' }], default: 'internal' };
const FORMAT = {
  id: 'format', type: 'choice', label: 'File', options: [{ value: 'apk', label: 'APK' }, { value: 'aab', label: 'AAB' }, { value: 'both', label: 'APK and AAB' }], default: 'apk',
  help: 'An APK installs straight on a phone. An AAB is what Google Play takes.',
};
const PHONES = {
  id: 'phones', type: 'choice', label: 'Processors', options: [{ value: 'all', label: 'All' }, { value: 'arm64', label: 'arm64 only' }], default: 'all',
  help: 'With arm64 only it builds much faster and weighs less, and it still runs on any phone from recent years.',
};
const METHOD = {
  id: 'method', type: 'choice', label: 'For', options: [{ value: 'ad-hoc', label: 'Registered devices' }, { value: 'development', label: 'Development' }, { value: 'app-store', label: 'The App Store' }], default: 'ad-hoc',
  help: 'Registered devices are the ones in your Apple Developer account.',
};

/** The steps of publishing the page of a store, as recipes/fastlane/Listing announces them. */
const listingPhases = (upload) => [['Getting ready', 'Driving the lane\\b'], ['Looking at the store', '── (Looking|Mirando) '], ['Texts', '── (Texts|Textos)'], ['Screenshots', '── (Screenshots|Capturas)'], ...upload];

/**
 * `asks` are the questions that depend on the project: its flavors, its schemes… They only show up when it has more
 * than one answer. `inside: false` is an action that doesn't touch the project, so it has no branch to choose. `verb` is
 * what its button says, when it isn't «Publish», «Build» or «Run». With `listing` it publishes what was changed in the page
 * of the app in that store, which the panel sets apart when somebody asks for it: see listing.mjs.
 */
export const RECIPES = {
  'google-play': {
    lane: ['android', 'google_play'], platform: 'android', group: 'release', where: 'mac', audience: 'testers', label: 'Google Play testing',
    description: 'Builds the bundle, signs it and publishes it to the testing track you choose.', needs: ['google', 'signing'], bumps: ['android'], phases: 'android-release', files: ['aab'], inputs: [TRACK, NOTES],
    asks: ['flavor', 'buildType', 'profile'],
  },
  testflight: {
    lane: ['ios', 'testflight_beta'], platform: 'ios', group: 'release', where: 'mac', audience: 'testers', label: 'TestFlight',
    description: 'Archives the app, signs it and uploads it to TestFlight.', needs: ['apple'], bumps: ['ios'], phases: 'ios-release', files: ['ipa'], inputs: [IOS_NOTES], asks: ['scheme', 'configuration', 'profile'],
  },
  'android-build': {
    lane: ['android', 'signed_build'], platform: 'android', group: 'build', where: 'mac', audience: null, label: 'Signed Android app',
    description: 'An APK to install by hand, the AAB of Google Play, or both. Signed with your key and without uploading anything.', needs: ['signing'], bumps: [], phases: 'android-build', files: ['apk', 'aab'], inputs: [FORMAT, PHONES],
    asks: ['flavor', 'buildType', 'profile'],
  },
  'ios-build': {
    lane: ['ios', 'signed_build'], platform: 'ios', group: 'build', where: 'mac', audience: null, label: 'Signed iOS app',
    description: 'An IPA signed with your team, without uploading anything.', needs: ['apple'], bumps: [], phases: 'ios-build', files: ['ipa'], inputs: [METHOD], asks: ['scheme', 'configuration', 'profile'],
  },
  'ios-simulator': {
    lane: ['ios', 'simulator_build'], platform: 'ios', group: 'build', where: 'mac', audience: null, label: 'App for the simulator',
    description: 'A .app to drag onto the iOS Simulator. It needs no Apple account.', needs: [], bumps: [], phases: 'ios-simulator', files: ['zip'], inputs: [], asks: ['scheme', 'configuration', 'profile'],
  },
  'google-play-status': {
    lane: ['android', 'google_play_status'], platform: 'android', group: 'checks', where: 'mac-light', audience: null, label: "What's on Google Play",
    description: 'What each track has. It changes nothing, and tells whether the account has access.', needs: ['google'], bumps: [], phases: [], files: [], inputs: [], asks: [], inside: false,
  },
  'google-play-listing': {
    lane: ['android', 'google_play_listing'], platform: 'android', group: 'release', where: 'mac-light', audience: 'everyone', label: 'Google Play listing',
    description: 'What you changed in its page of the store: the texts and the screenshots.', needs: ['google'], bumps: [], phases: listingPhases([['Publishing', '── (Publishing|Publicando)']]), files: [], inputs: [], asks: [], inside: false, listing: true,
  },
  'app-store-listing': {
    lane: ['ios', 'app_store_listing'], platform: 'ios', group: 'release', where: 'mac-light', audience: 'everyone', label: 'App Store listing',
    description: 'What you changed in its page of the store: the texts and the screenshots.', needs: ['apple'], bumps: [], phases: listingPhases([]), files: [], inputs: [], asks: [], inside: false, listing: true,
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
