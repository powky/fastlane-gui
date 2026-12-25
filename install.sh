#!/bin/bash
# Installs fastlane-gui on the machine that builds, or updates it. The panel goes on this same machine or on a server.
# For now it is for macOS. On Linux it goes too, to build only Android, as an experiment. Run it again to update: it
# remembers.

set -euo pipefail
cd "$(dirname "$0")"
SOURCE=$PWD
LIB=.local/lib/fastlane-gui
BASE=$HOME/.fastlane-gui
CONFIG=$BASE/config.json
AGENT=fastlane-gui.agent
PANEL=fastlane-gui.panel
OS=$(uname)

# ── what it says ─────────────────────────────────────────────────────────────

# The language: the one you ask for, the one it had, or the one of this machine.
SPEAK=en
for ((i = 1; i <= $#; i++)); do
  if [ "${!i}" = --language ]; then j=$((i + 1)); WANTED=${!j:-}; fi
done
if [ -n "${WANTED:-}" ]; then SPEAK=$WANTED
elif [ -f "$CONFIG" ] && grep -q '"language": *"es"' "$CONFIG"; then SPEAK=es
elif [ -f "$CONFIG" ] && grep -q '"language": *"en"' "$CONFIG"; then SPEAK=en
elif [ "$OS" = Darwin ] && defaults read -g AppleLanguages 2>/dev/null | sed -n 2p | grep -q '^ *"\{0,1\}es'; then SPEAK=es
else case "${LC_ALL:-${LANG:-}}" in es*) SPEAK=es;; esac; fi
t() { if [ "$SPEAK" = es ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }
say() { t "$@"; echo; }
die() { echo "✖ $(t "$@")" >&2; exit 1; }
case "$SPEAK" in en|es) ;; *) W=$SPEAK; SPEAK=en; die "The language is en or es, not $W";; esac

usage() {
  if [ "$SPEAK" = es ]; then cat <<'TEXT'
Instala fastlane-gui o lo actualiza. La base, tus apps, tus cuentas y lo que esté compilando se quedan como están.

  ./install.sh                          todo en esta máquina
  ./install.sh --server user@host       el panel en un server siempre encendido; esta máquina compila

  --docker           en el server, dentro de un contenedor en vez de un servicio de systemd (--no-docker lo contrario)
  --jump user@host   otro camino al server, para cuando no se llega directo (una VPN, un bastión)
  --port 4970        el puerto del panel
  --lan              abre el panel a la red de donde vive, para entrar desde el teléfono
  --local            lo contrario: solo se entra desde esta máquina
  --host nombre      un nombre tuyo para el panel, detrás de un proxy inverso; varios, separados por comas; none los quita
                     para entrar desde cualquier parte, con Tailscale o con un dominio: fastlane-gui remote
  --headless         solo el comando: sin página, sin puerto y sin servicio; arranca solo cuando hace falta (--page lo contrario)
  --language en|es   el idioma del comando, de la salida y con el que abre el panel
  --yes              instala lo que haga falta sin preguntar
  --uninstall        lo quita de esta máquina y deja ~/.fastlane-gui, con tus datos

Para actualizar: fastlane-gui update, o córrelo otra vez sin opciones. Las recuerda.
TEXT
  else cat <<'TEXT'
Installs fastlane-gui or updates it. The database, your apps, your accounts and whatever is building stay as they are.

  ./install.sh                          everything on this machine
  ./install.sh --server user@host       the panel on a server that is always on; this machine builds

  --docker           on the server, inside a container instead of a systemd service (--no-docker for the opposite)
  --jump user@host   another way to the server, for when it can't be reached directly (a VPN, a bastion)
  --port 4970        the port of the panel
  --lan              opens the panel to the network it lives in, to get in from your phone
  --local            the opposite: only this machine gets in
  --host name        a name of your own for the panel, behind a reverse proxy; several, separated by commas; none removes them
                     to get in from anywhere, with Tailscale or with a domain: fastlane-gui remote
  --headless         only the command: no page, no port and no service; it starts by itself when needed (--page for the opposite)
  --language en|es   the language of the command, of the output, and the one the panel opens in
  --yes              installs what it takes without asking
  --uninstall        removes it from this machine and leaves ~/.fastlane-gui, with your data

To update: fastlane-gui update, or run it again without options. It remembers them.
TEXT
  fi
}

