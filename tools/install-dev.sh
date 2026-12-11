#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# SPDX-FileCopyrightText: 2026 potpot
# Links the working copy into the user's extensions folder and compiles the schema.
set -euo pipefail
cd "$(dirname "$0")/.."
UUID=$(sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' metadata.json)
DEST="$HOME/.local/share/gnome-shell/extensions/$UUID"
glib-compile-schemas schemas/
tools/compile-po.sh
mkdir -p "$(dirname "$DEST")"
ln -sfn "$PWD" "$DEST"
echo "Linked $DEST -> $PWD"
echo "Wayland: log out/in once, then: gnome-extensions enable $UUID"
echo "Or test in a nested shell: dbus-run-session gnome-shell --devkit"
