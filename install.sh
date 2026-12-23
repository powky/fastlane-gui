#!/bin/bash
# Installs fastlane-gui on the Mac that compiles, or updates it. The panel goes on this same Mac or on a server.

set -euo pipefail
cd "$(dirname "$0")"
LIB=.local/lib/fastlane-gui
BASE=$HOME/.fastlane-gui
CONFIG=$BASE/config.json
AGENT=fastlane-gui.agent
PANEL=fastlane-gui.panel

usage() {
  cat <<'TEXT'
Instala fastlane-gui o lo actualiza. La base, tus apps, tus cuentas y lo que esté compilando se quedan como están.

  ./install.sh                          todo en esta Mac
  ./install.sh --server user@host       el panel en un server Linux siempre encendido; esta Mac compila

  --jump user@host   otro camino al server, para cuando no se llega directo (una VPN, un bastión)
  --port 4970        el puerto del panel
  --lan              abre el panel a la red de donde vive, para entrar desde el teléfono
  --local            lo contrario: solo se entra desde esta Mac
  --uninstall        lo quita de esta Mac y deja ~/.fastlane-gui, con tus datos

Para actualizar, córrelo otra vez sin opciones: las recuerda.
TEXT
}

# What another computer says and ends up in a command here: only what looks like a path gets through.
is_path() { [[ "$1" =~ ^/[A-Za-z0-9._/@+-]+$ ]]; }