# ── what it is asked ─────────────────────────────────────────────────────────

SERVER='' JUMP='' PORT='' LAN='' DOCKER='' HOSTS='' HEADLESS='' YES='' YES_NODE=''
value() { [ -n "${2:-}" ] || die "$1 needs a value" "A $1 le falta su valor"; }
while [ $# -gt 0 ]; do
  case "$1" in
    --server) value "$@"; SERVER=$2; shift 2;;
    --jump) value "$@"; JUMP=$2; shift 2;;
    --port) value "$@"; PORT=$2; shift 2;;
    --host) value "$@"; HOSTS=$2; shift 2;;
    --language) value "$@"; shift 2;;
    --docker) DOCKER=1; shift;;
    --no-docker) DOCKER=0; shift;;
    --lan) LAN=1; shift;;
    --local) LAN=0; shift;;
    --headless) HEADLESS=1; shift;;
    --page) HEADLESS=0; shift;;
    --yes) YES=1; shift;;
    --uninstall) UNINSTALL=1; shift;;
    -h|--help) usage; exit 0;;
    *) die "$1 is unknown (./install.sh --help)" "No conozco $1 (./install.sh --help)";;
  esac
done
[[ "$SERVER$JUMP" != *[!A-Za-z0-9._@:-]* && "$SERVER" != -* && "$JUMP" != -* ]] || die "The server goes as user@host" "El server va como user@host"
# Twice: before saving them, so a mistake doesn't stay, and after reading them, in case somebody wrote there by hand.
check_values() {
  [[ -z "$PORT" || ( "$PORT" =~ ^[1-9][0-9]{0,4}$ && "$PORT" -le 65535 ) ]] || die "The port has to be a number between 1 and 65535" "El puerto tiene que ser un número entre 1 y 65535"
  [[ "$HOSTS" != *[!A-Za-z0-9.,-]* ]] || die "A name goes as releases.example.com" "Un nombre va como publicaciones.ejemplo.com"
}
check_values
# Without saying it: what needs a page brings it back, and if not, it stays as it was.
if [ -z "$HEADLESS" ]; then
  if [ -n "$SERVER$LAN$HOSTS$DOCKER" ]; then HEADLESS=0
  elif [ -f "$CONFIG" ] && grep -q '"headless": *true' "$CONFIG"; then HEADLESS=1; fi
fi
if [ "$HEADLESS" = 1 ] && { [ -n "$SERVER$LAN$HOSTS$DOCKER" ] || { [ -f "$CONFIG" ] && grep -q '"server": *"' "$CONFIG"; }; }; then
  die "--headless is for this machine alone, without a page to open from another place. With a server, every command works the same without it" "--headless es para esta máquina sola, sin una página que abrir desde otro sitio. Con un server, todos los comandos funcionan igual sin él"
fi
# What another computer says and ends up in a command here: only what looks like a path gets through.
is_path() { [[ "$1" =~ ^/[A-Za-z0-9._/@+-]+$ ]]; }

# ── the programs that stay running ───────────────────────────────────────────

case "$OS" in
  Darwin) ;;
  Linux) [ "$HEADLESS" = 1 ] || { command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; } || die "The page needs systemd with user services. Here you can have everything as a command, without them: ./install.sh --headless. For only the panel, use Docker: docs/homelab.md" "La página necesita systemd con servicios de usuario. Aquí puedes tenerlo todo como comando, sin ellos: ./install.sh --headless. Para solo el panel, usa Docker: docs/homelab.es.md";;
  *) die "It installs on macOS and on Linux" "Se instala en macOS y en Linux";;
esac
if [ "$OS" = Linux ]; then say "! For now fastlane-gui is for macOS. On Linux it only builds Android, as an experiment" "! De momento fastlane-gui es para macOS. En Linux solo compila para Android, como experimento"; fi
UNITS=$HOME/.config/systemd/user

