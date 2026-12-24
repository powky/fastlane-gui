// The ready-made actions: what the panel can do with an app that has no lanes of its own. This is how each one looks
// and what it needs. What it does is in recipes/fastlane/Fastfile, and only the Mac runs it.

/** What each store takes of a text about a version. */
export const NOTES_LIMIT = { android: 500, ios: 4000 };
const NOTES = { id: 'notes', type: 'notes', label: "What's new", help: 'It goes with this version to Google Play.', max: NOTES_LIMIT.android };
const IOS_NOTES = { id: 'notes', type: 'notes', label: "What's new", help: 'Your testers see it in TestFlight. It stays with the version, for when you send it to the App Store.', max: NOTES_LIMIT.ios };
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

const PRODUCTION_FROM = {
  id: 'from', type: 'choice', label: 'Where it is now', default: 'internal', options: [
    { value: 'internal', label: 'Internal testing', help: 'The newest version that the people you invited there can already download.' },
    { value: 'alpha', label: 'Closed testing', help: 'The newest version that everybody in your closed test can already download.' },
    { value: 'beta', label: 'Open testing', help: 'The newest version that anybody can already try from Google Play.' },
  ],
};
/** How many people each part of a release in stages is. */
const PARTS = { 5: '5 of every 100 people who have the app.', 10: '10 of every 100 people who have the app.', 25: '1 of every 4 people who have the app.', 50: 'Half of the people who have the app.' };
const parts = (...all) => all.map((n) => ({ value: String(n), label: `${n}%`, help: PARTS[n] }));
const partOf = (value) => (value === '100' ? 'everyone' : `${value}% of the people who have the app`);
const ROLLOUT = {
  id: 'rollout', type: 'choice', label: 'Who gets it', default: '10', options: [...parts(5, 10, 25, 50), { value: '100', label: 'Everyone', help: 'All of them at once.' }],
  help: 'With a percentage, the rest wait until you give it to more: if something is wrong with it, few people have it.',
};
const ROLLOUT_TO = {
  id: 'to', type: 'choice', label: 'Who gets it', default: '50', help: 'It can only grow: whoever already has it keeps it, and the rest wait.',
  options: [
    ...parts(10, 25, 50), { value: '100', label: 'Everyone', help: 'It ends here: all the people who have the app get it.' },
    { value: 'halt', label: 'Stop it', help: 'Whoever has it keeps it, nobody else gets it, and you can go on with it another day.' },
  ],
};
/** The inputs that say how many people get a version. Their answers go in a row, and a button never settles them. */
export const HOW_MANY = ['rollout', 'to'];
const EVERYONE = 'Release it to everyone';
const COMES_OUT = {
  id: 'release', type: 'choice', label: 'When it comes out', default: 'auto', options: [
    { value: 'auto', label: 'When Apple approves it', help: 'By itself and for everyone, as soon as they do.' },
    { value: 'manual', label: 'When you say', help: 'Once it is approved it waits for you, and you release it with “App Store release”.' },
    { value: 'phased', label: 'Little by little', help: 'Once it is approved, phones update by themselves over 7 days: 1% of them on the first, then 2, 5, 10, 20, 50 and 100%. Whoever looks for it in the App Store has it from the first day.' },
  ],
};
const REVIEW_NOTES = {
  id: 'notes', type: 'notes', label: "What's new", max: NOTES_LIMIT.ios,
  help: 'People read it in the App Store, in every language of your listing. Only the first version of an app goes without it. It is the one of the version in your folder: check that TestFlight has the same.',
};
const WHAT = {
  id: 'what', type: 'choice', label: 'What to do', default: 'release', options: [
    { value: 'release', label: 'Release it', help: 'The version that Apple approved and that waits for you goes out: for everyone or little by little, as you chose when you sent it.' },
    { value: 'pause', label: 'Pause it', help: 'For one that comes out little by little: no other phone updates to it, for up to 30 days in all. Whoever looks for it in the App Store still gets it.' },
    { value: 'resume', label: 'Resume it', help: 'It goes on from the day when it was paused.' },
    { value: 'everyone', label: EVERYONE, help: 'The rest of the phones get it now, without waiting for the 7 days.' },
  ],
};
const DEVICE = [
  { id: 'name', type: 'text', label: 'Name', help: 'To tell it apart from the others in your account.', max: 50, required: true },
  { id: 'udid', type: 'text', label: 'UDID', help: 'The number that only that iPhone has. With it connected to your Mac, open Finder and press on the line under its name until it shows up.', max: 60, required: true },
];

