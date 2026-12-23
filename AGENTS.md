# For AI agents

You are reading this because somebody asked you to install fastlane-gui, to set up their apps in it, or to build and
publish with it. Everything a person does in its web page can also be done with the command `fastlane-gui`, so you can
do the whole setup from a terminal. Talk to the person in their language: the tool speaks English and Spanish.

If you came to change the code of this repository, go to [Working on the code](#working-on-the-code).

## What it is

fastlane-gui builds, signs and publishes mobile apps: Expo, React Native, Flutter, Capacitor, Kotlin, Swift and Kotlin
Multiplatform. It has two halves:

- **The panel**: a web page with a queue and a history. It runs on the same machine, or on a server that is always on.
- **The agent**: a background program on the machine that builds. A Mac builds everything; Linux builds Android.

The commands and the keys live only on the machine that builds. The panel asks for actions by name.

## Rules

1. **Never ask for a password, a key or a token in the chat, and never open the files that hold them**: `.p8`,
   `.jks`, `.p12`, `key.properties`, the JSON of a service account, `.env`, and `~/.fastlane-gui/config.json`. The tool
   only needs their paths. Ask the person where each file is.
2. **Publish only when the person asked you to publish.** `android-build`, `ios-build` and `ios-simulator` upload
   nothing. `google-play` and `testflight` reach testers.
3. **What reaches everyone waits for the person's click in the panel** (exit code 3). Tell them, and don't approve it
   for them, not even through a browser.
4. **Don't answer for the person** what the machine asks on its screen or with `fastlane-gui allow`, and don't accept
   the licenses of the Android SDK for them.
5. **Don't change their project to make a build pass** without telling them what and why.

## Setting it up

Do the steps in order and check each one before the next. Every command takes `--json`.

### 1. Ask the two things you can't find out

- **Where should the panel live?** On this same machine, which is the simplest, or on a server that is always on, which
  needs `ssh` with a key and keeps answering while the Mac sleeps.
- **What do they want to do first?** An APK to try on a phone needs no store account. Google Play and TestFlight do.

### 2. Install it

```bash
curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --yes
```

With a server, add `--server user@host`. If you already have the repository, run `./install.sh` with the same options.
`--yes` lets it install Node with Homebrew if it is missing. Other options: `./install.sh --help`.

It has worked when it says `Ready`. The command is at `~/.local/bin/fastlane-gui`; when that folder isn't in the PATH,
the installer says which line to add.

### 3. Install what is missing

```bash
fastlane-gui doctor --json
```

It answers `{ "ok": …, "tools": [{ "id", "ok", "version", "path", "problem", "apps" }] }`, and exits with 1 when
something is missing. To install it all with Homebrew:

```bash
fastlane-gui doctor --fix --yes
```

It can take several minutes. What it found stays remembered in `~/.fastlane-gui/tools.json`, and every build starts with
it: you don't need to set `JAVA_HOME`, `ANDROID_HOME` or the PATH.

Three things need the person: installing **Homebrew**, installing **Xcode** from the App Store and opening it once, and
accepting the **licenses of the Android SDK**. For the last one, ask them to run `fastlane-gui doctor --fix` in a
terminal and read what it shows. If they tell you in the chat that they already accept them, add
`--android-licenses=accepted`.

### 4. Add their apps

```bash
fastlane-gui projects --json
fastlane-gui add ~/dev/my-app --actions android-build,ios-simulator --signing new
```

`projects` looks in `~/dev`; if theirs are somewhere else, `fastlane-gui projects add ~/code`. `add` recognizes the kind
of project, and takes:

| Action | What it does | Needs |
| --- | --- | --- |
| `android-build` | A signed APK, AAB or both. It uploads nothing | An Android key |
| `ios-simulator` | A `.app` for the iOS Simulator | Nothing |
| `ios-build` | A signed IPA: `--method ad-hoc`, `development` or `app-store` | An Apple account |
| `google-play` | Builds the AAB and publishes it to a testing track | A Google account and the Android key |
| `google-play-status` | What each track of Google Play has. It changes nothing | A Google account |
| `testflight` | Archives and uploads to TestFlight | An Apple account |

For `--signing`: if the app was ever published on Google Play, it has to be **the same key as always**. Ask for the path
of its `key.properties`. `--signing new` makes another key, and is only for apps that were never published. Remind the
person to keep a copy of `~/.fastlane-gui/keys` in their password manager.

A folder outside of there, or a command written by hand, makes the machine ask on its screen. On a machine without a
screen the person answers with `fastlane-gui allow`.

### 5. The store accounts

Only for `google-play`, `testflight` and `ios-build`. The person has to make the keys, because it takes their session in
each store. Walk them through [the steps in the README](README.md#the-secrets-it-needs), one at a time, and then
register the files:

```bash
fastlane-gui accounts add google --name "My Play Console" --key ~/keys/play.json
fastlane-gui accounts add apple --name "My Apple account" --team AB12CD34EF --key-id ABC123DEFG --issuer-id 57246542-96fe-1a63-e053-0824d011072a --key ~/keys/AuthKey_ABC123DEFG.p8
```

The first prints the email that they have to invite in Play Console, only to this app and only with “Release apps to
testing tracks”. Check it with `fastlane-gui run <app> google-play-status`. The first version of a new app is uploaded
by hand in Play Console: until then Google's API doesn't know the app.

### 6. Make the first build

```bash
fastlane-gui actions my-app
fastlane-gui run my-app android-build --format apk --phones arm64
fastlane-gui files last ~/Desktop
```

`actions` lists the inputs of each action with their values: flavors, build types, schemes, configurations, profiles of
`eas.json` and `--branch`. `run` follows the build until it ends. Give it a long time limit, or start it with `--detach`
and look later with `follow <id>`. The first build of an app is much slower than the rest.

### 7. Make it faster

```bash
fastlane-gui addons my-app
fastlane-gui addons my-app on gradle-cache
```

Show the person what each one gains and ask before turning it on. `ccache` has to be installed: `addons … on ccache`
says how. `phone-processors` leaves out Intel devices, so ask about it separately.

### 8. Show them the panel

`fastlane-gui open` opens it in their browser with their session. To get in from a phone they need two things: opening
the panel to their network with `./install.sh --lan`, and a password that **they** create in Settings.

## Every day

| To | Run |
| --- | --- |
| See the apps and what is running | `fastlane-gui --json` |
| Build a branch without touching the folder | `fastlane-gui run my-app android-build --branch feat/login` |
| Publish to testers | `fastlane-gui run my-app google-play --track internal --notes "…"` |
| Know why it failed | `fastlane-gui logs <id> 300` |
| Get the file | `fastlane-gui files <id> <folder>` |
| Update fastlane-gui | `fastlane-gui update` |

Exit codes: `0` it went well, `1` it failed, `2` something was written wrong, `3` it waits for the person's permission,
`75` there is no connection with the panel, `130` it was cancelled.

A branch that is only on the server needs `fastlane-gui branches my-app --fetch` first. The first time for each app, the
machine asks the person on its screen, or with `fastlane-gui allow`.

A build without `--branch` takes the folder as it is now, with its uncommitted changes. With `--branch` it goes to a copy
in `~/.fastlane-gui/checkouts`, with the files that git ignores and the build needs, like `.env`, brought from the
folder.

## When something fails

| What it says | What to do |
| --- | --- |
| `… is not installed on this Mac` | `fastlane-gui doctor --fix --yes` |
| `The panel doesn't answer` | `fastlane-gui agent logs`, and then `fastlane-gui agent restart` |
| `its licenses are not accepted` | The person runs `fastlane-gui doctor --fix` in a terminal |
| `Unsupported class file major version` | The project's Gradle doesn't take that Java. `doctor` says which one it needs |
| `Google Play doesn't know … yet` | The first version has to be uploaded by hand in Play Console |
| `Google Play doesn't let that account into …` | Its email isn't invited, or doesn't have the permission for testing tracks |
| `The file came out signed with another key` | The project has its own `signingConfig`. Show it to the person before touching it |
| `the project sets its own number` | The build number is written in the project and has to be raised there |
| An iOS build of their own lane stays for minutes at `Fetching from https://…` or `Checking out …` | Xcode is asking for the keychain on the screen of the Mac. The person answers there. The ready-made actions avoid it |
| Anything else | The reason is almost always in `fastlane-gui logs <id> 300`, above the first `FAILURE` or `error:` |

## Working on the code

Node 24 or newer, ES modules, **no dependencies and no build step**. Keep it that way.

```
agent/     runs on the machine that builds: finds projects and programs, takes jobs from the queue, runs them
cli/       the command fastlane-gui
recipes/   the lanes behind the ready-made actions
server/    the panel: its API, the queue and the SQLite database
shared/    what all of them use: the format of an app, the recipes, the add-ons, the texts
web/       the page, plain JavaScript
test/      the tests, and a demo with made-up apps
```

- `npm test` runs everything, and `npm run demo` opens the panel with made-up apps at http://localhost:4971.
- **Every text people read is written in English in the code and has its Spanish in `shared/es.mjs`.** A test fails when
  one is missing; `node test/texts.mjs` lists them. The lanes say both with `say(english, spanish)`.
- Commands, options, files and folders are named in English.
- The panel can never send a command to the agent, only the name of an action. Whatever comes from the panel is checked
  again in the agent. `test/security.test.mjs` has the attacks that were tried.
- Nothing of a project runs, not even `git`, until the person launches something of that app.
- Secrets never go in a command, in an error or in a log. Pass them in the environment and add them to
  `agent/redact.mjs`.
- fastlane turns curly quotes into straight ones when it reads a `Fastfile`, so the recipes have none.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org).
