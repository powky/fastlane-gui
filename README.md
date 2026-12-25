<p align="center">
  <img src="web/icon.svg" alt="" width="80" height="80">
</p>

<h1 align="center">fastlane-gui</h1>

<p align="center">
  Build, sign and publish all your mobile apps from a browser or your phone.<br>
  Your Mac does the work, and your keys never leave it.
</p>

<p align="center"><b>English</b> · <a href="README.es.md">Español</a></p>

<p align="center">
  <a href="#install-it">Install it</a> ·
  <a href="#any-kind-of-app">Any kind of app</a> ·
  <a href="#whats-new-written-from-your-commits">What's new, from your commits</a> ·
  <a href="#in-your-homelab">Homelab</a> ·
  <a href="#only-with-commands">Only with commands</a> ·
  <a href="#the-secrets-it-needs">The secrets it needs</a> ·
  <a href="#security">Security</a>
</p>

> [!IMPORTANT]
> **For now, fastlane-gui is for macOS.** What builds is your Mac, the only computer that can sign for iOS. The panel can
> also live on a [Linux server](#in-your-homelab) that is always on. Building for Android on a Linux without a Mac already
> works, but it is an experiment.

![The panel with a build going: its steps, how much is left, the apps with their versions and the history of releases](docs/images/home.png)

[fastlane](https://fastlane.tools) does all the work of building, signing and uploading an app, but it lives in the
terminal. fastlane-gui puts a panel on top of it for all your apps: you pick one, press **Publish** and watch it go.

<sub>Every screenshot uses made-up apps, the same ones you can [try](#try-it-without-publishing-anything).</sub>

## Install it

### With your AI

Copy this and paste it to Claude Code, Codex, Cursor or whichever you use on your Mac:

```text
Read https://raw.githubusercontent.com/powky/fastlane-gui/main/AGENTS.md and set up fastlane-gui on this computer with my apps.
```

It installs it, finds what your Mac is missing, adds your apps and makes the first build. [AGENTS.md](AGENTS.md) tells it
every step and how to check it, what it must never do, and how to build and publish for you afterwards. It never needs
your passwords, only the paths of your keys. It doesn't need the page either: [everything is also a
command](#only-with-commands), with its answers in JSON.

### By yourself

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash
```

Then open it. The first thing there is to create [your password](#how-you-get-in):

```bash
fastlane-gui open
```

That's all. It has no dependencies: it only needs [Node](https://nodejs.org) 24 or newer, and offers to install it if
you don't have it. What your apps need to build, like Java, the Android SDK or CocoaPods, [it finds and installs for
you](#it-installs-what-is-missing).

<details>
<summary><b>I'd rather read it before running it</b></summary>

```bash
git clone https://github.com/powky/fastlane-gui.git
cd fastlane-gui
./install.sh
```

`./install.sh --help` says everything it can do. It leaves the program in `~/.local/lib/fastlane-gui`, your
configuration in `~/.fastlane-gui`, and a background service that macOS or systemd keeps running.

</details>

## What it does

- **Publishes with a button** to internal or closed testing on Google Play, and to TestFlight. Before starting it says in
  a sentence which version goes out, from which code and to whom. It starts from what you chose the last time, on any
  device, except how many people get it in production: that is decided each time.
- **Doesn't start what would fail.** When your Mac lacks a program that a build needs, the button installs it instead.
- **Takes it the rest of the way.** The version that your testers tried goes [to
  everyone](#from-your-testers-to-everyone) on Google Play, or to the review of the App Store, without building it again.
  It waits for the yes of a person, who first reads its version, its commit, what is in no commit, and what changed since
  it was asked.
- **Shows where each version is.** What your testers have, what Apple is reviewing and what everybody has, in each store.
  The next step is [a button in its place](#from-your-testers-to-everyone).
- **Writes what's new** in each version [from your commits](#whats-new-written-from-your-commits), with the AI that you
  already use, and you have the last word.
- **Changes its page in each store**: [the texts and the screenshots](#its-page-in-each-store) that people see, in every
  language. Nothing goes there until you publish it.
- **Fills itself in.** Pick the folder of an app: its icon, its identifiers, its version, its branch and its signing come
  from there.
- **Makes signed files without uploading them**: an APK for a phone, an AAB, both, an IPA, or the app for the simulator.
- **Lets you choose what to build**: the flavor and build type on Android, the scheme and configuration on iOS, the
  profile of `eas.json`, and [the branch](#another-branch-without-touching-yours).
- **Respects what you already have.** The lanes of your `Fastfile` and the scripts of your `package.json` become
  buttons.
- **Shows how it is going**, with its steps, an estimate and the output live.
- **Says how it ended**: what went out, who gets it and what comes next. If it failed, what happened in plain words and
  what to do, with a button when there is one. What it doesn't know, it says so, and the AI that you already have can
  explain it.
- **Keeps everything**: the output, the version, the commit and the file of each release, in a SQLite database that is
  backed up every day.
- **Survives cuts.** If the network falls or the panel restarts, the build goes on and everything catches up later.
- **Works without the page.** Everything can be done with commands, by you, by a script or by your AI. If you want, [an
  app can go alone](#letting-your-ai-go-alone), without asking you.
- **Opens [from anywhere](#from-anywhere)**, with Tailscale or with a domain of yours, and with HTTPS that sets itself up.
- **Keeps its door closed.** Nobody gets in without [your password](#how-you-get-in), a passkey or a code of yours, not even
  from your own Mac.
- **Speaks English and Spanish**, on a computer and on a phone.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/app.png" alt="The page of an app: its version, where each version is in the stores, what can be published and what is new in it">
      <p align="center"><b>Each app</b>, with its versions in the stores</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/question.png" alt="The question before publishing: a sentence with the version, where it goes and who gets it, and what is new in it">
      <p align="center"><b>Before it goes out</b>, what, where and to whom</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/notes.png" alt="What is new in a version, written by an AI, with the commits it comes from and the version they count from">
      <p align="center"><b>What's new</b>, since the version people have</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/listing.png" alt="The store listing of an app: its screenshots of Google Play, which are put in order by dragging them">
      <p align="center"><b>Its store listing</b>, texts and screenshots</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/run.png" alt="A finished build: what came out, a code to install the APK on a phone, its steps and its files">
      <p align="center"><b>How it ended</b>, and what comes next</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/failed.png" alt="A build that failed: what happened in plain words, a button that solves it and another one to try again">
      <p align="center"><b>Why it failed</b>, and how to solve it</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/add.png" alt="Adding an app: its name, version, package, branch and flavors, all read from its folder">
      <p align="center"><b>Adding an app</b>: its folder says the rest</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/missing.png" alt="The page of a Flutter app that says that Flutter is missing, with a button to install it">
      <p align="center"><b>What is missing</b>, with a button to install it</p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/phone-home.png" alt="The apps and a build going, on a phone" width="200">
  &nbsp;
  <img src="docs/images/phone-app.png" alt="An app, on a phone" width="200">
  &nbsp;
  <img src="docs/images/phone-question.png" alt="Releasing a version to 10% of the people, on a phone" width="200">
  &nbsp;
  <img src="docs/images/phone-run.png" alt="A finished build, on a phone" width="200">
</p>

## Any kind of app

**Add an app** shows the projects of `~/dev`, or lets you choose another folder. Each one is recognized by its files, and
it doesn't matter whether it has fastlane or not. Everything is read from there: the name, the icon, the bundle ID, the
version, the branch, the flavors and schemes, the signing, and the lanes that it already has. Only what is missing is
asked.

Once it is there, its page is for running things. What it is only changes in its folder, and how it is published, behind
**Configure**.

| Project | It takes care of |
| --- | --- |
| **Expo** | The packages, `expo prebuild` when `android/` and `ios/` aren't in git, and CocoaPods |
| **React Native** | The packages and CocoaPods |
| **Flutter** | Its packages, the Dart that `build_runner` generates, and CocoaPods |
| **Capacitor** | The packages, building the web and `cap sync` |
| **Kotlin or Java** | Gradle, with the Java that your version of Gradle takes |
| **Swift or Objective-C** | CocoaPods, Carthage, Swift packages, and the project if XcodeGen or Tuist make it |
| **Kotlin Multiplatform** | Both sides |
| **Anything else** | You write its command, and your Mac asks you before taking it |

The packages are installed with the manager of the project: npm, pnpm, Yarn or Bun, also in a monorepo. They are only
installed again when the lock file changes.

| It can | Expo | React Native | Flutter | Capacitor | Kotlin | Swift |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| Publish to Google Play testing | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Publish to TestFlight | ✓ | ✓ | ✓ | ✓ | | ✓ |
| Take it from testers to everyone on Google Play | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Send it to the App Store and release it | ✓ | ✓ | ✓ | ✓ | | ✓ |
| Signed APK, AAB or both | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Signed IPA | ✓ | ✓ | ✓ | ✓ | | ✓ |
| App for the simulator | ✓ | ✓ | ✓ | ✓ | | ✓ |

When it publishes, the build number comes from the store: the last one it has, plus one. If your project already numbers
itself, it is respected. Nothing is written in your project except what its own build leaves.

### From your testers to everyone

What your testers already tried doesn't have to be built again. The first tab of an app draws the path of its versions in
each store, and next to each one is what can be done from there: **Release to production**, **Raise it**, **Send to
review**… If the app doesn't have that action yet, pressing the button adds it. `fastlane-gui stores my-app` says the same
in the terminal. Google says which ones it is reviewing and which ones it turned down, but not since when a version is
there, so the panel only knows the dates of what went out from it.

These are the actions behind those buttons. They can also be added from **Configure → Add more actions**, or with
`fastlane-gui edit my-app --add google-play-production,google-play-rollout`:

| Action | What it does |
| --- | --- |
| `google-play-production` | Takes the newest version of a testing track to production: to everyone, or to 5, 10, 25 or 50% first |
| `google-play-rollout` | Gives that version to more people, to everyone, or to nobody else. One that was stopped can go on |
| `app-store-review` | Sends the newest build of TestFlight to Apple. Once approved it comes out by itself, when you say, or little by little in 7 days |
| `app-store-release` | Releases the approved version that waits for you. One that comes out little by little, it pauses it, resumes it or gives it to everyone |
| `apple-device` | Registers an iPhone or an iPad, so that a signed IPA can be installed on it. It offers the ones that your Mac knows |

The first four reach everyone, so they wait for the yes of a person. They look before they change anything, and when a
store asks for something else, like screenshots, they say what it is and where to complete it. Stopping a release never
waits for anything else: what was going to give it to more people, and didn't start yet, is cancelled.

### Another branch, without touching yours

Choose a branch, from your Mac or from the server, and it is built in a copy of its own. Your folder stays as it is,
with whatever you had half done: at most, a build number that went out is written down in it. The copy brings the files
that git ignores and a build needs, like `.env` or `google-services.json`, and keeps its dependencies for the next time.
The branches of the server show up after **Look for new branches**.

### It installs what is missing

```bash
fastlane-gui doctor          # what your apps need, what is there and where
fastlane-gui doctor --fix    # installs what is missing with Homebrew
```

It looks at what each project asks for (its Gradle, its `.nvmrc`, its Podfile, its lock file) and not at a fixed list.
Where it found each thing stays remembered, and every build starts with it: it doesn't matter if your terminal doesn't
know where Java or the Android SDK are. The panel says it too, with a button to install.

### Faster builds, if you want

The panel suggests the ones that fit each app, and you turn them on with a click. They only change how it builds, never
your project.

| Add-on | What it does | For |
| --- | --- | --- |
| **ccache** | Remembers the C++ that was already compiled | Expo, React Native, Flutter, Android |
| **Gradle cache** | Reuses what each step left, and runs steps at the same time | Android |
| **More memory for Gradle** | 4GB instead of 2GB, with 16GB of memory or more | Android |
| **Only phone processors** | Leaves out x86, which almost only emulators use | Expo, React Native |
| **Keep the native folder** | Doesn't run `prebuild` again when nothing native changed | Expo |
| **Xcode compilation cache** | Remembers the Swift, C and Objective-C that was already compiled | iOS, with Xcode 26 or newer |

With a real Expo app on a Mac with an M3 and 16GB, building again after changing only JavaScript went **from 4min 51s to
43s** with ccache, the Gradle cache, more memory and the native folder kept.

## What's new, written from your commits

Each version has its text for the store, in the page of the app and in the question before publishing. Write it yourself,
or press **Collect the changes**: it reads the commits, and the AI that you already have on your Mac writes them up for
people. It takes **Claude Code**, **Codex**, **Gemini CLI** or a command of yours. Without any, you get the list of the
changes. Either way it is a draft that you can edit, and what was there before can be brought back.

**It counts from the version that people have, and not from your last build.** If the store has the 2.0 and your testers
got five builds of the 2.1, what's new in the 2.1 is still everything since the 2.0:

- To know which one people have, it asks Google Play with your account, and the App Store as anybody would.
- To know which commit it was, it looks at what went out from the panel, at your tags, and at the commit that wrote that
  number in the project.
- It always says from which one it counts and why, and you can choose another.

The text belongs to the version, so the next build finds it written. It goes with the build to Google Play and to
TestFlight, and with the version when you send it to the App Store. A lane of yours that reads `options[:notes]` or
`options[:changelog]` [gets it too](docs/reference.md#inputs).

## Its page in each store

The name, the descriptions, the keywords and the screenshots of your app, in every language and for both stores, in one
place: **Store listing**, in the page of the app. The panel brings what each store has, and you change it there, also from
your phone. It counts the characters, says what usually gets a page turned down, and takes each App Store screenshot to
the device of its size.

Nothing reaches the store until you press **Publish the listing** and say yes to the list of what changes, before and
after. Only that is touched, and what somebody changed there in the meantime isn't written over. In the App Store the
texts go with a version: when there is none to edit, it says what can change now, the promotional text, and keeps the rest
for the next one.

```bash
fastlane-gui listing my-app --export ./listing   # in the folders of fastlane, for you or your AI
fastlane-gui listing my-app --import ./listing   # takes what changed in them
fastlane-gui run my-app google-play-listing      # publishes it, once a person says yes
```

## In your homelab

The panel can live on a server that is always on, and the Mac connects to it on its own. If the Mac sleeps, what you ask
for waits up to 12h for it to come back.

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --server you@server --lan
```

```
 your phone ────►  server, always on               your Mac
 your laptop       the panel, its queue and  ◄──── the agent, your code and your keys
                   its database             ssh    gradle · xcodebuild · fastlane
```

It works with systemd or with Docker. **[The homelab guide](docs/homelab.md)** has all of it: Docker, only Linux for
Android, a proxy of your own, what each tunnel leaves there, backups and moving to another server.

## The secrets it needs

**None of them goes in this repository or to the panel.** The files stay on your Mac, and all you say is where they are.
You only need the ones of the store you publish to. For an APK, only the Android key, which it can make for you.

| Secret | What for | Where it comes from | Where it stays |
| --- | --- | --- | --- |
| **JSON key of a service account** | Publishing on Google Play | [Google Cloud](https://console.cloud.google.com/iam-admin/serviceaccounts) | Wherever you want, on your Mac |
| **Upload key** (`.jks` or `.p12`) and its **`key.properties`** | Signing the Android builds | The one you always use, or the panel makes it | In your project, or in `~/.fastlane-gui/keys/` |
| **API key** (`.p8`) | Uploading to TestFlight | [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api) | Wherever you want, on your Mac |
| **Key ID**, **Issuer ID** and **Team ID** | Saying whose key it is and which team signs. They aren't secret | App Store Connect and [Apple Developer](https://developer.apple.com/account) | `~/.fastlane-gui/accounts.json`, on your Mac |

An account works for all your apps: it is saved once, in **Settings → Store accounts**.

**Configure** takes you through these steps one by one, with the link to each page, and remembers where you were. When you
save an account it asks the store whether it gets into that app, and says what is missing. In a terminal, `fastlane-gui
accounts steps google` and `fastlane-gui accounts check my-app`.

<details>
<summary><b>Google Play, step by step</b></summary>

1. In [Google Cloud](https://console.cloud.google.com), create a project or use one you have, and enable the **Google
   Play Android Developer API**.
2. In **IAM & Admin → Service Accounts**, create one. Don't give it any role: its permissions are given in Play Console.
3. In that account, **Keys → Add key → JSON**. It downloads a file: keep it outside any repository, for example in
   `~/keys/`, with `chmod 600`.
4. In [Play Console](https://play.google.com/console), **Users and permissions → Invite new users**, with the email of
   the service account, which the panel shows with a button to copy it. Give it only the apps it is going to publish, and
   only the permission **Release apps to testing tracks**: with that one it can't publish to production. To take versions
   there from the panel, it also needs **Release to production, exclude devices, and use Play App Signing**, and to change
   its page in the store, **Manage store presence**.
5. **The first version of a new app is uploaded by hand** in Play Console. Until then the API doesn't know it.

To check it, run **What's on Google Play** in the app: it changes nothing.

</details>

<details>
<summary><b>Android signing, step by step</b></summary>

It is the *upload key*: Google uses it to check that the bundle is yours. If the app is already on Google Play, it has to
be the same one as always.

The panel reads it from a `key.properties`, the same file that the guides of Flutter and Android use:

```properties
storeFile=/Users/you/keys/my-app/upload-keystore.jks
storePassword=…
keyAlias=upload
keyPassword=…
```

- If your project already has one in `android/`, the panel finds it.
- If the app is new, **Create a new key** makes it for you with a random password, in `~/.fastlane-gui/keys/<package>/`.

**Keep the key and its `key.properties` in your password manager.** If you lose them, you have to ask Google to change
your upload key.

The password reaches Gradle through the environment: it doesn't show in the output or in the list of processes.

</details>

<details>
<summary><b>App Store Connect, step by step</b></summary>

1. In [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api), **Users and Access → Integrations →
   App Store Connect API**, create a team key with the **App Manager** role.
2. Download the `.p8`. **Apple only lets you do it once**: keep it on your Mac, outside any repository, and in your
   password manager.
3. Write down the **Key ID**, next to the key, and the **Issuer ID**, at the top of that same page.
4. The **Team ID** is at [developer.apple.com](https://developer.apple.com/account) → Membership.
5. The app has to exist in App Store Connect, with its bundle ID.

What signs is your Apple account, open in Xcode → Settings → Accounts. The key is for uploading, for knowing which build
number comes next, and for the App Store. To register an iPhone, Apple may ask for a key with the **Admin** role.

</details>

<details>
<summary><b>The ones of the panel</b></summary>

| Secret | What for | Where it comes from | Where it stays |
| --- | --- | --- | --- |
| **Password of the panel** | Getting into the page, from any device | You create it the first time that you open it | In the database, only as a print of it: scrypt, with its salt, 32MB and three rounds |
| **Recovery code** | Creating another password when you forget yours | The panel shows it once, when you create the password | In your password manager. The database only has its print |
| **Token of the Mac** | So only your Mac can take jobs | `install.sh` makes it up | `~/.fastlane-gui/config.json`, and only its hash in the database |
| **Your ssh key** | Reaching the server, if you use one | The one you already use | `~/.ssh`, where it always is |

The `.env` files of your projects stay where they are. The agent reads them on your Mac, only to
[hide their values](#security) in the output.

</details>

## How you get in

**The first thing is the password.** The first time, `fastlane-gui open` takes you to the page where you create it. Until
then nobody gets into the panel, and from then on every device asks for it, your Mac too.

| Way in | What it is | Where it is made |
| --- | --- | --- |
| **Password** | At least 10 characters. It always works | On your Mac, the first time |
| **Passkey** | Your face, your finger or a security key, without writing the password. It takes HTTPS, or your Mac itself | **Settings → How you get in**, on each device |
| **A code for your phone** | You point its camera, and it is in. It works once, for 2 minutes | **Settings → From your phone**, on a device that is in |
| **Recovery code** | Creates another password if you forget yours, from any device. It works once, and leaves you the next one | It is shown when you create the password: keep it in your password manager |

There is one more step for whoever wants it. After the password it asks for 6 numbers that only an app on your phone knows,
like Google Authenticator, 1Password or the Passwords app of Apple. Turn it on if anybody can find the address of your
panel.

**If you forget the password**, `fastlane-gui password` on your Mac changes it without asking for the old one. Anywhere
else, press **I forgot the password** and write your recovery code. And `fastlane-gui reset-password` starts over: nothing
of what there was gets in any more.

**Another password takes everybody out**, also whoever knew the one of before: your other devices, the passkeys and the
recovery code, which is a new one from then on. If the passkeys are all yours, you can leave them.

**The page by itself opens nothing.** Whoever signs in gets a token, random and only for that device, and everything that
the panel answers asks for it. Without one, any address takes you to the page where you sign in. **Settings → Where it's
open** has every device, with what it got in, and closes any of them. The ones that nobody uses for 30 days close by
themselves, or after what you choose, from 1 hour to 90 days.

```bash
fastlane-gui access             # what gets in now: password, passkeys, second step, recovery code
fastlane-gui access recovery    # another recovery code, in the place of the one that there was
fastlane-gui devices            # who is in, and closing them
```

## From your phone

From it you see how a build goes and why it failed, publish, give permission to what reaches everyone and write what's
new. At first the panel only answers to your Mac. One command opens it:

```bash
fastlane-gui phone        # opens it to your network, and shows a code for the camera
fastlane-gui phone off    # only your Mac gets in again
```

It asks you before opening anything. **Settings → From your phone** shows the same code, or what is still missing, and
another one that lets the phone in without writing the password.

- The phone has to be on the same network. To get in from outside of it, there is [another way](#from-anywhere).
- If the panel lives in Docker and can't find out the address of its server, say it once: `fastlane-gui phone --host
  192.168.1.20`.
- Without HTTPS, the browser of a phone doesn't let a page tell you anything with the screen off.
- Next to an APK there is a code that downloads it on an Android phone. From a terminal: `fastlane-gui files <id> --qr`.
  It works for 10 minutes, for whoever has it.

## From anywhere

It is optional, and it starts closed. One command opens it, with HTTPS:

```bash
fastlane-gui remote                                          # how it is, and choosing how
fastlane-gui remote tailscale                                # only your devices
fastlane-gui remote domain panel.example.com                 # any browser, with a domain of yours
fastlane-gui remote domain panel.example.com --cloudflare    # the same, without opening ports
fastlane-gui remote off                                      # nobody gets in from outside any more
```

| | Who gets there | Its certificate | What you do |
| --- | --- | --- | --- |
| **Tailscale** | Only your devices. It is the safest | By itself | Put [Tailscale](https://tailscale.com/download), free for personal use, on your phone and on the computer of the panel. A server with Docker and without Tailscale gets one of its own in a container |
| **Tailscale, `--public`** | Any browser, with an address of Tailscale | By itself | The same, without the app on the phone |
| **A domain of yours** | Any browser | [Let's Encrypt](https://letsencrypt.org), by itself | Write a record in your DNS and open two ports in your router. The command says which ones, and waits for them |
| **A domain, `--cloudflare`** | Any browser | Cloudflare, by itself | Have the domain in [Cloudflare](https://dash.cloudflare.com), where the free plan is enough. It makes a tunnel and writes the record in the DNS for you |
| **A domain, `--proxy`** | Whoever your proxy lets through | The one of your proxy | Tell it about the panel: [Caddy, nginx](docs/homelab.md#a-proxy-of-your-own) or another one that you already have |

It asks you before it opens anything, on the machine where you run it, and it says who will be able to knock. It doesn't
touch what that machine already has by Tailscale, by its ports or by Cloudflare. If there is something with that name in
your DNS of Cloudflare, it stops and tells you.

### With a domain of yours

`fastlane-gui remote domain panel.example.com` goes with you step by step. It takes two things, only the first time:

1. **A record in the DNS of your domain**, wherever you bought it or keep it, like Cloudflare, Namecheap or GoDaddy:

   | Type | Name | Value |
   | --- | --- | --- |
   | `A` | `panel` | The address of your home on the Internet. The command finds it out and shows it to you |

2. **Two ports in your router**, 80 and 443, sent to the computer of the panel. It shows you that address too.

It looks at the DNS until the record is there. Then it puts [Caddy](https://caddyserver.com) on that computer, in a
container if there is Docker, which asks Let's Encrypt for the certificate and renews it. The first one is of trial, so
getting the router right costs nothing, and when Let's Encrypt can't get there it says why. The panel doesn't open to
anybody until the real one has arrived.

- **If your domain is in Cloudflare**, `--cloudflare` is easier. It writes the record by itself, `CNAME panel →
  ….cfargotunnel.com`, and that is why it never asks you to.
- **If your provider gives the same address to several homes** (CGNAT), nobody can open ports there. Tailscale and
  `--cloudflare` don't need them.
- **If your address changes**, the record goes on pointing to the old one. `fastlane-gui remote` says which one it needs
  now.

**With an address that anybody can open, there is only what you put in between.** And they do find it, because the names
that have a certificate are in a public list. Make the password long, don't use it for anything else, and turn on [the
second step](#how-you-get-in). The panel makes whoever fails wait, one by one and all of them together, and **Settings →
From anywhere** closes it at once from any device: whoever got in by there is out. [What else there is in
between](#security).

## Only with commands

Everything the page does is also a command: adding apps, changing them, building, publishing and getting the files.

```bash
fastlane-gui inspect ~/dev/my-app              # what a project is, and what it could do
fastlane-gui add ~/dev/my-app                  # with what works on this Mac; --actions says which ones
fastlane-gui actions my-app                    # what it can do, and with which inputs
fastlane-gui notes my-app --collect            # what's new since the version that people have
fastlane-gui run my-app android-build --format apk --flavor staging --branch main
fastlane-gui run my-app google-play --track internal
fastlane-gui stores my-app                     # where each version is, and what comes next
fastlane-gui listing my-app                    # its page in each store, and what isn't published yet
fastlane-gui files last ~/Desktop              # brings the file it left
fastlane-gui help
```

`run` follows the job until it ends, and exits with 0 only if it went well. With `--json` every answer comes as JSON,
mistakes too. With `--for 90` it follows the job only for 90 seconds, for whoever can't wait as long as a build takes.

If you aren't going to open the page, install it without one:

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --headless
```

There is no port and no service: the command starts what it needs, and after half an hour with nothing to do it closes. It
also works where there is no systemd, like a container or a CI runner. `./install.sh --page` brings the page back.

What reaches everyone still needs the yes of a person, in the page or at the keyboard: `fastlane-gui approve`, which shows
the same as the page before asking. Unless you say otherwise:

### Letting your AI go alone

If you want your AI to publish without waiting for you, turn it on for that app. Each one starts asking:

```bash
fastlane-gui auto-approve                 # which ones go alone
fastlane-gui auto-approve my-app on       # a person turns it on, in a terminal; or `all`
fastlane-gui auto-approve my-app off      # it asks you again
```

It is also in **Settings → What reaches everyone**, and in **Configure** in each app.

- What an AI or a terminal asks for goes out as soon as it is asked: a release to production, an update over the air, the
  review, or a change in its page in the store.
- What goes out is what was asked for. If the code or the version changes before it starts, nothing goes out, and it says
  so, for whoever asked to look at it and ask again. In a folder without git, only its version can be compared.
- If the store can't say which version would go out, that one waits for you.
- What was already waiting for you goes on waiting. If you turn it off, what hadn't started waits for you too.
- In its page it says that nobody allowed it, and whoever has the panel open is told when it leaves.

What your Mac asks on its own screen still needs you: a command written by hand, a folder outside of yours, the branches
of a server, and the licenses of the Android SDK.

To update everything, `fastlane-gui update`. To remove it, `./install.sh --uninstall`: it leaves your data in
`~/.fastlane-gui`.

## Security

A panel that launches commands on your Mac deserves care. This is how it is made:

- **Your keys don't leave the Mac.** The panel gets names and paths. The agent also covers with asterisks the values of
  your `.env` files and the passwords of your signing in the output, before sending it. It is a net for accidents: a
  program that wants to disguise a value still can.
- **The panel can't send commands.** It asks for actions by name, and the command of each one is on your Mac. From the web
  you can only add what your project already has, or what you allow on the screen of the Mac, which shows you each command
  whole before taking it.
- **Adding an app runs nothing of it.** It only reads its files, apart and with a limit of time and memory. Of its git,
  until you launch something, only the history is read, without the programs that its configuration could start.
- **The branches of the server are allowed once for each app**, on the screen of the Mac: whoever can push to that
  repository decides what their code does when it is built.
- **The AI only gets what you ask it about**, with the account that you have open on your Mac: the messages of your
  commits, to write what's new, or the name of the app, the command, the error and the end of the output, to explain a
  failure. It works in an empty folder and without its tools, so a commit or an output that tries to give it orders can
  only end up in a text, and that text runs nothing. With commits, it was tried with the real Claude Code, Codex and
  Gemini CLI and a model that obeyed whatever a hostile commit asked: none could run a command or read a file.
- **Without a token there is nothing.** Every route of the panel asks for the one of a session, and the icons of your apps
  too: a test goes through all of them without one, with one that is made up, with one that ended and with one that was
  closed. The page that anybody sees is the code of this repository, and it has nothing of yours.
- **What changes who gets in asks who you are again.** With a page that somebody left open nobody makes a passkey, a code
  for a phone or another password, and guessing it from there makes them wait too.
- **Another password closes what was opened with the one of before**: the sessions, the passkeys that you don't say are
  yours, and the recovery code. The device that changes it goes on with another token, so a copy of the one that it had
  opens nothing. What somebody was halfway through asking for is cut too.
- **A passkey is checked whole**: the address of the page, what the panel asked, whether somebody was there and knew
  who, and the signature. One signed in another page, or used before, opens nothing. The numbers of the second step and
  the codes work once.
- **Installing programs is a closed list.** The panel can ask for Java or CocoaPods by name, never for a package of its
  choosing, and nobody accepts the licenses of the Android SDK for you.
- **It starts closed to the network.** It only answers to your Mac until you open it with `fastlane-gui phone`, or install
  it with `--lan`. The way [from anywhere](#from-anywhere) is another one, and is opened by a person at the keyboard.
- **Who comes from outside is never the Mac.** Not even with its token: they are somebody who has to sign in. The panel
  only answers to the name that you gave it, only with HTTPS, and asks search engines not to list it.
- **Closed is closed.** The panel stops answering first, whatever happens to the tunnel, and whoever was in is out, with
  what they were downloading. If the tunnel can't be taken down, it says so instead of telling you that it is done.
- **Guessing the password from outside gets nowhere**, nor the numbers or the recovery code. Five wrong ones make an address
  wait, twice as long each time, and fifty make everybody outside wait. The Mac and your network go on getting in, and so
  does whoever was in already.
- **What keeps the certificate sees nothing else.** Caddy runs in a container without privileges, with your user and with
  nothing to write but its own folder. It only has two ports and a door of the panel, where everybody is from the street.
- **What reaches everyone needs a person, unless you say otherwise.** An action marked for everyone and asked from a
  command waits for your yes, in the page or at the keyboard. The yes is to the code that you had in front, or to the
  version of the store: right before it starts your Mac looks again, and with another commit, other files without one, or
  another version there, it waits for another yes. Only a person takes that mark away from an action, or lets [an app go
  alone](#letting-your-ai-go-alone). It is a brake against slips, not against whoever already controls your Mac.
- **The Mac connects from the inside out**, by ssh, and opens no port to the network. The agent and the command talk to
  the panel through a file that only you can open.
- **Sessions** go in a header and not in a cookie, because cookies are shared between all the ports of an address. In the
  database there is only a print of each one, and they close after 30 days without use, or what you choose.

What you have to know:

- **On your network it goes without HTTPS.** Between the Mac and the server everything goes by ssh, but what your phone
  opens travels unencrypted over the wifi. The way [from anywhere](#from-anywhere) goes with HTTPS, at home too.
- **The second step is off until you turn it on.** Without it, whoever has your password can do from outside what you can do
  from the page, like publishing an app that is already there. For the most of all, use Tailscale without `--public`, where
  nobody but you gets to the door. **Never open the port of the panel in your router.** The ones of `remote domain` go to
  Caddy, and not to it.
- **Whoever is at your Mac can start over.** The commands don't ask for the password, because they have the token of that
  machine: with them the password is changed or taken out. It protects the page, and not your Mac.
- **The server is trusted.** Whoever can run programs there with your user can launch the actions that already exist, but
  not make up others or read your keys.
- **If you share your Mac with other accounts**, one of them could take the port of the panel while it is off and show you
  a false page. The token of the Mac doesn't reach it, but the session that your browser keeps does.

Did you find a problem? Report it in private, in **Security → Report a vulnerability**.

## Try it without publishing anything

```bash
npm run demo
```

It opens [localhost:4971](http://localhost:4971) with the made-up apps of the screenshots. The password is
`demo demo demo`. Nothing is built, published or installed: a pretend fastlane prints what the real one would.

## How it is made

- **[`server/`](server)**: the panel, its API, the queue and the database.
- **[`agent/`](agent)**: what runs on the Mac. It takes jobs from the queue, runs them, and sends the output and the
  files.
- **[`recipes/`](recipes/fastlane/Fastfile)**: the lanes behind the ready-made actions.
- **[`cli/`](cli)**: the command of the terminal.
- **[`web/`](web)**: the page, without a framework or a build step.
- **[`shared/`](shared)**: what all of them use, like the format of an app and the texts in both languages.

Each app is a JSON file on your Mac that you can also edit by hand, and the agent can hand its work to a queue of your
own: **[the app file and the configuration](docs/reference.md)**.

`npm test` starts a real panel and a real agent, and repeats the attacks that were found when
[its security was reviewed](test/security.test.mjs). Contributions are welcome: [PRODUCT.md](PRODUCT.md) says who it is
for and what it can't break, and [AGENTS.md](AGENTS.md#working-on-the-code) has the rules of the code, for people too.

## What has been tested

- **Real builds of each kind**, several of them from another branch:

  | | Signed APK and AAB | App for the simulator |
  | --- | :-: | :-: |
  | Expo | ✓ | ✓ |
  | React Native without Expo | ✓ | ✓ |
  | Flutter, with flavors | ✓ | |
  | Capacitor | ✓ | ✓ |
  | Kotlin, with flavors and build types | ✓ | |
  | Swift, with XcodeGen or with CocoaPods | | ✓ |

- **Google Play**, with a real Expo app: it was built, signed and uploaded, and Google Play accepted it in its validation
  mode, which checks everything without publishing.
- **The page of an app in each store**, with the real fastlane against made-up stores: texts, screenshots, a new language,
  and the ways in which a store says no.
- **The installation** on macOS, on a server with systemd, on a server with Docker and without Node, and everything on one
  Linux, which also built and signed an Android app.
- **Only with commands**, as an AI would do it: in a container without systemd it was installed, the app was added with a
  new key, another branch was built and signed, and the APK and the AAB came out.
- **Where the changes count from**, with the history of two real apps, one of them with 34 builds and its versions tagged:
  it found the commit of each version that people had.
- **The page** in Chrome, from 320px wide to a desktop, with a finger and with the keyboard, and its main screens in Safari
  on a simulated iPhone.
- **The door**, in Chrome, on a computer and on a phone, in both languages: creating the password, a passkey, the second
  step, a code for another device, another password, getting back in with the recovery code, and going straight to other
  addresses without a session, with an old one and with one that was made up. Creating the password and signing in, also in
  Firefox and in Safari on a simulated iPhone.
- **A domain straight to the server**, with the real Caddy in its container and
  [Pebble](https://github.com/letsencrypt/pebble), which is what Let's Encrypt gives to try it with: a record that
  wasn't there yet and then was wrong, the ports closed, the certificate, signing in and closing it.
- **The way in from anywhere**, with a browser that came by HTTPS through a real Caddy: signing in, a build line by line,
  and closing it. The command for Tailscale ran against the real one, in a private network without anybody's account: it
  put it in a container, opened it and closed it, and another device of that network got to nothing else of the server.
  Its certificates, `--public` and all of Cloudflare ran against pretend ones, made from their documentation and code.
- The tests pass on Linux and macOS, with Node 24 and 26.

**Not tried yet with a real one:**

- An AI writing the text from start to end. Claude Code, Codex and Gemini CLI take the request as it is sent, but none had
  a session open where it was tried.
- TestFlight and the signed IPA, which need a paid Apple account.
- Taking a version to everyone, changing its page in the store, and where each version is. The real fastlane ran against
  stores that were imitated from the documentation of Google and Apple.
- Opening the panel with an account of Tailscale, or with a real domain, straight or by Cloudflare. If you do it, tell
  me how it went.
- A passkey with a real face or finger, and the second step with the app of a phone. In Chrome a pretend one signed, and the
  numbers were checked against the examples of their standard.
- Caddy as a program, on a Mac or on a Linux without Docker.
- An AI explaining a failure, and the code of an APK with a real phone.
- Kotlin Multiplatform, Tuist and Carthage, which it recognizes.
- Installing the Android SDK with `doctor --fix`.

If you try something that isn't here, tell me how it went in an [issue](https://github.com/powky/fastlane-gui/issues).

## License

[MIT](LICENSE). fastlane-gui isn't part of fastlane, and isn't affiliated with its authors, Google or Apple.