const ONLY_YOU = 'Only you. Nothing is uploaded: the file stays here, to download it.';

/** The steps of publishing the page of a store, as recipes/fastlane/Listing announces them. */
const listingPhases = (upload) => [['Getting ready', 'Driving the lane\\b'], ['Looking at the store', '── (Looking|Mirando) '], ['Texts', '── (Texts|Textos)'], ['Screenshots', '── (Screenshots|Capturas)'], ...upload];

/**
 * `asks` are the questions that depend on the project: its flavors, its schemes… They only show up when it has more
 * than one answer. `inside: false` is an action that doesn't touch the project, so it has no branch to choose. `verb` is
 * what its button says, when it isn't «Publish», «Build» or «Run», and `verbs` what an answer makes it say, by its input:
 * who gets it is read where it is pressed. `brake` is the answer that stops something instead of letting it out.
 * `later` is one that makes no sense until testers have a version: an app that is being added doesn't start with it. And
 * the answers to a `fresh` one are of that moment: the next time it doesn't start from them. What goes with one that has
 * `emojis: false` can't have any: the App Store turns them down. With
 * `listing` it publishes what was changed in the page of the app in that store, which the panel sets apart when somebody
 * asks for it: see listing.mjs.
 *
 * The question before running it says what is about to happen in a sentence (going.mjs), and each one finishes it with its
 * answers: `leaves` is the file that comes out, `goes` is where a version goes, and `who` is who gets it and when. One that
 * builds nothing `says` the whole sentence, out of its answers and of what is known of the app.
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
  'google-play-listing': {
    lane: ['android', 'google_play_listing'], platform: 'android', group: 'release', where: 'mac-light', audience: 'everyone', verb: 'Publish the listing', label: 'Google Play listing',
    description: 'What you changed in its page of the store: the texts and the screenshots.', needs: ['google'], bumps: [], phases: listingPhases([['Publishing', '── (Publishing|Publicando)']]), files: [], inputs: [], asks: [], inside: false, listing: true, later: true,
    says: () => 'The changes in its Google Play listing go out for everyone, once Google reviews them: in a few hours, or up to 7 days.',
  },
  'app-store-listing': {
    lane: ['ios', 'app_store_listing'], platform: 'ios', group: 'release', where: 'mac-light', audience: 'everyone', verb: 'Publish the listing', label: 'App Store listing',
    description: 'What you changed in its page of the store: the texts and the screenshots.', needs: ['apple'], bumps: [], phases: listingPhases([]), files: [], inputs: [], asks: [], inside: false, listing: true, later: true,
    says: (_, app) => (app?.listing?.ios?.open === 'always'
      ? 'The new promotional text goes out on the App Store for everyone. It can take a few hours to show up.'
      : "The changes in its App Store listing are saved in the version that isn't out yet. People see them when that version goes out."),
  },
  // The rest of the way, for a version that testers already have. They only talk to the stores: nothing is built.
  'google-play-production': {
    lane: ['android', 'google_play_production'], platform: 'android', group: 'release', where: 'mac-light', audience: 'everyone', verb: 'Release it', label: 'Release to production', fresh: true,
    verbs: { rollout: (part) => (part === '100' ? EVERYONE : `Release it to ${part}%`) },
    description: 'Takes a version from your testers to everyone, or to a part of the people first, without building it again. Google reviews it before it goes out: it usually takes hours, and sometimes days.', needs: ['google'], bumps: [], phases: 'google-production', files: [],
    inputs: [PRODUCTION_FROM, ROLLOUT, { id: 'notes', type: 'text', label: "What's new", help: 'Leave it empty and it goes out with what it already says to your testers.', max: NOTES_LIMIT.android }], asks: [], inside: false, later: true,
    says: ({ from, rollout }) => `The newest version in ${{ internal: 'internal testing', alpha: 'closed testing', beta: 'open testing' }[from]} goes out on Google Play for ${partOf(rollout)}, once Google reviews it: usually in hours, sometimes in days.`,
  },
  'google-play-rollout': {
    lane: ['android', 'google_play_rollout'], platform: 'android', group: 'release', where: 'mac-light', audience: 'everyone', verb: 'Change', label: 'Staged release on Google Play', brake: { to: 'halt' },
    verbs: { to: (part, { stopped }) => (part === 'halt' ? 'Stop it' : part === '100' ? EVERYONE : stopped ? `Resume it at ${part}%` : `Raise it to ${part}%`) },
    description: 'Changes how many people get the version that is going out little by little: more of them, everyone, or nobody else.', needs: ['google'], bumps: [], phases: 'google-rollout', files: [], inputs: [ROLLOUT_TO], asks: [], inside: false, later: true, fresh: true,
    says: ({ to }) => (to === 'halt' ? 'The version that is going out little by little on Google Play stops: nobody else gets it.' : `The version that is going out little by little on Google Play is now for ${partOf(to)}.`),
  },
  'app-store-review': {
    lane: ['ios', 'app_store_review'], platform: 'ios', group: 'release', where: 'mac-light', audience: 'everyone', verb: 'Send to review', label: 'Send to review',
    description: 'Sends the newest build of TestFlight to Apple, which looks at every version before it goes to the App Store. It usually takes less than a day.', needs: ['apple'], bumps: [], phases: 'app-store-review', files: [], inputs: [COMES_OUT, REVIEW_NOTES],
    asks: [], inside: false, later: true, emojis: false,
    says: ({ release }) => ({
      auto: 'The newest build of TestFlight goes to Apple to be reviewed, usually in less than a day. When they approve it, everyone gets it without you doing anything else.',
      manual: 'The newest build of TestFlight goes to Apple to be reviewed, usually in less than a day. When they approve it, it waits for you to release it.',
      phased: 'The newest build of TestFlight goes to Apple to be reviewed, usually in less than a day. When they approve it, it goes out little by little, over 7 days.',
    })[release],
  },
  'app-store-release': {
    lane: ['ios', 'app_store_release'], platform: 'ios', group: 'release', where: 'mac-light', audience: 'everyone', verb: 'Do it', label: 'App Store release', brake: { what: 'pause' },
    verbs: { what: (what) => WHAT.options.find(({ value }) => value === what)?.label },
    description: 'Releases a version that Apple approved and that waits for you. With one that already comes out little by little, it pauses it, resumes it, or gives it to everyone.', needs: ['apple'], bumps: [], phases: 'app-store-release', files: [], inputs: [WHAT],
    asks: [], inside: false, later: true, fresh: true,
    says: ({ what }) => ({
      release: 'The version that Apple approved goes out on the App Store.',
      pause: 'The version that is going out little by little on the App Store is paused: no other phone updates to it.',
      resume: 'The version that was paused on the App Store goes on, from the day when it was paused.',
      everyone: 'The version that is going out little by little on the App Store goes to the rest of the phones now.',
    })[what],
  },
  'apple-device': {
    lane: ['ios', 'apple_device'], platform: 'ios', group: 'build', where: 'mac-light', audience: null, verb: 'Register', label: 'Register an iPhone',
    description: 'Adds an iPhone or an iPad to your Apple Developer account, so that an app signed for registered devices can be installed on it. Apple allows 100 of each a year.', needs: ['apple'], bumps: [], phases: 'apple-device', files: [], inputs: DEVICE,
    asks: [], inside: false, later: true,
  },
};

/**
 * What the button of an action says with these answers: «Release it to 10%», «Stop it». Null when it has no words of its
 * own. What goes out little by little and is `stopped` doesn't go up from where it is: it goes on.
 */
export function verbWith({ recipe }, values = {}, { stopped = false } = {}) {
  const { verb = null, verbs = {} } = RECIPES[recipe] ?? {};
  return Object.entries(verbs).map(([input, say]) => values[input] && say(values[input], { stopped })).find(Boolean) ?? verb;
}
/** Whether with these answers it stops something: nobody else gets it. */
export const isBrake = ({ recipe }, values = {}) => Object.entries(RECIPES[recipe]?.brake ?? {}).some(([input, value]) => values[input] === value);

/** What a recipe needs, by name. How to get each one is in steps.mjs. */
export const NEEDS = {
  google: { label: 'Google Play' },
  signing: { label: 'Android signing' },
  apple: { label: 'App Store Connect' },
};

export const KINDS = { expo: 'Expo', 'react-native': 'React Native', flutter: 'Flutter', capacitor: 'Capacitor', multiplatform: 'Kotlin Multiplatform', android: 'Android', xcode: 'iOS', native: 'Android and iOS' };

/** The recipes for a project, by the platforms it has: ['android', 'ios']. */
export const recipesFor = (platforms) => Object.entries(RECIPES).filter(([, recipe]) => platforms.includes(recipe.platform)).map(([id]) => id);
