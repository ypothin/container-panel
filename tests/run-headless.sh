#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# SPDX-FileCopyrightText: 2026 potpot
# Runs container-panel + the harness in an isolated headless GNOME Shell.
# CP_SHELL_IMAGE=fedora:40 runs it on that Fedora's GNOME Shell (40 = GNOME 46).
# Isolated: own D-Bus session, dconf and extensions dir.
# Creates test containers on the local Podman: cp-test, a fake compose project
# cp-demo and a project with dependencies cp-dc. Remove them after:
#   podman rm -f cp-test cp-demo-web-1 cp-demo-db-1 cp-dc-web-1 cp-dc-mig-1 cp-dc-db-1 \
#     cp-crash cp-oom cp-unh cp-term cp-vol-ctr cp-rm-app cp-rm-db && podman volume rm cp-vol-used cp-vol-unused
set -euo pipefail
cd "$(dirname "$0")/.."

A=docker.io/library/alpine

# Test container: healthcheck + short stop timeout so 'stop' is visible but quick.
if ! podman container exists cp-test; then
  podman run -d --name cp-test -p 18080:80 --stop-timeout 3 \
    --health-cmd true --health-interval 2s docker.io/library/alpine sleep infinity >/dev/null
fi
podman start cp-test >/dev/null

# A fake compose project (same labels as docker compose / podman-compose).
for svc in web db; do
  podman container exists cp-demo-$svc-1 || podman run -d --name cp-demo-$svc-1 --stop-timeout 2 \
    --label com.docker.compose.project=cp-demo --label com.docker.compose.service=$svc \
    docker.io/library/alpine sleep infinity >/dev/null
  podman start cp-demo-$svc-1 >/dev/null
done

# Notification scenario (started by the harness): crash, OOM, unhealthy; and
# cp-term, running, exits 1 on SIGTERM: stopped from the menu, it must not notify.
podman rm -f -t 0 cp-crash cp-oom cp-unh cp-term >/dev/null 2>&1 || true
podman create --name cp-crash $A sh -c 'sleep 1; exit 3' >/dev/null
podman create --name cp-oom --memory 8m $A sh -c 'x=0123456789; while :; do x=$x$x; done' >/dev/null
podman create --name cp-unh --health-cmd false --health-interval 1s --health-retries 1 $A sleep infinity >/dev/null
podman run -d --name cp-term --stop-timeout 5 $A sh -c 'trap "exit 1" TERM; sleep infinity & wait' >/dev/null

# A compose project with dependencies, created stopped (recreated each run so
# the db healthcheck delay is real): db <- mig (must exit 0) <- web.
L="--stop-timeout 1 --label com.docker.compose.project=cp-dc"
A=docker.io/library/alpine
# Volumes: cp-vol-used mounted by cp-vol-ctr; cp-vol-unused removed from the menu.
podman volume exists cp-vol-unused || podman volume create cp-vol-unused >/dev/null
podman container exists cp-vol-ctr || podman run -d --name cp-vol-ctr -v cp-vol-used:/data $A sleep infinity >/dev/null
# Removal: cp-rm-db is required by cp-rm-app (refused), cp-rm-app has an anonymous volume.
podman rm -f -t 0 cp-rm-app cp-rm-db >/dev/null 2>&1 || true
podman create --name cp-rm-db $A true >/dev/null
podman create --name cp-rm-app --requires cp-rm-db -v /scratch $A true >/dev/null
echo "cp-rm-app anonymous volume: $(podman inspect cp-rm-app --format '{{range .Mounts}}{{.Name}}{{end}}')"

podman rm -f -t 0 cp-dc-db-1 cp-dc-mig-1 cp-dc-web-1 >/dev/null 2>&1 || true
podman create --name cp-dc-db-1 $L --label com.docker.compose.service=db \
  --health-cmd 'test -f /tmp/ready' --health-interval 1s $A \
  sh -c 'sleep 4; touch /tmp/ready; exec sleep infinity' >/dev/null
