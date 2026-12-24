// The way to each store, step by step, for somebody who never did it: what to open, what to press there, and why. And what
// is missing when an account doesn't get in, by the word that agent/check.mjs gives. The page and the command share it.
//
// The names between quotes are the ones that Google and Apple write in their own help. Look there before changing one:
//   https://developers.google.com/android-publisher/getting_started
//   https://support.google.com/googleplay/android-developer/answer/9844686   users and permissions
//   https://support.google.com/googleplay/android-developer/answer/9859348   preparing a release
//   https://cloud.google.com/iam/docs/keys-create-delete
//   https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api

const CLOUD = 'https://console.cloud.google.com';
const PLAY = 'https://play.google.com/console';
const CONNECT = 'https://appstoreconnect.apple.com';
const APPLE = 'https://developer.apple.com/account';

const LINKS = {
  api: { label: 'Open it in Google Cloud', url: `${CLOUD}/apis/library/androidpublisher.googleapis.com` },
  serviceAccounts: { label: 'Open the service accounts', url: `${CLOUD}/iam-admin/serviceaccounts` },
  play: { label: 'Open Play Console', url: PLAY },
  users: { label: 'Open “Users and permissions”', url: `${PLAY}/users-and-permissions` },
  lostKey: { label: 'How to ask for it', url: 'https://support.google.com/googleplay/android-developer/answer/9842756' },
  keys: { label: 'Open App Store Connect', url: `${CONNECT}/access/integrations/api` },
  apps: { label: 'Open “Apps” in App Store Connect', url: `${CONNECT}/apps` },
  connect: { label: 'Open App Store Connect', url: CONNECT },
  team: { label: 'Open your developer account', url: APPLE },
  identifiers: { label: 'Open “Identifiers”', url: `${APPLE}/resources/identifiers/list` },
};

/** Its account, which is made once and works for every app. The last step is where the panel is told about it. */
export const ACCOUNT_STEPS = {
  google: [
    {
      title: 'Turn on the API of Google Play',
      text: 'It is what lets a program publish for you. Google asks in which project of Google Cloud: choose one of yours, or create one if you have none. Then press “Enable”.',
      link: LINKS.api,
    },
    {
      title: 'Create a service account',
      text: 'It is an account for a program, so the panel never needs yours. In that same project, press “Create service account”, give it a name that you recognize, like fastlane, and press “Done”. Leave the roles empty: what it can do is decided in Play Console.',
      link: LINKS.serviceAccounts,
    },
    {
      title: 'Download its key',
      text: 'Press the email of that account. In the “Keys” tab, choose “Add key”, “Create new key”, “JSON” and “Create”. The file comes down only once: take it out of Downloads to a folder where it stays, like ~/keys, and never to one with code.',
      note: "If it says that keys can't be created, that project is of an organization that doesn't allow it. Ask whoever runs it, or use a project outside of it.",
      link: LINKS.serviceAccounts,
    },
    { title: 'Tell the panel where it is', text: 'Only where the file is gets saved. What it has inside never leaves your Mac.' },
  ],
  apple: [
    {
      title: 'Create a key for the panel',
      text: 'It opens in “Users and Access”, “Integrations”, “App Store Connect API”. In “Team Keys”, press “Generate API Key”, or the + if there is one already. Give it a name that you recognize, choose “App Manager” in “Access”, and press “Generate”.',
      note: 'If it says “Request Access”, whoever owns the account has to ask for it there first. All of this takes the Apple Developer Program, which costs 99 dollars a year.',
      link: LINKS.keys,
    },
    {
      title: 'Download it',
      text: 'Press “Download API Key”, next to the new one. Apple lets you do it only once: take it out of Downloads to a folder where it stays, like ~/keys, and keep a copy in your password manager.',
      link: LINKS.keys,
    },
    {
      title: 'Tell the panel where it is',
      text: 'The Issuer ID is at the top of that same page, with “Copy” next to it. The Team ID is in “Membership details”, in your developer account.',
      note: 'What signs the app is your Apple account, and it has to be open in Xcode → Settings → Accounts.',
      link: LINKS.team,
    },
  ],
};

/** The first version of an app that isn't on Google Play yet. `does` is what the panel puts in that step. */
export const FIRST_STEPS = [
  { title: 'Build its AAB here', text: 'It is the file that Google Play takes, signed with your key.', does: 'aab' },
  {
    title: 'Create the app in Play Console',
    text: 'Press “Create app” and answer what it asks: its name, its language, whether it is an app or a game, and whether it is free. Its package name has to be the one of your project.',
    note: 'If it is your first time there, Google asks you for a developer account, which costs 25 dollars once.',
    link: LINKS.play, does: 'package',
  },
  {
    title: 'Upload it to internal testing',
    text: "In the app, open “Test and release”, “Testing”, “Internal testing”, and press “Create new release”. Drop the AAB there, press “Next”, and confirm it on the last page. Saved as a draft it doesn't count.",
    link: LINKS.play, does: 'drop',
  },
  {
    title: 'Choose your testers',
    text: 'In that same page, open the “Testers” tab, create a list with their emails, and send them the link that you copy from there. They open it on their phone and install the app. The first time, that link can take a few hours to work.',
    link: LINKS.play,
  },
];

/** Who gets each version of TestFlight, which is said once for each app. */
export const TESTFLIGHT_TESTERS = {
  title: 'Choose your testers in TestFlight',
  text: 'In the app, open the “TestFlight” tab, press the + next to “Internal Testing” and create a group. With “Enable automatic distribution” each version gets to them on its own. They have to be users of your App Store Connect.',
  link: LINKS.apps,
};

