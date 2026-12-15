#!/usr/bin/env bash
# Installs a built vert binary, its hicolor icons and its desktop entry into a
# user prefix (default ~/.local). Works from a repo checkout or an extracted
# release archive, both of which carry the same bin/, assets/ and build/ paths.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PREFIX="${PREFIX:-$HOME/.local}"
BIN="${1:-$ROOT/bin/vert}"

if [ ! -x "$BIN" ]; then
  echo "install-linux: $BIN not built; run 'just build' first" >&2
  exit 1
fi
if [ ! -f "$ROOT/build/vert.desktop" ]; then
  echo "install-linux: $ROOT/build/vert.desktop missing" >&2
  exit 1
fi

mkdir -p "$PREFIX/bin" "$PREFIX/share/applications" "$PREFIX/share/icons/hicolor"
install -m 0755 "$BIN" "$PREFIX/bin/vert"

installed_icons=0
for icon in "$ROOT"/assets/icons/vert-*.png; do
  [ -e "$icon" ] || continue
  name="${icon##*/}"
  size="${name#vert-}"
  size="${size%.png}"
  case "$size" in
    '' | *[!0-9]*) continue ;;
  esac
  dir="$PREFIX/share/icons/hicolor/${size}x${size}/apps"
  mkdir -p "$dir"
  install -m 0644 "$icon" "$dir/vert.png"
  installed_icons=$((installed_icons + 1))
done
if [ "$installed_icons" -eq 0 ]; then
  echo "install-linux: no icons found under $ROOT/assets/icons" >&2
  exit 1
fi

# Point the desktop entry at the installed binary: ~/.local/bin is not on
# PATH by default on every distro, and a relative Exec=vert would silently do
# nothing when launched from the applications grid.
desktop_tmp="$(mktemp "${TMPDIR:-/tmp}/vert.desktop.XXXXXX")"
trap 'rm -f "$desktop_tmp"' EXIT
awk -v exec="Exec=$PREFIX/bin/vert" \
  '/^Exec=/{print exec; next} {print}' \
  "$ROOT/build/vert.desktop" >"$desktop_tmp"
install -m 0644 "$desktop_tmp" "$PREFIX/share/applications/vert.desktop"

if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f "$PREFIX/share/icons/hicolor" >/dev/null 2>&1 ||
    echo "install-linux: warning: gtk-update-icon-cache failed; log out/in if the icon does not appear" >&2
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$PREFIX/share/applications" >/dev/null 2>&1 ||
    echo "install-linux: warning: update-desktop-database failed" >&2
fi

echo "installed: $PREFIX/bin/vert"
echo "desktop entry: $PREFIX/share/applications/vert.desktop"
echo "icons: $PREFIX/share/icons/hicolor"
