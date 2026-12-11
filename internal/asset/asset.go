// Package asset embeds binary resources into the vert binary.
package asset

import _ "embed"

// Icon is the window icon Wails shows on Linux and Windows. macOS takes its
// Dock icon from the .app bundle instead (see build/macapp.sh).
//
//go:embed icon-256.png
var Icon []byte
