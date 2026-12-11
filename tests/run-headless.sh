#!/usr/bin/env bash
# Runs container-panel + the harness in an isolated headless GNOME Shell.
# Isolated: own D-Bus session, dconf and extensions dir.
# Creates test containers on the local Podman: cp-test, a fake compose project
# cp-demo and a project with dependencies cp-dc. Remove them after:
#   podman rm -f cp-test cp-demo-web-1 cp-demo-db-1 cp-dc-db-1 cp-dc-mig-1 cp-dc-web-1
set -euo pipefail
cd "$(dirname "$0")/.."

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

# A compose project with dependencies, created stopped (recreated each run so
# the db healthcheck delay is real): db <- mig (must exit 0) <- web.
L="--stop-timeout 1 --label com.docker.compose.project=cp-dc"
A=docker.io/library/alpine
podman rm -f -t 0 cp-dc-db-1 cp-dc-mig-1 cp-dc-web-1 >/dev/null 2>&1 || true
podman create --name cp-dc-db-1 $L --label com.docker.compose.service=db \
  --health-cmd 'test -f /tmp/ready' --health-interval 1s $A \
  sh -c 'sleep 4; touch /tmp/ready; exec sleep infinity' >/dev/null
podman create --name cp-dc-mig-1 $L --label com.docker.compose.service=mig \
  --label com.docker.compose.depends_on=db:service_healthy:false $A sh -c 'sleep 1; exit 0' >/dev/null
podman create --name cp-dc-web-1 $L --label com.docker.compose.service=web \
  --label 'com.docker.compose.depends_on=mig:service_completed_successfully:false,db:service_healthy:false' \
  $A sleep infinity >/dev/null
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
  timeout 66 gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800 \
      --wayland-display=cp-headless-wl 2>&1 || true
' 2>&1 | grep -E "harness|container-panel|JS ERROR|JS WARNING|Gjs-CRITICAL|already disposed|TypeError|ReferenceError" \
  | grep -v "^.*Loaded extension" || true
