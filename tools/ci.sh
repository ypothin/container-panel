#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# SPDX-FileCopyrightText: 2026 potpot
#
# Every check the CI runs (.github/workflows/ci.yml), runnable locally too.
# Needs: gjs, glib2, gettext, gnome-shell (for `gnome-extensions pack`), npm,
# python3, unzip, diffutils.
# Does not need a running engine nor a display.
set -euo pipefail
cd "$(dirname "$0")/.."

step() { printf '\n=== %s\n' "$*"; }
TMP=$(mktemp -d)
trap 'rm -rf -- "$TMP"' EXIT

step "metadata.json is valid JSON"
python3 -c 'import json,sys; m=json.load(open("metadata.json")); [m[k] for k in ("uuid","name","description","shell-version")]'

step "Lint (ESLint)"
npm ci --no-audit --no-fund
npm run lint

step "Unit tests"
for t in grouping dependencies alerts resources ports; do
  gjs -m "tests/$t.js"
done

step "Shell scripts parse"
for f in tools/*.sh tests/*.sh; do bash -n "$f"; done

step "GSettings schema compiles (strict)"
glib-compile-schemas --strict --targetdir="$TMP" schemas/

step "Translations"
for po in po/*.po; do
  printf '%s: ' "$po"
  msgfmt --check --statistics -o /dev/null "$po"
done
# The template must match the code: run tools/update-po.sh after changing strings.
xgettext --from-code=UTF-8 --language=JavaScript --keyword=_ --keyword=ngettext:1,2 \
  --keyword=pgettext:1c,2 --add-comments=Translators --package-name=container-panel \
  --msgid-bugs-address='' --output="$TMP/fresh.pot" extension.js prefs.js ui/*.js 2>/dev/null
strip() { grep -vE '^#:|POT-Creation-Date|Project-Id-Version' "$1"; }
if ! diff -u <(strip po/container-panel.pot) <(strip "$TMP/fresh.pot"); then
  echo "po/container-panel.pot is out of date: run tools/update-po.sh" >&2
  exit 1
fi
# Every .po translates every string (a missing one would show in English).
for po in po/*.po; do
  missing=$(msgattrib --untranslated "$po" | grep -c '^msgid "[^"]' || true)
  fuzzy=$(msgattrib --only-fuzzy "$po" | grep -c '^msgid "[^"]' || true)
  if [ "$missing" != 0 ] || [ "$fuzzy" != 0 ]; then
    echo "$po: $missing untranslated, $fuzzy fuzzy" >&2
    exit 1
  fi
done

step "Package"
tools/pack.sh
unzip -Z1 dist/*.shell-extension.zip > "$TMP/files"
for f in metadata.json extension.js prefs.js stylesheet.css LICENSE \
         schemas/org.gnome.shell.extensions.container-panel.gschema.xml \
         locale/fr/LC_MESSAGES/container-panel.mo; do
  grep -qx "$f" "$TMP/files" || { echo "missing from the package: $f" >&2; exit 1; }
done
if grep -qE '^(node_modules|tests|tools|docs|po)/' "$TMP/files"; then
  echo "development files in the package" >&2
  exit 1
fi
echo "ok: $(wc -l < "$TMP/files") files"

printf '\nAll checks passed.\n'
