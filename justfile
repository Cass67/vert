# Build the frontend
web:
    cd web && bun install && bun run build

# Build the app (frontend + Go binary)
build: web
    go build -o ./bin/vert ./cmd/vert

# Build and run
run: build
    ./bin/vert

# Assemble bin/vert.app with the Dock icon (macOS only)
macapp: build
    ./build/macapp.sh

# Install binary, desktop entry and icons into ~/.local (PREFIX= overrides)
install-linux: build
    ./build/install-linux.sh

# Build a release archive for the current OS in dist/
package: build
    ./build/package.sh

# Go tests
test:
    go test ./...

# Frontend tests (patches the pinned WebGL addon first)
test-web:
    cd web && bun run test