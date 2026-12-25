# Product

<!-- impeccable:product-schema 1 -->

What fastlane-gui is, who it is for and what it can't break. Read it before you change the page, the command or their
texts. How the code is made is in [AGENTS.md](AGENTS.md#working-on-the-code).

## Platform

web

## Users

**First, somebody who just found the repository and installs it on their Mac.** They have a mobile app, or a few, and may
have never used fastlane. They want a signed file for a phone, or a version in front of their testers. When two designs
compete, the one that works for them wins: more guidance, and nothing that only makes sense to whoever already knows.

After them:

- Whoever already has several apps in the panel and comes back to release them.
- The AI of either of them, which does everything with commands and never opens the page.

It isn't made for teams: a panel has one password, and doesn't say who launched what.

**A phone is not only for looking.** From it people see how a build goes and why it failed, publish, give permission to
what reaches everyone, and write what's new. Those four things stay in reach there.

## Product Purpose

[fastlane](https://fastlane.tools) builds, signs and uploads apps, but it lives in the terminal. fastlane-gui puts a panel
on top of it, for all the apps of a person: they pick one, press **Publish** and watch it go.

## Positioning

- The Mac of the person does the work, and their keys never leave it.
- It takes any mobile project as it is, with fastlane or without it, and reads the rest from its folder.
- What's new in a version is written from the commits since the version that people have in the store, and not since the
  last build.
- Everything the page does is also a command that answers in JSON, so an AI can do it all.

## Operating Context

- What builds is a Mac. The panel lives on it, or on a server that is always on. Building for Android on a Linux without a
  Mac is an experiment.
- A build takes minutes, and people leave and come back to it. If the Mac sleeps, what they asked for waits up to 12h.
- Every device signs in, the Mac too: with the password, with a passkey, or with a code of one that is in already.
  Another one gets there from the same network, over plain http. From anywhere else it is with HTTPS, by Tailscale or by
  a domain of theirs, once a person at the Mac opens it.
- An APK for a phone needs no store account. Google Play and TestFlight do, with keys that a person makes by hand in each
  store.

## Capabilities and Constraints

- Expo, React Native, Flutter, Capacitor, Kotlin, Swift and Kotlin Multiplatform. For anything else, a command of their
  own.
- It publishes to the testing tracks of Google Play and to TestFlight, and takes a version from there to everyone. It also
  changes the texts and the screenshots of its page in each store.
- **What reaches everyone waits for the yes of a person**, who can let one app go without it. That is off until they turn
  it on, app by app, and nothing turns it on for them.
- **The password comes first.** Until a person creates it from their Mac nobody gets into the page, and no address goes
  around it. Whoever forgets it gets back in from their Mac, or with the code that they kept.
- **Nothing is open to the outside until a person opens it**, having read who will be able to knock. Closing it is for
  anybody, from any device.
- **The passwords and the keys of the stores and of the signing are never asked for in the page or in a chat, nor
  shown.** It only knows where their files are. The page only asks for its own password.
- **The panel can't send a command to the Mac**, only the name of an action that is already there.
- **What the page can do, the command can do.**
- No dependencies and no build step.
- What an app is comes from its folder: it is shown, and not edited here.

The same words always mean the same. An **app** has **actions**, and each time that one goes is a **job**, which the code
calls a run. A button says what it does: **Publish** sends it to somebody, **Build** leaves a file, and **Run** is for
what only the project knows. The one of what reaches everyone says who gets it: **Release it to 10%**, **Stop it**.

## Brand Commitments

- The name is `fastlane-gui`, in lower case, and its icon is [web/icon.svg](web/icon.svg).
- It isn't part of fastlane, and isn't affiliated with its authors, Google or Apple.
- It talks in plain and short sentences, in English and in Spanish. None of them is a draft of the other.
- Units go next to their number, without a space: 6min 45s, 38.41MB. Times are of 12 hours.

## Evidence on Hand

- [docs/images](docs/images) and `npm run demo`, always with made-up apps. A real one never goes in the repository.
- With a real Expo app, on a Mac with an M3 and 16GB, building again after changing only JavaScript went from 4min 51s to
  43s with the add-ons.
- What was tried with something real, and what wasn't, is in
  [the README](README.md#what-has-been-tested). It is kept up to date, also when it isn't flattering.
- There are no testimonials, numbers of users or logos of companies. Don't make them up.

## Product Principles

1. **Read it instead of asking.** If the folder, the store or the Mac know it, nobody has to write it.
2. **Say it before it happens.** Which version goes out, who gets it and from which code is in sight before the button.
3. **What somebody comes for goes first.** The rest is there too, one line away.
4. **Never a dead end.** What can't run says why, and takes to where it is solved.
5. **Tell the truth, also when it is less.** What isn't known isn't guessed, and what wasn't tried is said.

## Not decided yet

- How to know that the first day of somebody new goes well.
- Whether it will be for something other than macOS.
