#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# SPDX-FileCopyrightText: 2026 potpot
# Re-extracts translatable strings into po/container-panel.pot and merges them
# into every po/*.po. Run after changing UI strings, then translate the new
# (empty or "fuzzy") entries.
set -euo pipefail
cd "$(dirname "$0")/.."
xgettext --from-code=UTF-8 --language=JavaScript --keyword=_ --keyword=ngettext:1,2 --keyword=pgettext:1c,2 \
  --add-comments=Translators --package-name=container-panel \
  --package-version="$(sed -n 's/.*"version-name": *"\([^"]*\)".*/\1/p' metadata.json)" \
  --msgid-bugs-address='' --output=po/container-panel.pot \
  extension.js prefs.js ui/*.js 2>/dev/null
for po in po/*.po; do
  msgmerge --quiet --update --backup=none "$po" po/container-panel.pot
  printf '%s: ' "$po"; msgfmt --check --statistics -o /dev/null "$po"
done
