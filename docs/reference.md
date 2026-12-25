<p align="right"><b>English</b> · <a href="reference.es.md">Español</a></p>

# The app file and the configuration

You don't need any of this to use the panel, which writes these files for you. It is for when you want something out of
the ordinary.

## The file of an app

It is `~/.fastlane-gui/apps/<id>.json`, on the machine that builds. You can edit it by hand: it is read as soon as you
save it, and if it has a mistake, the panel says which one without losing the app.

```json
{
  "id": "my-app",
  "name": "My app",
  "folder": "~/dev/my-app",
  "icon": "assets/icon.png",
  "packages": { "android": "com.example.app", "ios": "com.example.app" },
  "versions": { "version": { "file": "app.json", "json": "expo.version" }, "android": { "last": true } },
  "setup": { "kind": "expo", "google": "my-account", "signing": "~/keys/my-app/key.properties" },
  "addons": { "gradle-cache": true, "ccache": false },
  "actions": [
    { "id": "google-play", "recipe": "google-play" },
    {
      "id": "screenshots",
      "group": "other",
      "label": "Upload screenshots",
      "command": ["fastlane", "ios", "screenshots", "device:{device}"],
      "inputs": [{ "id": "device", "type": "choice", "label": "Device", "options": [{ "value": "phone", "label": "iPhone" }, { "value": "pad", "label": "iPad" }] }],
      "artifacts": [{ "kind": "zip", "path": "fastlane/screenshots/*.zip" }]
    }
  ]
}
```