drop() { # what stays running under this name, on this machine
  if [ "$OS" = Darwin ]; then
    [ -f "$HOME/Library/LaunchAgents/$1.plist" ] || return 0
    launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || true
    rm -f "$HOME/Library/LaunchAgents/$1.plist"
  else
    local unit; [ "$1" = "$PANEL" ] && unit=fastlane-gui || unit=fastlane-gui-agent
    [ -f "$UNITS/$unit.service" ] || return 0
    systemctl --user disable --now "$unit" 2>/dev/null || true
    rm -f "$UNITS/$unit.service"
    systemctl --user daemon-reload
  fi
}

# What runs without a service, when there is no page. What is being built goes on.
rest() { if [ -x "$HOME/.local/bin/fastlane-gui" ] && [ -f "$BASE/background.pid" ]; then "$HOME/.local/bin/fastlane-gui" agent stop >/dev/null 2>&1 || true; fi; }

if [ -n "${UNINSTALL:-}" ]; then
  # Without the command nobody could close the way in from outside any more.
  if [ -x "$HOME/.local/bin/fastlane-gui" ] && grep -q '"remote": *{' "$CONFIG" 2>/dev/null; then "$HOME/.local/bin/fastlane-gui" remote off || true; fi
  rest
  drop "$AGENT"
  drop "$PANEL"
  rm -f "$HOME/.local/bin/fastlane-gui"
  rm -rf "${HOME:?}/$LIB"
  say "Removed from this machine. Your apps, your accounts and the history are still in ~/.fastlane-gui." "Quitado de esta máquina. Tus apps, tus cuentas y el historial siguen en ~/.fastlane-gui."
  REMOTE=$(sed -n 's/.*"server": *"\([^"]*\)".*/\1/p' "$CONFIG" 2>/dev/null || true)
  [ -z "$REMOTE" ] || say "The panel is still on $REMOTE. To remove it there: docs/homelab.md" "El panel sigue en $REMOTE. Para quitarlo de ahí: docs/homelab.es.md"
  exit 0
fi

# ── Node, the only thing it needs ────────────────────────────────────────────

# shellcheck disable=SC2016
IS_NEW='process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)'
find_node() {
  local one
  for one in "$(command -v node || true)" /opt/homebrew/bin/node /usr/local/bin/node /home/linuxbrew/.linuxbrew/bin/node; do
    if [ -x "$one" ] && "$one" -e "$IS_NEW" 2>/dev/null; then echo "$one"; return; fi
  done
}
NODE=$(find_node)
if [ -z "$NODE" ]; then
  BREW=$(command -v brew || ls /opt/homebrew/bin/brew /usr/local/bin/brew /home/linuxbrew/.linuxbrew/bin/brew 2>/dev/null | head -1 || true)
  if [ -n "$BREW" ]; then
    if [ -z "$YES" ] && [ -t 0 ]; then
      read -r -p "$(t "It needs Node 24 or newer. Install it with Homebrew? [Y/n] " "Hace falta Node 24 o más nuevo. ¿Lo instalo con Homebrew? [S/n] ")" ANSWER
      case "$ANSWER" in ''|[yYsS]*) YES_NODE=1;; esac
    fi
    if [ -n "$YES$YES_NODE" ]; then "$BREW" install node && NODE=$(find_node); fi
  fi
  [ -n "$NODE" ] || die "Node 24 or newer is missing: https://nodejs.org, or brew install node" "Falta Node 24 o más nuevo: https://nodejs.org, o brew install node"
