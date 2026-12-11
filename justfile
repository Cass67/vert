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

# Go tests
test:
    go test ./...

# Frontend tests
test-web:
    cd web && bun test