podman create --name cp-dc-mig-1 $L --label com.docker.compose.service=mig \
  --label com.docker.compose.depends_on=db:service_healthy:false $A sh -c 'sleep 1; exit 0' >/dev/null
podman create --name cp-dc-web-1 $L --label com.docker.compose.service=web \
  --label 'com.docker.compose.depends_on=mig:service_completed_successfully:false,db:service_healthy:false' \
  $A sleep infinity >/dev/null
glib-compile-schemas schemas/
tools/compile-po.sh
FILTER="harness|container-panel|JS ERROR|JS WARNING|Gjs-CRITICAL|already disposed|TypeError|ReferenceError"

if [ -n "${CP_SHELL_IMAGE:-}" ]; then
  # Another GNOME Shell version, from a Fedora image (e.g. CP_SHELL_IMAGE=fedora:42
  # for GNOME 48). The Shell runs in a container as you, against your Podman
  # through its socket. Version validation is off so that versions not yet in
  # metadata.json can be tested.
  tag="cp-shell-test:${CP_SHELL_IMAGE##*:}"
  if ! podman image exists "$tag"; then
    printf 'FROM registry.fedoraproject.org/%s\nRUN dnf install -y --setopt=install_weak_deps=False gnome-shell dbus-daemon glib2 gettext mesa-dri-drivers && dnf clean all\n' \
      "$CP_SHELL_IMAGE" | podman build -q -t "$tag" -f - . >/dev/null
  fi
  sock="${XDG_RUNTIME_DIR}/podman/podman.sock"
  podman run --rm --userns=keep-id --user "$(id -u):$(id -g)" --security-opt label=disable \
    -v "$PWD":/src:ro -v "$sock":/run/podman-host/podman.sock \
    -v /run/dbus/system_bus_socket:/run/dbus/system_bus_socket \
    -e DOCKER_HOST=unix:///run/podman-host/podman.sock "$tag" bash -c '
      set -e
      export HOME=/tmp/home XDG_RUNTIME_DIR=/tmp/xdg-run
      mkdir -p -m 700 "$HOME" "$XDG_RUNTIME_DIR"
      EXT=$HOME/.local/share/gnome-shell/extensions
      mkdir -p "$EXT"
      cp -r /src "$EXT/container-panel@ypothin.github.io"
      ln -s "$EXT/container-panel@ypothin.github.io/tests/harness@container-panel" "$EXT/harness@container-panel"
      echo "[harness] shell: $(gnome-shell --version)"
      dbus-run-session -- bash -c "
        gsettings set org.gnome.shell disable-user-extensions false
        gsettings set org.gnome.shell disable-extension-version-validation true
        gsettings set org.gnome.shell enabled-extensions \"[\\\"container-panel@ypothin.github.io\\\", \\\"harness@container-panel\\\"]\"
        timeout 100 gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800 \
          --wayland-display=cp-headless-wl 2>&1 || true"
    ' 2>&1 | grep -E "$FILTER|shell:" | grep -v "^.*Loaded extension" || true
  exit 0
fi

ROOT=$(mktemp -d "${TMPDIR:-/tmp}/cp-headless.XXXX")
trap 'rm -rf "$ROOT"' EXIT
EXT="$ROOT/data/gnome-shell/extensions"
mkdir -p "$EXT" "$ROOT/config"
ln -s "$PWD" "$EXT/container-panel@ypothin.github.io"
ln -s "$PWD/tests/harness@container-panel" "$EXT/harness@container-panel"

export XDG_DATA_HOME="$ROOT/data" XDG_CONFIG_HOME="$ROOT/config"
dbus-run-session -- bash -c '
  gsettings set org.gnome.shell disable-user-extensions false
  gsettings set org.gnome.shell enabled-extensions "[\"container-panel@ypothin.github.io\", \"harness@container-panel\"]"
  timeout 92 gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800 \
      --wayland-display=cp-headless-wl 2>&1 || true
' 2>&1 | grep -E "$FILTER" | grep -v "^.*Loaded extension" || true
