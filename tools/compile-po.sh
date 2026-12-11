#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# SPDX-FileCopyrightText: 2026 potpot
# Compiles po/*.po into locale/<lang>/LC_MESSAGES/container-panel.mo, where
# GNOME Shell looks for an extension's translations. (tools/pack.sh does this
# by itself through gnome-extensions pack --podir.)
set -euo pipefail
cd "$(dirname "$0")/.."
for po in po/*.po; do
  lang=$(basename "$po" .po)
  mkdir -p "locale/$lang/LC_MESSAGES"
  msgfmt --check -o "locale/$lang/LC_MESSAGES/container-panel.mo" "$po"
done
