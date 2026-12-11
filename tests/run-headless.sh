#!/usr/bin/env bash
# Runs container-panel + the harness in an isolated headless GNOME Shell.
# Isolated: own D-Bus session, dconf and extensions dir.
# Creates/starts a container named cp-test on the local Podman (remove it after:
# podman rm -f cp-test).
set -euo pipefail
cd "$(dirname "$0")/.."

# Test container: healthcheck + short stop timeout so 'stop' is visible but quick.
if ! podman container exists cp-test; then
  podman run -d --name cp-test -p 18080:80 --stop-timeout 3 \
    --health-cmd true --health-interval 2s docker.io/library/alpine sleep infinity >/dev/null
fi
podman start cp-test >/dev/null
ROOT=$(mktemp -d "${TMPDIR:-/tmp}/cp-headless.XXXX")
trap 'rm -rf "$ROOT"' EXIT
EXT="$ROOT/data/gnome-shell/extensions"
mkdir -p "$EXT" "$ROOT/config"
glib-compile-schemas schemas/
ln -s "$PWD" "$EXT/container-panel@th3_cre4tor"
ln -s "$PWD/tests/harness@container-panel" "$EXT/harness@container-panel"

export XDG_DATA_HOME="$ROOT/data" XDG_CONFIG_HOME="$ROOT/config"
dbus-run-session -- bash -c '
  gsettings set org.gnome.shell disable-user-extensions false
  gsettings set org.gnome.shell enabled-extensions "[\"container-panel@th3_cre4tor\", \"harness@container-panel\"]"
  timeout 36 gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800 \
      --wayland-display=cp-headless-wl 2>&1 || true
' 2>&1 | grep -E "harness|container-panel|JS ERROR|JS WARNING|Gjs-CRITICAL|already disposed|TypeError|ReferenceError" \
  | grep -v "^.*Loaded extension" || true
