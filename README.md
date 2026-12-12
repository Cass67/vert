# vert

A terminal with tabs where you want them: side tabs with names and colors,
split panes, and a real settings screen. macOS and Linux, one Go binary.

The terminal emulation is [xterm.js](https://xtermjs.org/) (the engine inside
VS Code's terminal); the shells are real PTYs owned by Go
([creack/pty](https://github.com/creack/pty)); the window is the OS webview
driven by [Wails v3](https://wails.io/) — WKWebView on macOS, WebKitGTK on
Linux. No bundled browser engine, no network port.

## Status

MVP: left/right tab sidebar (right-click menu: rename, color, close;
double-click renames; drag reorders), full pane management — split any
direction, drag-resize (double-click a divider to equalize), zoom, and
drag-and-drop panes onto other panes, other tabs, or the sidebar (a pane
keeps its live shell and scrollback when it moves) — a native settings
window (⌘, / Ctrl+,) with Appearance / Terminal / Shortcuts categories, and
session restore: tab order, names, colors, split layouts and each pane's
working directory are saved automatically and reopened on launch (toggle in
Settings → Terminal; scrollback itself is not restored).

More than one window is supported: ⌘⇧N / Ctrl+Shift+N opens another, and
launching `vert` again asks the running instance for one (each window has its
own tabs; only the first restores and saves the session). The ☰ menu at the
top of the tab sidebar has the same actions — New Window, New Tab, splits,
Settings — with their shortcuts, for when you don't remember the keys.
⌘⇧P / Ctrl+Shift+P opens the command palette: type to filter every action,
open tab and theme, then Enter to run it — a keyboard route to the same things,
including switching tabs and themes by name.

Paste slowly (⌘⌥V / Ctrl+Alt+V, right-click → Paste slowly, or ☰ → Paste
Slowly) sends the clipboard in small chunks with a pause between them, like
iTerm2's slow paste: for serial consoles and slow links, where a big paste
arrives faster than the far end can read it. It sends plain text — no
bracketed-paste escapes, which a serial target would print as garbage. Chunk
size and pause are in Settings → Terminal, and **Always paste slowly** makes
the ordinary paste chords slow as well.

Working directories are read from the live shell processes (`/proc/<pid>/cwd`
on Linux, `lsof` on macOS) — no shell integration required. Session file:
`~/.config/vert/session.json`; "Forget saved session" clears it.

Performance: shell output coalesced to one IPC frame per ~8ms, base64 wire
format (binary-safe, no JSON control-byte escaping), 32KB PTY reads, and an
opt-in WebGL terminal renderer (Settings → Appearance) for heavy-output
throughput — off by default because the WebGL glyph atlas mis-renders on
some displays (fractional scaling); canvas is the correctness baseline.

Not yet: scrollback restore, quake mode, transparency.

## Build

Prerequisites: Go ≥ 1.26, [bun](https://bun.sh/), and on Linux the GTK4 +
WebKitGTK 6.0 dev packages (Wails v3's default Linux backend):

```bash
# Fedora
sudo dnf install webkitgtk6.0-devel gtk4-devel

# Debian/Ubuntu
sudo apt install libwebkitgtk-6.0-dev libgtk-4-dev
```

A GTK3 build is available as a fallback: `go build -tags gtk3` with
`webkit2gtk4.1-devel` / `libwebkit2gtk-4.1-dev` instead.

Then:

```bash
just build        # frontend + Go binary → bin/vert
just run          # build and run
just test         # Go tests
just test-web     # frontend tests
```

Without `just`:

```bash
cd web && bun install && bun run build && cd ..
go build -o bin/vert ./cmd/vert
```

`VERT_DEVTOOLS=1 ./bin/vert` re-enables the webview's inspect-element menu.

## Shortcuts

| Action                      | macOS                                                                                                                                                                                  | Linux                                      |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| New window                  | ⌘⇧N                                                                                                                                                                                    | Ctrl+Shift+N                               |
| New tab                     | ⌘⇧T                                                                                                                                                                                    | Ctrl+Shift+T                               |
| Close pane (tab when last)  | ⌘W / ⌘⇧W                                                                                                                                                                               | Ctrl+Shift+W                               |
| Next / previous tab         | Ctrl+Tab / Ctrl+Shift+Tab                                                                                                                                                              | same                                       |
| Jump to tab                 | ⌘1…9                                                                                                                                                                                   | Ctrl+1…9                                   |
| Split right / down          | ⌘D / ⌘⇧D                                                                                                                                                                               | Ctrl+Shift+D / Ctrl+Shift+E                |
| Focus pane                  | ⌘⌥ arrows                                                                                                                                                                              | Alt+Shift+arrows                           |
| Zoom / unzoom pane          | ⌘⇧↩                                                                                                                                                                                    | Ctrl+Shift+↩                               |
| Pane menu                   | right-click in pane (Alt+right-click, or the ⠿ grip, when the program uses the mouse)                                                                                                  | same                                       |
| Copy / paste                | ⌘C / ⌘V                                                                                                                                                                                | Ctrl+Shift+C / Ctrl+Shift+V                |
| Paste slowly (serial links) | ⌘⌥V                                                                                                                                                                                    | Ctrl+Alt+V                                 |
| Move pane                   | drag the ⠿ grip: onto a pane edge (split it), a tab (join it), or empty sidebar space (new tab)                                                                                        | same                                       |
| Move tab                    | drag it: between tabs (reorder), onto a pane edge (merges the whole tab there and removes it from the bar), or sidebar space (move to end); double-click empty bar space for a new tab | same                                       |
| Equalize split              | double-click the divider                                                                                                                                                               | same                                       |
| Settings                    | ⌘,                                                                                                                                                                                     | Ctrl+,                                     |
| Command palette             | ⌘⇧P                                                                                                                                                                                    | Ctrl+Shift+P                               |
| Copy / paste                | ⌘C / ⌘V                                                                                                                                                                                | Ctrl+Shift+C / Ctrl+Shift+V                |
| Find in pane                | ⌘F                                                                                                                                                                                     | Ctrl+Shift+F                               |
| Clear scrollback            | ⌘K                                                                                                                                                                                     | Ctrl+Shift+K                               |
| Toggle tab sidebar          | ⌘B                                                                                                                                                                                     | Ctrl+Shift+B                               |
| Open URL                    | ⌘+click                                                                                                                                                                                | Ctrl+click                                 |
| Zoom text in / out / reset  | ⌘⇧+ / ⌘⇧- / ⌘⇧0                                                                                                                                                                        | Ctrl+Shift++ / Ctrl+Shift+- / Ctrl+Shift+0 |
| Drop files on a pane        | inserts single-quoted paths into the focused shell                                                                                                                                     | same                                       |

Plain shell keys (Ctrl+C, Ctrl+D, Ctrl+W…) are never intercepted on Linux.

## Icon

`assets/icon-src.png` is the master artwork. Derived files are committed:
`assets/icon.png` (transparent corners), `assets/icons/vert-*.png` (hicolor
sizes), `assets/icon.icns` (macOS bundle), `internal/asset/icon-256.png`
(embedded window icon for Linux/Windows). Regenerate after editing the
master with sips/iconutil (see `build/macapp.sh` and the hicolor install in
the README of your platform); on Linux the icons live in
`~/.local/share/icons/hicolor/<size>x<size>/apps/vert.png`.

On Linux, install `build/vert.desktop` alongside the icons (usually
`~/.local/share/applications/vert.desktop`). Its `StartupWMClass` must stay in
sync with Wails' GTK application id (`org.wails.<app name>`) — otherwise GNOME
treats each window as an unknown app and shows a second, iconless dock entry
instead of a dot under the pinned launcher.

## Layout

- `cmd/vert` — Wails app entrypoint, embeds `web/dist`
- `internal/term` — PTY service: one shell per pane, streamed as events
- `internal/session` — saved tab layout, live cwd resolution
- `internal/config` — TOML settings, load/save/clamp
- `web/src` — React UI: tab sidebar, split tree, xterm.js panes, settings
