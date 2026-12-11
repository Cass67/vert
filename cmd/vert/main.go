// Command vert runs the terminal: a native window driven by Wails (WKWebView
// on macOS, WebKitGTK on Linux) with the UI embedded in the binary. The
// frontend calls the bound Go services by name and receives shell output as
// application events; nothing listens on a network port.
package main

import (
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"strconv"
	"sync"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"vert/internal/asset"
	"vert/internal/config"
	"vert/internal/session"
	"vert/internal/term"
	"vert/internal/windows"
	vertweb "vert/web"
)

func main() {
	if err := run(); err != nil {
		log.Fatalf("vert: %v", err)
	}
}

func run() error {
	assets, err := fs.Sub(vertweb.Dist, "dist")
	if err != nil {
		return fmt.Errorf("embedded frontend: %w", err)
	}
	// web/dist is built, not committed, so a clean clone embeds an empty
	// directory. Say so rather than opening a blank window.
	if _, err := fs.Stat(assets, "index.html"); err != nil {
		return fmt.Errorf("embedded frontend is empty: build it first with `just build` (or `cd web && bun install && bun run build`) and rebuild")
	}

	// The app pointer is captured by the emit closures, which the services use
	// before Run starts; events emitted that early are simply dropped.
	var app *application.App

	// Terminal windows opened after the first. Pane output and dropped files
	// are dispatched to the window that owns them, not broadcast to every
	// window: a busy shell in one window must not cost the others anything.
	var (
		windowsMu sync.Mutex
		byID      = map[string]application.Window{}
	)
	dispatch := func(windowID, name string, data any) {
		if windowID != "" {
			windowsMu.Lock()
			w := byID[windowID]
			windowsMu.Unlock()
			// A pane whose window is gone has nowhere to go. Broadcasting its
			// tail to the remaining windows would only waste their time.
			if w != nil {
				w.DispatchWailsEvent(&application.CustomEvent{Name: name, Data: data})
			}
			return
		}
		if app != nil {
			app.Event.Emit(name, data)
		}
	}

	terms := term.New(dispatch)
	settings := config.NewService(func(name string, data any) {
		if app != nil {
			app.Event.Emit(name, data)
		}
	})
	sessions := session.NewService()
	sessions.CWD = terms.CWD

	var newWindow func(primary bool)
	windowService := windows.NewService(func() {
		if newWindow != nil {
			newWindow(false)
		}
	}, func(u string) error {
		if app == nil {
			return errors.New("app not ready")
		}
		return app.Browser.OpenURL(u)
	})

	app = application.New(application.Options{
		Name:        "vert",
		Description: "A terminal with tabs where you want them",
		// Without this the process survives its last window on macOS.
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		// Wails names the GTK application "org.wails.<sanitized Name>", and
		// that is the Wayland app id GNOME groups windows by. ProgramName sets
		// the X11 WM_CLASS to the same value so vert.desktop's StartupWMClass
		// matches under either display server (see build/vert.desktop).
		Linux: application.LinuxOptions{
			ProgramName: "org.wails.vert",
		},
		Icon: asset.Icon,
		// A second launch would otherwise hand GTK an "activate" and then
		// linger in its main loop with no window. Wails' single-instance
		// manager makes the new process exit and tells us instead.
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: "org.wails.vert",
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				if newWindow != nil {
					newWindow(false)
				}
			},
		},
		Services: []application.Service{
			application.NewService(terms),
			application.NewService(settings),
			application.NewService(sessions),
			application.NewService(windowService),
		},
		Assets: application.AssetOptions{Handler: http.FileServer(http.FS(assets))},
	})

	// Settings is its own window, like a desktop app's preferences — not a
	// drawer over the terminal. One instance; reopening focuses it.
	var settingsMu sync.Mutex
	var settingsWin application.Window
	settings.Show = func() {
		settingsMu.Lock()
		defer settingsMu.Unlock()
		if settingsWin != nil {
			settingsWin.Focus()
			return
		}
		settingsWin = app.Window.NewWithOptions(application.WebviewWindowOptions{
			Title:                      "vert Settings",
			URL:                        "/?settings=1",
			DefaultContextMenuDisabled: os.Getenv("VERT_DEVTOOLS") != "1",
			// Intercept drops here too, or a stray photo navigates the
			// settings window away. Nothing to do with them: ignore.
			EnableFileDrop: true,
			Width:          760,
			Height:         560,
			MinWidth:       620,
			MinHeight:      420,
		})
		settingsWin.OnWindowEvent(events.Common.WindowFilesDropped, func(_ *application.WindowEvent) {
		})
		settingsWin.OnWindowEvent(events.Common.WindowClosing, func(_ *application.WindowEvent) {
			settingsMu.Lock()
			settingsWin = nil
			settingsMu.Unlock()
		})
	}

	// newWindow creates one terminal window. Only the first restores and saves
	// the session: extra windows start fresh so they cannot fight over the
	// saved layout, and the window id namespaces their pane ids.
	var windowSeq atomic.Int32
	newWindow = func(primary bool) {
		id := strconv.Itoa(int(windowSeq.Add(1)))
		url := "/?w=" + id
		if primary {
			url += "&primary=1"
		}
		w := app.Window.NewWithOptions(application.WebviewWindowOptions{
			Title: "vert",
			URL:   url,
			// The webview's stock right-click menu belongs to a browser, not
			// this app. VERT_DEVTOOLS=1 brings it back for debugging.
			DefaultContextMenuDisabled: os.Getenv("VERT_DEVTOOLS") != "1",
			// OS file drags must reach us as events: left to the webview's
			// default, dropping a photo navigates it to the file and kills the
			// app. The frontend inserts dropped paths into the focused shell.
			EnableFileDrop: true,
			Width:          1280,
			Height:         860,
			MinWidth:       700,
			MinHeight:      400,
		})
		windowsMu.Lock()
		byID[id] = w
		windowsMu.Unlock()
		w.OnWindowEvent(events.Common.WindowFilesDropped, func(e *application.WindowEvent) {
			files := e.Context().DroppedFiles()
			if len(files) > 0 {
				w.DispatchWailsEvent(&application.CustomEvent{Name: "vert:files", Data: files})
			}
		})
		w.OnWindowEvent(events.Common.WindowClosing, func(_ *application.WindowEvent) {
			windowsMu.Lock()
			delete(byID, id)
			windowsMu.Unlock()
			// Its shells have no window left to show them.
			terms.CloseWindow(id)
		})
	}

	newWindow(true)

	return app.Run()
}
