#!/usr/bin/env bash
# Assembles bin/vert.app. macOS takes a Dock icon, name and Cmd-Tab entry from
# the bundle, not the executable, so a bare binary shows up generic. Wails
# does not build the bundle for us.
set -euo pipefail

cd "$(dirname "$0")/.."

GUI_BIN="${1:-bin/vert}"
APP="${APP:-bin/vert.app}"
VERSION="${VERSION:-0.1.0}"
VERSION="${VERSION#v}"
BUILD_NUMBER="${BUILD_NUMBER:-1}"

if [ ! -x "$GUI_BIN" ]; then
  echo "macapp: $GUI_BIN not built; run 'just build' first" >&2
  exit 1
fi
if [ ! -f assets/icon.icns ]; then
  echo "macapp: assets/icon.icns missing; regenerate from assets/icon-src.png" >&2
  exit 1
fi

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$GUI_BIN" "$APP/Contents/MacOS/vert"
cp assets/icon.icns "$APP/Contents/Resources/icon.icns"

cat >"$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>vert</string>
  <key>CFBundleDisplayName</key><string>vert</string>
  <key>CFBundleExecutable</key><string>vert</string>
  <key>CFBundleIdentifier</key><string>dev.vert.terminal</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundleVersion</key><string>${BUILD_NUMBER}</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
</dict>
</plist>
PLIST

# Ad-hoc signing keeps macOS from refusing to launch a freshly assembled bundle.
codesign --force --sign - "$APP" 2>/dev/null ||
  echo "macapp: ad-hoc signing unavailable; right-click → Open on first launch" >&2

echo "built: $APP"