fi
# A version manager gives another path to every terminal, and this one has to last.
case "$NODE" in *multishells*|*/T/*|*/run/user/*) NODE=$("$NODE" -p 'require("fs").realpathSync(process.execPath)');; esac

# ── the configuration ────────────────────────────────────────────────────────

if [ "$OS" = Linux ] && [ ! -f "$CONFIG" ] && [ -f "$UNITS/fastlane-gui.service" ] && [ -z "$SERVER" ]; then
  die "This server already has the panel that another machine builds for. To build here instead, remove it first: docs/homelab.md" "Este server ya tiene el panel de otra máquina que compila. Para compilar aquí, quítalo primero: docs/homelab.es.md"
fi
mkdir -p "$BASE" && chmod 700 "$BASE"
# The way in from outside is of the panel that there is now. Without a page, or on another server, nobody could close it later.
if [ -x "$HOME/.local/bin/fastlane-gui" ] && grep -q '"remote": *{' "$CONFIG" 2>/dev/null; then
  BEFORE=$(sed -n 's/.*"server": *"\([^"]*\)".*/\1/p' "$CONFIG" | head -1)
  if [ "$HEADLESS" = 1 ] || { [ -n "$SERVER" ] && [ "$SERVER" != "$BEFORE" ]; }; then "$HOME/.local/bin/fastlane-gui" remote off || true; fi
fi
# The token of this machine is made up here. It never shows, and the panel only keeps its hash.
[ "$HEADLESS" = 1 ] || rest
HASH=$(SERVER=$SERVER JUMP=$JUMP PORT=$PORT LAN=$LAN DOCKER=$DOCKER HOSTS=$HOSTS HEADLESS=$HEADLESS SPEAK=$SPEAK SOURCE=$SOURCE "$NODE" - "$CONFIG" <<'JS'
const { randomBytes, createHash } = require('node:crypto');
const fs = require('node:fs');
const file = process.argv[2];
const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { port: 4970 };
const { SERVER, JUMP, PORT, LAN, DOCKER, HOSTS, HEADLESS, SPEAK, SOURCE } = process.env;
if (SERVER) config.server = SERVER;
if (JUMP) config.jump = JUMP;
if (PORT) config.port = Number(PORT);
if (LAN) config.lan = LAN === '1';
if (DOCKER) config.docker = DOCKER === '1';
if (HEADLESS) config.headless = HEADLESS === '1';
if (HOSTS) config.hosts = HOSTS === 'none' ? [] : HOSTS.toLowerCase().split(',').filter(Boolean);
Object.assign(config, { language: SPEAK, source: SOURCE });
config.token ??= randomBytes(32).toString('base64url');
fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
console.log(createHash('sha256').update(config.token).digest('hex'));
JS
)
read_config() { "$NODE" -p "String(JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).$1 ?? '')"; }
SERVER=$(read_config server) PORT=$(read_config port) LAN=$(read_config lan) DOCKER=$(read_config docker) HOSTS=$(read_config hosts)
check_values
[ -n "$PORT" ] || PORT=4970
[ "$LAN" = true ] && ADDRESS=0.0.0.0 || ADDRESS=127.0.0.1

# ── the panel, on a server ───────────────────────────────────────────────────