With `"autoApprove": true`, what [reaches everyone](../README.md#letting-your-ai-go-alone) goes out of this app without
waiting for the yes of a person. `fastlane-gui auto-approve` writes it.

### An action

With **`recipe`** it is one of the ready-made ones: `google-play`, `testflight`, `android-build`, `ios-build`,
`ios-simulator`, `google-play-status`, `google-play-production`, `google-play-rollout`, `app-store-review`,
`app-store-release`, `apple-device`, `google-play-listing` or `app-store-listing`. Only `label`, `description`, `group` and `hidden` can be changed in them. The rest
are yours:

| Field | What it is |
| --- | --- |
| `command` | The program and its arguments, each on its own. It doesn't go through a shell. `{input}` becomes what was chosen, and when it is empty the whole argument is left out |
| `inputs` | What it [asks before running](#inputs) |
| `where` | `mac` goes one at a time, for what compiles. `mac-light` runs right away, for what takes seconds. `auto` is decided by your own queue, if you have one |
| `group` | `release`, `build`, `ota`, `versions`, `checks`, `tests` or `other` |
| `audience` | `testers` or `everyone`. Without it, it publishes nothing |
| `bumps` | The numbers it raises, `android` or `ios`, to show the version that goes out |
| `keys` | What has to be on the Mac to launch it, from the `keys` of the app |
| `artifacts` | The files it leaves: `kind` and a `path` with `*` |
| `phases` | Its steps, as `[["Compiling", "> Task :"], …]`: a name, and the expression that announces it in the output |

### Inputs

| `type` | What it is |
| --- | --- |
| `choice` | One of its `options`, with a `default` |
| `text` | A text of up to `max` characters, 500 if you don't say |
| `notes` | What's new in the version that goes out. The panel keeps it for each version and [writes it from the commits](../README.md#whats-new-written-from-your-commits). It takes what its store takes: 500 characters on Google Play and 4000 on the App Store |

Any of them can be `required`. When you add a lane that reads `options[:notes]`, `options[:changelog]` or
`options[:release_notes]`, the panel sees it in the `Fastfile` and gives it the text. If you change the lane afterwards,
**Configure → Read it again**. By hand it is:

```json
{
  "id": "beta", "group": "release", "platform": "ios", "audience": "testers", "label": "TestFlight",
  "command": ["fastlane", "ios", "beta", "notes:{notes}"],
  "inputs": [{ "id": "notes", "type": "notes", "label": "What's new" }]
}
```

### What a lane or a script says at the end

A lane or a script of yours can also say how it ended, and the page and the command put it first. It writes a JSON in the
file that `FASTLANE_GUI_RESULT` names: `summary` when it went well, or `problem` when it didn't, each with its text in
`en` and `es`. In a `Fastfile`:

```ruby
File.write(ENV["FASTLANE_GUI_RESULT"], { summary: { en: "The screenshots are up", es: "Las capturas ya están arriba" } }.to_json) if ENV["FASTLANE_GUI_RESULT"]
```

### The setup

`setup` is what the ready-made actions need: the `kind` of project, the `google` and `apple` accounts, and the
`key.properties` in `signing`. `flavor`, `buildType`, `scheme` and `configuration` are the answers that come chosen. When a
project has flavors that the panel can't read, because a plugin of its own makes them, `flavor` says which one is built.

### The versions

In `versions`, each number comes from a file, with `json` (a path inside it) or `pattern` (an expression with one
group), or is the last one that a ready-made action published (`"last": true`).

### Branches

Every action that compiles can take another branch. It goes to a copy in `~/.fastlane-gui/checkouts/<id>`, a git worktree
that stays from one build to the next. From your folder it brings the files that git ignores and look like configuration:
`.env*`, `*.properties`, `*.xcconfig`, signing keys, `google-services.json`, `GoogleService-Info.plist` and folders
called something like `secrets`. For anything else:

```json
{ "carry": ["config/private.json"], "prepare": [["npm", "run", "generate"]] }
```

- **`carry`** are more files to bring.
- **`prepare`** are commands to run before building, for a project that needs something out of the ordinary.

`fastlane-gui clean` deletes the copies, which can weigh gigabytes.

## The configuration of the machine

It is in `~/.fastlane-gui/config.json`. It holds the token of the machine, so don't share it. The agent reads it when it
starts: `fastlane-gui agent restart`.

| Field | What it is |
| --- | --- |
| `remote` | The way in from anywhere that is open. `fastlane-gui remote` writes it: don't change it by hand |
| `language` | `en` or `es`. Also `fastlane-gui language es` |
| `projects` | The folders where it looks for projects. Also `fastlane-gui projects add ~/code` |
| `server`, `jump`, `port`, `lan`, `hosts`, `docker`, `headless` | What you told `install.sh` |
| `ai`, `aiCommand` | The AI that writes what's new: `claude`, `codex`, `gemini`, `none`, or `own` with a command of yours, which reads the request from its input and writes the text. Also `fastlane-gui ai` |
| `reconnect` | A command that opens the way to the server when it can't be reached, like `["tailscale", "up"]` |
| `queue` | Your own queue |

### Without the page

With `--headless` nothing keeps running for its own sake. The first command starts one program in the background, which
holds the queue, the database and the builds, and only answers at a file of `~/.fastlane-gui` that nobody else can open.
After half an hour with nothing to do it closes, and the next command starts it again. A build doesn't need it to go on.

The builds get the environment of the command that started it. If you change a variable of your terminal or of your CI
runner afterwards, `fastlane-gui agent restart`.

### Your own queue

If you already have something that shares out the heavy work of your Mac, or that sends it to another computer, the agent
can go through it:

```json
{
  "queue": {
    "mac": ["my-queue", "--local", "{folder}", "--"],
    "auto": ["my-queue", "{folder}", "--"],
    "waiting": [["turn (\\d+) of (\\d+)", "In the queue, turn $1 of $2"]],
    "running": "starting"
  }
}
```

`waiting` and `running` are how your queue announces the wait and the start. The panel shows it, and doesn't count that
while as building.

## Data and backups

- **The panel** keeps its database, the files of the last 4 jobs of each app that left any, and 14 daily backups. On a
  server they are in `~/.local/share/fastlane-gui`; on a Mac, in `~/.fastlane-gui/panel`. The pictures that wait to be
  published are in `pictures/`, next to the database, and aren't in the backups.
- **The machine that builds** keeps in `~/.fastlane-gui` your apps, your accounts, the token, where each program is, the
  copies of other branches, the files of the last 12 jobs and 7 backups of the database.

To go back to a backup: stop the panel, delete `panel.db-wal` and `panel.db-shm`, put the backup in place as `panel.db`,
and start it.
