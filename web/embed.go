// Package web exposes the built frontend assets for embedding into the vert
// binary. Rebuild with: cd web && bun install && bun run build
package web

import "embed"

//go:embed all:dist
var Dist embed.FS