if [ -n "$SERVER" ]; then
  say "→ the panel, on $SERVER" "→ el panel, en $SERVER"
  # ssh the way the agent does it, jump included.
  SSH=(ssh -o BatchMode=yes -o ConnectTimeout=8)
  JUMP=$(read_config jump)
  WAIT=(-z -w 3); [ "$OS" = Darwin ] && WAIT+=(-G 3)
  if [ -n "$JUMP" ] && ! nc "${WAIT[@]}" "${SERVER#*@}" 22 >/dev/null 2>&1; then SSH+=(-J "$JUMP"); fi
  "${SSH[@]}" "$SERVER" "mkdir -p ~/$LIB ~/.config/systemd/user && mkdir -p -m 700 ~/.local/share/fastlane-gui" || die "Couldn't get into $SERVER by ssh with your key. Try: ssh-copy-id $SERVER" "No pude entrar a $SERVER por ssh con tu llave. Prueba: ssh-copy-id $SERVER"
  # shellcheck disable=SC2016
  REMOTE_HOME=$("${SSH[@]}" "$SERVER" 'printf %s "$HOME"') || true
  is_path "$REMOTE_HOME" || die "Couldn't make out your home folder on $SERVER" "No entiendo cuál es tu carpeta personal en $SERVER"
  # shellcheck disable=SC2016
  REMOTE_NODE=$("${SSH[@]}" "$SERVER" 'bash -lc '\''stable=$HOME/.local/share/fnm/aliases/default/bin/node; if [ -x "$stable" ]; then echo "$stable"; else readlink -f "$(command -v node)"; fi'\''' 2>/dev/null) || true
  if ! is_path "$REMOTE_NODE" || ! "${SSH[@]}" "$SERVER" "$REMOTE_NODE -e '$IS_NEW'"; then REMOTE_NODE=''; fi
  HAS_DOCKER=$("${SSH[@]}" "$SERVER" 'docker compose version >/dev/null 2>&1 && docker info >/dev/null 2>&1 && echo yes') || true
  if [ -z "$DOCKER" ] && [ -z "$REMOTE_NODE" ] && [ "$HAS_DOCKER" = yes ]; then
    say "  no Node 24 there, but it has Docker: it goes in a container" "  ahí no hay Node 24, pero sí Docker: va en un contenedor"
    DOCKER=true
  fi
  "$NODE" - "$CONFIG" "$REMOTE_HOME/.local/share/fastlane-gui/panel.sock" "$DOCKER" <<'JS'
const fs = require('node:fs');
const [, , file, serverSocket, docker] = process.argv;
fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), serverSocket, docker: docker === 'true' }, null, 2) + '\n', { mode: 0o600 });
JS
  # With tar, which is on every server. The new one arrives whole next to the old one, and then takes its place.
  COPYFILE_DISABLE=1 tar --no-xattrs -cf - server shared web package.json Dockerfile compose.yaml .dockerignore | "${SSH[@]}" "$SERVER" "rm -rf ~/$LIB.new && mkdir -p ~/$LIB.new && tar -xof - -C ~/$LIB.new && rm -rf ~/$LIB && mv ~/$LIB.new ~/$LIB" || die "Couldn't copy the panel to $SERVER" "No pude copiar el panel a $SERVER"
  if [ "$DOCKER" = true ]; then
    [ "$HAS_DOCKER" = yes ] || die "$SERVER has no Docker with compose, or your user can't use it: https://docs.docker.com/engine/install" "En $SERVER no hay Docker con compose, o tu usuario no puede usarlo: https://docs.docker.com/engine/install"
    "${SSH[@]}" "$SERVER" "systemctl --user disable --now fastlane-gui >/dev/null 2>&1; rm -f ~/.config/systemd/user/fastlane-gui.service; cd ~/$LIB && printf 'FASTLANE_GUI_USER=%s:%s\nFASTLANE_GUI_ADDRESS=$ADDRESS\nFASTLANE_GUI_PORT=$PORT\nFASTLANE_GUI_HOSTS=$HOSTS\nFASTLANE_GUI_DATA=%s\n' \"\$(id -u)\" \"\$(id -g)\" \"\$HOME/.local/share/fastlane-gui\" > compose.env && docker compose --env-file compose.env build -q && docker compose --env-file compose.env run --rm -T panel node server/main.mjs token mac $HASH >/dev/null && docker compose --env-file compose.env up -d --remove-orphans" || die "The panel didn't start. Look there: docker logs fastlane-gui" "El panel no arrancó. Mira ahí: docker logs fastlane-gui"
  else
    [ -n "$REMOTE_NODE" ] || die "$SERVER needs Node 24 or newer, or Docker: https://nodejs.org" "En $SERVER hace falta Node 24 o más nuevo, o Docker: https://nodejs.org"
    [ "$HAS_DOCKER" != yes ] || "${SSH[@]}" "$SERVER" "cd ~/$LIB && docker compose down >/dev/null 2>&1" || true
    sed -e "s|__NODE__|$REMOTE_NODE|" -e "s|__PORT__|$PORT|" -e "s|__HOST__|$ADDRESS|" -e "s|__HOSTS__|$HOSTS|" -e "s|__SOCKET__|%h/.local/share/fastlane-gui/panel.sock|" server/fastlane-gui.service.template | "${SSH[@]}" "$SERVER" 'cat > ~/.config/systemd/user/fastlane-gui.service'
    "${SSH[@]}" "$SERVER" "$REMOTE_NODE ~/$LIB/server/main.mjs token mac $HASH >/dev/null; systemctl --user daemon-reload; systemctl --user enable -q fastlane-gui; systemctl --user restart fastlane-gui; sleep 1; systemctl --user is-active -q fastlane-gui" || die "The panel didn't start. Look there: journalctl --user -u fastlane-gui" "El panel no arrancó. Mira ahí: journalctl --user -u fastlane-gui"
    "${SSH[@]}" "$SERVER" 'loginctl show-user "$USER" -p Linger --value 2>/dev/null' | grep -q yes || say "! So it stays on when you are not signed in on $SERVER, run there: sudo loginctl enable-linger \$USER" "! Para que siga encendido sin que entres a $SERVER, corre ahí: sudo loginctl enable-linger \$USER"
  fi
