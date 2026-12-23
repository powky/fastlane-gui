#!/bin/bash
# The short way in, for macOS and Linux:
#
#   curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/powky/fastlane-gui/main/get.sh | bash -s -- --server user@host
#
# It brings the repository to ~/.fastlane-gui/source and runs its install.sh with the same options.

set -euo pipefail

main() {
  local target=${FASTLANE_GUI_SOURCE:-$HOME/.fastlane-gui/source}
  command -v git >/dev/null || { echo "✖ git is missing. On a Mac: xcode-select --install" >&2; exit 1; }
  if [ -d "$target/.git" ]; then
    git -C "$target" pull --ff-only --quiet
  else
    mkdir -p "$(dirname "$target")"
    chmod 700 "$(dirname "$target")"
    git clone --quiet --depth 1 https://github.com/powky/fastlane-gui.git "$target"
  fi
  # This script comes through a pipe, and the installer may have something to ask.
  if [ ! -t 0 ] && { : </dev/tty; } 2>/dev/null; then exec "$target/install.sh" "$@" </dev/tty; fi
  exec "$target/install.sh" "$@"
}

# At the end, so a download cut in half runs nothing.
main "$@"
