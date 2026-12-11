#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# SPDX-FileCopyrightText: 2026 potpot
# Builds the zip for extensions.gnome.org.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist  # gnome-extensions segfaults if --out-dir is missing
gnome-extensions pack --force --out-dir=dist \
  --extra-source=backend --extra-source=model --extra-source=ui --extra-source=icons \
  --extra-source=LICENSE \
  --podir=po \
  --schema=schemas/org.gnome.shell.extensions.container-panel.gschema.xml .
ls dist