die() { echo "✖ $*" >&2; exit 1; }
[ "$(uname)" = Darwin ] || die "Esto se instala desde la Mac que compila"
NODE=$(command -v node) || die "Falta Node 24 o más nuevo: https://nodejs.org"
"$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' || die "Hace falta Node 24 o más nuevo; tienes $("$NODE" -v)"
command -v fastlane >/dev/null || echo "! No encuentro fastlane. Instálalo antes de publicar: brew install fastlane"
# A version manager gives another path to every terminal, and this one has to last.
case "$NODE" in *multishells*|*/T/*) NODE=$("$NODE" -p 'require("fs").realpathSync(process.execPath)');; esac

uninstall() {
  for label in "$AGENT" "$PANEL"; do
    launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
    rm -f "$HOME/Library/LaunchAgents/$label.plist"
  done
  rm -f "$HOME/.local/bin/fastlane-gui"
  rm -rf "${HOME:?}/$LIB"
  echo "Quitado de esta Mac. Tus apps, tus cuentas y el historial siguen en ~/.fastlane-gui."
  exit 0
}

SERVER= JUMP= PORT= LAN=
while [ $# -gt 0 ]; do
  case "$1" in
    --server) SERVER=${2:?falta user@host}; shift 2;;
    --jump) JUMP=${2:?falta user@host}; shift 2;;
    --port) PORT=${2:?falta el puerto}; shift 2;;
    --lan) LAN=1; shift;;
    --local) LAN=0; shift;;
    --uninstall) uninstall;;
    -h|--help) usage; exit 0;;
    *) die "No conozco $1 (./install.sh --help)";;
  esac
done

mkdir -p -m 700 "$BASE"
# The token of this Mac is made up here. It never shows, and the panel only keeps its hash.
HASH=$(SERVER=$SERVER JUMP=$JUMP PORT=$PORT LAN=$LAN "$NODE" - "$CONFIG" <<'JS'
const { randomBytes, createHash } = require('node:crypto');
const fs = require('node:fs');
const file = process.argv[2];
const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { port: 4970 };
const { SERVER, JUMP, PORT, LAN } = process.env;
if (SERVER) config.server = SERVER;
if (JUMP) config.jump = JUMP;
if (PORT) config.port = Number(PORT);
if (LAN) config.lan = LAN === '1';
config.token ??= randomBytes(32).toString('base64url');
fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
console.log(createHash('sha256').update(config.token).digest('hex'));
JS
)
read_config() { "$NODE" -p "JSON.parse(require('fs').readFileSync('$CONFIG','utf8')).$1 ?? ''"; }
SERVER=$(read_config server) PORT=$(read_config port) LAN=$(read_config lan)
[[ "$PORT" =~ ^[0-9]{1,5}$ ]] || die "El puerto tiene que ser un número"
[ "$LAN" = true ] && ADDRESS=0.0.0.0 || ADDRESS=127.0.0.1

if [ -n "$SERVER" ]; then
  echo "→ el panel, en $SERVER"
  # ssh the way the agent does it, jump included.
  SSH=(ssh -o BatchMode=yes -o ConnectTimeout=8)
  JUMP=$(read_config jump)
  if [ -n "$JUMP" ] && ! nc -z -G 3 -w 3 "${SERVER#*@}" 22 >/dev/null 2>&1; then SSH+=(-J "$JUMP"); fi
  "${SSH[@]}" "$SERVER" "mkdir -p ~/$LIB ~/.config/systemd/user" || die "No pude entrar a $SERVER por ssh con tu llave"
  # shellcheck disable=SC2016
  REMOTE_NODE=$("${SSH[@]}" "$SERVER" 'bash -lc '\''stable=$HOME/.local/share/fnm/aliases/default/bin/node; if [ -x "$stable" ]; then echo "$stable"; else readlink -f "$(command -v node)"; fi'\''') || true
  is_path "$REMOTE_NODE" || die "No encuentro Node 24 o más nuevo en $SERVER: https://nodejs.org"
  "${SSH[@]}" "$SERVER" "$REMOTE_NODE -e 'process.exit(Number(process.versions.node.split(\".\")[0]) >= 24 ? 0 : 1)'" || die "En $SERVER hace falta Node 24 o más nuevo"
  # shellcheck disable=SC2016
  REMOTE_HOME=$("${SSH[@]}" "$SERVER" 'printf %s "$HOME"') || true
  is_path "$REMOTE_HOME" || die "No entiendo cuál es tu carpeta personal en $SERVER"
  "$NODE" - "$CONFIG" "$REMOTE_HOME/.local/share/fastlane-gui/panel.sock" <<'JS'
const fs = require('node:fs');
const [, , file, serverSocket] = process.argv;
fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), serverSocket }, null, 2) + '\n', { mode: 0o600 });
JS
  rsync -a --delete -e "$(printf '%q ' "${SSH[@]}")" server shared web package.json "$SERVER:$LIB/"
  sed -e "s|__NODE__|$REMOTE_NODE|" -e "s|__PORT__|$PORT|" -e "s|__HOST__|$ADDRESS|" server/fastlane-gui.service.template | "${SSH[@]}" "$SERVER" 'cat > ~/.config/systemd/user/fastlane-gui.service'
  "${SSH[@]}" "$SERVER" "$REMOTE_NODE ~/$LIB/server/main.mjs token mac $HASH >/dev/null; systemctl --user daemon-reload; systemctl --user enable -q fastlane-gui; systemctl --user restart fastlane-gui; sleep 1; systemctl --user is-active -q fastlane-gui" || die "El panel no arrancó: mira journalctl --user -u fastlane-gui en $SERVER"
  "${SSH[@]}" "$SERVER" 'loginctl show-user "$USER" -p Linger --value 2>/dev/null' | grep -q yes || echo "! Para que siga encendido sin que entres a $SERVER, corre ahí: sudo loginctl enable-linger \$USER"
fi

echo "→ el agente y el comando, en esta Mac"
mkdir -p "$HOME/$LIB" "$HOME/.local/bin" "$HOME/Library/LaunchAgents"
rsync -a --delete --exclude report.xml agent shared recipes bin server web package.json "$HOME/$LIB/"
ln -sf "$HOME/$LIB/bin/fastlane-gui" "$HOME/.local/bin/fastlane-gui"

# Leaves a program running, now and at every login.
keep() {
  local label=$1 program=$2 log=$3 host=$4 plist="$HOME/Library/LaunchAgents/$1.plist"
  sed -e "s|__LABEL__|$label|" -e "s|__NODE__|$NODE|" -e "s|__PROGRAM__|$program|" -e "s|__LOG__|$log|g" -e "s|__PORT__|$PORT|" -e "s|__HOST__|$host|" -e "s|__HOME__|$HOME|g" agent/launchd.plist.template > "$plist.new"
  if cmp -s "$plist.new" "$plist" && launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1; then
    rm "$plist.new"
    launchctl kickstart -k "gui/$(id -u)/$label"
  else
    mv "$plist.new" "$plist"
    launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
    for _ in 1 2 3 4 5; do launchctl bootstrap "gui/$(id -u)" "$plist" 2>/dev/null && break; sleep 1; done
  fi
}
if [ -z "$SERVER" ]; then
  FASTLANE_GUI_DATA="$BASE/panel" "$NODE" "$HOME/$LIB/server/main.mjs" token mac "$HASH" >/dev/null
  keep "$PANEL" server/main.mjs panel "$ADDRESS"
elif [ -f "$HOME/Library/LaunchAgents/$PANEL.plist" ]; then
  launchctl bootout "gui/$(id -u)/$PANEL" 2>/dev/null || true
  rm "$HOME/Library/LaunchAgents/$PANEL.plist"
fi
keep "$AGENT" agent/main.mjs agent ""

for _ in $(seq 1 25); do
  sleep 1
  if "$HOME/.local/bin/fastlane-gui" 2>/dev/null | grep -q '^Mac conectada'; then
    echo "Listo. Ábrelo con: fastlane-gui open"
    case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "! Agrega ~/.local/bin a tu PATH para usar el comando fastlane-gui";; esac
    exit 0
  fi
done
die "El agente no se ha conectado todavía: fastlane-gui agent logs"
