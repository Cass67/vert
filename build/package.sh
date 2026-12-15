#!/usr/bin/env bash
# Builds a release archive for the current OS from an already-built bin/vert.
# macOS produces a zip of the signed bin/vert.app; Linux produces a tarball
# containing the binary, icons, desktop entry and install-linux.sh.
set -euo pipefail

cd "$(dirname "$0")/.."

OS="$(uname -s)"
ARCH="$(uname -m)"
OUT_DIR="${OUT_DIR:-dist}"
if [ -z "${VERSION:-}" ]; then
  VERSION="$(git describe --tags --abbrev=0 2>/dev/null || true)"
  VERSION="${VERSION#v}"
  if [ -z "$VERSION" ]; then
    VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' web/package.json | head -1)"
  fi
fi
VERSION="${VERSION//[^A-Za-z0-9._+-]/-}"
VERSION="${VERSION:-0.1.0}"

if [ ! -x bin/vert ]; then
  echo "package: bin/vert not built; run 'just build' first" >&2
  exit 1
fi
mkdir -p "$OUT_DIR"

case "$OS" in
  Darwin)
    VERSION="$VERSION" ./build/macapp.sh
    archive="$OUT_DIR/vert-${VERSION}-macos-${ARCH}.zip"
    rm -f "$archive"
    ditto -c -k --keepParent bin/vert.app "$archive"
    echo "packaged: $archive"
    ;;
  Linux)
    stage="$OUT_DIR/vert-${VERSION}-linux-${ARCH}"
    rm -rf "$stage"
    mkdir -p "$stage/bin" "$stage/assets/icons" "$stage/build"
    install -m 0755 bin/vert "$stage/bin/vert"
    install -m 0644 build/vert.desktop "$stage/build/vert.desktop"
    install -m 0755 build/install-linux.sh "$stage/build/install-linux.sh"
    install -m 0644 assets/icons/vert-*.png "$stage/assets/icons/"
    archive="$OUT_DIR/vert-${VERSION}-linux-${ARCH}.tar.gz"
    rm -f "$archive"
    tar -czf "$archive" -C "$OUT_DIR" "$(basename "$stage")"
    rm -rf "$stage"
    echo "packaged: $archive"
    ;;
  *)
    echo "package: unsupported OS: $OS" >&2
    exit 1
    ;;
esac
