#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# SPDX-FileCopyrightText: 2026 potpot
# Opens a GNOME Shell in a window (mutter-devkit) running the current code of
# the extension. Close the window and run again to test the latest changes:
# no logout needed.
#
# Your real session is untouched: settings live in a separate dconf database
# (~/.config/dconf/container_panel_nested), where only this extension is enabled.
#
# Usage: tools/run-nested.sh [--reset] [--size WxH]
#   --reset      start from default settings (deletes the nested dconf database)
#   --size WxH   window size, default 1600x900
set -euo pipefail
cd "$(dirname "$0")/.."

UUID=$(sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' metadata.json)
DB_NAME=container_panel_nested  # no hyphens: dconf puts it in a D-Bus object path
SIZE=1600x900

while [[ $# -gt 0 ]]; do
  case "$1" in
    --reset) rm -f "${XDG_CONFIG_HOME:-$HOME/.config}/dconf/$DB_NAME"; shift ;;
    --size) SIZE="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

if [[ ! -x /usr/libexec/mutter-devkit ]]; then
  echo "mutter-devkit is missing: sudo dnf install mutter-devkit" >&2
  exit 1
fi

# The nested shell loads extensions from the real folder: make sure we are linked.
[[ -L "$HOME/.local/share/gnome-shell/extensions/$UUID" ]] || tools/install-dev.sh >/dev/null
glib-compile-schemas schemas/
tools/compile-po.sh

PROFILE=$(mktemp "${TMPDIR:-/tmp}/cp-dconf-profile.XXXX")
trap 'rm -f "$PROFILE"' EXIT
echo "user-db:$DB_NAME" > "$PROFILE"

export DCONF_PROFILE="$PROFILE" UUID SIZE
echo "Nested GNOME Shell starting (close the window to quit)."
echo "Extension logs are shown below."
dbus-run-session -- bash -c '
  gsettings set org.gnome.shell disable-user-extensions false
  gsettings set org.gnome.shell enabled-extensions "[\"$UUID\"]"
  gsettings set org.gnome.shell welcome-dialog-last-shown-version "999"
  gnome-shell --devkit --wayland --virtual-monitor "$SIZE" 2>&1
' 2>&1 | grep --line-buffered -E "$UUID|container-panel|JS ERROR|JS WARNING|Gjs-CRITICAL|already disposed" || true