/** Where the key that always signed an app can be, for who doesn't have a key.properties. `only` is a kind of project. */
export const OLD_KEYS = [
  {
    title: 'I only have the .jks or the .keystore',
    text: 'Write these four lines in a file called key.properties, next to your key, and choose it here. The passwords are the ones of when the key was made.',
    lines: ['storeFile=/Users/you/keys/my-app.jks', 'storePassword=', 'keyAlias=upload', 'keyPassword='],
  },
  {
    title: 'EAS built it', only: 'expo',
    text: 'Then your key is in your Expo account. In the folder of the app run this, choose “credentials.json” and then “Download credentials from EAS to credentials.json”. It leaves your key, and in credentials.json the values for the four lines of a key.properties.',
    lines: ['eas credentials -p android'],
  },
  { title: 'I lost it', text: 'Google can change your upload key for a new one, if it is Google who signs what people install. It is asked for in Play Console, and until then nothing can go out.', link: LINKS.lostKey },
];

/**
 * What the next step is for an account that doesn't get in, by what the check said. `app` is its identifier in the store.
 * When it is more than one thing, `steps` has them in order in the place of `text`, and what it `does` goes with the first.
 */
const WHY = {
  google: {
    key: () => ({ title: "Google doesn't take that key", text: 'It was deleted in Google Cloud, or its account was. Download another one there, and add it here as another account.', link: LINKS.serviceAccounts }),
    api: (app, { project }) => ({
      title: 'The API of Google Play is off in the project of that account', text: 'Open it, press “Enable”, and check it again after a few minutes.',
      link: { ...LINKS.api, url: `${LINKS.api.url}${/^\d+$/.test(project ?? '') ? `?project=${project}` : ''}` },
    }),
    invite: (app) => ({
      title: `Google Play doesn't let it into ${app}`,
      steps: [
        'Press “Invite new users” and paste the email of that account. If it is in the list already, open it.',
        'In “App permissions”, add only this app and mark “Release apps to testing tracks”.',
        'At the end, press “Invite user”.',
      ],
      note: 'If you just did, Google can take a while to count it: up to 48h.', link: LINKS.users, does: 'email',
    }),
    first: (app) => ({ title: `Google Play doesn't know ${app} yet`, text: 'Its first version goes up by hand, in Play Console. From the second one on, it goes out from here.', note: 'If it is there already, it is under another package name: look at it in Play Console.', link: LINKS.play, does: 'first' }),
    draft: (app) => ({ title: `${app} is in Play Console, but none of its versions went out`, text: 'Finish the first one there, up to its last page. Until then Google only takes drafts from the panel.', link: LINKS.play, does: 'first' }),
    busy: () => ({ title: 'Something of this app is being published', text: 'Check it when it ends.' }),
  },
  apple: {
    key: () => ({ title: "Apple doesn't take that key", text: "The file, the Key ID and the Issuer ID have to be of the same key, and the key can't be revoked. Look at them there, and add it here as another account.", link: LINKS.keys }),
    agreement: () => ({ title: 'There is an agreement to accept', text: 'Whoever owns the account has to do it, in “Business” of App Store Connect or in their developer account.', link: LINKS.connect }),
    role: () => ({ title: "That key isn't allowed to do this", text: "Its role has to be “App Manager” or “Admin”. The role of a key can't be changed: create another one there, and add it here as another account.", link: LINKS.keys }),
    first: (app) => ({
      title: `App Store Connect doesn't have ${app} yet`,
      text: 'In “Apps”, press the + and “New App”. Choose iOS, its name, its language and the bundle ID of your project. The SKU is a text of yours, that nobody else sees.',
      note: "If its bundle ID isn't there to choose, register it first in “Identifiers”, in your developer account.", link: LINKS.apps, more: LINKS.identifiers, does: 'bundle',
    }),
  },
  signing: {
    fields: (app, { missing = [] }) => ({ title: `That key.properties has no ${missing.join(', ')}`, text: "It needs storeFile, storePassword and keyAlias, each one in its line. And keyPassword, when it isn't the same as storePassword." }),
    store: () => ({ title: "The key that it names isn't there", text: 'Its storeFile has to say where the .jks, the .keystore or the .p12 is, with the whole path.' }),
  },
};

const STORE = { google: 'Google Play', apple: 'App Store Connect' };

/**
 * What to read when the check of an account ends: { ok, title, text or steps, note, link, more, does, said }. `result` comes
 * from agent/check.mjs, and `said` is what the store answered, when it is the only thing that is known.
 */
export function explain(type, result, app) {
  if (result.ok) return { ok: true, title: type === 'signing' ? 'It has everything, and its key is there' : `${STORE[type]} lets it into ${result.name ?? app}` };
  const known = WHY[type]?.[result.why]?.(app, result);
  if (known) return { ok: false, ...known };
  if (result.why === 'gone') return { ok: false, title: 'Its file is no longer on your Mac', text: 'Put it back in its place, or choose another one.' };
  if (result.why === 'offline') return { ok: false, title: `Couldn't ask ${STORE[type]}`, text: 'Is your Mac connected to the Internet? Check it again in a while.' };
  return { ok: false, title: `${STORE[type]} said no`, text: 'This is what it answers:', said: result.said ?? '' };
}

/**
 * How an Android app gets the key that signs it. Google Play only takes the one that it already knows, so before anything
 * else it has to be known whether the app is there (`onPlay`: true, false, or null while nobody said it).
 */
export const signingWay = ({ path, onPlay }) => (path ? 'chosen' : onPlay == null ? 'ask' : onPlay ? 'same' : 'new');