fi

# ── the agent and the command, here ──────────────────────────────────────────

say "→ the agent and the command, on this machine" "→ el agente y el comando, en esta máquina"
mkdir -p "$HOME/$LIB" "$HOME/.local/bin"
# File by file, over the ones that are there: what is building goes on, and it works from inside this folder.
"$NODE" - "$SOURCE" "$HOME/$LIB" agent bin cli recipes server shared web package.json AGENTS.md <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const [, , from, to, ...parts] = process.argv;
const isFolder = (file) => fs.statSync(file).isDirectory();
const wanted = parts.flatMap((part) => (isFolder(path.join(from, part)) ? fs.readdirSync(path.join(from, part), { recursive: true }).map((file) => path.join(part, file)) : [part]))
  .filter((file) => path.basename(file) !== 'report.xml' && !isFolder(path.join(from, file)));
for (const file of wanted) {
  const target = path.join(to, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(from, file), `${target}.new`);
  fs.renameSync(`${target}.new`, target);
}
for (const file of fs.readdirSync(to, { recursive: true })) if (!wanted.includes(file) && !isFolder(path.join(to, file))) fs.rmSync(path.join(to, file));
JS
ln -sf "$HOME/$LIB/bin/fastlane-gui" "$HOME/.local/bin/fastlane-gui"

# Leaves a program running, now and at every login.
keep() {
  local label=$1 program=$2 log=$3 host=$4
  if [ "$OS" = Darwin ]; then
    local plist="$HOME/Library/LaunchAgents/$label.plist"
    mkdir -p "$HOME/Library/LaunchAgents"
    sed -e "s|__LABEL__|$label|" -e "s|__NODE__|$NODE|" -e "s|__PROGRAM__|$program|" -e "s|__LOG__|$log|g" -e "s|__PORT__|$PORT|" -e "s|__HOST__|$host|" -e "s|__HOSTS__|$HOSTS|" -e "s|__HOME__|$HOME|g" agent/launchd.plist.template > "$plist.new"
    if cmp -s "$plist.new" "$plist" && launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1; then
      rm "$plist.new"
      launchctl kickstart -k "gui/$(id -u)/$label"
    else
      mv "$plist.new" "$plist"
      launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
      for _ in 1 2 3 4 5; do launchctl bootstrap "gui/$(id -u)" "$plist" 2>/dev/null && break; sleep 1; done
    fi
    return
  fi
  mkdir -p "$UNITS"
  if [ "$label" = "$PANEL" ]; then
    sed -e "s|__NODE__|$NODE|" -e "s|__PORT__|$PORT|" -e "s|__HOST__|$host|" -e "s|__HOSTS__|$HOSTS|" -e "s|__SOCKET__|%h/.fastlane-gui/panel.sock|" server/fastlane-gui.service.template > "$UNITS/fastlane-gui.service"
    systemctl --user daemon-reload; systemctl --user enable -q fastlane-gui; systemctl --user restart fastlane-gui
  else
    sed -e "s|__NODE__|$NODE|" agent/fastlane-gui-agent.service.template > "$UNITS/fastlane-gui-agent.service"
    systemctl --user daemon-reload; systemctl --user enable -q fastlane-gui-agent; systemctl --user restart fastlane-gui-agent
  fi
}
if [ -z "$SERVER" ]; then
  if [ "$OS" = Darwin ]; then DATA=$BASE/panel; else DATA=$HOME/.local/share/fastlane-gui; fi
  FASTLANE_GUI_DATA="$DATA" "$NODE" "$HOME/$LIB/server/main.mjs" token mac "$HASH" >/dev/null
  if [ "$HEADLESS" = 1 ]; then
    drop "$PANEL"
    # The one that was running is of the version from before. The next command starts this one.
    rest
  else
    keep "$PANEL" server/main.mjs panel "$ADDRESS"
  fi
elif [ "$OS" = Darwin ]; then
  [ ! -f "$HOME/Library/LaunchAgents/$PANEL.plist" ] || drop "$PANEL"
else
  [ ! -f "$UNITS/fastlane-gui.service" ] || drop "$PANEL"
fi
if [ "$HEADLESS" = 1 ]; then drop "$AGENT"; else keep "$AGENT" agent/main.mjs agent ""; fi
if [ "$OS" = Linux ] && [ "$HEADLESS" != 1 ] && ! loginctl show-user "$USER" -p Linger --value 2>/dev/null | grep -q yes; then
  say "! So it stays on when you are not signed in, run: sudo loginctl enable-linger \$USER" "! Para que siga encendido sin tu sesión abierta, corre: sudo loginctl enable-linger \$USER"
fi

# ── ready ────────────────────────────────────────────────────────────────────

COMMAND=$HOME/.local/bin/fastlane-gui
connected() { "$COMMAND" --json 2>/dev/null | "$NODE" -e 'let all = ""; process.stdin.on("data", (one) => (all += one)).on("end", () => { try { process.exit(JSON.parse(all).agent.online ? 0 : 1); } catch { process.exit(1); } })'; }
LATE=$((SECONDS + 60))
until connected; do
  [ $SECONDS -lt $LATE ] || die "The agent hasn't connected yet. Look at: fastlane-gui agent logs" "El agente no se ha conectado todavía. Mira: fastlane-gui agent logs"
  sleep 1
done
# `fastlane-gui phone` runs this in the middle of something else, and has the last word.
[ -z "${FASTLANE_GUI_BRIEF:-}" ] || exit 0
case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *)
    case "${SHELL:-}" in *zsh) PROFILE=$HOME/.zshrc;; *) PROFILE=$HOME/.bashrc;; esac
    # shellcheck disable=SC2016
    say "! To use the command fastlane-gui, add this line to $PROFILE and open another terminal:" "! Para usar el comando fastlane-gui, agrega esta línea a $PROFILE y abre otra terminal:"
    # shellcheck disable=SC2016
    echo '    export PATH="$HOME/.local/bin:$PATH"';;
esac
TO=$("$NODE" -p "String(JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).remote?.to ?? '')")
if [ -n "$TO" ] && [ "$TO" != "$PORT" ]; then say "! The way in from outside still goes to port $TO. To fix it: fastlane-gui remote" "! La entrada desde fuera todavía va al puerto $TO. Para arreglarlo: fastlane-gui remote"; fi
echo
"$COMMAND" doctor || true
echo
if [ "$HEADLESS" = 1 ]; then say "Ready. Everything is a command: fastlane-gui help" "Listo. Todo es un comando: fastlane-gui help"
elif "$COMMAND" --json 2>/dev/null | grep -q '"hasPassword": *false'; then
  # Without a password nobody gets into the page, not even from here. It is the first thing, so it opens where it is created.
  say "Ready. The first thing is to create your password:" "Listo. Lo primero es crear tu contraseña:"
  if [ -t 0 ] && [ -t 1 ]; then "$COMMAND" open || true; else echo "    fastlane-gui open"; fi
else say "Ready. Open it with: fastlane-gui open" "Listo. Ábrelo con: fastlane-gui open"; fi
